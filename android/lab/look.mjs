/** Looks at damage, death and the world map with the real client. node android/lab/look.mjs --engine <e> --data <d> --shots <s> */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import puppeteer from "puppeteer-core";
import { option, startWorld } from "../scripts/world.mjs";

const engine = path.resolve(option("engine"));
const data = path.resolve(option("data"));
const shots = path.resolve(option("shots"));
const TOKEN = "a-token-for-this-test-alone-0123456789";
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const from = Date.now();
const say = (text) => console.log(`[${((Date.now() - from) / 1000).toFixed(1).padStart(6)} s] ${text}`);
const pad = fs.readFileSync(new URL("../app/src/main/assets/pad.js", import.meta.url), "utf8");
const LOOK = `(() => {
    const client = window.osrsClient;
    const { widgetManager, playerEcs, controlledPlayerServerId } = client;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    const groups = [...widgetManager.interfaceParents.values()].map((parent) => parent?.group).filter(Boolean);
    const orbs = groups.map((group) => [group, [...widgetManager.getGroup(group)?.widgetsByUid.values() ?? []]]).find(([, widgets]) => widgets.some(({ actions }) => actions?.some((action) => /world map/i.test(action ?? ""))));
    return {
        health: client.skillsMap.get(3)?.currentLevel + "/" + client.skillsMap.get(3)?.baseLevel,
        orbs: orbs ? orbs[0] + ": " + orbs[1].filter(({ text }) => /^\\d+$/.test(text ?? "")).map(({ uid, text }) => (uid & 65535) + "=" + text).join(" ") : "none",
        at: me === undefined ? "?" : [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(), state: client.gameState, groups: groups.sort((a, b) => a - b).join(),
    };
})()`;
const ACTIONS = `[...window.osrsClient.widgetManager.interfaceParents.values()].flatMap((parent) => [...window.osrsClient.widgetManager.getGroup(parent?.group)?.widgetsByUid.values() ?? []]).filter(({ actions }) => actions?.some((action) => /map|clos|float/i.test(action ?? ""))).map(({ uid, actions, hidden }) => (uid >>> 16) + ":" + (uid & 65535) + (window.osrsClient.widgetManager.isEffectivelyHidden(uid) ? " hidden" : "") + " [" + actions.map((action) => action ?? "").join("|") + "]").join("  ")`;

