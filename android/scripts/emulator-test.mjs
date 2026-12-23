#!/usr/bin/env node
/**
 * Installs the APK on a running Android emulator (or a phone with USB debugging) and uses it as its owner would:
 * starts the world, waits for the townsfolk, opens the real client, logs in, runs a short bot trial and stops.
 *
 *   node android/scripts/emulator-test.mjs --apk <file> --shots <folder> [--caches <world/caches>]
 *
 * `--caches` copies game data that is already on this computer into the app; without it the app downloads it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
};
const APP = "io.github.russianranger.tsps";
const PORT = 9333;
const GAME = "http://127.0.0.1:43580/";
const LOGGED_IN = 30;
const apk = option("apk");
const caches = option("caches", null);
const shots = path.resolve(option("shots", "android/build/emulator"));
fs.mkdirSync(shots, { recursive: true });

const began = Date.now();
const story = [];
const say = (text) => {
    const line = `[${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s] ${text}`;
    story.push(line);
    console.log(line);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SLOW_MS = 5_000;
/** Runs adb and says so when it took long: a tap that waits is an app that does not answer. */
function adbRaw(args, options) {
    const from = Date.now();
    try {
        return execFileSync("adb", args, { maxBuffer: 256 * 1048576, stdio: ["ignore", "pipe", "pipe"], ...options });
    } finally {
        const took = Date.now() - from;
        if (took > SLOW_MS && !["install", "push"].includes(args[0]) && !args.join(" ").includes("run-as")) say(`slow: adb ${args.join(" ").slice(0, 90)} took ${Math.round(took / 1000)} s`);
    }
}
const adb = (...args) => adbRaw(args, { encoding: "utf8" });
const shell = (command) => adb("shell", command).trim();
const shellOr = (command, fallback = "") => { try { return shell(command); } catch { return fallback; } };
const asApp = (command) => shell(`run-as ${APP} sh -c '${command}'`);

let shot = 0;
function screenshot(name) {
    const png = adbRaw(["exec-out", "screencap", "-p"]);
    fs.writeFileSync(path.join(shots, `${String(++shot).padStart(2, "0")}-${name}.png`), png);
}

/** The launcher's process, or the game's with `:game`; "" when there is none. */
const processOf = (part = "") => shellOr(`pidof ${APP}${part}`);

/** A web page inside the app, through the WebView's own developer tools. */
class Page {
    static async list() {
        const pages = [];
        for (const [index, part] of ["", ":game"].entries()) {
            const pid = processOf(part);
            if (!pid) continue;
            adb("forward", `tcp:${PORT + index}`, `localabstract:webview_devtools_remote_${pid}`);
            pages.push(...await fetch(`http://127.0.0.1:${PORT + index}/json/list`, { signal: AbortSignal.timeout(5_000) }).then((answer) => answer.json()).catch(() => []));
        }
        return pages.filter((page) => page.type === "page");
    }

    static async open(prefix, limitMs = 60_000) {
        const deadline = Date.now() + limitMs;
        for (;;) {
            const found = (await Page.list().catch(() => [])).find((page) => page.url.startsWith(prefix));
            if (found) {
                const page = new Page();
                page.socket = new WebSocket(found.webSocketDebuggerUrl);
                await new Promise((resolve, reject) => { page.socket.onopen = resolve; page.socket.onerror = () => reject(new Error("The page's developer tools refused")); });
                page.waiting = new Map();
                page.next = 0;
                page.socket.onmessage = ({ data }) => {
                    const reply = JSON.parse(data);
                    page.waiting.get(reply.id)?.(reply);
                    page.waiting.delete(reply.id);
                };
                page.socket.onclose = () => { page.gone = true; for (const answer of page.waiting.values()) answer({}); };
                return page;
            }
            if (Date.now() > deadline) throw new Error(`No page at ${prefix}`);
            await sleep(1000);
        }
    }

    async run(expression) {
        if (this.gone) throw new Error("The page is gone");
        const id = ++this.next;
        const reply = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`No answer to ${expression.slice(0, 80)}`)), 30_000);
            this.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
            this.socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
        });
        if (!reply.result) throw new Error("The page is gone");
        const { result, exceptionDetails } = reply.result;
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result?.value;
    }

    /** Touches the screen where the element is, as a finger would. */
    async tap(selector) {
        const at = await this.run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: (r.x + r.width / 2) * devicePixelRatio, y: (r.y + r.height / 2) * devicePixelRatio }; })()`);
        assert.ok(at, `${selector} is on the page`);
        shell(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`);
    }

    close() { this.socket.close(); }
}

