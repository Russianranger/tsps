#!/usr/bin/env node
/**
 * Installs the APK on a running Android emulator (or a phone with USB debugging) and uses it as its owner would:
 * starts the world, waits for the bots, opens the real client, logs in, plays by touch and with a controller,
 * runs a short bot trial and stops. Then the app is uninstalled, and a backup brings the world back to a new one.
 *
 *   node android/scripts/emulator-test.mjs --apk <file> --shots <folder> [--before <file>] [--caches <world/caches>]
 *
 * `--before` is the same app with the test key: it is installed first and then updated. `--caches` copies game data that is
 * already on this computer into the app; without it the app downloads it.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { APP, Launcher, Page, adb, asApp, colourAt, make, processOf, say, screenshot, shell, shellOr, sleep, story, until } from "./emulator.mjs";
import { NEW_NAME, backUp, copiesOfItsOwn, forgetVersion, rename, restore, uninstall } from "./emulator-backup.mjs";
import { browseWithController, playWithController } from "./emulator-pad.mjs";
import { playOnTwoScreens } from "./emulator-second.mjs";
import { closeWelcome } from "./welcome.mjs";
import { option } from "./world.mjs";

const { KIT } = createRequire(import.meta.url)("../runtime/plugin/AndroidStarterKit.plugin.js");
const GAME = "http://127.0.0.1:43580/";
const LOGGED_IN = 30;
const apk = option("apk");
const before = option("before", null);
const caches = option("caches", null);

const landscape = (on) => shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${on ? 1 : 0}`);

/** An app with the test key takes this one as an update and keeps all it has stored. From then on that key, which is public, is worth nothing. */
function update() {
    adb("install", "-g", before);
    asApp("mkdir -p files/world && echo kept > files/world/from-before");
    adb("install", "-r", "-g", apk);
    assert.equal(asApp("cat files/world/from-before"), "kept", "what the app had stored");
    assert.throws(() => adb("install", "-r", before), /INSTALL_FAILED_UPDATE_INCOMPATIBLE/, "the test key can still replace the app");
    asApp("rm files/world/from-before");
    say("updated from the test key to the app's own: it kept what it had stored, and the test key cannot replace it any more");
}

/** Puts the game's data into the app, when there is some on this computer: an installed app has none. */
function giveGameData() {
    if (!caches) return;
    const target = fs.readdirSync(caches).find((name) => name.startsWith("osrs-"));
    asApp(`mkdir -p files/world/caches/${target}`);
    adb("push", path.join(caches, target), "/data/local/tmp/game-data");
    for (const file of fs.readdirSync(path.join(caches, target))) shell(`cat /data/local/tmp/game-data/${file} | run-as ${APP} sh -c 'cat > files/world/caches/${target}/${file}'`);
    shell("rm -r /data/local/tmp/game-data");
    say(`copied the game data ${target}`);
}

/** Follows the world until it is in `state`, printing each phase it goes through. */
async function follow(launcher, state, limitMs) {
    let last = "";
    return until(`the world ${state}`, async () => {
        const world = await launcher.world();
        const now = [world.state, world.phase].filter(Boolean).join(" ");
        if (now !== last) say(`world: ${last = now}`);
        if (world.state === "failed" && state !== "failed") throw new Error(`The world failed: ${world.message}`);
        return world.state === state ? world : null;
    }, limitMs, 500);
}

const start = (launcher) => launcher.press("[data-action=start]", "the start", async () => (await launcher.world()).state !== "stopped");
async function stop(launcher) {
    await launcher.press("[data-action=stop]", "the stop", async () => (await launcher.world()).state !== "running");
    await follow(launcher, "stopped", 90_000);
}

const metricsLine = ({ metrics, device }) => `${metrics.bots} bots, ${metrics.players} players, tick avg ${metrics.tick.avg} p95 ${metrics.tick.p95} max ${metrics.tick.max} ms, rss ${Math.round(metrics.memory.rss / 1048576)} MB, device ${device.freeMb} MB free`;

