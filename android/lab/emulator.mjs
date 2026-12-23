/** The same inside the app, on an emulator with root. node android/lab/emulator.mjs --apk <apk> --caches <caches> [--seconds 240] */
import fs from "node:fs";
import path from "node:path";
import { APP, Launcher, Page, adb, asApp, processOf, say, screenshot, shell, shellOr } from "../scripts/emulator.mjs";
import { option } from "../scripts/world.mjs";
import { Inspector } from "./inspector.mjs";
import { play, probe, sleep, watch } from "./watch.mjs";

const seconds = Number(option("seconds", 240));
const caches = option("caches", "world/caches");
adb("install", "-r", "-g", option("apk"));
const target = fs.readdirSync(caches).find((name) => name.startsWith("osrs-"));
asApp(`mkdir -p files/world/caches/${target}`);
adb("push", path.join(caches, target), "/data/local/tmp/game-data");
for (const file of fs.readdirSync(path.join(caches, target))) shell(`cat /data/local/tmp/game-data/${file} | run-as ${APP} sh -c 'cat > files/world/caches/${target}/${file}'`);
shell("settings put secure immersive_mode_confirmations confirmed; settings put global hide_error_dialogs 1; settings put system accelerometer_rotation 0; settings put system user_rotation 1");
try { adb("root"); await sleep(4000); adb("wait-for-device"); } catch (error) { say(`no root: ${error.message}`); }

const launcher = new Launcher();
await launcher.open();
say(JSON.stringify((await launcher.run("window.tsps.about()")).device));
await launcher.tap("[data-action=start]");
for (let tries = 0; (await launcher.world()).state !== "running"; tries++) { if (tries > 300) throw new Error("no world"); await sleep(1000); }
for (let tries = 0; ((await launcher.world()).metrics?.bots ?? 0) < 25 && tries < 60; tries++) await sleep(1000);
await launcher.tap("[data-action=play]");
await Page.open("http://127.0.0.1:43580/");

const listed = (await Page.list()).find((page) => page.url.startsWith("http://127.0.0.1:43580/"));
const page = await Inspector.open(listed.webSocketDebuggerUrl);
const run = (expression) => page.run(expression);
await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `${process.argv.includes("--draw") ? "" : "globalThis.__nodraw = true;"}${probe}` });
await page.send("Page.reload");
await sleep(3000);
await page.inTheGame();
say(`in the game; ${await run("JSON.stringify({ agent: navigator.userAgent, cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, canvas: document.querySelector('canvas').width + 'x' + document.querySelector('canvas').height, dpr: devicePixelRatio, heap: performance.memory.jsHeapSizeLimit })")}`);
await run(play);
const { width, height } = await run("({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio })");
const renderers = () => shellOr("ps -A -o PID,RSS,NAME").split("\n").filter((line) => /sandboxed_process/.test(line)).map((line) => line.trim().split(/\s+/)).sort((a, b) => b[1] - a[1]);
const bits = (pid) => (/64/.test(shellOr(`readlink /proc/${pid}/exe`)) ? "64-bit" : "32-bit");
say(`the page's process is ${bits(renderers()[0][0])}, the game's own ${bits(processOf(":game"))}; web view ${shellOr("dumpsys package com.google.android.webview | grep -E 'primaryCpuAbi|versionName|legacyNativeLibraryDir' | head -4").replace(/\s+/g, " ")}; limits ${shellOr(`cat /proc/${renderers()[0][0]}/limits | grep -E 'address|data|resident'`).replace(/\s+/g, " ")}`);
const taps = [[0.457, 0.869], [0.717, 0.323], [0.3, 0.6], [0.4, 0.8], [0.62, 0.72], [0.5, 0.35], [0.35, 0.45], [0.55, 0.75]];
let tap = 0;
try {
    await watch({
        seconds,
        threads: async () => page.threads(),
        memory: async () => {
            const [pid, rss] = renderers()[0] ?? [0, 0];
            const status = shellOr(`cat /proc/${pid}/status`);
            const field = (name) => Math.round(Number(status.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0) / 1024);
            return `renderer ${pid} ${Math.round(rss / 1024)} MB (own ${field("RssAnon")}, shared ${field("RssShmem")}, address space ${field("VmSize")}, maps ${shellOr(`wc -l < /proc/${pid}/maps`)}), app ${shellOr(`cat /proc/${processOf(":game")}/status | grep VmRSS`).replace(/\D+/g, "")} kB, free ${shellOr("grep MemAvailable /proc/meminfo").replace(/\D+/g, "")} kB`;
        },
        act: async () => {
            const [x, y] = taps[tap < 2 ? tap : 2 + ((tap - 2) % 6)];
            tap++;
            shell(`input tap ${Math.round(width * x)} ${Math.round(height * y)}`);
            await sleep(2000);
            shell(`input keyevent --longpress ${tap % 2 ? "KEYCODE_DPAD_LEFT" : "KEYCODE_DPAD_RIGHT"}`);
        },
    });
} finally {
    screenshot("lab-end");
    console.log(page.summary());
    console.log(shellOr("logcat -d -v time | grep -iE 'chromium|cr_|lowmemorykiller|lmkd|sandboxed_process|am_kill|OOM|out of memory' | tail -60"));
    console.log(shellOr(`dumpsys activity exit-info ${APP}`).slice(0, 5000));
}
process.exit(0);