async function until(what, test, limitMs, everyMs = 1000) {
    const deadline = Date.now() + limitMs;
    for (;;) {
        const value = await test();
        if (value) return value;
        if (Date.now() > deadline) throw new Error(`${what} did not happen in ${limitMs / 1000} s`);
        await sleep(everyMs);
    }
}

/**
 * The launcher's page. Android may end the screens' process at any time, and does when Google Play services restarts, as
 * it likes to on a new emulator. Then the app is opened again, as its owner would, and the world must still be there.
 */
class Launcher {
    async open() {
        shell(`am start -W -n ${APP}/.LauncherActivity`);
        await sleep(1500);
        // Android brings back the screen it was on: with the game open that is the game, and Back leads to the launcher.
        if (/ResumedActivity.*GameActivity/.test(shellOr("dumpsys activity activities"))) shell("input keyevent KEYCODE_BACK");
        await this.attach();
    }

    async attach() {
        this.page = await Page.open("https://appassets.androidplatform.net/");
        await until("the launcher", () => this.page.run("!!window.tsps?.ready"), 30_000);
    }

    async run(expression) {
        try {
            return await this.page.run(expression);
        } catch (error) {
            await sleep(1500);
            if (processOf()) throw error;
            say(`Android ended the app's screens (${shellOr(`dumpsys activity exit-info ${APP}`).match(new RegExp(`process=${APP} reason=\\d+ \\(([^)]+)\\)`))?.[1] ?? "?"}); opening the app again`);
            await this.open();
            return this.page.run(expression);
        }
    }

    world() { return this.run("window.tsps.world()"); }

    async tap(selector) {
        await this.world(); // there, or there again
        await this.page.tap(selector);
    }
}