/** What Android knows about a failure: which screen is in front, why the app's processes ended, crashes, the world's log. */
function diagnose() {
    const section = (title, text, keep = 6000) => console.error(`\n--- ${title}\n${text.slice(-keep)}`);
    section("in front", shellOr("dumpsys activity activities | grep -E 'topResumedActivity|ResumedActivity:|mFocusedApp'"));
    section("processes", shellOr(`ps -A -o PID,PPID,RSS,NAME | grep -E 'tsps|webview'`));
    section("why processes ended", shellOr(`dumpsys activity exit-info ${APP}`), 5000);
    const events = shellOr("logcat -b events -d -v time").split("\n").filter((line) => /am_(kill|proc_died|crash|anr|low_memory)|wm_(set_resumed|pause|finish|task_to_front|task_moved|on_paused|on_stop|destroy)/.test(line) && /tsps|launcher|low_memory/i.test(line));
    section("activities and processes, in order", events.slice(-40).map((line) => line.slice(0, 220)).join("\n"));
    section("crashes", shellOr("logcat -b crash -d -v brief"));
    // What an app was doing when Android found it not responding is for root only, which such an emulator allows.
    try { adb("root"); adb("wait-for-device"); } catch { /* a real device says no */ }
    section("not responding: its main thread and the one that draws", shellOr(`for f in $(ls -t /data/anr/* | head -2); do echo "== $f"; sed -n -e '/^"main"/,/^$/p' -e '/^"RenderThread"/,/^$/p' $f | head -70; done`), 14_000);
    section("the app's own log", shellOr(`logcat -d -v time --uid=$(pm list packages -U ${APP} | sed 's/.*uid://')`), 7000);
    section("the world's log", shellOr(`run-as ${APP} sh -c 'ls -la files files/world files/engine; tail -n 40 files/world/logs/*.log'`));
}

/** Plays with a finger: goes through a new character's two windows, then taps the ground until the character has walked. */
async function walk(game) {
    const { width, height } = await game.run("({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio })");
    const touch = (x, y) => shell(`input tap ${Math.round(width * x)} ${Math.round(height * y)}`);
    const tile = () => game.run("(() => { const { playerEcs, controlledPlayerServerId } = window.osrsClient; const i = playerEcs.getIndexForServerId(controlledPlayerServerId); return [playerEcs.getX(i) >> 7, playerEcs.getY(i) >> 7].join(); })()");
    await closeWelcome({ run: (expression) => game.run(expression), touch });
    await sleep(3000);
    screenshot("game-ready");
    const from = await tile();
    for (const [x, y] of [[0.3, 0.6], [0.4, 0.8], [0.62, 0.72], [0.5, 0.35]]) {
        touch(x, y);
        await sleep(6000);
        const to = await tile();
        if (to === from) continue;
        say(`tapped the ground: walked from ${from} to ${to}`);
        screenshot("game-walked");
        return;
    }
    screenshot("game-did-not-walk");
    throw new Error(`The character stayed at ${from} however the ground was tapped`);
}

/** The client's own state as it goes from loading to being in the world. */
async function signedIn(game, limitMs) {
    let before = null;
    await until("the login", async () => {
        const state = await game.run("window.osrsClient?.gameState ?? null").catch(() => null);
        if (state !== before) say(`client: state ${before = state}`);
        return state >= LOGGED_IN && state < 40;
    }, limitMs);
}

/** How many of what the character carries, in the backpack's order. */
const pack = (game) => game.run("window.osrsClient.inventory.getSlots().filter((slot) => slot.itemId > 0).map((slot) => slot.quantity)");

/** The world's own process, by its number and its name; "" when there is none. */
const worldProcess = () => shellOr("ps -A -o PID,NAME | grep tsps_node");

/** The page's process crashes under the game, as one short of memory does. The game must come back by itself. */
async function comeBack(game) {
    const carried = await pack(game);
    const world = worldProcess(); // Android freezes a launcher that has been out of sight for a minute, so it is not asked
    const from = Date.now();
    void game.send("Page.crash").catch(() => {}); // nobody is left to answer
    await until("the crash of the page", () => game.gone, 20_000, 200);
    await sleep(1500);
    screenshot("game-crashed");
    const again = await Page.find(GAME, 60_000, () => processOf(":game") !== "");
    await signedIn(again, 8 * 60_000);
    assert.deepEqual(await pack(again), carried, "with what the character had");
    assert.ok(world && world === worldProcess(), "in the same world");
    say(`the game's page crashed: it came back by itself and was signed in again after ${Math.round((Date.now() - from) / 1000)} s`);
    await sleep(5000);
    screenshot("game-came-back");
    const rail = colourAt(0.985, 0.5);
    assert.ok(Math.max(...rail) < 60, `the client's dark rail is ${rail}: something of Android's lies over the page`);
    return again;
}

/** What the game was told of its graphics, by its own settings. */
const preset = (game) => game.run("localStorage.getItem('rl.config.performance.mode')");

