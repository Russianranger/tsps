#!/usr/bin/env node
/**
 * Uses the launcher with a controller's keys only, against the pretend device: starts the world, turns the tabs, sets
 * the bots, gives a button something else to do, runs a trial, changes the settings and goes back. Build the
 * interface first (npm run ui:build).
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
const focused = () => page.evaluate(() => { const now = document.activeElement; return now === document.body ? "nothing" : (now.dataset.action ?? now.dataset.tab ?? now.dataset.button ?? now.dataset.pick ?? now.dataset.value ?? now.textContent.trim() ?? now.tagName); });
/** The controls with the gold corners that show where a controller is. */
const marks = () => page.evaluate(() => [...document.querySelectorAll("button, input, [tabindex]")].filter((each) => getComputedStyle(each, "::after").content !== "none").map((each) => each.dataset.action ?? each.dataset.tab ?? each.dataset.button ?? each.dataset.value ?? each.textContent));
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
    assert.deepEqual(await marks(), ["start"], "and shows it");
    await press("Enter");
    await has("Unpacking the game");
    await has("Downloading game data");
    await has("The town is up");
    await press("ArrowDown");
    assert.equal(await focused(), "play");
    await press("ArrowLeft");
    assert.equal(await focused(), "stop");
    assert.deepEqual(await marks(), ["stop"]);
    await press("ArrowLeft");
    assert.match(await focused(), /world|bots|controls|trial|log|settings/, "the tabs are to the left");

    await tab(1);
    await until(() => document.querySelector("h1").textContent === "Bots");
    await until(() => document.querySelectorAll("tbody tr").length === 75);
    await page.focus('[data-action="hunters-less"]');
    await press("ArrowRight");
    assert.equal(await focused(), "hunters-more");
    await press("Enter");
    await until(() => document.querySelectorAll("tbody tr").length === 100);
    await has("100 bots in all");
    await press("ArrowDown", "ArrowLeft");
    assert.equal(await focused(), "pkers-less");
    await press("Enter");
    await until(() => document.querySelectorAll("tbody tr").length === 75);
    await press("Enter");
    assert.equal(await focused(), "pkers-less", "at its end the button keeps the controller's place");
    await has("75 bots in all");
    await press("ArrowDown");
    assert.equal(await focused(), "bosses");
    await press("Enter");
    await until(() => document.querySelector('[data-action="bosses"]').ariaChecked === "true" && document.querySelectorAll("tbody tr").length === 100);
    await has("100 bots in all");
    await press("Enter");
    await until(() => document.querySelector('[data-action="bosses"]').ariaChecked === "false" && document.querySelectorAll("tbody tr").length === 75);
    assert.equal(await back(), true, "Back goes to the first screen");
    await until(() => document.querySelector("h1").textContent === "The town is up");
    assert.equal(await back(), false, "and from there out of the app");

    await page.goto(`${base}?world=stopped&screen=controls`, { waitUntil: "load" });
    await until(() => document.querySelector("h1")?.textContent === "Controls");
    const does = (button, action) => until((line, words) => document.querySelector(line).textContent.endsWith(words), `[data-button="${button}"]`, action);
    await does("r2", "Left click");
    await does("l2", "Right click");
    await press("ArrowDown");
    assert.deepEqual(await marks(), ["controls"], "without a way forward, the first press shows the open tab");
    await press("ArrowRight");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest("main"))), "and to the right of it is the screen");
    await page.focus('[data-button="y"]');
    await press("Enter");
    await until(() => document.querySelector("[data-modal] h2")?.textContent === "Y");
    assert.deepEqual(await marks(), ["inventory"], "a choice starts at what is chosen now");
    await press("ArrowRight");
    assert.equal(await focused(), "skills");
    await press("Enter");
    await until(() => !document.querySelector("[data-modal]"));
    await does("y", "Skills");
    assert.deepEqual(await marks(), ["y"], "and ends where it began");
    await press("Enter");
    await until(() => document.querySelector("[data-modal]"));
    await press("ArrowDown");
    assert.equal(await back(), true);
    await until(() => !document.querySelector("[data-modal]"));
    await does("y", "Skills"); // Back changes nothing
    await page.click('[data-action="restore"]');
    await has("Defaults restored");
    await does("y", "Inventory");

    await page.goto(`${base}?world=running&bots=50`, { waitUntil: "load" });
    await until(() => document.querySelector("h1")?.textContent === "The town is up");
    await tab(3);
    await until(() => document.querySelector("h1").textContent === "Bot trial");
    await press("ArrowDown");
    assert.equal(await focused(), "trial");
    await press("Enter");
    await has("Step 1 of 4");
    await until(() => document.querySelectorAll("tbody tr").length === 4 && document.body.innerText.includes("Share report"));
    assert.deepEqual(await page.$$eval("tbody tr td:first-child", (cells) => cells.map((cell) => cell.textContent)), ["0", "25", "75", "150"]);

    await tab(2);
    await until(() => document.querySelector("h1").textContent === "Settings");
    const called = (name) => until((wanted) => document.querySelector(".hero").textContent === wanted, name);
    const box = async () => (await page.waitForSelector("[data-modal] .text-input"));
    const shut = () => until(() => !document.querySelector("[data-modal]"));
    await called("Wayfarer");
    await page.focus('[data-action="rename"]');
    await press("Enter");
    const name = await box();
    assert.ok(await name.evaluate((input) => input === document.activeElement), "whoever is asked for a name can type it at once");
    assert.ok(await page.$eval('[data-action="done"]', (button) => button.disabled), "the name there is now is no other name");
    await page.keyboard.type("Sir!");
    await has("letters, digits and spaces");
    await press("Enter");
    assert.ok(await page.$("[data-modal]"), "a name with a problem is not taken");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(" Pixel");
    await press("Enter");
    await shut();
    await called("Sir Pixel");
    await has("Renamed to Sir Pixel");
    await has("still know this character as Wayfarer");
    assert.equal(await focused(), "rename", "and the controller is back where it was");

    await press("ArrowRight", "Enter");
    await until(() => document.querySelector("[data-modal] h2")?.textContent === "Characters");
    assert.equal(await focused(), "Wayfarer", "the list starts at whoever is played");
    assert.deepEqual(await page.$$eval("[data-pick] b", (all) => all.map((each) => each.textContent)), ["Sir Pixel", "Old Mossy", "Bob the Bold"]);
    await has("Total level 96, played yesterday");
    await press("ArrowDown", "Enter");
    await shut();
    await called("Old Mossy");
    await page.click('[data-action="characters"]');
    await (await page.waitForSelector('[data-action="create"]')).click();
    await box();
    await page.keyboard.type("Newcomer");
    await page.click('[data-action="done"]');
    await called("Newcomer");
    await page.click('[data-action="characters"]');
    await (await page.waitForSelector('[data-pick="Newcomer"]'));
    await (await page.waitForSelector('[data-pick="Wayfarer"]')).click();
    await called("Sir Pixel");

    const graphics = (value) => page.click(`[role=radio][data-value="${value}"]`);
    await has("30 frames a second");
    await graphics("medium");
    await has("60 frames a second");
    assert.equal(await page.$eval('[data-value="medium"]', (each) => each.getAttribute("aria-checked")), "true");

    await page.click('[data-action="backup"]');
    await has("Backup saved");
    // Restored while the world runs, which has to be saved and stopped first.
    await page.click('[data-action="restore"]');
    await until(() => document.querySelectorAll("[data-pick]").length === 2);
    await has("Copy from before version 0.1.45: Wayfarer, Old Mossy"); // he had that name then
    await page.click('[data-action="choose"]');
    await has("Restore this backup?");
    await has("on an AYN Odin3");
    assert.equal(await back(), true, "Back says no");
    await shut();
    await page.click('[data-action="restore"]');
    await (await page.waitForSelector('[data-action="choose"]')).click();
    await has("Hero of Old");
    await page.click('[data-action="confirm"]');
    await has("Saving the world");
    await has("The backup is in place");
    await shut();
    await called("Hero of Old");
    assert.equal(await page.evaluate(() => window.tsps.world().state), "stopped");

    const webgpu = '[data-action="webgpu"]';
    const isOn = (on) => until((line, wanted) => document.querySelector(line).getAttribute("aria-checked") === String(wanted), webgpu, on);
    await isOn(false); // the game is drawn with WebGL until WebGPU is asked for
    await page.focus(webgpu);
    for (const wanted of [true, false]) {
        await press("Enter");
        await isOn(wanted);
    }
    await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent === "Licences").click());
    await has("Jacquard 24 (typeface)");
    await press("ArrowDown", "ArrowUp", "ArrowDown", "ArrowLeft");
    assert.ok(await page.$eval("[data-modal] .scroll", (text) => text.scrollTop > 0), "down scrolls a text without controls");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest("[data-modal]"))), "the D-pad stays inside an open dialog");
    assert.equal(await back(), true);
    await until(() => !document.querySelector("[data-modal]")); // Back closes the dialog first
    assert.equal(await heading(), "Settings");

    await page.goto(`${base}?world=running&bots=25`, { waitUntil: "load" });
    await until(() => document.querySelector('[data-action="stop"]'));
    await page.click('[data-action="stop"]');
    assert.deepEqual(await marks(), [], "a finger leaves no mark");
    await has("Night is falling");
    await has("The town sleeps");
    await has("Wayfarer's progress");

    // The app has just been installed on another device.
    await page.goto(`${base}?world=first`, { waitUntil: "load" });
    await page.waitForSelector('[data-action="restore"]');
    await press("ArrowDown");
    assert.equal(await focused(), "start", "a new player's way forward is the start all the same");
    await press("ArrowDown", "Enter");
    await until(() => document.querySelector("[data-modal] h2")?.textContent === "Restore a backup");
    await page.click('[data-action="choose"]');
    await has("Restore this backup?");
    await page.click('[data-action="confirm"]');
    await until(() => !document.querySelector("[data-modal]") && !document.querySelector('[data-action="restore"]'));
    await has("Download and start");

    await page.goto(`${base}?world=stopped&webgpu=no&screen=settings`, { waitUntil: "load" });
    await has("which this device's web view does not have");
    assert.ok(await page.$eval(webgpu, (each) => each.disabled), "a web view without WebGPU leaves nothing to switch on");
    assert.deepEqual(wrong, []);
    console.log("[ui] the launcher works with a controller's keys alone");
} catch (error) {
    console.error(`On screen: ${(await page.evaluate(() => document.body.innerText)).replaceAll("\n", " | ").slice(0, 600)}`);
    throw error;
} finally {
    await close();
}
