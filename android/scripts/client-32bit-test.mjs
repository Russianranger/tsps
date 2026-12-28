#!/usr/bin/env node
/**
 * Plays for some minutes in the web view of a handheld like the AYN Thor: Chromium 109 as a 32-bit program. Its pages
 * have 4 GB of addresses to live in, however much memory the device has, and Android fills part of them. Goes round the
 * towns of the world, with the second screen of such a handheld on, and fails when the game runs out of room, or would
 * before long.
 *
 *   docker build --platform linux/386 -t chromium-32bit - < android/scripts/chromium-32bit.Dockerfile
 *   node android/scripts/client-32bit-test.mjs --engine android/build/payload --data <folder> --shots <folder> [--stay 40]
 *
 * Needs Linux, Docker and sudo, for a look at what the page's process has taken.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DevTools } from "./devtools.mjs";
import { COLOURS } from "./second-screen.mjs";
import { closeWelcome } from "./welcome.mjs";
import { option, startWorld } from "./world.mjs";

const engine = path.resolve(option("engine", "android/build/payload"));
const data = path.resolve(option("data", "android/build/world"));
const shots = path.resolve(option("shots", "android/build/shots"));
const staySeconds = Number(option("stay", "40"));
const NAME = "Wayfarer";
const TOKEN = "a-token-for-this-test-alone-0123456789";
const BROWSER = "http://127.0.0.1:9333";
const [WIDTH, HEIGHT] = [731, 411];
const TOWNS = {
    Lumbridge: [3222, 3218], Draynor: [3093, 3245], Falador: [2965, 3380], Varrock: [3213, 3428], "Grand Exchange": [3164, 3487],
    Edgeville: [3093, 3493], "Al Kharid": [3293, 3180], Camelot: [2757, 3478], Ardougne: [2662, 3305], Yanille: [2605, 3093],
};
/** What Android's own runtime has in the process of every page: 512 MB set aside for Java, and its libraries. */
const ANDROID_MB = 900;
/** Less than this and a town more, or an hour more, would be too much. */
const ROOM_MB = 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes) => Math.round(bytes / 1048576);
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1048576 });

/** Runs in the page before the client does. */
const BEFORE = `(() => {
    Object.defineProperty(globalThis, "crossOriginIsolated", { get: () => false }); // as in any web view
    globalThis.android = new WebAssembly.Memory({ initial: 1, maximum: ${ANDROID_MB * 16} }); // which a 32-bit page sets aside
    // Without a graphics chip only a page that does not draw keeps the pace of one that has it.
    globalThis.drawing = true;
    const skippable = (methods, named) => {
        for (const name of Object.getOwnPropertyNames(methods).filter((name) => named.test(name))) {
            const draw = methods[name];
            methods[name] = function (...args) { if (globalThis.drawing) draw.apply(this, args); };
        }
    };
    const { prototype } = WebGL2RenderingContext;
    skippable(prototype, /^draw(Arrays|Elements|RangeElements)/);
    const { getExtension } = prototype;
    let patched = false;
    prototype.getExtension = function (name) {
        const extension = getExtension.call(this, name);
        if (extension && name === "WEBGL_multi_draw" && !patched) {
            patched = true;
            skippable(Object.getPrototypeOf(extension), /^multiDraw/);
        }
        return extension;
    };
})()`;

const STATE = `(() => {
    const { gameState, renderer, playerEcs, controlledPlayerServerId } = window.osrsClient;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    return { state: gameState, fps: Math.round(renderer.stats?.frameTimeFps ?? 0), squares: renderer.mapManager.mapSquares.size, at: me === undefined ? "?" : [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join() };
})()`;

/** The page's process. */
function pageProcess() {
    const own = [];
    for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
        try {
            if (!fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=renderer")) continue;
            own.push({ pid, usedKb: Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) });
        } catch { /* it has just ended */ }
    }
    return own.sort((a, b) => b.usedKb - a.usedKb)[0];
}

/** How much memory the page has in use, how many of its 4 GB of addresses are free, and the longest free stretch. */
function room() {
    const own = pageProcess();
    let [end, free, longest] = [0, 0, 0];
    for (const line of run("sudo", "cat", `/proc/${own.pid}/maps`).trim().split("\n")) {
        const [from, to] = line.split(" ", 1)[0].split("-").map((address) => parseInt(address, 16));
        assert.ok(to <= 2 ** 32, "the page's process is a 32-bit one");
        free += from - end;
        longest = Math.max(longest, from - end);
        end = to;
    }
    return { used: mb(own.usedKb * 1024), free: mb(free), longest: mb(longest) };
}

/** The pages the browser has open. */
const pages = () => fetch(`${BROWSER}/json/list`).then((answer) => answer.json()).then((all) => all.filter(({ type }) => type === "page"));

async function openBrowser() {
    run("docker", "run", "-d", "--name", "chromium", "--network", "host", "--shm-size", "2g", option("image", "chromium-32bit"));
    for (let tries = 0; ; tries++) {
        const [page] = await pages().catch(() => []);
        if (page) return DevTools.open(page.webSocketDebuggerUrl);
        if (tries === 60) throw new Error("The browser did not start");
        await sleep(1000);
    }
}

