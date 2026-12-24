/** Goes and looks at the fighting bots with the real client. node android/lab/look.mjs --engine <e> --data <d> --shots <s> */
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { option, startWorld } from "../scripts/world.mjs";

const shots = path.resolve(option("shots"));
const TOKEN = "a-token-for-this-test-alone-0123456789";
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const from = Date.now();
const say = (text) => console.log(`[${((Date.now() - from) / 1000).toFixed(1).padStart(6)} s] ${text}`);
const world = startWorld({
    engine: path.resolve(option("engine")), data: path.resolve(option("data")), config: { owner: "Wayfarer", townsfolk: 25, hunters: 25, pkers: 25, tutorial: false, panelToken: TOKEN },
    log: (line) => { if (/Oh dear|\berror\b|failed/i.test(line)) say(`  world: ${line.slice(0, 220)}`); },
});
const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
const panel = (route, body) => fetch(`http://127.0.0.1:${ready.panelPort}${route}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((answer) => answer.json());
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setUserAgent("Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/146.0.0.0 Mobile Safari/537.36");
await page.setViewport({ width: 853, height: 480, deviceScaleFactor: Number(option("scale", "1.5")), isMobile: true, hasTouch: true, isLandscape: true });
await page.goto(`http://127.0.0.1:${ready.clientPort}/?username=Wayfarer&password=correct-horse-9`, { waitUntil: "domcontentloaded" });
for (let tries = 0; !(await page.evaluate(() => (window.osrsClient?.gameState ?? 0) >= 30).catch(() => false)); tries++) { if (tries > 240) throw new Error("no login"); await sleep(1000); }
say("in the world");
await sleep(15_000);
await page.touchscreen.tap(853 * 0.457, 480 * 0.869);
await sleep(4000);
await page.touchscreen.tap(853 * 0.717, 480 * 0.323);
await sleep(3000);
let shot = 0;
const only = option("only", null)?.split(",");
const shoot = (name) => page.screenshot({ path: path.join(shots, `${String(++shot).padStart(2, "0")}-${name}.jpg`), type: "jpeg", quality: 72 });
const CHARACTER = `(() => { const { skillsMap, playerEcs, controlledPlayerServerId } = window.osrsClient; const me = playerEcs.getIndexForServerId(controlledPlayerServerId); return [skillsMap.get(3)?.currentLevel, playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(); })()`;
try {
    for (const [name, x, y, wait] of [["cows", 3253, 3272, 12], ["goblins", 3250, 3234, 10], ["al-kharid", 3292, 3171, 10], ["barbarians", 3079, 3421, 10], ["dark-wizards", 3227, 3374, 10], ["guards", 2963, 3383, 10], ["hill-giants", 3111, 9838, 12],
        ["edgeville", 3090, 3524, 20], ["varrock-ditch", 3245, 3526, 20], ["skeletons", 3100, 3562, 12], ["graveyard", 3168, 3674, 15], ["unicorns", 3218, 3674, 12], ["dragons", 3336, 3694, 15]].filter(([name]) => !only || only.includes(name))) {
        const answer = await panel("/api/players/action?name=Wayfarer", { action: "teleport", x, y, z: 0 });
        await sleep(9000);
        await shoot(name);
        await sleep(wait * 1000);
        await shoot(`${name}-later`);
        const health = await page.evaluate(CHARACTER);
        const at = world.events.length;
        world.send({ cmd: "bots" });
        const { bots } = await world.waitFor((event) => event.type === "bots", 20_000, at);
        say(`${name}: ${JSON.stringify(answer).slice(0, 80)} me ${health}; near: ${bots.filter((bot) => Math.max(Math.abs(bot.at.x - x), Math.abs(bot.at.y - y)) < 16).map((bot) => `${bot.username}${bot.foe ? ` > ${bot.foe.name}` : ""}`).join(", ")}`);
    }
    // Where beginners lurk: does one attack a new character?
    if (!only || only.includes("beginners")) {
    await panel("/api/players/action?name=Wayfarer", { action: "teleport", x: 3238, y: 3550, z: 0 });
    let was = "";
    for (const until = Date.now() + 150_000; Date.now() < until;) {
        const now = await page.evaluate(CHARACTER);
        if (now !== was) { say(`waiting for a beginner: ${now}`); if (Number(now.split(",")[0]) < 10 && !was.startsWith("hurt")) await shoot("attacked"); was = now; }
        if (now.startsWith("0,")) { await sleep(1500); await shoot("dead"); break; }
        await sleep(1500);
    }
    const at = world.events.length;
    world.send({ cmd: "bots" });
    const { bots } = await world.waitFor((event) => event.type === "bots", 20_000, at);
    say(`${bots.length} bots; on me: ${bots.filter((bot) => bot.foe?.name === "Wayfarer").map((bot) => `${bot.username} (${bot.script})`).join(", ") || "nobody"}`);
    }
} finally {
    await shoot("last");
    await browser.close();
    await world.stop().catch((error) => say(error.message));
}
