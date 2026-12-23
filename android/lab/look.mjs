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
const pad = fs.readFileSync(new URL("../app/src/main/assets/pad.js", import.meta.url), "utf8").replace("/world map/i.test", "/world map|floating panel/i.test"); // as it will be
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

const TILE = `(() => { const { playerEcs, controlledPlayerServerId } = window.osrsClient; const me = playerEcs.getIndexForServerId(controlledPlayerServerId); return [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(); })()`;
const HEALTH = "window.osrsClient.skillsMap.get(3).currentLevel";
const MAP = "[...window.osrsClient.widgetManager.interfaceParents.values()].some((parent) => parent?.group === 595)";
const PACK = "JSON.stringify([window.osrsClient.inventory, window.osrsClient.equipment].map((box) => box?.getSlots?.().filter((slot) => slot.itemId > 0).map((slot) => slot.itemId + (slot.quantity > 1 ? 'x' + slot.quantity : '')).join()))";
/** The texts on screen of these interfaces, with where they are in the page. */
const texts = (page, groups) => page.evaluate((groups) => {
    const { widgetManager } = window.osrsClient;
    const canvas = document.querySelector("canvas");
    const box = canvas.getBoundingClientRect();
    const found = [];
    const visit = (widget) => {
        if (!widget) return;
        if (widget.text && !widgetManager.isEffectivelyHidden(widget.uid)) found.push({ text: widget.text, x: box.x + ((widget._absX ?? 0) + (widget._absWidth ?? 0) / 2) * box.width / canvas.width, y: box.y + ((widget._absY ?? 0) + (widget._absHeight ?? 0) / 2) * box.height / canvas.height, where: (widget.uid >>> 16) + ":" + (widget.uid & 65535) });
        for (const child of widget.children ?? []) visit(child);
    };
    for (const group of groups) for (const widget of widgetManager.getGroup(group)?.widgetsByUid.values() ?? []) visit(widget);
    return found;
}, groups);
const TALK = [231, 217, 219, 193, 229, 11];
const open = (page) => page.evaluate(`[...window.osrsClient.widgetManager.interfaceParents.values()].map((parent) => parent?.group).filter((group) => ${JSON.stringify(TALK)}.includes(group))`);

/** Right clicks over the page until the client's menu has `pattern`; where that is and what the menu says. */
async function under(page, pattern, turns = 1, [left, top, right, bottom, step] = [60, 70, 560, 390, 26]) {
    const seen = new Set();
    for (let turn = 0; turn < turns; turn++) {
        for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) {
            await page.mouse.click(x, y, { button: "right", delay: 60 });
            await sleep(180);
            const offers = await page.evaluate(() => {
                const client = window.osrsClient;
                const entries = (client.menuPinnedEntries ?? client.menuEntries ?? []).map(({ option, targetName }) => `${option} ${targetName ?? ""}`.replace(/<[^>]*>/g, "").trim());
                client.menuOpen = false;
                client.menuPinnedEntries = undefined;
                client.menuEntries = [];
                return entries;
            });
            for (const offer of offers) seen.add(offer);
            if (offers.some((offer) => pattern.test(offer))) { say(`found at ${x},${y}: ${offers.join(", ")}`); return { x, y, offers }; }
        }
        if (turn + 1 < turns) { await page.keyboard.down("ArrowLeft"); await sleep(1500); await page.keyboard.up("ArrowLeft"); }
    }
    say(`nothing offers ${pattern}: ${[...seen].join(", ")}`);
    return null;
}
async function command(page, text) {
    await page.keyboard.type(text, { delay: 80 });
    await page.keyboard.press("Enter");
    await sleep(2500);
    say(`${text}: the chat says ${JSON.stringify((await texts(page, [162])).map(({ text }) => text).filter((text) => /damage|command|mortal|die|death|Coords/i.test(text)).slice(-3))}`);
}
async function fight(page, panel, shoot, { ms, tile = [3298, 3304] }) {
    const { hits: before } = await page.evaluate(() => { const { renderer } = window.osrsClient; if (!window.hits) { window.hits = []; const draw = renderer.registerHitsplat.bind(renderer); renderer.registerHitsplat = (event) => { if (event.targetType === "player" && event.targetId === window.osrsClient.controlledPlayerServerId) window.hits.push(event.damage); return draw(event); }; } return { hits: window.hits.length }; });
    if (await page.evaluate(TILE) !== tile.join()) say(JSON.stringify(await panel("/api/players/action?name=Wayfarer", { action: "teleport", x: tile[0], y: tile[1], z: 0 })));
    const health = [await page.evaluate(HEALTH)];
    for (const until = Date.now() + ms; Date.now() < until && health.at(-1) > 0; await sleep(300)) { const now = await page.evaluate(HEALTH); if (now !== health.at(-1)) health.push(now); }
    say(`hits shown ${(await page.evaluate("window.hits")).slice(before).join() || "none"}; health ${health.join(" ")}`);
    return health;
}

