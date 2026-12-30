#!/usr/bin/env node
/**
 * Plays the packaged world with its real web client, in Chrome dressed as the app's WebView: loads the client from
 * the world's own file server, signs a new character in through the URL as the app does, and checks it is in the
 * world and saved, with no other host within reach: the game must work without internet. Then the character is renamed as
 * the launcher does it, played on a second screen, hurt by a monster and killed by a PKer in the Wilderness, sees the world
 * drawn with WebGPU, and comes back to a backup of that world, without Owner powers and with better graphics. Takes screenshots
 * on the way.
 *
 *   node android/scripts/client-test.mjs --engine android/build/payload --data <folder> --shots <folder>
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import puppeteer from "puppeteer-core";
import { playOnSecondScreen } from "./second-screen.mjs";
import { closeWelcome } from "./welcome.mjs";
import { option, startWorld } from "./world.mjs";

const engine = path.resolve(option("engine", "android/build/payload"));
const data = path.resolve(option("data", "android/build/world"));
const shots = path.resolve(option("shots", "android/build/shots"));
const { KIT } = createRequire(import.meta.url)("../runtime/plugin/AndroidStarterKit.plugin.js");
/**
 * The app's own part in the page (Camera.kt, SecondScreen.kt), with no stick to pass on. What it would do for a second screen
 * is asked of `secondScreenSays`. The browser loads a new window once more to make a small touch screen of it, so it gets
 * the time for that before anything is put in there.
 */
const IN_PAGE = `globalThis.tspsPad = { postMessage() {} };
globalThis.tspsSecond = { postMessage: (message) => secondScreenSays(message) };
{
    let made;
    Object.defineProperty(globalThis, "openSecondScreen", { set: (open) => { made = open; }, get: () => made && (async (...given) => { await new Promise((later) => setTimeout(later, 2000)); return made(...given); }) });
}
${fs.readFileSync(new URL("../app/src/main/assets/pad.js", import.meta.url), "utf8")}`;
const NAME = "Wayfarer";
const NEW_NAME = "Sir Pixel";
const LOGGED_IN = 30;
const [WIDTH, HEIGHT] = [853, 480];
/** Where scorpions walk that attack a new character on sight, in the mine of Al Kharid. */
const SCORPIONS = "3298 3304";
/** A quiet spot of the Wilderness north of Varrock, where nothing attacks but PKers. */
const PKERS = "3216 3562";
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the client shows of the character. `orb` is the number by the red heart, as text. */
const CHARACTER = `(() => {
    const { skillsMap, inventory, widgetManager, playerEcs, controlledPlayerServerId } = window.osrsClient;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    return {
        name: playerEcs.getName(me), health: skillsMap.get(3)?.currentLevel, orb: widgetManager.getGroup(897)?.widgetsByUid.get((897 << 16) | 6)?.text,
        tile: [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(" "), pack: inventory.getSlots().filter((slot) => slot.itemId > 0).map((slot) => slot.quantity),
    };
})()`;

/** Has the client note every hit it draws on the character. */
const NOTE_HITS = `(() => {
    const { renderer } = window.osrsClient;
    const draw = renderer.registerHitsplat.bind(renderer);
    window.hits = [];
    renderer.registerHitsplat = (hit) => {
        if (hit.targetType === "player" && hit.targetId === window.osrsClient.controlledPlayerServerId) window.hits.push(hit.damage);
        return draw(hit);
    };
})()`;

/**
 * A browser without a graphics card cannot put what WebGPU draws on the screen, and some lose WebGPU altogether when they try. So
 * here the client draws into a texture of its own instead of its canvas, which DRAWN reads.
 */
