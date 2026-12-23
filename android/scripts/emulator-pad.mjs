/**
 * The controller's part of the emulator test: plays the game with a virtual one (virtual-pad.mjs), gives one of its
 * buttons something else to do in the launcher, and pulls it out while a stick is still pushed.
 */
import assert from "node:assert/strict";
import { say, screenshot, shellOr, sleep, until } from "./emulator.mjs";
import { VirtualPad } from "./virtual-pad.mjs";

const TABS = { combat: 0, skills: 1, quests: 2, inventory: 3, equipment: 4, prayer: 5, magic: 6 };

/** Has a page write down where the mouse is and what else it hears; anything a script made up is marked as such. */
const LISTEN = `(() => {
    if (window.heard) return;
    const heard = window.heard = { mouse: null, events: [] };
    const listen = (type, what) => addEventListener(type, (event) => heard.events.push(type + " " + what(event) + (event.isTrusted ? "" : " by a script")), true);
    addEventListener("mousemove", (event) => { heard.mouse = { x: event.clientX, y: event.clientY }; }, true);
    listen("mousedown", (event) => event.button);
    listen("mouseup", (event) => event.button);
    listen("wheel", (event) => (event.deltaY < 0 ? "up" : "down"));
    for (const type of ["keydown", "keyup"]) listen(type, (event) => [event.ctrlKey && "ctrl", event.shiftKey && "shift", event.code || event.key].filter(Boolean).join("+"));
})();`;

/** What the client makes of it. Yaw and pitch are in its own units, 2048 to a full turn. */
const STATE = `(() => {
    const { camera, menuOpen, varManager, inputManager, playerEcs, controlledPlayerServerId } = window.osrsClient;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    return {
        tile: [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(), menu: menuOpen, tab: varManager.getVarcInt(171), shift: inputManager.shiftDown,
        pitch: camera.pitch, zoom: camera.viewportZoom,
    };
})()`;

/** How fast the camera turns, in units a second, measured over a second and a half from picture to picture. */
const TURNING = `new Promise((done) => {
    const { camera } = window.osrsClient;
    let first = 0, last = camera.yaw, turned = 0;
    const look = (now) => {
        if (first) turned += ((camera.yaw - last + 3072) % 2048) - 1024;
        else first = now;
        last = camera.yaw;
        if (now - first < 1500) requestAnimationFrame(look);
        else done(Math.round(turned / (now - first) * 1000));
    };
    requestAnimationFrame(look);
})`;

const ARROW = (type) => `document.querySelector("canvas").dispatchEvent(new KeyboardEvent("${type}", { code: "ArrowRight", key: "ArrowRight", keyCode: 39, bubbles: true }))`;

const inFront = (screen) => shellOr("dumpsys activity activities").match(/ResumedActivity.*/g)?.some((line) => line.includes(screen));

async function plugIn(kind) {
    const pad = new VirtualPad(kind);
    try {
        await until(`finding the ${pad.name}`, () => shellOr("dumpsys input").includes(pad.name), 20_000, 500);
    } catch (error) {
        throw new Error(`${error.message}; uinput said: ${pad.said || "nothing"}`);
    }
    await sleep(500);
    return pad;
}

/** A controller at a page. To hit something the mouse is steered by what the page says of it, as a player does by eye. */
class Hands {
    constructor(page, pad) {
        this.page = page;
        this.pad = pad;
    }

    /** Where the mouse has come to rest, by what the page draws; null before its first move. */
    async mouse() {
        for (let last; ;) {
            const now = await this.page.run(`${LISTEN} new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(JSON.stringify(window.heard.mouse)))))`);
            if (now === last) return JSON.parse(now);
            last = now;
        }
    }

    /** What the page heard since the last time it was asked. */
    heard() {
        return this.page.run(`${LISTEN} window.heard.events.splice(0)`);
    }

    async push(side, x, y, ms) {
        this.pad.stick(side, x, y);
        await sleep(ms);
        this.pad.stick(side, 0, 0);
    }

    async steer(x, y) {
        for (let pushes = 0; pushes < 15; pushes++) {
            const at = await this.mouse() ?? { x, y: y + 50 };
            const far = Math.hypot(x - at.x, y - at.y);
            if (far < 4) return;
            // By Pad.kt a full push makes 0.9 px a ms, and the speed grows with the square of what is past the dead zone.
            const ms = Math.max(250, far / 0.9);
            const push = 0.14 + 0.83 * Math.sqrt(far / ms / 0.9);
            await this.push("right", ((x - at.x) / far) * push, ((y - at.y) / far) * push, ms);
        }
        throw new Error(`The mouse should be at ${Math.round(x)}, ${Math.round(y)} and is at ${JSON.stringify(await this.mouse())}`);
    }