const landscape = (on) => shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${on ? 1 : 0}`);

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
    section("the app's own log", shellOr(`logcat -d -v time --uid=$(pm list packages -U ${APP} | sed 's/.*uid://')`), 7000);
    section("the world's log", shellOr(`run-as ${APP} sh -c 'ls -la files files/world files/engine; tail -n 40 files/world/logs/*.log'`));
}

/** Plays with a finger: goes through a new character's two windows, then taps the ground until the character has walked. */
async function walk(game) {
    const { width, height } = await game.run("({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio })");
    const touch = (x, y) => shell(`input tap ${Math.round(width * x)} ${Math.round(height * y)}`);
    const tile = () => game.run("(() => { const { playerEcs, controlledPlayerServerId } = window.osrsClient; const i = playerEcs.getIndexForServerId(controlledPlayerServerId); return [playerEcs.getX(i) >> 7, playerEcs.getY(i) >> 7].join(); })()");
    touch(0.457, 0.869); // Confirm, in the character creator
    await sleep(5000);
    screenshot("game-look-chosen");
    touch(0.717, 0.323); // the cross of the Ironman setup that opens next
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

async function main() {
    say(`${shell("getprop ro.product.model")}, Android ${shell("getprop ro.build.version.release")}, ${shell("getprop ro.product.cpu.abi")}, GLES ${shell("getprop ro.opengles.version")}`);
    adb("install", "-r", "-g", apk);
    if (caches) {
        const target = fs.readdirSync(caches).find((name) => name.startsWith("osrs-"));
        asApp(`mkdir -p files/world/caches/${target}`);
        adb("push", path.join(caches, target), "/data/local/tmp/game-data");
        for (const file of fs.readdirSync(path.join(caches, target))) shell(`cat /data/local/tmp/game-data/${file} | run-as ${APP} sh -c 'cat > files/world/caches/${target}/${file}'`);
        shell("rm -r /data/local/tmp/game-data");
        say(`copied the game data ${target}`);
    }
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

    await launcher.tap("[data-action=start]");
    await until("starting", async () => (await launcher.world()).state !== "stopped", 15_000, 200);
    await sleep(1200);
    screenshot("launcher-starting");
    let world = await follow(launcher, "running", 15 * 60_000);
    say(`ready: ${(world.ready.bootMs / 1000).toFixed(1)} s in the world's process`);
    world = await until("25 townsfolk", async () => { const now = await launcher.world(); return now.metrics?.bots >= 25 ? now : null; }, 120_000);
    say(metricsLine(world));
    await sleep(3000);
    screenshot("launcher-running");

    await launcher.tap("[data-action=play]");
    const game = await Page.open(GAME);
    const opened = Date.now();
    let before = null;
    await until("the login", async () => {
        const state = await game.run("window.osrsClient?.gameState ?? null").catch(() => null);
        if (state !== before) say(`client: state ${before = state}`);
        return state >= LOGGED_IN && state < 40;
    }, 8 * 60_000);
    say(`in the game ${((Date.now() - opened) / 1000).toFixed(0)} s after opening it; ${await game.run("document.querySelector('canvas')?.width + 'x' + document.querySelector('canvas')?.height + ' canvas, ' + innerWidth + 'x' + innerHeight + ' page'")}`);
    await sleep(20_000);
    screenshot("game");
    await walk(game);
    say(`client: ${await game.run("JSON.stringify({ state: window.osrsClient.gameState, fps: Math.round(window.osrsClient.renderer?.stats?.frameTimeFps ?? 0) })")}`);
    game.close();

    shell("input keyevent KEYCODE_BACK");
    await sleep(1500);
    world = await until("the player in the world", async () => { const now = await launcher.world(); return now.metrics?.players === 1 && now.game ? now : null; }, 60_000);
    say(`${metricsLine(world)}; the game says ${JSON.stringify(world.game)}`);
    await sleep(1000);
    screenshot("launcher-playing");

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
        await launcher.tap(`[data-tab=${tab}]`);
        await sleep(1200);
        screenshot(`tab-${tab}`);
    }
    say("been through the tabs");
    await launcher.run("window.tsps.home()");
    await sleep(500);

    // The server's own panel, and the report on its way to another app.
    await launcher.run('window.tsps.request("panel")');
    const panel = await Page.open("http://127.0.0.1:43581/");
    say("the panel is open");
    await until("the world panel", () => panel.run("document.body?.innerText.length > 200"), 20_000);
    await sleep(1500);
    say(`panel: ${await panel.run("document.title + ', ' + document.body.innerText.slice(0, 80).replaceAll('\\n', ' | ')")}`);
    screenshot("panel");
    panel.close();
    shell("input keyevent KEYCODE_BACK");
    await sleep(1000);
    await launcher.run('window.tsps.request("share", { name: "tsps-test.txt", text: "test" })');
    await sleep(2500);
    screenshot("share");
    shell("input keyevent KEYCODE_BACK");
    await sleep(1000);
    await launcher.tap("[data-action=stop]");
    await follow(launcher, "stopped", 90_000);
    assert.equal(shellOr("ps -A -o NAME | grep tsps_node"), "", "the world's process has ended");
    say(`saved: ${asApp("ls -s files/world/saves").replaceAll("\n", ", ")}`);
    await sleep(1500);
    screenshot("launcher-stopped-again");

    // The second start has everything unpacked. This time with a controller; then the app is swiped away, which must
    // save and stop the world.
    shell("input gamepad keyevent KEYCODE_BUTTON_R1");
    await until("the next tab", () => launcher.run("document.querySelector('[aria-selected=true]').dataset.tab !== 'world'"), 5_000, 200);
    shell("input gamepad keyevent KEYCODE_BUTTON_L1");
    await sleep(500);
    shell("input gamepad keyevent KEYCODE_DPAD_DOWN");
    await until("the focus on the way forward", () => launcher.run("document.activeElement.dataset.action === 'start'"), 5_000, 200);
    assert.notEqual(await launcher.run("getComputedStyle(document.activeElement, '::after').content"), "none", "the place of the controller is marked");
    await sleep(1500); // the emulator draws a few frames a second
    say(`controller: on the start button, ${await launcher.run("`the page has the focus: ${document.hasFocus()}, :focus-visible: ${document.activeElement.matches(':focus-visible')}, corners: ${getComputedStyle(document.activeElement, '::after').content !== 'none'}`")}`);
    screenshot("launcher-controller");
    shell("input gamepad keyevent KEYCODE_BUTTON_A");
    await until("starting by controller", async () => (await launcher.world()).state !== "stopped", 15_000, 200);
    world = await follow(launcher, "running", 5 * 60_000);
    say(`second start: ready after ${(world.ready.bootMs / 1000).toFixed(1)} s`);
    const task = shell("am stack list").match(new RegExp(`taskId=(\\d+): ${APP.replaceAll(".", "\\.")}`))?.[1];
    assert.ok(task, "the app is among the recent ones");
    shell(`am stack remove ${task}`);
    await until("the world to stop with the app", () => shellOr("ps -A -o NAME | grep tsps_node") === "", 60_000);
    say("swiping the app away stopped the world");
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