const OFF_SCREEN = `(() => {
    const canvas = globalThis.GPUCanvasContext?.prototype;
    if (!canvas) return;
    canvas.configure = function (settings) { this.settings = settings; };
    canvas.getCurrentTexture = function () {
        const { canvas: { width, height }, settings: { device, format, usage }, texture } = this;
        if (texture?.width === width && texture.height === height) return texture;
        texture?.destroy();
        return this.texture = device.createTexture({ size: [width, height], format, usage });
    };
})();`;
/** The world as WebGPU has drawn it, without the interface: how much of it is not black, its number of colours and the picture itself. */
const DRAWN = `(async () => {
    const { device, context } = window.osrsClient.renderer;
    const texture = context.getCurrentTexture(), { width, height } = texture;
    const bytesPerRow = Math.ceil(width / 64) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const from = new Uint32Array(buffer.getMappedRange());
    const image = new ImageData(width, height);
    const pixels = new Uint32Array(image.data.buffer);
    for (let y = 0; y < height; y++) pixels.set(from.subarray(y * bytesPerRow / 4, y * bytesPerRow / 4 + width), y * width);
    const paper = Object.assign(document.createElement("canvas"), { width, height });
    paper.getContext("2d").putImageData(image, 0, 0);
    return { lit: pixels.filter((pixel) => pixel & 0xf0f0f0).length / pixels.length, colours: new Set(pixels).size, picture: paper.toDataURL("image/jpeg", 0.8).split(",")[1] };
})()`;