/**
 * WebGPU is switched on with the game open, which must then be opened anew and signed in again, with the graphics chosen at the same time. An emulator has no graphics chip that
 * WebGPU may use, so the client says so and stays with WebGL; the web view of Android 13 does not even know it, and neither does Settings.
 */
async function askForWebGpu(launcher) {
    /** What the client has said about the way it draws, by the log. */
    const drawn = async () => (await launcher.run("window.tsps.lines()")).filter((line) => line.includes("[renderer]")).map((line) => line.replace(/^.*\[renderer\] /, ""));
    assert.deepEqual([...new Set(await drawn())], ["using webgl"], "until then the game is drawn with WebGL");
    await launcher.press("[data-tab=settings]", "the settings", () => launcher.run("Boolean(document.querySelector('[data-action=webgpu]'))"));
    await launcher.press("[role=radio][data-value=low]", "the choice of graphics", () => launcher.run("document.querySelector('[role=radio][data-value=low]').getAttribute('aria-checked') === 'true'"));
    const known = await launcher.run("Boolean(navigator.gpu)");
    assert.equal(await launcher.run("document.querySelector('[data-action=webgpu]').disabled"), !known, "only a web view that knows WebGPU can be asked for it");
    if (known) await launcher.press("[data-action=webgpu]", "the switch for WebGPU", () => launcher.run("document.querySelector('[data-action=webgpu]').ariaChecked === 'true'"));
    else await launcher.run('window.tsps.request("save", { webgpu: true })');
    await sleep(1200);
    screenshot("launcher-webgpu");
    await launcher.run("window.tsps.home()");
    const from = Date.now();
    await launcher.play();
    const game = await Page.find(GAME);
    await until("opening the game anew", () => game.run("new URLSearchParams(location.search).get('renderer') === 'webgpu'").catch(() => false), 30_000, 300);
    await signedIn(game, 8 * 60_000);
    assert.equal(await preset(game), "Low", "the launcher's choice of graphics reaches the game");
    game.close();
    shell("input keyevent KEYCODE_BACK");
    await until("the word that there is no WebGPU", async () => /^WebGPU requested but unavailable.*,using webgl$/.test((await drawn()).slice(-2).join()), 15_000, 500);
    say(`the web view ${known ? "knows" : "does not know"} WebGPU; asked for it, the game was opened anew and signed in again in ${Math.round((Date.now() - from) / 1000)} s, and said that this device has none`);
    await launcher.run('window.tsps.request("save", { webgpu: false })');
}

/** A new home: the app is uninstalled and installed again, and the backup brings back who lived there. */
async function moveIn(launcher) {
    uninstall();
    adb("install", "-g", apk);
    giveGameData();
    await launcher.open();
    await sleep(1500);
    screenshot("installed-anew");
    await restore(launcher);
    await start(launcher);
    const world = await follow(launcher, "running", 10 * 60_000);
    say(`the restored world is ready after ${(world.ready.bootMs / 1000).toFixed(1)} s`);
    await launcher.play();
    const game = await Page.find(GAME);
    await signedIn(game, 8 * 60_000);
    assert.equal(await preset(game), "Low", "the settings came along too");
    const name = await until("the character", () => game.run("(() => { const { playerEcs, controlledPlayerServerId } = window.osrsClient; return playerEcs.getName(playerEcs.getIndexForServerId(controlledPlayerServerId)); })()").catch(() => ""), 60_000);
    assert.equal(name, NEW_NAME);
    assert.deepEqual(await pack(game), KIT.map(([, amount = 1]) => amount), "with all he had");
    await sleep(8000);
    screenshot("game-restored");
    say(`${name} is back in the world, with all he had`);
    game.close();
    shell("input keyevent KEYCODE_BACK");
    await until("the launcher", () => launcher.run("Boolean(document.querySelector('[data-action=stop]'))"), 30_000);
    await stop(launcher);
}

