#!/usr/bin/env node
/**
 * Plays the packaged world with its real web client, in Chrome dressed as the app's WebView: loads the client from
 * the world's own file server, signs a new character in through the URL as the app does, and checks it is in the
 * world and saved, with no other host within reach: the game must work without internet. Takes screenshots on the way.
 *
 *   node android/scripts/client-test.mjs --engine android/build/payload --data <folder> --shots <folder>
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import puppeteer from "puppeteer-core";
import { option, startWorld } from "./world.mjs";

const engine = path.resolve(option("engine", "android/build/payload"));
const data = path.resolve(option("data", "android/build/world"));
const shots = path.resolve(option("shots", "android/build/shots"));
const { KIT } = createRequire(import.meta.url)("../runtime/plugin/AndroidStarterKit.plugin.js");
const NAME = "Wayfarer";
const LOGGED_IN = 30;
fs.mkdirSync(shots, { recursive: true });

const lines = [];
const world = startWorld({ engine, data, log: (line) => lines.push(line), config: { owner: NAME, population: 25, tutorial: false } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser;
try {
    const ready = await world.waitFor((event) => event.type === "ready", 5 * 60_000);
    browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new",
        args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
    });
    const page = await browser.newPage();
    await page.setUserAgent("Mozilla/5.0 (Linux; Android 13; AYN Thor Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/146.0.0.0 Mobile Safari/537.36");
    await page.setViewport({ width: 853, height: 480, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true, isLandscape: true });
    const console_ = [];
    const failed = [];
    page.on("console", (message) => console_.push(`${message.type()}: ${message.text().slice(0, 300)}`));
    page.on("pageerror", (error) => console_.push(`pageerror: ${String(error).slice(0, 300)}`));
    page.on("requestfailed", (request) => failed.push(`${request.url().slice(0, 120)} ${request.failure()?.errorText}`));
    const outside = new Set();
    page.on("request", (request) => { const url = new URL(request.url()); if (/^http|^ws/.test(url.protocol) && url.hostname !== "127.0.0.1") outside.add(url.host); });

    const state = () => page.evaluate(() => {
        const client = window.osrsClient;
        return client ? { game: client.gameState, message: client.loginState?.response1 ?? "", download: client.loginState?.downloadLabel ?? "" } : null;
    });
    const until = async (test, what, limitMs) => {
        const deadline = Date.now() + limitMs;
        for (;;) {
            const now = await state().catch(() => null);
            if (test(now)) return now;
            if (Date.now() > deadline) throw new Error(`${what} did not happen; client state ${JSON.stringify(now)}`);
            await sleep(500);
        }
    };
    const shoot = (name) => page.screenshot({ path: path.join(shots, `${name}.jpg`), type: "jpeg", quality: 70 });

    const started = Date.now();
    await page.goto(`http://127.0.0.1:${ready.clientPort}/?username=${NAME}&password=correct-horse-9`, { waitUntil: "domcontentloaded" });
    try {
        await until((now) => now?.game >= 0, "The cache download", 180_000);
        await shoot("1-loading");
        await until((now) => now?.game >= LOGGED_IN && now.game < 40, "The login", 240_000);
        console.log(`In the world ${((Date.now() - started) / 1000).toFixed(1)} s after opening the client`);
        const pack = await page.evaluate(() => window.osrsClient.inventory.getSlots().filter((slot) => slot.itemId > 0).map((slot) => slot.quantity));
        assert.deepEqual(pack, KIT.map(([, amount = 1]) => amount), "a new character has the basic equipment");
        await sleep(15_000);
        await shoot("2-in-world");
        assert.equal(await page.evaluate(() => new URLSearchParams(location.search).has("password")), false, "the client drops the password from the address");
        await sleep(15_000);
        await shoot("3-later");
        const metrics = world.events.filter((event) => event.type === "metrics").at(-1);
        assert.equal(metrics.players, 1, "the server sees one real player");
        console.log(`Server: ${metrics.players} player, ${metrics.bots} bots, tick avg ${metrics.tick.avg} p95 ${metrics.tick.p95} max ${metrics.tick.max} ms`);
    } finally {
        await shoot("9-last").catch(() => {});
        console.log(`Outside hosts asked for, in vain: ${[...outside].join(", ") || "none"}`);
        console.log(`Failed requests: ${[...new Set(failed)].slice(0, 12).join("\n  ") || "none"}`);
        console.log(`Console (${console_.length}):\n  ${[...new Set(console_)].slice(0, 45).join("\n  ")}`);
    }
    await browser.close();
    browser = null;
    const stop = await world.stop();
    assert.equal(stop.code, 0);
    const saves = new DatabaseSync(path.join(data, "saves", "players.sqlite"), { readOnly: true });
    const names = saves.prepare("SELECT username FROM player_saves").all().map((row) => row.username);
    console.log(`Saved characters: ${names.join(", ")}`);
    assert.ok(names.some((name) => name.toLowerCase() === NAME.toLowerCase()), "the character is saved");
} catch (error) {
    console.error(lines.slice(-40).join("\n"));
    await browser?.close().catch(() => {});
    world.kill();
    throw error;
}