/** Starts the world in `data`, signs the character in as the app does, lets `play` do its part and stops the world again. */
async function visit(name, data, config, play) {
    const lines = [];
    const world = startWorld({ engine, data, log: (line) => lines.push(line), config: { owner: NAME, tutorial: false, ...config } });
    let browser;
    try {
        const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
        browser = await puppeteer.launch({
            executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new",
            // It has WebGPU, like the web views of newer devices, and the client takes that wherever its address does not say otherwise.
            args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--disable-gpu-watchdog", "--disable-popup-blocking", "--autoplay-policy=no-user-gesture-required",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        });
        const page = await browser.newPage();
        await page.setUserAgent("Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/146.0.0.0 Mobile Safari/537.36");
        await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true, isLandscape: true });
        const asked = [];
        await page.exposeFunction("secondScreenSays", (message) => { asked.push(message); });
        await page.evaluateOnNewDocument(IN_PAGE);
        await page.evaluateOnNewDocument(OFF_SCREEN);
        const console_ = [];
        const failed = [];
        page.on("console", (message) => console_.push(`${message.type()}: ${message.text().slice(0, 300)}`));
        page.on("pageerror", (error) => console_.push(`pageerror: ${String(error).slice(0, 300)}`));
        page.on("requestfailed", (request) => failed.push(`${request.url().slice(0, 120)} ${request.failure()?.errorText}`));
        const outside = new Set();
        page.on("request", (request) => { const url = new URL(request.url()); if (/^http|^ws/.test(url.protocol) && url.hostname !== "127.0.0.1") outside.add(url.host); });

        const until = async (look, test, what, limitMs) => {
            for (const deadline = Date.now() + limitMs; ;) {
                const now = await look().catch(() => null);
                if (test(now)) return now;
                if (Date.now() > deadline) throw new Error(`${what} did not happen; it is ${JSON.stringify(now)}`);
                await sleep(250);
            }
        };
        const shoot = (shot) => page.screenshot({ path: path.join(shots, `${shot}.jpg`), type: "jpeg", quality: 70 });
        const state = () => page.evaluate(() => {
            const client = window.osrsClient;
            return client ? { game: client.gameState, message: client.loginState?.response1 ?? "", download: client.loginState?.downloadLabel ?? "" } : null;
        });
        const character = () => page.evaluate(CHARACTER);
        /** Shows the side panels in a window the size of the AYN Thor's second screen, plays there and closes it. */
        const secondScreen = async () => {
            await until(async () => asked.includes("ready"), Boolean, "The word that there is something to show", 10_000);
            const popup = new Promise((resolve) => page.once("popup", resolve));
            const tell = (data) => page.evaluate((data) => { void window.tspsSecond.onmessage({ data }); }, data);
            await tell("open");
            const second = await popup;
            await second.setViewport({ width: 620, height: 540, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
            const answering = setInterval(async () => {
                if (!asked.includes("bots")) return;
                asked.length = 0;
                const from = world.events.length;
                world.send({ cmd: "bots" });
                const { bots } = await world.waitFor((event) => event.type === "bots", 20_000, from);
                await tell(JSON.stringify({ all: bots, mayTravel: true }));
            }, 250);
            const fingers = await second.createCDPSession();
            const finger = (type, ...points) => fingers.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
            try {
                await playOnSecondScreen({
                    travels: true,
                    run: (expression) => page.evaluate(expression), say: console.log,
                    until: (what, look, limitMs) => until(look, Boolean, what, limitMs),
                    on: {
                        run: (expression) => second.evaluate(expression),
                        shoot: (shot) => second.screenshot({ path: path.join(shots, `${name}-${shot}.jpg`), type: "jpeg", quality: 70 }),
                        async touch([x, y], { holdMs = 60, to } = {}) {
                            await finger("touchStart", [x, y]);
                            await sleep(holdMs);
                            for (let step = 1; to && step <= 10; step++) {
                                await finger("touchMove", [x + (to[0] - x) * step / 10, y + (to[1] - y) * step / 10]);
                                await sleep(60);
                            }
                            await finger("touchEnd");
                        },
                    },
                });
            } finally {
                clearInterval(answering);
            }
            await tell("close");
            await second.close();
            await page.bringToFront();
        };

        /** Opens the game as the app does (LauncherActivity.play), to be drawn with "webgl" or "webgpu" and with one of the client's presets. */
        const open = async (renderer, graphics = "auto") => {
            const started = Date.now();
            const before = console_.length;
            await page.goto(`http://127.0.0.1:${ready.clientPort}/?username=${NAME}&password=correct-horse-9&renderer=${renderer}&graphics=${graphics}`, { waitUntil: "domcontentloaded" });
            await until(state, (now) => now?.game >= 0, "The cache download", 180_000);
            await shoot(`${name}-1-loading-${renderer}`);
            await until(state, (now) => now?.game >= LOGGED_IN && now.game < 40, "The login", 240_000);
            assert.equal(await page.evaluate("window.__WEBGPU_RENDERER__ ? 'webgpu' : 'webgl'"), renderer, "the game is drawn as its address says");
            const turnedAway = console_.slice(before).filter((line) => line.includes("handleLoginError(")).length;
            console.log(`${name}: in the world, drawn with ${renderer}, ${((Date.now() - started) / 1000).toFixed(1)} s after opening the client${turnedAway ? `; the world still kept the character and turned him away ${turnedAway} times` : ""}`);
        };

        try {
            await open("webgl", config.graphics);
            assert.ok(await page.evaluate("navigator.gpu?.requestAdapter().then(Boolean)"), "with WebGPU there for the taking");
            await play({
                page, world, shoot, character, open, secondScreen, said: () => console_,
                until: (test, what, limitMs) => until(character, test, what, limitMs),
                async say(text) {
                    await page.keyboard.type(text, { delay: 60 });
                    await page.keyboard.press("Enter");
                },
            });
        } finally {
            await shoot(`${name}-10-last`).catch(() => {});
            console.log(`Outside hosts asked for, in vain: ${[...outside].join(", ") || "none"}`);
            console.log(`Failed requests: ${[...new Set(failed)].slice(0, 12).join("\n  ") || "none"}`);
            const heard = [...new Set(console_)];
            console.log(`Console (${console_.length}):\n  ${heard.slice(0, 45).join("\n  ")}\n  ...\n  ${heard.slice(45).filter((line) => /^(error|pageerror)|\[(webgpu|renderer)\]/.test(line)).slice(0, 25).join("\n  ")}`);
        }
        await browser.close();
        browser = null;
        assert.equal((await world.stop()).code, 0);
    } catch (error) {
        console.error(lines.slice(-40).join("\n"));
        await browser?.close().catch(() => {});
        world.kill();
        throw error;
    }
    const saves = new DatabaseSync(path.join(data, "saves", "players.sqlite"), { readOnly: true });
    const saved = saves.prepare("SELECT username AS name, save_json AS json FROM player_saves").all();
    saves.close();
    console.log(`Saved characters: ${saved.map((row) => row.name).join(", ")}`);
    const mine = saved.find((row) => row.name.toLowerCase() === NAME.toLowerCase());
    assert.ok(mine, "the character is saved");
    return JSON.parse(mine.json);
}

/** What the client's presets come to on a handheld: frames a second at most, and how far it draws. */
const GRAPHICS = `(() => { const { renderer } = window.osrsClient; return [renderer.getEffectiveFpsLimit(), renderer.resolveEffectiveRenderDistanceTiles(renderer.stats?.frameCount ?? 0)]; })()`;
/** The hotkey on the left of the screen that has a tap on an item drop it, whether it does, and whether the red that warns of it lies over the open inventory. */
const TAP_TO_DROP = `(() => {
    const { widgetManager, varManager } = window.osrsClient;
    const key = widgetManager.getWidgetsForGroup(892).find(({ actions }) => actions?.includes("Tap-to-drop"));
    return {
        shown: Boolean(key) && !widgetManager.isEffectivelyHidden(key.uid), at: key && [key._absX + key._absWidth / 2, key._absY + key._absHeight / 2].map((each) => each / devicePixelRatio),
        on: varManager.getVarbit(16111) === 1, red: !widgetManager.isEffectivelyHidden((601 << 16) | 112),
    };
})()`;
/** The line of the chat box to type in, which begins with the player's name. */
const CHAT_LINE = "window.osrsClient.widgetManager.getGroup(162).widgetsByUid.get((162 << 16) | 58).text";
let copied = null;

const owner = await visit("owner", data, { townsfolk: 25, hunters: 25, pkers: 25 }, async ({ page, world, shoot, character, open, secondScreen, said, until, say }) => {
    assert.deepEqual((await character()).pack, KIT.map(([, amount = 1]) => amount), "a new character has the basic equipment");
    await sleep(15_000);
    await shoot("owner-2-in-world");
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).has("password")), false, "the client drops the password from the address");
    await closeWelcome({ run: (expression) => page.evaluate(expression), touch: (x, y) => page.touchscreen.tap(WIDTH * x, HEIGHT * y) });
    await sleep(10_000);
    await shoot("owner-3-later");

    // The hotkeys are kept from whoever is on Tutorial Island, where this one has never been.
    const hotkey = () => page.evaluate(TAP_TO_DROP);
    const press = async (what, test) => {
        await page.touchscreen.tap(...(await hotkey()).at);
        for (const until = Date.now() + 15_000; !test(await hotkey()); await sleep(250)) assert.ok(Date.now() < until, `${what}: ${JSON.stringify(await hotkey())}`);
    };
    assert.ok((await hotkey()).shown, "the bar of hotkeys is there");
    await page.evaluate("window.tspsGame.panel(3)");
    await press("the hotkey has a tap drop an item, and the inventory red", ({ on, red }) => on && red);
    await sleep(1500);
    await shoot("owner-3-taps-drop");
    await press("and undoes that", ({ on, red }) => !on && !red);
    const metrics = world.events.filter((event) => event.type === "metrics").at(-1);
    assert.equal(metrics.players, 1, "the server sees one real player");
    console.log(`Server: ${metrics.players} player, ${metrics.bots} bots, tick avg ${metrics.tick.avg} p95 ${metrics.tick.p95} max ${metrics.tick.max} ms`);

    assert.deepEqual(await page.evaluate(GRAPHICS), [30, 12], "left to itself, the client is careful with a handheld");
    await page.evaluate("window.tspsGame.graphics('high')");
    await sleep(1500);
    assert.deepEqual(await page.evaluate(GRAPHICS), [240, 25], "graphics chosen in the launcher reach a game that is open");
    await page.evaluate("window.tspsGame.graphics('auto')");

    world.send({ cmd: "rename", login: NAME, name: NEW_NAME });
    await until((now) => now?.name === NEW_NAME, "The new name", 20_000);
    await say("What is my name");
    await sleep(1500);
    await shoot("owner-4-renamed");
    console.log(`Renamed while he plays: the chat line says ${await page.evaluate(CHAT_LINE)}`);

    await secondScreen();
    assert.deepEqual(said().filter((line) => /^pageerror/.test(line)), [], "and nothing goes wrong in the game");

    // What a hit shows is what it costs, and at 0 the character dies.
    await page.evaluate(NOTE_HITS);
    await say(`::tele ${SCORPIONS}`);
    await until((now) => now?.tile === SCORPIONS, "The owner's ::tele", 20_000);
    const hurt = await until((now) => now?.health < 10 && now.orb === String(now.health), "Losing health", 90_000);
    await shoot("owner-5-hurt");
    const bots = async () => {
        const from = world.events.length;
        world.send({ cmd: "bots" });
        return (await world.waitFor((event) => event.type === "bots", 20_000, from)).bots;
    };
    const known = new Set((await bots()).map(({ username }) => username));
    await say(`::tele ${PKERS}`);
    await until((now) => now?.tile === PKERS, "The way to the Wilderness", 20_000);
    let alive = true;
    const rivals = new Map();
    let [since, visits] = [Date.now(), 0];
    const watching = (async () => {
        for (; alive; await sleep(1000)) {
            const all = await bots();
            for (const bot of all.filter(({ username, foe }) => foe?.name === NAME && !rivals.has(username))) {
                rivals.set(bot.username, bot.script);
                await shoot(`owner-6-attacked-${rivals.size}`);
            }
            // PKers come because of him, first two who are hardly stronger than he is. Should none have found him, he goes to those two.
            const hosts = all.filter(({ username, script }) => script === "pk_trip" && !known.has(username)).slice(0, 2);
            if (rivals.size || !hosts.length || Date.now() - since < 45_000) continue;
            since = Date.now();
            const { at } = hosts[visits++ % hosts.length];
            await say(`::tele ${at.x} ${at.y}`);
        }
    })();
    await until((now) => now?.health === 0 && now.orb === "0", "Dying in the Wilderness", 480_000).finally(() => { alive = false; });
    await watching;
    const hits = await page.evaluate("window.hits");
    console.log(`Hits of ${hits.join(", ")} took the character's health to ${hurt.health} and in the end to 0; in the Wilderness it was attacked by ${[...rivals].map((each) => each.join(" on ")).join(", ") || "no bot"}`);
    assert.ok(hits.reduce((sum, hit) => sum + hit, 0) >= 10, "the hits that were shown add up");
    assert.ok([...rivals.values()].includes("pk_trip"), "a PKer attacks who comes to the Wilderness");
    await sleep(1500);
    await shoot("owner-7-dead");
    await until((now) => now?.health === 10 && now.pack.length === 3, "Coming back with the three things a death leaves", 30_000);
    await sleep(6000);
    await shoot("owner-8-after-death");

    // WebGPU switched on in the launcher with the game open: the app opens it anew and signs the character in again, as soon as
    // the world lets go of him: it keeps whoever leaves so soon after a fight for a while.
    await open("webgpu");
    await sleep(15_000);
    const { lit, colours, picture } = await page.evaluate(DRAWN);
    fs.writeFileSync(path.join(shots, "owner-9-webgpu-world.jpg"), Buffer.from(picture, "base64"));
    console.log(`Drawn with WebGPU: ${Math.round(lit * 100)}% of the world is lit, in ${colours} colours`);
    assert.ok(lit > 0.5 && colours > 500, "the world is there");
    assert.deepEqual(said().filter((line) => /^(error|pageerror).*webgpu/i.test(line)), [], "and WebGPU has nothing to complain about");

    const from = world.events.length;
    world.send({ cmd: "copy" });
    copied = (await world.waitFor((event) => event.type === "copied" || event.type === "command-failed", 30_000, from)).folder;
    assert.ok(copied, "a running world makes a copy of itself for a backup");
});
assert.equal(owner.rankId, 4, "the owner is a developer of the server");

// Another device, with nothing but the game's data and that backup (Backups.kt).
const restored = path.join(data, "restored");
fs.rmSync(restored, { recursive: true, force: true });
fs.renameSync(copied, restored);
fs.symlinkSync(path.join(data, "caches"), path.join(restored, "caches"));
const plain = await visit("plain", restored, { ownerPowers: false, graphics: "medium" }, async ({ page, shoot, character }) => {
    await sleep(5000);
    await shoot("plain-2-in-world");
    const { name, pack } = await character();
    assert.equal(name, NEW_NAME);
    assert.equal(pack.length, 3, "with what he had left");
    assert.match(await page.evaluate(CHAT_LINE), new RegExp(NEW_NAME), "the chat line knows him by his new name from the start");
    assert.deepEqual(await page.evaluate(GRAPHICS), [60, 20], "the launcher's graphics are there from the start");
    console.log(`The backup of the running world was started in a new place: ${name} is there with his ${pack.length} things`);
});
assert.equal(plain.rankId, 0, "without Owner powers the character is a player like any other");