async function main() {
    say(`${shell("getprop ro.product.model")}, Android ${shell("getprop ro.build.version.release")}, ${shell("getprop ro.product.cpu.abi")}, GLES ${shell("getprop ro.opengles.version")}`);
    if (before) update();
    else adb("install", "-r", "-g", apk);
    giveGameData();
    shell("settings put secure immersive_mode_confirmations confirmed"); // Android's own tip about full-screen apps
    shell("settings put global hide_error_dialogs 1"); // one of its steps is a crash
    landscape(false);
    const launcher = new Launcher();
    await launcher.open();
    await sleep(1500);
    say(`launcher: ${JSON.stringify(await launcher.run("window.tsps.about()"))}`);
    screenshot("launcher-portrait");
    landscape(true);
    await sleep(2500);
    screenshot("launcher-stopped");

    await start(launcher);
    await sleep(1200);
    screenshot("launcher-starting");
    let world = await follow(launcher, "running", 15 * 60_000);
    say(`ready: ${(world.ready.bootMs / 1000).toFixed(1)} s in the world's process`);
    world = await until("the bots of every kind", async () => { const now = await launcher.world(); return now.metrics?.bots >= 70 ? now : null; }, 120_000);
    say(metricsLine(world));
    await sleep(3000);
    screenshot("launcher-running");

    const opened = Date.now();
    await launcher.play();
    let game = await Page.find(GAME);
    await signedIn(game, 8 * 60_000);
    say(`in the game ${((Date.now() - opened) / 1000).toFixed(0)} s after opening it; ${await game.run("document.querySelector('canvas')?.width + 'x' + document.querySelector('canvas')?.height + ' canvas, ' + innerWidth + 'x' + innerHeight + ' page'")}`);
    await sleep(20_000);
    screenshot("game");
    assert.deepEqual(await pack(game), KIT.map(([, amount = 1]) => amount), "a new character has the basic equipment");
    await walk(game);
    await playWithController(game, launcher, shell("getprop ro.build.version.release") === "13" ? "handheld" : "xbox");
    game = await comeBack(game);
    say(`client: ${await game.run("JSON.stringify({ state: window.osrsClient.gameState, fps: Math.round(window.osrsClient.renderer?.stats?.frameTimeFps ?? 0) })")}`);
    game.close();

    shell("input keyevent KEYCODE_BACK");
    await sleep(1500);
    world = await until("the player in the world", async () => { const now = await launcher.world(); return now.metrics?.players === 1 && now.game ? now : null; }, 60_000);
    say(`${metricsLine(world)}; the game says ${JSON.stringify(world.game)}`);
    await sleep(1000);
    screenshot("launcher-playing");
    await rename(launcher, NEW_NAME);
    await askForWebGpu(launcher);
    await backUp(launcher);

    // The game crashes, then the launcher too. Neither may take anything else down, the world least of all.
    const screens = processOf();
    shell(`am crash ${processOf(":game")}`);
    await until("the crash of the game", () => processOf(":game") === "", 15_000, 300);
    assert.equal((await launcher.world()).state, "running");
    assert.equal(processOf(), screens, "the launcher does not go down with the game");
    shell(`am crash ${screens}`);
    await until("the crash of the launcher", () => processOf() !== screens, 15_000, 300);
    await launcher.open();
    const after = await launcher.world();
    assert.equal(after.state, "running", "the world outlives its screens");
    assert.equal(after.since, world.since, "and it is the same world");
    say("crashed the game and the launcher: the world went on, and the app found it again");

    await launcher.run('window.tsps.request("command", { cmd: "trial", steps: [0, 25], settleSeconds: 5, measureSeconds: 15 })');
    const trial = await until("the trial", async () => { const { trial } = await launcher.world(); return trial && trial.state !== "running" ? trial : null; }, 8 * 60_000);
    assert.equal(trial.state, "done", trial.message);
    for (const row of trial.rows) say(`trial ${row.target}: ${row.bots} bots, tick avg ${row.tick.avg} p95 ${row.tick.p95} max ${row.tick.max} ms, ${row.verdict}, ${JSON.stringify(row.device)}`);
    assert.deepEqual(trial.rows.map((row) => row.bots), [0, 25]);

    for (const tab of await launcher.run("window.tsps.tabs()")) {
        await launcher.press(`[data-tab=${tab}]`, "the tab", () => launcher.run(`document.querySelector("[data-tab=${tab}]").ariaSelected === "true"`));
        await sleep(1200);
        const listed = () => launcher.run("[...document.querySelectorAll('tbody tr')].map((row) => row.textContent.split(' ')[0])");
        if (tab === "bots") await until("the list of all bots", async () => (await listed()).length >= 70, 60_000);
        screenshot(`tab-${tab}`);
        if (tab === "bots") {
            // Without hunters: the choice is kept, the world hears of it, and those in a fight leave a minute later.
            await launcher.press("[data-action=hunters-less]", "a choice of no hunters", () => launcher.run("document.querySelector('[data-action=hunters-less]').ariaDisabled === 'true'"));
            await until("the hunters to leave", async () => { const names = await listed(); return names.length >= 45 && !names.includes("Hunter"); }, 150_000);
            say(`sent the hunters home: ${(await listed()).length} bots are left`);
            const bosses = (on) => launcher.press("[data-action=bosses]", `the switch of the boss teams ${on ? "on" : "off"}`, () => launcher.run(`document.querySelector('[data-action=bosses]').ariaChecked === '${on}'`));
            const teams = async () => (await listed()).filter((name) => ["Templar", "Warlord", "Stoker"].includes(name)).length;
            await bosses(true);
            await until("the boss teams", async () => await teams() === 13, 120_000);
            screenshot("tab-bots-bosses");
            await bosses(false);
            await until("the boss teams to leave", async () => await teams() === 0, 150_000);
            say("the boss teams came and went with their switch");
        }
    }
    say("been through the tabs");
    await launcher.run("window.tsps.home()");
    await sleep(500);
    await playOnTwoScreens(launcher, async () => {
        const game = await Page.find(GAME);
        await signedIn(game, 8 * 60_000);
        return game;
    }, comeBack, (game, steps) => playWithController(game, launcher, "handheld", steps));
    await launcher.run("window.tsps.home()");

    // The server's own panel, and the report on its way to another app.
    await launcher.run('window.tsps.request("panel")');
    const panel = await Page.find("http://127.0.0.1:43581/");
    say("the panel is open");
    await until("the world panel", () => panel.run("document.body?.innerText.length > 200"), 20_000);
    await sleep(1500);
    say(`panel: ${await panel.run("document.title + ', ' + document.body.innerText.slice(0, 80).replaceAll('\\n', ' | ')")}`);
    await browseWithController(panel);
    panel.close();
    await launcher.run('window.tsps.request("share", { name: "tsps-test.txt", text: "test" })');
    await sleep(2500);
    screenshot("share");
    shell("input keyevent KEYCODE_BACK");
    await sleep(1000);
    await stop(launcher);
    assert.equal(worldProcess(), "", "the world's process has ended");
    say(`saved: ${asApp("ls -s files/world/saves").replaceAll("\n", ", ")}`);
    await sleep(1500);
    screenshot("launcher-stopped-again");

    // The second start has everything unpacked. This time with a controller; then the app is swiped away, which must
    // save and stop the world.
    forgetVersion();
    await rename(launcher, "Bob");
    await rename(launcher, NEW_NAME);
    await launcher.run("window.tsps.home()");
    const button = (name) => () => shell(`input gamepad keyevent KEYCODE_${name}`);
    const tab = () => launcher.run("document.querySelector('[aria-selected=true]').dataset.tab");
    await make("the next tab", button("BUTTON_R1"), async () => await tab() !== "world");
    await make("the first tab again", button("BUTTON_L1"), async () => await tab() === "world");
    await sleep(500);
    await make("the focus on the way forward", button("DPAD_DOWN"), () => launcher.run("document.activeElement.dataset.action === 'start'"));
    assert.notEqual(await launcher.run("getComputedStyle(document.activeElement, '::after').content"), "none", "the place of the controller is marked");
    await sleep(1500); // the emulator draws a few frames a second
    screenshot("launcher-controller");
    await make("starting by controller", button("BUTTON_A"), async () => (await launcher.world()).state !== "stopped", 15_000);
    world = await follow(launcher, "running", 5 * 60_000);
    say(`second start: ready after ${(world.ready.bootMs / 1000).toFixed(1)} s`);
    await copiesOfItsOwn(launcher);
    const task = shell("am stack list").match(new RegExp(`taskId=(\\d+): ${APP.replaceAll(".", "\\.")}`))?.[1];
    assert.ok(task, "the app is among the recent ones");
    shell(`am stack remove ${task}`);
    await until("the world to stop with the app", () => worldProcess() === "", 60_000);
    say("swiping the app away stopped the world");
    await moveIn(launcher);
    const stuck = shellOr("logcat -b events -d | grep am_anr").split("\n").filter((line) => line.includes(APP));
    if (stuck.length) say(`Android found the app not responding ${stuck.length} times: ${stuck[0].slice(0, 300)}`); // a busy emulator can do that
    say("done");
}

try {
    await main();
} catch (error) {
    try { screenshot("failure"); } catch { /* the emulator itself may be gone */ }
    diagnose();
    story.push(`FAILED: ${error.message}`);
    throw error;
} finally {
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## On Android ${shellOr("getprop ro.build.version.release", "?")}\n\n\`\`\`\n${story.join("\n")}\n\`\`\`\n`);
}
process.exit(); // the launcher is still open, and so is the way to its page