async function visit(run, config, play) {
    const lines = [];
    const world = startWorld({ engine, data, log: (line) => { lines.push(line); if (/client|Oh dear|error/i.test(line)) console.log(`    world: ${line.slice(0, 200)}`); }, config: { owner: "Wayfarer", population: 0, tutorial: false, panelToken: TOKEN, ...config } });
    const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
    say(`${run}: the world is ready`);
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
    const page = await browser.newPage();
    await page.setUserAgent("Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/146.0.0.0 Mobile Safari/537.36");
    await page.setViewport({ width: 731, height: 411, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, isLandscape: true });
    page.on("console", (message) => { if (["warn", "error"].includes(message.type())) console.log(`    client: ${message.text().slice(0, 200)}`); });
    await page.evaluateOnNewDocument(`globalThis.tspsPad = { postMessage() {} };${pad}`);
    await page.goto(`http://127.0.0.1:${ready.clientPort}/?username=Wayfarer&password=correct-horse-9`, { waitUntil: "domcontentloaded" });
    for (let tries = 0; !(await page.evaluate(() => (window.osrsClient?.gameState ?? 0) >= 30).catch(() => false)); tries++) { if (tries > 240) throw new Error("no login"); await sleep(1000); }
    say("in the world");
    let shot = 0;
    const panel = (route, body) => fetch(`http://127.0.0.1:${ready.panelPort}${route}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((answer) => answer.json());
    try {
        await play({ page, panel, look: () => page.evaluate(LOOK), shoot: (name) => page.screenshot({ path: path.join(shots, `${run}-${++shot}-${name}.jpg`), type: "jpeg", quality: 70 }) });
    } finally {
        await page.screenshot({ path: path.join(shots, `${run}-last.jpg`), type: "jpeg", quality: 70 }).catch(() => {});
        await browser.close();
        await world.stop().catch((error) => say(error.message));
    }
    const saves = new DatabaseSync(path.join(data, "saves", "players.sqlite"), { readOnly: true });
    const save = JSON.parse(saves.prepare("SELECT save_json AS json FROM player_saves WHERE username = 'wayfarer' COLLATE NOCASE").get().json);
    say(`${run}: saved with rights ${JSON.stringify(save.rights)} rank ${save.rankId}`);
    saves.close();
}

await visit("powers", { ownerPowers: true }, async ({ page, panel, look, shoot }) => {
    await sleep(6000);
    await page.touchscreen.tap(731 * 0.457, 411 * 0.869);
    await sleep(3000);
    await page.touchscreen.tap(731 * 0.717, 411 * 0.323);
    await sleep(3000);
    say(JSON.stringify(await look()));
    say(`before the map: ${await page.evaluate(ACTIONS)}`);
    await page.evaluate("tspsGame.worldMap()");
    await sleep(6000);
    say(`with the map: ${JSON.stringify(await look())} ${await page.evaluate(ACTIONS)}`);
    await shoot("map");
    await page.evaluate("tspsGame.worldMap()");
    await sleep(4000);
    say(`after a second press: ${JSON.stringify(await look())}`);
    await shoot("map-again");
    if ((await look()).groups.split(",").includes("595")) { await page.keyboard.press("Escape"); await sleep(3000); say(`after Esc: ${JSON.stringify(await look())}`); }

    say(JSON.stringify(await panel("/api/players/action?name=Wayfarer", { action: "teleport", x: 3298, y: 3304, z: 0 })));
    // Every hit the client shows on the character, beside what its health is.
    await page.evaluate(() => {
        const { renderer, controlledPlayerServerId } = window.osrsClient;
        const draw = renderer.registerHitsplat.bind(renderer);
        window.hits = [];
        renderer.registerHitsplat = (event) => { if (event.targetType === "player" && event.targetId === window.osrsClient.controlledPlayerServerId) window.hits.push(event.damage); return draw(event); };
        return controlledPlayerServerId;
    });
    let [last, hurt, dead, attacked] = ["", false, 0, false];
    let shown = false;
    const began = Date.now();
    for (const until = Date.now() + 150_000; Date.now() < until;) {
        const now = await look();
        const hits = await page.evaluate("window.hits.join()");
        const text = `${now.health} at ${now.at}, orbs ${now.orbs}, hits shown: ${hits || "none"}`;
        if (hits && !shown) { shown = true; await shoot("hit"); }
        if (text !== last) say(last = text);
        const health = Number(now.health.split("/")[0]);
        if (!attacked && !hurt && !shown && Date.now() - began > 45_000) {
            attacked = true;
            say(`attacking: ${await page.evaluate(() => {
                const { npcEcs, playerEcs, controlledPlayerServerId } = window.osrsClient;
                const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
                const [x, y] = [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7];
                const all = [];
                npcEcs.forEachActive((id) => { const map = npcEcs.getMapId(id); all.push({ server: npcEcs.getServerId(id), type: npcEcs.getNpcTypeId(id), x: (map >> 8) * 64 + (npcEcs.getX(id) >> 7), y: (map & 255) * 64 + (npcEcs.getY(id) >> 7) }); });
                const near = all.filter((npc) => npc.type === 3024).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
                if (near) window.osrsClient.interactNpc({ npcServerId: near.server, option: "Attack" });
                return JSON.stringify({ me: [x, y], near, count: all.length });
            })}`);
            await sleep(6000);
            await shoot("fighting");
        }
        if (health < 10 && !hurt) { hurt = true; await shoot("hurt"); }
        if (health === 0 && !dead) {
            dead = Date.now();
            for (const [name, wait] of [["dead", 300], ["dead-2s", 1700], ["dead-5s", 3000], ["dead-10s", 5000], ["dead-20s", 10_000]]) { await sleep(wait); await shoot(name); say(`${name}: ${JSON.stringify(await look())}`); }
            break;
        }
        await sleep(300);
    }
    if (!hurt) await shoot("never-hurt");
    say(`${hurt ? "was hurt" : "was never hurt"}, ${dead ? "died" : "lives"}; the panel says ${JSON.stringify((await panel("/api/players?name=Wayfarer"))).slice(0, 600)}`);
    if (dead) {
        // Through whatever comes now, as a player with the A button would.
        for (let presses = 0; presses < 12; presses++) { await page.keyboard.press("Space"); await sleep(1500); }
        await shoot("after-talking");
        say(JSON.stringify(await look()));
    }
});
await visit("plain", { ownerPowers: false }, async ({ page, panel, look, shoot }) => {
    await sleep(6000);
    await shoot("start");
    say(`${JSON.stringify(await look())}; the panel says ${JSON.stringify((await panel("/api/players?name=Wayfarer"))).slice(0, 600)}`);
});