const what = option("look", "all");
await visit("powers", { ownerPowers: true }, async ({ page, panel, look, shoot }) => {
    await sleep(6000);
    await page.touchscreen.tap(731 * 0.457, 411 * 0.869);
    await sleep(3000);
    await page.touchscreen.tap(731 * 0.717, 411 * 0.323);
    await sleep(3000);
    for (const wanted of [true, false, true]) {
        await page.evaluate("tspsGame.worldMap()");
        await sleep(5000);
        say(`the map is ${await page.evaluate(MAP) ? "open" : "closed"}, wanted ${wanted ? "open" : "closed"}`);
    }
    await shoot("map");
    const before = await page.evaluate(TILE);
    await page.mouse.move(420, 170);
    await sleep(300);
    await page.mouse.down();
    await sleep(80);
    await page.mouse.up();
    await sleep(4000);
    say(`a click on the map: from ${before} to ${await page.evaluate(TILE)}, the map is ${await page.evaluate(MAP) ? "open" : "closed"}`);
    await shoot("map-clicked");
    if (await page.evaluate(MAP)) { await page.evaluate("tspsGame.worldMap()"); await sleep(2000); }

    say(`carries ${await page.evaluate(PACK)}`);
    const health = await fight(page, panel, shoot, { ms: 240_000 });
    if (health.at(-1) > 0) throw new Error("he lives");
    await sleep(2000);
    await shoot("dead");
    await sleep(8000);
    say(`carries ${await page.evaluate(PACK)}, at ${await page.evaluate(TILE)}`);

    // Every topic, as a player does: continue, or click the first answer that is not struck through.
    for (let steps = 0, quiet = 0; steps < 80 && quiet < 4; steps++) {
        const groups = await open(page);
        const said = (await texts(page, groups)).filter(({ text }) => !/Click here|Please wait/.test(text));
        if (!groups.length) { quiet++; await sleep(1200); continue; }
        quiet = 0;
        if (!groups.includes(219)) {
            if (steps < 0) say(`  ${groups} ${said.map(({ text }) => text).join(" | ").slice(0, 150)}`);
            await page.keyboard.press("Space");
            await sleep(1300);
            continue;
        }
        const next = said.find(({ text }) => !/<str>|Select an option/.test(text));
        if (steps < 0) say(`  choices: ${said.map(({ text, x, y, where }) => `${text} (${where} at ${Math.round(x)},${Math.round(y)})`).join(" | ")}`);
        await page.mouse.move(next.x, next.y);
        await sleep(250);
        await page.mouse.down();
        await sleep(80);
        await page.mouse.up();
        await sleep(1500);
        if (JSON.stringify(await open(page)) === JSON.stringify(groups) && (await texts(page, groups)).some(({ text }) => text === next.text)) { say(`  the click did nothing; key ${said.indexOf(next)}`); await page.keyboard.press(String(said.indexOf(next))); await sleep(1500); }
    }
    await shoot("told");
    await page.evaluate("tspsGame.panel(4)"); // puts the panel that Death opened away
    await sleep(1000);
    let portal = await under(page, /portal/i, 4);
    if (!portal) throw new Error("no portal");
    await shoot("portal");
    await page.mouse.click(portal.x, portal.y, { delay: 80 }); // closes the menu
    await sleep(800);
    await page.mouse.click(portal.x, portal.y, { delay: 80 }); // the portal's first option
    for (let tries = 0; tries < 30 && !/^3[012]\d\d,3[12]\d\d$/.test(await page.evaluate(TILE)); tries++) await sleep(1000);
    await sleep(4000);
    say(`through the portal to ${await page.evaluate(TILE)}`);
    await shoot("back");

    await command(page, "::mortal"); // or the scorpions have him again meanwhile
    say(JSON.stringify(await panel("/api/players/action?name=Wayfarer", { action: "teleport", x: 3299, y: 3306, z: 0 })));
    await sleep(5000);
    await shoot("grave");
    const grave = await under(page, /^(Loot|Check) /, 3, [170, 120, 500, 330, 14]);
    if (!grave) throw new Error("no grave");
    await page.mouse.click(grave.x, grave.y, { button: "right", delay: 80 });
    await sleep(1200);
    await shoot("grave-menu");
    await page.mouse.click(grave.x, grave.y, { delay: 80 }); // closes the menu
    await sleep(800);
    await page.mouse.click(grave.x, grave.y, { delay: 80 }); // the grave's first option
    await sleep(6000);
    await shoot("grave-pressed");
    const groups = await page.evaluate("[...window.osrsClient.widgetManager.interfaceParents.values()].map((parent) => parent?.group).filter((group) => group > 0)");
    const words = await texts(page, groups);
    say(`groups ${groups.join()}: ${words.filter(({ text }) => /take|grave|fee|free|item|collect/i.test(text)).map(({ text, where, x, y }) => `${text.slice(0, 60)} (${where} at ${Math.round(x)},${Math.round(y)})`).join(" | ")}`);
    const take = words.find(({ text }) => /take all|take-all|take everything|take/i.test(text));
    if (take) { await page.mouse.click(take.x, take.y, { delay: 80 }); await sleep(4000); await shoot("grave-taken"); }
    say(`carries ${await page.evaluate(PACK)}, at ${await page.evaluate(TILE)}; ${JSON.stringify(await look())}`);
});
await visit("plain", { ownerPowers: false }, async ({ page, panel, look, shoot }) => {
    await sleep(6000);
    await shoot("start");
    await page.evaluate("tspsGame.worldMap()");
    await sleep(5000);
    const before = await page.evaluate(TILE);
    await page.mouse.click(420, 170, { delay: 80 });
    await sleep(4000);
    say(`a click on the map: from ${before} to ${await page.evaluate(TILE)}, the map is ${await page.evaluate(MAP) ? "open" : "closed"}`);
    await page.evaluate("tspsGame.worldMap()");
    await sleep(2000);
    await command(page, "::mortal");
    await shoot("refused");
    say(`${JSON.stringify(await look())}; the panel says ${JSON.stringify((await panel("/api/players?name=Wayfarer"))).slice(0, 200)}`);
});
