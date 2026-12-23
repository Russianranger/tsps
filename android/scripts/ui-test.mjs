#!/usr/bin/env node
/**
 * Uses the launcher with a controller's keys only, against the pretend device: starts the world, turns the tabs, sets
 * the townsfolk, runs a trial, changes the settings and goes back. Build the interface first (npm run ui:build).
 *
 *   node android/scripts/ui-test.mjs
 */
import assert from "node:assert/strict";
import { openLauncher } from "./ui-browser.mjs";

const { base, browser, close } = await openLauncher();
const page = await browser.newPage();
const wrong = [];
page.on("pageerror", (error) => wrong.push(String(error)));
await page.setViewport({ width: 768, height: 432, deviceScaleFactor: 1 });

const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
const focused = () => page.evaluate(() => { const now = document.activeElement; return now === document.body ? "nothing" : (now.dataset.action ?? now.dataset.tab ?? now.dataset.value ?? now.textContent.trim() ?? now.tagName); });
/** The gold corners are on the control with the focus, and on no other. */
const marked = () => page.evaluate(() => {
    const drawn = [...document.querySelectorAll("button, input, [tabindex]")].filter((each) => getComputedStyle(each, "::after").content !== "none");
    return drawn.length === 1 && drawn[0] === document.activeElement;
});
const heading = () => page.$eval("h1", (title) => title.textContent);
const until = (test, ...given) => page.waitForFunction(test, { timeout: 40_000, polling: 100 }, ...given);
const has = (text) => until((wanted) => document.body.innerText.includes(wanted), text);
const back = () => page.evaluate(() => window.tspsBack());
const tab = (step) => page.evaluate((by) => window.tspsTab(by), step);

try {
    await page.goto(`${base}?world=first`, { waitUntil: "load" });
    await has("Download and start");
    await press("ArrowDown");
    assert.equal(await focused(), "start", "the first press lands on the way forward");
    assert.ok(await marked(), "and shows it");
    await press("Enter");
    await has("Unpacking the game");
    await has("Downloading game data");
    await has("The town is up");
    await press("ArrowDown");
    assert.equal(await focused(), "play");
    await press("ArrowLeft");
    assert.equal(await focused(), "stop");
    assert.ok(await marked());
    await press("ArrowLeft");
    assert.match(await focused(), /folk|trial|log|settings|world/, "the tabs are to the left");

    await tab(1);
    await until(() => document.querySelector("h1").textContent === "Townsfolk");
    await until(() => document.querySelectorAll("tbody tr").length === 25);
    await page.focus('[data-value="25"]');
    await press("ArrowRight");
    assert.equal(await focused(), "50");
    await press("Enter");
    await until(() => document.querySelector('[data-value="50"]').getAttribute("aria-checked") === "true");
    await until(() => document.querySelectorAll("tbody tr").length === 50);
    assert.equal(await back(), true, "Back goes to the first screen");
    await until(() => document.querySelector("h1").textContent === "The town is up");
    assert.equal(await back(), false, "and from there out of the app");

    await tab(2);
    await until(() => document.querySelector("h1").textContent === "Bot trial");
    await press("ArrowDown");
    assert.equal(await focused(), "trial");
    await press("Enter");
    await has("Step 1 of 4");
    await until(() => document.querySelectorAll("tbody tr").length === 4 && document.body.innerText.includes("Share report"));
    assert.deepEqual(await page.$$eval("tbody tr td:first-child", (cells) => cells.map((cell) => cell.textContent)), ["0", "25", "50", "100"]);

    await tab(2);
    await until(() => document.querySelector("h1").textContent === "Settings");
    const box = await page.$(".text-input");
    const type = async (name) => { await box.click({ count: 3 }); await page.keyboard.type(name); };
    await type("Sir!");
    await has("letters, digits or spaces");
    await press("Enter");
    assert.equal(await box.evaluate((input) => input.value), "Wayfarer", "a name with a problem is not kept");
    await type("Bob the Bold");
    await press("Enter");
    assert.equal(await box.evaluate((input) => input.value), "Bob the Bold");
    await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent === "Licences").click());
    await has("Jacquard 24 (typeface)");
    await press("ArrowDown", "ArrowUp", "ArrowLeft");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest("[data-modal]"))), "the D-pad stays inside an open dialog");
    assert.equal(await back(), true);
    await until(() => !document.querySelector("[data-modal]")); // Back closes the dialog first
    assert.equal(await heading(), "Settings");

    await page.evaluate(() => window.tsps.home());
    await until(() => document.querySelector('[data-action="stop"]'));
    await page.click('[data-action="stop"]');
    assert.equal(await page.$("[data-here]"), null, "a finger leaves no mark");
    await has("Night is falling");
    await has("The town sleeps");
    await has("Bob the Bold's progress");
    assert.deepEqual(wrong, []);
    console.log("[ui] the launcher works with a controller's keys alone");
} catch (error) {
    console.error(`On screen: ${(await page.evaluate(() => document.body.innerText)).replaceAll("\n", " | ").slice(0, 600)}`);
    throw error;
} finally {
    await close();
}
