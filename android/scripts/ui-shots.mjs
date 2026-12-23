#!/usr/bin/env node
/**
 * Pictures of the launcher in every state, with the pretend device of ui/src/native/mock.ts: a quick look at what a
 * change did, without a phone. Build the interface first (npm run ui:build).
 *
 *   node android/scripts/ui-shots.mjs [--shots <folder>] [--only running,trial]
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { option } from "./world.mjs";

const ANDROID = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pages = path.join(ANDROID, "build", "assets", "ui");
const shots = path.resolve(option("shots", path.join(ANDROID, "build", "ui-shots")));
const only = option("only", null)?.split(",");
fs.mkdirSync(shots, { recursive: true });

/** The AYN Thor's upper screen, a phone held upright and a small phone on its side, in CSS pixels. */
const SIZES = { handheld: [768, 432, 2.5], upright: [390, 844, 3], small: [667, 360, 2] };
const LOOKS = [
    ["first", "world=first"], ["stopped", "world=stopped"], ["downloading", "world=downloading"], ["starting", "world=starting"],
    ["running", "world=running&bots=50"], ["stopping", "world=stopping"], ["failed", "world=failed"],
    ["folk", "world=running&bots=25&screen=folk"], ["folk-stopped", "world=stopped&screen=folk"], ["trial-empty", "world=running&bots=25&screen=trial"],
    ["trial-running", "world=running&bots=50&screen=trial&trial=running"], ["trial-done", "world=running&bots=25&screen=trial&trial=done"],
    ["log", "world=running&screen=log"], ["settings", "world=stopped&screen=settings"],
].filter(([name]) => !only || only.includes(name));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain" };

const server = http.createServer((request, response) => {
    const file = path.join(pages, path.normalize(new URL(request.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!file.startsWith(pages) || !fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
let wrong = 0;
for (const [size, [width, height, deviceScaleFactor]] of Object.entries(SIZES)) {
    const page = await browser.newPage();
    page.on("pageerror", (error) => { wrong++; console.error(`${size}: ${error}`); });
    await page.setViewport({ width, height, deviceScaleFactor, hasTouch: true });
    for (const [name, query] of LOOKS) {
        await page.goto(`${base}?${query}`, { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        await new Promise((resolve) => setTimeout(resolve, name === "running" ? 3500 : 700));
        // Text that does not fit its box, and controls pushed off the screen.
        const lost = await page.evaluate(() => {
            const shown = [...document.querySelectorAll("button, h1, p, .hint, .name, td, th, input")].filter((each) => each.getClientRects().length);
            return shown.filter((each) => {
                const box = each.getBoundingClientRect();
                const scrolls = each.closest(".scroll");
                return each.scrollWidth > each.clientWidth + 2 || box.right > innerWidth + 1 || box.left < -1 || (!scrolls && (box.bottom > innerHeight + 1 || box.top < -1));
            }).map((each) => `${each.tagName.toLowerCase()} "${each.textContent.slice(0, 40)}"`);
        });
        if (lost.length) { wrong++; console.error(`${size} ${name}: does not fit: ${lost.slice(0, 5).join(", ")}`); }
        await page.screenshot({ path: path.join(shots, `${size}-${name}.png`) });
    }
    await page.close();
}
await browser.close();
server.close();
console.log(`[ui] ${LOOKS.length * Object.keys(SIZES).length} pictures in ${shots}, ${wrong} problems`);
process.exitCode = wrong ? 1 : 0;
