#!/usr/bin/env node
/**
 * Pictures of the launcher in every state, with the pretend device of ui/src/native/mock.ts: a quick look at what a
 * change did, without a phone. Build the interface first (npm run ui:build).
 *
 *   node android/scripts/ui-shots.mjs [--shots <folder>] [--only running,trial]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openLauncher } from "./ui-browser.mjs";
import { option } from "./world.mjs";

const ANDROID = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = path.resolve(option("shots", path.join(ANDROID, "build", "ui-shots")));
const only = option("only", null)?.split(",");
fs.mkdirSync(shots, { recursive: true });

/** A 6-inch handheld such as the AYN Thor, a phone held upright and a small phone on its side, in CSS pixels. */
const SIZES = { handheld: [731, 411, 2.625], upright: [390, 844, 3], small: [667, 360, 2] };
/** What a keyboard on the screen leaves of the height. */
const ABOVE_KEYBOARD = 0.44;
const LOOKS = [
    ["first", "world=first"], ["stopped", "world=stopped"], ["downloading", "world=downloading"], ["starting", "world=starting"],
    ["running", "world=running&bots=25"], ["stopping", "world=stopping"], ["failed", "world=failed"],
    ["bots", "world=running&screen=bots"], ["bots-none", "world=running&bots=0&screen=bots"], ["bots-many", "world=running&bots=75&screen=bots"], ["bots-bosses", "world=running&bosses=on&screen=bots"], ["bots-stopped", "world=stopped&screen=bots"], ["trial-empty", "world=running&bots=25&screen=trial"],
    ["trial-running", "world=running&bots=50&screen=trial&trial=running"], ["trial-done", "world=running&bots=25&screen=trial&trial=done"],
    ["controls", "world=stopped&screen=controls"], ["controls-choosing", "world=stopped&screen=controls", '[data-button="l2"]'],
    ["log", "world=running&screen=log"], ["settings", "world=stopped&screen=settings"], ["rename", "world=stopped&screen=settings", '[data-action="rename"]'], ["rename-keyboard", "world=stopped&screen=settings", '[data-action="rename"]'],
    ["characters", "world=stopped&screen=settings", '[data-action="characters"]'], ["restore", "world=stopped&screen=settings", '[data-action="restore"]'], ["offer", "world=running&screen=settings&offer=file"],
    ["settings-old-webview", "world=running&webgpu=no&screen=settings"], ["licences", "world=stopped&screen=settings", '[data-action="licences"]'],
].filter(([name]) => !only || only.includes(name));

const { base, browser, close } = await openLauncher();
let wrong = 0;
for (const [size, [width, height, deviceScaleFactor]] of Object.entries(SIZES)) {
    const page = await browser.newPage();
    page.on("pageerror", (error) => { wrong++; console.error(`${size}: ${error}`); });
    await page.setViewport({ width, height, deviceScaleFactor, hasTouch: true });
    for (const [name, query, press] of LOOKS) {
        await page.goto(`${base}?${query}`, { waitUntil: "load" });
        if (press) await (await page.waitForSelector(press)).tap();
        const typing = name.endsWith("-keyboard");
        if (typing) await page.setViewport({ width, height: Math.round(height * ABOVE_KEYBOARD), deviceScaleFactor, hasTouch: true });
        await page.evaluate(() => document.fonts.ready);
        await new Promise((resolve) => setTimeout(resolve, name === "running" ? 3500 : 700));
        // Text that does not fit its box, and controls pushed off the screen.
        const lost = await page.evaluate((typing) => {
            const shown = [...(typing ? document.querySelector("[data-modal]") : document).querySelectorAll("button, h1, h2, p, b, .hint, .name, td, th, input")].filter((each) => each.getClientRects().length);
            return shown.filter((each) => {
                const box = each.getBoundingClientRect();
                const dialog = each.closest("[data-modal]");
                const scrolls = dialog ? dialog.querySelector(".scroll").contains(each) : each.closest(".scroll");
                if (each.tagName === "H1" && box.height > parseFloat(getComputedStyle(each).fontSize) * 1.5) return true; // a title takes one line
                if (each.matches(":focus-visible")) return false; // its gold corners stand outside it
                return each.scrollWidth > each.clientWidth + 2 || box.right > innerWidth + 1 || box.left < -1 || (!scrolls && (box.bottom > innerHeight + 1 || box.top < -1));
            }).map((each) => `${each.tagName.toLowerCase()} "${each.textContent.slice(0, 40)}"`);
        }, typing);
        if (typing) lost.push(...await page.evaluate(() => {
            const [box, room] = [document.activeElement, document.activeElement.closest(".scroll")].map((each) => each.getBoundingClientRect());
            return box.top < room.top || box.bottom > room.bottom ? ["the box to type in"] : [];
        }));
        if (lost.length) { wrong++; console.error(`${size} ${name}: does not fit: ${lost.slice(0, 5).join(", ")}`); }
        await page.screenshot({ path: path.join(shots, `${size}-${name}.png`) });
        if (typing) await page.setViewport({ width, height, deviceScaleFactor, hasTouch: true });
    }
    await page.close();
}
await close();
console.log(`[ui] ${LOOKS.length * Object.keys(SIZES).length} pictures in ${shots}, ${wrong} problems`);
process.exitCode = wrong ? 1 : 0;
