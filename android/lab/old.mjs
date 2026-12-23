/**
 * The real client in the Chromium that Debian built in January 2023 (109, as on the Thor), for 32-bit or 64-bit PCs, in a
 * container. node android/lab/old.mjs --image <image> --engine <e> --data <d> [--seconds 300] [--draw] [--tight]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { option, startWorld } from "../scripts/world.mjs";
import { Inspector } from "./inspector.mjs";
import { play, probe, sleep, watch } from "./watch.mjs";

const seconds = Number(option("seconds", 300));
const image = option("image");
const PORT = 9333;
const run = (...command) => execFileSync(command[0], command.slice(1), { encoding: "utf8", maxBuffer: 1 << 28 });
const world = startWorld({ engine: path.resolve(option("engine")), data: path.resolve(option("data")), config: { owner: "Wayfarer", population: Number(option("population", 25)), tutorial: false } });
const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
/** The first way of drawing in which this build has WebGL 2: Debian leaves out the browser's own drawing by processor. */
async function open() {
    const ways = ["--use-gl=angle --use-angle=gl", "--use-gl=egl", "--use-gl=angle --use-angle=gl-egl", "--use-gl=angle --use-angle=vulkan --enable-features=Vulkan", "--use-gl=desktop", "--use-gl=angle --use-angle=gles-egl"];
    for (const way of ways) {
        run("docker", "run", "-d", "--name", "browser", "--network", "host", "--shm-size", "2g", image, "sh", "-c",
            `Xvfb :99 -screen 0 1280x800x24 -nolisten tcp & sleep 2; DISPLAY=:99 exec chromium --no-sandbox --no-first-run --disable-gpu-sandbox ${way} --ignore-gpu-blocklist --disable-gpu-driver-bug-workarounds --autoplay-policy=no-user-gesture-required --enable-logging=stderr --remote-debugging-port=${PORT} '--remote-allow-origins=*' about:blank`);
        let version = null;
        for (let tries = 0; !version; tries++) {
            version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((answer) => answer.json()).catch(() => null);
            if (!version && tries > 60) throw new Error(`no browser: ${run("sh", "-c", "docker logs browser 2>&1 | tail -40")}`);
            await sleep(1000);
        }
        const listed = (await fetch(`http://127.0.0.1:${PORT}/json/list`).then((answer) => answer.json())).find((page) => page.type === "page");
        const page = await Inspector.open(listed.webSocketDebuggerUrl);
        const gl = await page.run("(() => { const gl = document.createElement('canvas').getContext('webgl2'); return gl && gl.getParameter(gl.VERSION) + ' ' + gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER); })()");
        console.log(`${version.Browser}, ${way}: ${gl ?? "no WebGL 2"}`);
        if (gl) return page;
        console.log(run("sh", "-c", "docker logs browser 2>&1 | grep -iE 'gl|vulkan|gpu|angle' | tail -8"));
        page.onCrash = () => {};
        page.socket.close();
        run("docker", "rm", "-f", "browser");
    }
    throw new Error("no WebGL 2");
}
const page = await open();

/** The page's process, and what fills its address space. */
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
const mb = (bytes) => Math.round(bytes / 1048576);
let lastMap = "";
const spaces = (pid) => {
    const text = lastMap = run("sudo", "cat", `/proc/${pid}/maps`);
    const sums = {};
    let [end, gap, largest] = [0, 0, 0];
    const big = [];
    for (const line of text.trim().split("\n")) {
        const [range, rights, , , , ...name] = line.split(/\s+/);
        const [from, to] = range.split("-").map((each) => parseInt(each, 16));
        if (to > 2 ** 32) continue;
        const kind = rights.startsWith("---") ? "reserved" : name[0]?.startsWith("/dev/shm") || rights[3] === "s" ? "shared" : name[0]?.startsWith("/") ? "files" : rights.includes("x") ? "code" : "own";
        sums[kind] = (sums[kind] ?? 0) + to - from;
        if (from - end > largest) largest = from - end;
        gap += from - end;
        end = to;
        if (to - from >= 100 * 1048576) big.push(`${mb(to - from)} ${rights}`);
    }
    return `${Object.entries(sums).map(([kind, bytes]) => `${kind} ${mb(bytes)}`).join(", ")}; free ${mb(gap)}, at most ${mb(largest)} in one piece${big.length ? `; big ones: ${big.join(", ")}` : ""}`;
};
const lastWords = () => {
    console.log(run("sh", "-c", "docker logs browser 2>&1 | grep -vE 'dbus|DevTools listening|CONSOLE' | tail -40"));
    const own = renderer();
    if (own) console.log(`page's process: ${spaces(own.pid)}`);
};
page.onCrash = lastWords;

const outside = `Object.defineProperty(globalThis, "crossOriginIsolated", { get: () => false });`; // as in a web view
await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `${outside}${process.argv.includes("--draw") ? "" : "globalThis.__nodraw = true;"}${probe}` });
await page.send("Network.enable");
await page.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.123 Mobile Safari/537.36", platform: "Linux armv8l" });
await page.send("Emulation.setDeviceMetricsOverride", { width: 731, height: 411, deviceScaleFactor: 2.625, mobile: true });
await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await page.send("Page.navigate", { url: `http://127.0.0.1:${ready.clientPort}/?username=Wayfarer&password=correct-horse-9` });
const from = Date.now();
try {
    await page.inTheGame();
    console.log(`in the game after ${Math.round((Date.now() - from) / 1000)} s; ${await page.run("JSON.stringify({ agent: navigator.userAgent, cores: navigator.hardwareConcurrency, isolated: crossOriginIsolated, canvas: document.querySelector('canvas').width + 'x' + document.querySelector('canvas').height, heap: performance.memory.jsHeapSizeLimit })")}`);
    const own = renderer();
    console.log(`the page's process: ${run("sudo", "readlink", `/proc/${own.pid}/exe`).trim()}, ${run("sudo", "head", "-c", "5", `/proc/${own.pid}/exe`).charCodeAt(4) === 1 ? "32-bit" : "64-bit"}`);
    await page.run(play);
    const taps = [[0.457, 0.869], [0.717, 0.323], [0.3, 0.6], [0.4, 0.8], [0.62, 0.72], [0.5, 0.35], [0.35, 0.45], [0.55, 0.75]];
    let tap = 0;
    const key = (type, name, code) => page.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
    await watch({
        seconds,
        threads: async () => page.threads(),
        memory: async () => { const { pid, rss } = renderer(); return `${mb(rss * 1024)} MB in use | ${spaces(pid)}`; },
        act: async () => {
            const [x, y] = taps[tap < 2 ? tap : 2 + ((tap - 2) % 6)];
            tap++;
            const at = { x: Math.round(731 * x), y: Math.round(411 * y) };
            await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
            await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            await sleep(2000);
            const [name, code] = tap % 2 ? ["ArrowLeft", 37] : ["ArrowRight", 39];
            await key("rawKeyDown", name, code);
            await sleep(1500);
            await key("keyUp", name, code);
        },
    });
    const { data } = await page.send("Page.captureScreenshot", { format: "png" }).catch(() => ({}));
    if (data) fs.writeFileSync("lab-end.png", Buffer.from(data, "base64"));
} catch (error) {
    console.log(`ENDED after ${Math.round((Date.now() - from) / 1000)} s: ${error.message}`);
} finally {
    console.log(page.summary());
    fs.writeFileSync("lab-maps.txt", lastMap);
    lastWords();
    run("docker", "rm", "-f", "browser");
    await world.stop().catch(() => {});
}
process.exit(0);
