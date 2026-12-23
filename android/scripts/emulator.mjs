/** What the tests on an Android emulator share: adb, the app's web pages, pictures and the story so far. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

/** The launcher's process, or the game's with `:game`; "" when there is none. */
export const processOf = (part = "") => shellOr(`pidof ${APP}${part}`);

/** A web page inside the app, through the WebView's own developer tools. */
export class Page {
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
    static async open(prefix, limitMs = 60_000, mayCome = () => true) {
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
            if (Date.now() > deadline || !mayCome()) throw new Error(`No page at ${prefix}`);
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

export async function until(what, test, limitMs, everyMs = 1000) {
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
export class Launcher {
    async open() {
        for (let tries = 1; ; tries++) {
            shell(`am start -W -n ${APP}/.LauncherActivity`);
            await sleep(1500);
            // Android brings back the screen it was on: with the game open that is the game, and Back leads to the launcher.
            if (/ResumedActivity.*GameActivity/.test(shellOr("dumpsys activity activities"))) shell("input keyevent KEYCODE_BACK");
            try {
                this.page = await Page.open("https://appassets.androidplatform.net/", 60_000, () => processOf() !== "");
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
}