/** The second screen's window: another one of the same page, so what it takes counts too. */
async function openSecondScreen(page) {
    const before = (await pages()).map(({ id }) => id);
    await page.send("Runtime.evaluate", { expression: `openSecondScreen(window.open("", "", "popup,width=620,height=540")).then(() => true)`, awaitPromise: true, userGesture: true });
    const second = await DevTools.open((await pages()).find(({ id }) => !before.includes(id)).webSocketDebuggerUrl);
    await second.send("Emulation.setDeviceMetricsOverride", { width: 620, height: 540, deviceScaleFactor: 2, mobile: true });
    return second;
}

const world = startWorld({ engine, data, config: { owner: NAME, townsfolk: 25, hunters: 25, pkers: 25, tutorial: false, panelToken: TOKEN } });
const problems = [];
fs.mkdirSync(shots, { recursive: true });
try {
    const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
    const page = await openBrowser();
    console.log(await page.run("navigator.userAgent"));
    page.onEvent = (method, params) => {
        if (method === "Inspector.targetCrashed") problems.push("the page crashed");
        if (method !== "Runtime.consoleAPICalled" || !["warning", "error"].includes(params.type)) return;
        const text = params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 300);
        console.log(`  the client says: ${text}`);
        if (/map load failed|allocation failed|out of memory/i.test(text)) problems.push(text);
    };
    for (const domain of ["Inspector", "Runtime", "Page"]) await page.send(`${domain}.enable`);
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: BEFORE });
    await page.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.123 Mobile Safari/537.36" });
    await page.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1920 / WIDTH, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const touch = async (x, y) => {
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(WIDTH * x), y: Math.round(HEIGHT * y) }] });
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const key = (type, name, code) => page.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
    const shoot = async (name, of = page) => fs.writeFileSync(path.join(shots, `${name}.jpg`), Buffer.from((await of.send("Page.captureScreenshot", { format: "jpeg", quality: 70 })).data, "base64"));

    const opened = Date.now();
    const since = () => Math.round((Date.now() - opened) / 1000);
    await page.send("Page.navigate", { url: `http://127.0.0.1:${ready.clientPort}/?username=${NAME}&password=correct-horse-9&renderer=webgl` });
    let own = null;
    /** The process the page lives in, for as long as it does. */
    const alive = () => {
        const now = pageProcess()?.pid;
        if (own && now !== own) problems.push(`the page's process ended ${since()} s after it was opened`);
        if (problems.length || page.gone) throw new Error(problems[0] ?? "The page is gone");
    };
    while (!(await page.run("(window.osrsClient?.gameState ?? 0) >= 30").catch(() => false))) {
        alive();
        if (since() > 240) throw new Error("The login took too long");
        await sleep(1000);
        if (since() > 5) own ??= pageProcess()?.pid; // it is a new one for each site
    }
    console.log(`In the world after ${since()} s`);
    alive();
    await closeWelcome({ run: (expression) => page.run(expression), touch });
    const second = await openSecondScreen(page);
    await sleep(5000);
    await shoot("32-bit-lumbridge");
    await shoot("32-bit-second-screen", second);

    let least = Infinity;
    for (const [town, [x, y]] of Object.entries(TOWNS)) {
        const moved = await fetch(`http://127.0.0.1:${ready.panelPort}/api/players/action?name=${NAME}`, {
            method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "teleport", x, y, z: 0 }),
        });
        assert.equal(moved.status, 200, await moved.text());
        await page.run("drawing = false");
        const until = Date.now() + staySeconds * 1000;
        for (let step = 0; Date.now() < until; step++) {
            const [tapX, tapY] = [[0.3, 0.6], [0.4, 0.8], [0.62, 0.72], [0.5, 0.35]][step % 4];
            await touch(tapX, tapY);
            await sleep(1500);
            const [name, code] = step % 2 ? ["ArrowLeft", 37] : ["ArrowRight", 39];
            await key("rawKeyDown", name, code);
            await sleep(1500);
            await key("keyUp", name, code);
            alive();
            least = Math.min(least, room().free);
        }
        const now = room();
        console.log(`${String(since()).padStart(4)} s  ${town.padEnd(15)} ${now.used} MB in use, ${now.free} MB of addresses free, ${now.longest} in one piece; ${JSON.stringify(await page.run(STATE))}`);
    }
    await page.run("drawing = true");
    await sleep(10_000);
    await shoot("32-bit-last-town");
    await shoot("32-bit-second-screen-later", second);
    assert.ok(least >= ROOM_MB, `there were always ${ROOM_MB} MB of addresses free, and not ${least}`);
    assert.equal((await page.run(STATE)).state, 30, "still in the game");
    const colours = await second.run(COLOURS);
    assert.ok(colours > 200, `the second screen still shows the inventory, and not ${colours} colours`);
    console.log(`Never fewer than ${least} MB of addresses free`);
} catch (error) {
    console.error(execFileSync("sh", ["-c", "docker logs chromium 2>&1 | grep -E '^\\[[0-9:]+/[0-9.]+:(ERROR|FATAL)' | grep -vE 'CONSOLE|bus.cc|ptrace|process_(memory|snapshot)' | tail -20"], { encoding: "utf8" }));
    throw error;
} finally {
    try { run("docker", "rm", "-f", "chromium"); } catch { /* it never started */ }
    await world.stop().catch(() => world.kill());
}