    async click(selector) {
        const at = await this.page.run(`(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
        await this.steer(at.x, at.y);
        await this.pad.press("r2");
    }
}

/** `game` is the game's page, on screen when this begins and when it ends; `kind` is one of virtual-pad.mjs. */
export async function playWithController(game, launcher, kind) {
    let pad = await plugIn(kind);
    let hands = new Hands(game, pad);
    const { width, height } = await game.run("({ width: innerWidth, height: innerHeight })");
    const state = () => game.run(STATE);
    const opens = async (button, tab) => {
        await pad.press(button);
        await until(`${button} to open ${tab}`, async () => (await state()).tab === TABS[tab], 10_000, 200);
    };

    await hands.heard();
    await hands.push("right", 0.5, -0.5, 300);
    const start = await until("the mouse to appear", () => hands.mouse(), 10_000, 200);
    const [right, up] = [start.x - width / 2, height / 2 - start.y];
    say(`right stick: 0.3 s to the upper right took the mouse ${Math.round(right)} px right and ${Math.round(up)} px up`);
    assert.ok(right > 40 && up > 40 && Math.abs(right - up) < 5, "from the middle");
    await sleep(1500); // the emulator draws a few frames a second
    screenshot("pad-mouse");

    const from = (await state()).tile;
    let to = from;
    for (const [x, y] of [[0.4, 0.8], [0.3, 0.6], [0.62, 0.72], [0.5, 0.35]]) {
        await hands.steer(width * x, height * y);
        await hands.heard();
        await pad.press("r2");
        await sleep(6000);
        assert.deepEqual(await hands.heard(), ["mousedown 0", "mouseup 0"], "the right trigger is the left button of a real mouse");
        if ((to = (await state()).tile) !== from) break;
    }
    assert.notEqual(to, from, "the right trigger on the ground walks there");
    say(`right trigger: walked from ${from} to ${to}`);

    await hands.steer(width * 0.5, height * 0.4);
    await hands.heard();
    await pad.press("l2");
    await until("the menu under the left trigger", async () => (await state()).menu, 10_000, 200);
    assert.deepEqual(await hands.heard(), ["mousedown 2", "mouseup 2"], "the left trigger is the right button");
    await sleep(1500);
    screenshot("pad-menu");
    await hands.steer(width * 0.2, height * 0.85);
    if ((await state()).menu) await pad.press("r2");
    await until("the menu to close", async () => !(await state()).menu, 10_000, 200);

    const turning = {};
    for (const [name, x] of [["full", 1], ["half", 0.55], ["rest", 0], ["other way", -1]]) {
        pad.stick("left", x, 0);
        await sleep(700);
        turning[name] = await game.run(TURNING);
    }
    pad.stick("left", 0, 0);
    await sleep(700);
    await game.run(ARROW("keydown"));
    await sleep(700);
    turning.arrow = await game.run(TURNING);
    await game.run(ARROW("keyup"));
    say(`left stick: the camera turns by ${JSON.stringify(turning)} units a second`);
    assert.equal(turning.rest, 0);
    assert.ok(turning.full * turning.arrow > 0 && turning.full * turning["other way"] < 0, "right is right, as with the arrow keys");
    assert.ok(Math.abs(turning.full) > Math.abs(turning.half) * 1.5 && turning.half * turning.full > 0, "and further is faster");
    await hands.push("left", 0, 1, 1200);
    await sleep(700);
    const low = (await state()).pitch;
    await hands.push("left", 0, -1, 1200);
    await sleep(700);
    const high = (await state()).pitch;
    assert.ok(high > low, `up raises the camera: ${low} to ${high}`);

    await hands.steer(width * 0.5, height * 0.5);
    await hands.heard();
    const zoomed = async (button) => { for (let turn = 0; turn < 3; turn++) { await pad.press(button); await sleep(150); } await sleep(1000); return (await state()).zoom; };
    const out = await zoomed("l1");
    const near = await zoomed("r1");
    assert.deepEqual([...new Set(await hands.heard())], ["wheel down", "wheel up"]);
    assert.ok(near > out, `L1 zooms out and R1 in: ${out} and ${near}`);
    say(`camera: height ${Math.round(low)} to ${Math.round(high)}, zoom ${Math.round(out)} to ${Math.round(near)}`);

    await opens("up", "prayer");
    await opens("b", "inventory");
    await opens("right", "magic");
    await opens("down", "equipment");
    await opens("left", "combat");
    await opens("y", "skills");
    await sleep(1000);
    screenshot("pad-panel");

    pad.set("x", true);
    await until("Shift", async () => (await state()).shift, 5_000, 200);
    await hands.push("right", 0.5, 0, 300);
    await sleep(700);
    assert.equal((await state()).shift, true, "X keeps Shift down while the mouse moves");
    pad.set("x", false);
    await until("Shift to be let go", async () => !(await state()).shift, 5_000, 200);

    await pad.press("r3");
    await until("the mouse in the middle", async () => { const { x, y } = await hands.mouse(); return Math.abs(x - width / 2) < 2 && Math.abs(y - height / 2) < 2; }, 5_000, 200);
    await hands.heard();
    await pad.press("start");
    await sleep(3000);
    assert.deepEqual(await hands.heard(), ["keydown ctrl+ControlLeft", "keydown ctrl+KeyM", "keyup ctrl+KeyM", "keyup ControlLeft"]);
    screenshot("pad-world-map");
    await pad.press("b");
    say("the buttons open the panels, hold Shift, centre the mouse and open the world map");

    await pad.press("select");
    await until("the launcher", () => inFront("LauncherActivity"), 10_000, 500);
    const [known] = await until("the controller in the world's state", async () => (await launcher.world()).game?.controllers, 10_000, 500);
    assert.ok(known.startsWith(pad.name), known);
    say(`for a problem report: ${known}`);
    await changeButton(launcher, pad);
    await until("the game again", () => inFront("GameActivity"), 10_000, 500);
    await opens("y", "quests");
    say("gave Y something else to do in the launcher, and it does that in the game");

    pad.stick("left", 1, 0);
    pad.set("x", true);
    await until("Shift", async () => (await state()).shift, 5_000, 200);
    pad.unplug();
    await until("Shift to be let go", async () => !(await state()).shift, 15_000, 300);
    await sleep(1000);
    assert.equal(await game.run(TURNING), 0, "nothing stays held when the controller goes");

    pad = await plugIn("stranger");
    hands = new Hands(game, pad);
    const before = await hands.mouse();
    await hands.heard();
    await hands.push("right", -0.8, 0.8, 500);
    await sleep(500);
    const after = await hands.mouse();
    assert.ok(after.x < before.x && after.y > before.y, `left and down from ${JSON.stringify(before)} is ${JSON.stringify(after)}`);
    assert.deepEqual(await hands.heard(), [], "its triggers rest");
    await pad.press("l2");
    await sleep(300);
    await pad.press("r2");
    await sleep(1000);
    assert.deepEqual(await hands.heard(), ["mousedown 2", "mouseup 2", "mousedown 0", "mouseup 0"]);
    pad.unplug();
    say("unplugged it with a stick pushed: everything was let go; and one that Android does not know works as well");
}

/** The world's own panel knows nothing of controllers: there one is a mouse with a wheel, and B goes back. */
export async function browseWithController(panel) {
    const pad = await plugIn("handheld");
    const hands = new Hands(panel, pad);
    await hands.push("right", 0.7, 0.7, 400);
    await until("the mouse on the panel", () => hands.mouse(), 10_000, 200);
    await hands.heard();
    await pad.press("l1");
    await until("the wheel", async () => (await hands.heard()).includes("wheel down"), 5_000, 300);
    screenshot("panel");
    await pad.press("b");
    await until("the way back from the panel", () => inFront("LauncherActivity"), 10_000, 500);
    pad.unplug();
}

/** In the launcher: opens the controls with the mouse, has Y open the quests, and goes back into the game. */
async function changeButton(launcher, pad) {
    const hands = new Hands(launcher, pad);
    const shows = (what, test) => until(what, () => launcher.run(test), 10_000, 200);
    await hands.click("[data-tab=controls]");
    await shows("the controls", "document.querySelector('h1')?.textContent === 'Controls'");
    await sleep(1500);
    screenshot("pad-controls");
    await hands.click("[data-button=y]");
    await shows("the choice", "Boolean(document.querySelector('[data-modal]'))");
    await pad.press("right");
    await shows("the next one", "document.activeElement.dataset.value === 'quests'");
    await sleep(1500);
    screenshot("pad-choice");
    await pad.press("a");
    await shows("the change", "document.querySelector('[data-button=y]').textContent.endsWith('Quests')");
    await pad.press("b");
    await shows("the first screen", "Boolean(document.querySelector('[data-action=play]'))");
    await hands.push("left", 0, 1, 150); // here the stick is a D-pad
    await shows("the focus on the way back", "document.activeElement.dataset.action === 'play'");
    await pad.press("a");
}
