// node --test android/ui/test/*.test.mjs   (npm run ui:check does it)
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/** Compiles one module of the interface and loads it. */
async function load(file, globals = {}) {
    const { outputFiles } = await build({ entryPoints: [new URL(`../src/${file}`, import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent" });
    Object.assign(globalThis, globals);
    return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
}

const box = (left, top, width, height) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height });

test("a D-pad goes to the nearest control straight ahead", async () => {
    const { distance } = await load("kit/focus.ts");
    const from = box(100, 100, 50, 40);
    assert.equal(distance(from, box(100, 160, 50, 40), [0, -1]), null, "what is below is not above");
    assert.ok(distance(from, box(100, 160, 50, 40), [0, 1]) < distance(from, box(300, 150, 50, 40), [0, 1]), "straight down beats down and aside");
    assert.ok(distance(from, box(0, 160, 600, 40), [0, 1]) < distance(from, box(200, 155, 50, 40), [0, 1]), "a wide control below counts as straight ahead");
    assert.ok(distance(from, box(300, 100, 50, 40), [1, 0]) < distance(from, box(130, 150, 50, 40), [1, 0]), "right stays in the row");
    assert.ok(distance(from, box(300, 300, 50, 40), [1, 0]) !== null, "and leaves it when it must");
});

test("a place is named by the town it is in or near, or by its level of the Wilderness", async () => {
    const { placeOf } = await load("places.ts");
    assert.equal(placeOf({ x: 3164, y: 3490 }), "Grand Exchange");
    assert.equal(placeOf({ x: 3029, y: 3267 }), "Near Port Sarim");
    assert.equal(placeOf({ x: 1200, y: 3000 }), "Far from town");
    assert.equal(placeOf({ x: 3111, y: 9838 }), "Edgeville Dungeon");
    assert.equal(placeOf({ x: 3090, y: 3519 }), "Edgeville", "south of the ditch");
    assert.equal(placeOf({ x: 3090, y: 3524 }), "Wilderness, level 1");
    assert.equal(placeOf({ x: 3336, y: 3692 }), "Wilderness, level 22");
});

test("a day is said as people say it", async () => {
    const { day } = await load("format.ts");
    const now = new Date(2026, 11, 28, 0, 30);
    assert.equal(day(new Date(2026, 11, 28, 0, 5), now), "today");
    assert.equal(day(new Date(2026, 11, 27, 23, 55), now), "yesterday", "by the calendar, not by the hours");
    assert.match(day(new Date(2026, 11, 20, 12), now), /^on .*December.*$/);
    assert.match(day(new Date(2025, 11, 20, 12), now), /2025/);
});

test("a report says what ran, where, and how it went", async () => {
    const { report } = await load("report.ts");
    const tick = { count: 100, avg: 37.3, p50: 35, p95: 65, max: 199, late: 0 };
    const text = report({
        ready: true, lines: ["[Server] up"],
        app: { version: "0.1.9", engine: { id: "abc", commit: "0123456789abcdef", cacheTarget: "osrs-243_2026-12-09", bytes: 1 }, hasGameData: true, device: { model: "AYN Thor", android: "13", chip: "QCS8550", memoryMb: 11400, cores: 8 }, webView: "109.0.5414.123", webViewBits: 32 },
        settings: { character: "Wayfarer", ownerPowers: true, tutorial: false, townsfolk: 25, hunters: 50, pkers: 0, xpRate: 1, heapMb: 1536, graphics: "medium", webgpu: false, controls: { buttons: { a: "space", y: "music" }, cursorSpeed: 1, cameraSpeed: 1, invertCamera: false } },
        world: { state: "running", ready: { bootMs: 14200 }, game: { state: 30, fps: 30, controllers: ["Odin (2020:0111), axes X Y Z RZ; right stick on Z and RZ"] }, trial: { state: "done", steps: [25], index: 0, target: 25, phase: "measuring", progress: 1, rows: [{ target: 25, bots: 25, players: 1, seconds: 60, tick, cpu: 0.2, memory: { rss: 1, heapUsed: 1, heapTotal: 1, peakRss: 1490 * 1048576 }, failing: 0, errors: [], verdict: "comfortable", device: { freeMb: 4100, lowMemory: false, thermal: 1, batteryPercent: 70, batteryCelsius: 33.4, charging: false, gameFps: 30 } }] } },
    });
    assert.match(text, /AYN Thor, Android 13, QCS8550.*WebView 109\.0\.5414\.123 \(32-bit\), set to WebGL, medium graphics\n/);
    assert.match(text, /1536 MB for the world, 25 townsfolk, 50 hunters, 0 PKers, .*started in 14\.2 s/);
    assert.match(text, /\b25\s+37\.3\s+65\s+199\s+0%\s+0\.2\s+1490\s+4100\s+30\s+1\s+33\.4/);
    assert.match(text, /World log\n\[Server\] up/);
    assert.match(text, /Controller Odin \(2020:0111\), axes X Y Z RZ/);
    assert.match(text, /Changed buttons: y music\n/, "and only those");
    assert.doesNotMatch(text, /Wayfarer|password/i, "nothing personal in it");
});
