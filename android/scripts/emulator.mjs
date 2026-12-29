/** What the tests on an Android emulator share: adb, the app's web pages, pictures and the story so far. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DevTools } from "./devtools.mjs";
import { option } from "./world.mjs";

export const APP = "io.github.russianranger.tsps";
const PORT = 9333;
const shots = path.resolve(option("shots", "android/build/emulator"));

const began = Date.now();
export const story = [];
export const say = (text) => {
    const line = `[${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s] ${text}`;
    story.push(line);
    console.log(line);
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const [SLOW_MS, HOPELESS_MS] = [5_000, 300_000];
/** Runs adb and says so when it took long: a tap that waits is an app that does not answer. */
function adbRaw(args, options) {
    const from = Date.now();
    try {
        return execFileSync("adb", args, { maxBuffer: 256 * 1048576, stdio: ["ignore", "pipe", "pipe"], timeout: HOPELESS_MS, ...options });
    } finally {
        const took = Date.now() - from;
        if (took > SLOW_MS && !["install", "push"].includes(args[0]) && !args.join(" ").includes("run-as")) say(`slow: adb ${args.join(" ").slice(0, 90)} took ${Math.round(took / 1000)} s`);
    }
}
export const adb = (...args) => adbRaw(args, { encoding: "utf8" });
export const shell = (command) => adb("shell", command).trim();
export const shellOr = (command, fallback = "") => { try { return shell(command); } catch { return fallback; } };
export const asApp = (command) => shell(`run-as ${APP} sh -c '${command}'`);

let shot = 0;
export function screenshot(name) {
    const png = adbRaw(["exec-out", "screencap", "-p"]);
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(path.join(shots, `${String(++shot).padStart(2, "0")}-${name}.png`), png);
}

/** The colour on the screen at a fraction of its width and height: red, green and blue. */
export function colourAt(x, y) {
    const raw = adbRaw(["exec-out", "screencap"]);
    const [width, height] = [raw.readUInt32LE(0), raw.readUInt32LE(4)];
    const pixels = raw.length - width * height * 4; // after a few numbers about the picture
    const at = pixels + (Math.floor(height * y) * width + Math.floor(width * x)) * 4;
    return [...raw.subarray(at, at + 3)];
}

/** The launcher's process, or the game's with `:game`; "" when there is none. */
export const processOf = (part = "") => shellOr(`pidof ${APP}${part}`);

/** Whether this screen, of the app or of Android, is the one in front. */
export const inFront = (screen) => shellOr("dumpsys activity activities").match(/ResumedActivity.*/g)?.some((line) => line.includes(screen)) ?? false;

/** A web page inside the app, through the WebView's own developer tools. */
export class Page extends DevTools {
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

    /** Waits for the page to be there, as long as `mayCome` says that it still can. */
    static async find(prefix, limitMs = 60_000, mayCome = () => true) {
        const deadline = Date.now() + limitMs;
        for (;;) {
            const found = (await Page.list().catch(() => [])).find((page) => page.url.startsWith(prefix));
            if (found) return Page.open(found.webSocketDebuggerUrl);
            if (Date.now() > deadline || !mayCome()) throw new Error(`No page at ${prefix}`);
            await sleep(1000);
        }
    }

    /** Touches the screen where the element is, as a finger would: once the page has drawn itself there, if it had to scroll. */
    async tap(selector) {
        const at = await this.run(`(async () => {
            const element = document.querySelector(${JSON.stringify(selector)});
            if (!element) return null;
            element.scrollIntoView({ block: "center" });
            await Promise.race([new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))), new Promise((late) => setTimeout(late, 2000))]);
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x: (x + width / 2) * devicePixelRatio, y: (y + height / 2) * devicePixelRatio };
        })()`);
        assert.ok(at, `${selector} is on the page`);
        shell(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`);
    }
}

/** Waits for something, twice as long as it should take: now and then the emulator does nothing for many seconds. */
export async function until(what, test, limitMs, everyMs = 1000) {
    const from = Date.now();
    for (;;) {
        const value = await test();
        if (value) return value;
        if (Date.now() - from > 2 * limitMs) throw new Error(`${what} did not happen in ${2 * limitMs / 1000} s`);
        await sleep(everyMs);
    }
}

/** Does something until it has worked, three times at most: every so often the emulator loses a touch or a key. */
export async function make(what, act, look, limitMs = 10_000) {
    for (let tries = 1; ; tries++) {
        await act();
        try {
            return await until(what, look, limitMs, 300);
        } catch (error) {
            if (tries === 3) throw error;
            say(`${what}: in vain; once more`);
        }
    }
}

/**
 * The launcher's page. Android may end the screens' process at any time, and does when Google Play services restarts, as
 * it likes to on a new emulator. Then the app is opened again, as its owner would, and the world must still be there.
 */
export class Launcher {
    async open() {
        for (let tries = 1; ; tries++) {
            shell(`am start -W -n ${APP}/.LauncherActivity`);
            await sleep(1500);
            // Android brings back the screen it was on: with the game open that is the game, and Back leads to the launcher.
            if (inFront("GameActivity")) shell("input keyevent KEYCODE_BACK");
            for (let waits = 0; processOf() === "" && waits < 30; waits++) await sleep(500); // after a crash it has yet to start
            try {
                this.page = await Page.find("https://appassets.androidplatform.net/", 60_000, () => processOf() !== "");
                return await until("the launcher", () => this.page.run("!!window.tsps?.ready"), 30_000);
            } catch (error) {
                if (processOf() || tries === 3) throw error;
                this.sayItEnded();
            }
        }
    }

    sayItEnded() {
        say(`Android ended the app's screens (${shellOr(`dumpsys activity exit-info ${APP}`).match(new RegExp(`process=${APP} reason=\\d+ \\(([^)]+)\\)`))?.[1] ?? "?"}); opening the app again`);
    }

    async run(expression) {
        try {
            return await this.page.run(expression);
        } catch (error) {
            await sleep(1500);
            if (processOf()) throw error;
            this.sayItEnded();
            await this.open();
            return this.page.run(expression);
        }
    }

    world() { return this.run("window.tsps.world()"); }

    async tap(selector) {
        await this.world(); // there, or there again
        await this.page.tap(selector);
    }

    /** Touches the element until that has had its effect: an emulator that stands still for seconds, as this one does, lets a touch go. */
    async press(selector, what, done, limitMs = 20_000) {
        return make(what, () => this.tap(selector), done, limitMs);
    }

    /** Opens the game, or brings it back. */
    play() {
        return this.press("[data-action=play]", "the game in front", () => inFront("GameActivity"));
    }
}
