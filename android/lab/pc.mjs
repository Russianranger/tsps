/** The real client in Chrome on a PC, dressed as the app on a Thor. node android/lab/pc.mjs --engine <e> --data <d> [--seconds 240] [--draw] */
import path from "node:path";
import fs from "node:fs";
import puppeteer from "puppeteer-core";
import { option, startWorld } from "../scripts/world.mjs";
import { play, probe, sleep, watch } from "./watch.mjs";

const seconds = Number(option("seconds", 240));
const world = startWorld({ engine: path.resolve(option("engine")), data: path.resolve(option("data")), config: { owner: "Wayfarer", population: Number(option("population", 25)), tutorial: false } });
const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new",
    args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--enable-precise-memory-info"],
});
console.log(await browser.version());
const page = await browser.newPage();
await page.setUserAgent("Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.123 Mobile Safari/537.36");
await page.setViewport({ width: 731, height: 411, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, isLandscape: true });
const errors = new Map();
page.on("console", (message) => { if (["error", "warning"].includes(message.type())) errors.set(message.text().slice(0, 200), (errors.get(message.text().slice(0, 200)) ?? 0) + 1); });
page.on("error", (error) => console.log(`THE PAGE CRASHED: ${error}`));
const workers = new Map();
page.on("workercreated", (worker) => { workers.set(worker, `worker ${workers.size + 1}`); worker.evaluate(probe).catch(() => {}); });
page.on("workerdestroyed", (worker) => workers.delete(worker));
await page.evaluateOnNewDocument(`${process.argv.includes("--draw") ? "" : "globalThis.__nodraw = true;"}${probe}`);
await page.goto(`http://127.0.0.1:${ready.clientPort}/?username=Wayfarer&password=correct-horse-9`, { waitUntil: "domcontentloaded" });
const cdp = await page.createCDPSession();
const from = Date.now();
while (!(await page.evaluate(() => (window.osrsClient?.gameState ?? 0) >= 30).catch(() => false))) {
    if (Date.now() - from > 240_000) throw new Error("no login");
    await sleep(500);
}
console.log(`in the game after ${Math.round((Date.now() - from) / 1000)} s; policy ${await page.evaluate(() => JSON.stringify({ cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, canvas: `${document.querySelector("canvas").width}x${document.querySelector("canvas").height}` }))}`);
await page.evaluate(play);
await page.evaluate(probe).catch(() => {});
const renderer = () => {
    let best = null;
    for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
        try {
            if (!fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=renderer")) continue;
            const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
            const rss = Number(status.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
            if (!best || rss > best.rss) best = { pid, rss, status };
        } catch { /* it ended meanwhile */ }
    }
    return best;
};
const taps = [[0.457, 0.869], [0.717, 0.323], [0.3, 0.6], [0.4, 0.8], [0.62, 0.72], [0.5, 0.35], [0.35, 0.45], [0.55, 0.75]];
let tap = 0;
await watch({
    seconds,
    threads: async () => [
        { name: "page", run: (expression) => page.evaluate(expression), heap: () => cdp.send("Runtime.getHeapUsage"), collect: () => cdp.send("HeapProfiler.collectGarbage") },
        ...[...workers].map(([worker, name]) => ({ name, run: (expression) => worker.evaluate(expression), heap: () => worker.client.send("Runtime.getHeapUsage"), collect: () => worker.client.send("HeapProfiler.collectGarbage") })),
    ],
    memory: async () => {
        const { rss, status } = renderer() ?? { rss: 0, status: "" };
        const field = (name) => Math.round(Number(status.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0) / 1024);
        return `renderer ${Math.round(rss / 1024)} MB (own ${field("RssAnon")}, shared ${field("RssShmem")}, address space ${field("VmSize")})`;
    },
    act: async () => {
        const [x, y] = taps[Math.min(tap, 1) === tap ? tap : 2 + ((tap - 2) % 6)];
        tap++;
        await page.touchscreen.tap(731 * x, 411 * y);
        await sleep(2000);
        await page.keyboard.down(tap % 2 ? "ArrowLeft" : "ArrowRight");
        await sleep(1500);
        await page.keyboard.up(tap % 2 ? "ArrowLeft" : "ArrowRight");
    },
});
await page.screenshot({ path: "lab-end.png" }).catch(() => {});
console.log(`\nWarnings and errors: ${[...errors].map(([text, count]) => `${count}x ${text}`).join("\n  ")}`);
await browser.close();
await world.stop();
