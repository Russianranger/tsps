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
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 256 * 1048576, stdio: ["ignore", "pipe", "pipe"] });
const shell = (command) => adb("shell", command).trim();
const shellOr = (command, fallback = "") => { try { return shell(command); } catch { return fallback; } };
const asApp = (command) => shell(`run-as ${APP} sh -c '${command}'`);

let shot = 0;
function screenshot(name) {
    const png = execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1048576 });
    fs.writeFileSync(path.join(shots, `${String(++shot).padStart(2, "0")}-${name}.png`), png);
}

/** A web page inside the app, through the WebView's own developer tools. */
class Page {
    static async list() {
        const pid = shellOr(`pidof ${APP}`).split(/\s+/)[0];
        if (!pid) return [];
        adb("forward", `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
        return (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json().catch(() => []);
    }

    static async open(prefix, limitMs = 60_000) {
        const deadline = Date.now() + limitMs;
        for (;;) {
            const found = (await Page.list().catch(() => [])).find((page) => page.type === "page" && page.url.startsWith(prefix));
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
                return page;
            }
            if (Date.now() > deadline) throw new Error(`No page at ${prefix}`);
            await sleep(1000);
        }
    }

    async run(expression) {
        const id = ++this.next;
        const reply = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`No answer to ${expression.slice(0, 80)}`)), 30_000);
            this.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
            this.socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
        });
        const { result, exceptionDetails } = reply.result ?? {};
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

const launcherPage = () => Page.open("https://appassets.androidplatform.net/");
const worldOf = (page) => page.run("window.tsps.world()");
const launch = () => shell(`am start -W -n ${APP}/.LauncherActivity`);
const landscape = (on) => shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${on ? 1 : 0}`);

/** Follows the world until it is in `state`, printing each phase it goes through. */
async function follow(page, state, limitMs) {
    let last = "";
    return until(`the world ${state}`, async () => {
        const world = await worldOf(page);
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

/** Plays with a finger: closes the character creator, then taps the ground until the character has walked. */
async function walk(game) {
    const { width, height } = await game.run("({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio })");
    const touch = (x, y) => shell(`input tap ${Math.round(width * x)} ${Math.round(height * y)}`);
    const tile = () => game.run("(() => { const { playerEcs, controlledPlayerServerId } = window.osrsClient; const i = playerEcs.getIndexForServerId(controlledPlayerServerId); return [playerEcs.getX(i) >> 7, playerEcs.getY(i) >> 7].join(); })()");
    touch(0.457, 0.869); // Confirm
    await sleep(5000);
    screenshot("game-look-chosen");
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
    landscape(false);
    launch();
    let page = await launcherPage();
    await until("the launcher", () => page.run("!!window.tsps?.ready"), 30_000);
    await sleep(1500);
    say(`launcher: ${JSON.stringify(await page.run("window.tsps.about()"))}`);
    screenshot("launcher-portrait");
    landscape(true);
    await sleep(2500);
    screenshot("launcher-stopped");

    await page.tap("[data-action=start]");
    await until("starting", async () => (await worldOf(page)).state !== "stopped", 15_000, 200);
    await sleep(1200);
    screenshot("launcher-starting");
    let world = await follow(page, "running", 15 * 60_000);
    say(`ready: ${(world.ready.bootMs / 1000).toFixed(1)} s in the world's process`);
    world = await until("25 townsfolk", async () => { const now = await worldOf(page); return now.metrics?.bots >= 25 ? now : null; }, 120_000);
    say(metricsLine(world));
    await sleep(3000);
    screenshot("launcher-running");

    await page.tap("[data-action=play]");
    page.close();
    const game = await Page.open("http://127.0.0.1:43580/");
    const opened = Date.now();
    let before = null;
    await until("the login", async () => {
        const state = await game.run("window.osrsClient?.gameState ?? null").catch(() => null);
        if (state !== before) say(`client: state ${before = state}`);
        return state >= LOGGED_IN && state < 40;
    }, 8 * 60_000);
    say(`in the game ${((Date.now() - opened) / 1000).toFixed(0)} s after opening it; ${await game.run("document.querySelector('canvas')?.width + 'x' + document.querySelector('canvas')?.height + ' canvas, ' + innerWidth + 'x' + innerHeight + ' page, ' + (window.osrsClient.renderer?.constructor?.name ?? '?')")}`);
    await sleep(20_000);
    screenshot("game");
    await walk(game);
    say(`client: ${await game.run("JSON.stringify({ state: window.osrsClient.gameState, fps: Math.round(window.osrsClient.renderer?.stats?.frameTimeFps ?? 0) })")}`);
    game.close();

    shell("input keyevent KEYCODE_BACK");
    page = await launcherPage();
    world = await until("the player in the world", async () => { const now = await worldOf(page); return now.metrics?.players === 1 && now.game ? now : null; }, 60_000);
    say(`${metricsLine(world)}; the game says ${JSON.stringify(world.game)}`);
    await sleep(1000);
    screenshot("launcher-playing");

    await page.run('window.tsps.request("command", { cmd: "trial", steps: [0, 25], settleSeconds: 5, measureSeconds: 15 })');
    const trial = await until("the trial", async () => { const { trial } = await worldOf(page); return trial && trial.state !== "running" ? trial : null; }, 6 * 60_000);
    assert.equal(trial.state, "done", trial.message);
    for (const row of trial.rows) say(`trial ${row.target}: ${row.bots} bots, tick avg ${row.tick.avg} p95 ${row.tick.p95} max ${row.tick.max} ms, ${row.verdict}, ${JSON.stringify(row.device)}`);
    assert.deepEqual(trial.rows.map((row) => row.bots), [0, 25]);

    for (const tab of await page.run("window.tsps.tabs()")) {
        await page.tap(`[data-tab=${tab}]`);
        await sleep(1200);
        screenshot(`tab-${tab}`);
    }
    await page.run("window.tsps.home()");
    await sleep(500);

    // The server's own panel, and the report on its way to another app.
    await page.run('window.tsps.request("panel")');
    const panel = await Page.open("http://127.0.0.1:43581/");
    await until("the world panel", () => panel.run("document.body.innerText.length > 200"), 20_000);
    await sleep(1500);
    say(`panel: ${await panel.run("document.title + ', ' + document.body.innerText.slice(0, 80).replaceAll('\\n', ' | ')")}`);
    screenshot("panel");
    panel.close();
    shell("input keyevent KEYCODE_BACK");
    await sleep(1000);
    await page.run('window.tsps.request("share", { name: "tsps-test.txt", text: "test" })');
    await sleep(2500);
    screenshot("share");
    shell("input keyevent KEYCODE_BACK");
    await sleep(1000);
    await page.tap("[data-action=stop]");
    await follow(page, "stopped", 90_000);
    assert.equal(shellOr("ps -A -o NAME | grep tsps_node"), "", "the world's process has ended");
    say(`saved: ${asApp("ls -s files/world/saves").replaceAll("\n", ", ")}`);
    await sleep(1500);
    screenshot("launcher-stopped-again");

    // The second start has everything unpacked. This time with a controller; then the app is swiped away, which must
    // save and stop the world.
    shell("input gamepad keyevent KEYCODE_BUTTON_R1");
    await until("the next tab", () => page.run("document.querySelector('[aria-selected=true]').dataset.tab !== 'world'"), 5_000, 200);
    shell("input gamepad keyevent KEYCODE_BUTTON_L1");
    await sleep(500);
    shell("input gamepad keyevent KEYCODE_DPAD_DOWN");
    await until("the focus on the way forward", () => page.run("document.activeElement.dataset.action === 'start'"), 5_000, 200);
    screenshot("launcher-controller");
    shell("input gamepad keyevent KEYCODE_BUTTON_A");
    world = await follow(page, "running", 5 * 60_000);
    say(`second start: ready after ${(world.ready.bootMs / 1000).toFixed(1)} s`);
    page.close();
    const task = shell("am stack list").match(new RegExp(`taskId=(\\d+): ${APP.replaceAll(".", "\\.")}`))?.[1];
    if (task) {
        shell(`am stack remove ${task}`);
        await until("the world to stop with the app", () => shellOr("ps -A -o NAME | grep tsps_node") === "", 60_000);
        say("swiping the app away stopped the world");
    }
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
