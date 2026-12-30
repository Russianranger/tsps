/**
 * What the game has to do with a handheld's second screen (client/game/secondScreen), whatever shows it: a window of the
 * test's own browser or a second display of an emulator. `on` is that screen: `run` evaluates in its page, `touch` puts a
 * finger down somewhere for a while and may move it on, both in CSS pixels, and `shoot` takes a picture.
 */
import assert from "node:assert/strict";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** What a new character carries, by the server's numbers for them. */
const [SWORD, NET, POT] = [1277, 303, 1931];

/** What the player has, wears and does, as the game's page knows it. */
const STATE = `(() => {
    const { inventory, widgetManager, runMode } = window.osrsClient;
    const worn = [...widgetManager.getGroup(387).widgetsByUid.values()].flatMap(({ children }) => children ?? []).filter((part) => part?.itemId > 0).map(({ itemId }) => itemId);
    return { pack: Object.fromEntries(inventory.getSlots().filter(({ itemId }) => itemId > 0).map(({ slot, itemId }) => [slot, itemId])), worn, runs: runMode };
})()`;
/** Where the player is. */
const TILE = `(() => {
    const { playerEcs, controlledPlayerServerId } = window.osrsClient;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    return [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(" ");
})()`;
/** Where the inventory's slots are in its panel. */
const SLOTS = `(() => {
    const { widgetManager } = window.osrsClient;
    const [list] = [...widgetManager.getGroup(149).widgetsByUid.values()].filter(({ children }) => children?.length >= 28);
    return list.children.slice(0, 28).map(({ x, y, width, height }) => ({ x: list.x + x + width / 2, y: list.y + y + height / 2 }));
})()`;
/** How much of the last panel, the inventory, is drawn: an empty one has fewer than 200 colours. */
export const COLOURS = `(() => {
    const canvas = document.querySelector("canvas");
    const { scale, panels } = JSON.parse(canvas.dataset.arrangement);
    const { x, y } = panels.at(-1);
    return new Set(new Uint32Array(canvas.getContext("2d").getImageData(x, y, 204 * scale, 275 * scale).data.buffer)).size;
})()`;

/** How much redder than green the inventory is: the stone behind it by 10, and by 90 while a tap on an item drops it. */
const RED = `(() => {
    const canvas = document.querySelector("canvas");
    const { scale, panels } = JSON.parse(canvas.dataset.arrangement);
    const { x, y } = panels.at(-1);
    const { data } = canvas.getContext("2d").getImageData(x, y, 204 * scale, 275 * scale);
    let sum = 0;
    for (let at = 0; at < data.length; at += 4) sum += data[at] - data[at + 1];
    return sum / (data.length / 4);
})()`;
/** What the hotkey for that runs (cache script 7434). */
const TAP_TO_DROP = "void window.osrsClient.runClientScriptWithInts(7434, [])";

const MENU = "[...document.querySelectorAll('.menu button')].map((each) => each.innerText.trim())";
const CANCEL = "(() => { const { x, y, width, height } = [...document.querySelectorAll('.menu button')].at(-1).getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()";

/** `travels` is whether to go to one of the bots as well. */
export async function playOnSecondScreen({ run, on, until, say, travels = false }) {
    await until("the panels on the second screen", async () => await on.run("Boolean(document.querySelector('nav button'))").catch(() => false) && await on.run(COLOURS) > 200, 60_000);
    const { arrangement: { scale, panels, orbs }, ratio, tabs } = await on.run(`({
        arrangement: JSON.parse(document.querySelector("canvas").dataset.arrangement), ratio: devicePixelRatio,
        tabs: Object.fromEntries([...document.querySelectorAll("nav button")].map((tab) => { const { x, y, width, height } = tab.getBoundingClientRect(); return [tab.ariaLabel, [x + width / 2, y + height / 2]]; })),
    })`);
    const slots = (await run(SLOTS)).map(({ x, y }) => [(panels.at(-1).x + (7 + x) * scale) / ratio, (panels.at(-1).y + (7 + y) * scale) / ratio]);
    const state = () => run(STATE);
    const slotOf = async (item) => Number(Object.entries((await state()).pack).find(([, each]) => each === item)?.[0]);
    const menu = () => on.run(MENU);
    const noMenu = async () => (await menu()).length === 0;
    /** Touches until it has worked. A page drawn without a graphics chip may take a short touch for a long one, which opens the menu. */
    const make = async (what, look, ...touch) => {
        for (let tries = 1; ; tries++) {
            await on.touch(...touch);
            try {
                return await until(what, look, 12_000);
            } catch (error) {
                if (tries === 3) throw error;
                say(`second screen: touched for ${what} in vain`);
            }
            if (!await noMenu()) await on.touch(await on.run(CANCEL));
        }
    };
    const has = (test) => async () => test(await state());
    assert.equal(panels.length, 2, "two panels side by side");
    await on.shoot("second-screen");

    await make("the sword in hand", has(({ worn }) => worn.includes(SWORD)), slots[await slotOf(SWORD)]);
    await sleep(700);
    await on.shoot("second-screen-worn");

    const { runs } = await state();
    await make("another pace", has((now) => now.runs !== runs), [(orbs[2].x + 40 * scale) / ratio, (orbs[2].y + 17 * scale) / ratio]);

    const net = await slotOf(NET);
    const options = await make("the menu", async () => { const all = await menu(); return all.length > 1 && all; }, slots[net], { holdMs: 1000 });
    assert.deepEqual(options, ["Use Small fishing net", "Drop Small fishing net", "Examine Small fishing net", "Cancel"]);
    await on.shoot("second-screen-menu");
    await make("the menu closing", noMenu, await on.run(CANCEL));

    await make("the net in the last slot", has(({ pack }) => pack[27] === NET), slots[net], { to: slots[27] });

    await run(TAP_TO_DROP);
    await until("the red over an inventory that drops at a tap", async () => await on.run(RED) > 50, 15_000);
    await on.shoot("second-screen-drops");
    await make("the pot on the ground", has(({ pack }) => !Object.values(pack).includes(POT)), slots[await slotOf(POT)]);
    await run(TAP_TO_DROP);
    await until("the stone again", async () => await on.run(RED) < 30, 15_000);

    for (const tab of ["Combat", "Prayer", "Magic"]) {
        await make(tab, () => on.run(`document.querySelector('[aria-label="${tab}"]').ariaPressed === "true"`), tabs[tab]);
        await sleep(1200);
        await on.shoot(`second-screen-${tab.toLowerCase()}`);
    }
    const bots = await make("the bots", async () => { const all = await on.run("[...document.querySelectorAll('.others li')].map((each) => each.innerText.split('\\n'))"); return all.length > 0 && all; }, tabs.Bots);
    assert.ok(bots.every((each) => each.length === 3 && each.every(Boolean)), `each has a name, a place and something to do: ${bots[0]}`);
    await on.shoot("second-screen-bots");
    if (travels) {
        const middle = (selector) => on.run(`(() => { const { x, y, width, height } = ${selector}.getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()`);
        const from = await run(TILE);
        await make("what can be done with a bot", async () => (await menu()).length === 3, await middle("document.querySelector('.others li button')"));
        assert.deepEqual(await menu(), [`Go to ${bots[0][0]}`, `Bring here ${bots[0][0]}`, "Cancel"]);
        await on.touch(await middle("document.querySelector('.menu button')"));
        const to = await until(`the way to ${bots[0].join(", ")}`, async () => { const now = await run(TILE); return now !== from && now; }, 30_000);
        say(`second screen: went from ${from} to ${bots[0][0]}, at ${to}`);
    }
    await on.touch(tabs["Worn equipment"]);
    say(`second screen: wielded the sword, went from ${runs ? "running to walking" : "walking to running"}, opened a menu, moved the net to the last slot, dropped the pot at a tap and saw ${bots.length} bots, the first of them ${bots[0].join(", ")}`);
}
