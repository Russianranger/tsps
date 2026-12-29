/**
 * The controller's part of the emulator test: plays the game with a virtual one (virtual-pad.mjs), gives one of its
 * buttons something else to do in the launcher, and pulls it out while a stick is still pushed.
 */
import assert from "node:assert/strict";
import { inFront, make, say, screenshot, shellOr, sleep, until } from "./emulator.mjs";
import { VirtualPad } from "./virtual-pad.mjs";

/** The side panels, by the interface each one shows. */
const PANELS = { combat: 593, skills: 320, quests: 629, inventory: 149, equipment: 387, prayer: 541, magic: 218 };

/** The panel that Y opens, until it gets something else to do in the launcher. */
let panelOfY = "inventory";

/** The mouse's speed at a full push, in the page's pixels a millisecond (Controller.kt). */
const FULL_PUSH = 0.675;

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

/** What a page heard since the last time it was asked. */
export const heardBy = (page) => page.run(`${LISTEN} window.heard.events.splice(0)`);

/** What the client makes of it. Its camera's pitch is in units of its own, 2048 to a full turn. */
const STATE = `(() => {
    const { camera, menuOpen, varManager, inputManager, widgetManager, playerEcs, controlledPlayerServerId } = window.osrsClient;
    const me = playerEcs.getIndexForServerId(controlledPlayerServerId);
    return {
        tile: [playerEcs.getX(me) >> 7, playerEcs.getY(me) >> 7].join(), menu: menuOpen, tab: varManager.getVarcInt(171), shift: inputManager.shiftDown,
        panel: Object.entries(${JSON.stringify(PANELS)}).filter(([, group]) => { const pane = widgetManager.getContainerUidForGroup(group); return pane !== undefined && !widgetManager.isEffectivelyHidden(pane); }).map(([name]) => name).join(" and "),
        pitch: Math.round(camera.pitch), zoom: Math.round(camera.viewportZoom), map: [...widgetManager.interfaceParents.values()].some((parent) => parent?.group === 595),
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

/** The widgets by the minimap that can be pressed, for when the world map's is not found. */
const ORBS = `[...window.osrsClient.widgetManager.interfaceParents.values()].filter((parent) => [160, 895, 897, 898].includes(parent?.group)).flatMap(({ group }) => [...window.osrsClient.widgetManager.getGroup(group).widgetsByUid.values()]).filter(({ actions }) => actions?.some(Boolean)).map(({ uid, actions }) => (uid >>> 16) + ":" + (uid & 65535) + " " + actions.join("/")).join(", ")`;

export async function plugIn(kind) {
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
        return heardBy(this.page);
    }

    /** Waits for exactly these events since the last time the page was asked. */
    async hears(...wanted) {
        const all = [];
        await until(wanted.join(", "), async () => { all.push(...await this.heard()); return all.length >= wanted.length; }, 10_000, 200)
            .catch((error) => { throw new Error(`${error.message}, only ${all.join(", ") || "nothing"}`); });
        assert.deepEqual(all, wanted);
    }

    async push(side, x, y, ms) {
        this.pad.stick(side, x, y);
        await sleep(ms);
        this.pad.stick(side, 0, 0);
    }

    async steer(x, y) {
        for (const giveUp = Date.now() + 90_000; Date.now() < giveUp;) { // a push is only as exact as the emulator draws often
            const at = await this.mouse() ?? { x, y: y + 50 };
            const far = Math.hypot(x - at.x, y - at.y);
            if (far < 4) return;
            // By Pad.kt the speed grows with the square of what is past the dead zone.
            const ms = Math.max(250, far / FULL_PUSH);
            const push = 0.14 + 0.83 * Math.sqrt(far / ms / FULL_PUSH);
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

/**
 * `game` is the game's page, on screen when this begins and when it ends; `kind` is one of virtual-pad.mjs, and `only` the
 * steps wanted, when that is not all of them. A step that goes wrong does not keep the others from being tried.
 */
export async function playWithController(game, launcher, kind, only) {
    let pad = await plugIn(kind);
    let hands = new Hands(game, pad);
    const { width, height } = await game.run("({ width: innerWidth, height: innerHeight })");
    const state = () => game.run(STATE);
    const soon = (what, test) => until(what, async () => test(await state()), 20_000, 200);
    /** The camera glides out when nothing turns it any more, which takes a slow emulator a while. */
    const rest = () => until("the camera's rest", async () => await game.run(TURNING) === 0, 10_000, 200);
    /** A value once it stands still: the zoom glides. */
    const settled = async (what) => {
        for (let last; ;) {
            const now = (await state())[what];
            if (now === last) return now;
            last = now;
            await sleep(700);
        }
    };
    const opens = async (button, panel) => {
        await pad.press(button);
        await soon(`${button} opening ${panel}`, (now) => now.panel === panel);
    };
    /** Back to where every step begins: in the game, with nothing open. */
    const clear = async () => {
        if (!inFront("GameActivity")) await launcher.run('window.tsps.request("play")');
        await until("the game in front", () => inFront("GameActivity"), 20_000, 500);
        await hands.mouse(); // it draws again
        for (let tries = 0; tries < 5; tries++) {
            await sleep(2000);
            const { menu, map, panel } = await state();
            if (!menu && !map && !panel) break;
            await pad.press("b");
        }
        await rest();
    };
    const wrong = [];
    let mistakes = 0;
    /** Now and then the emulator stands still for so long that a button comes too late or counts twice. So a step may be tried `times` times. */
    const step = async (what, run, times = 2) => {
        for (let tries = 1; !only || only.includes(what); tries++) {
            try {
                return say(`controller, ${what}: ${await run()}`);
            } catch (error) {
                say(`controller, ${what}: WRONG, ${error.message}; ${JSON.stringify(await state().catch(() => null))}`);
                screenshot(`pad-wrong-${++mistakes}`);
                if (tries === times) return wrong.push(what);
                await clear();
            }
        }
    };

    await step("right stick", async () => {
        await hands.heard();
        await hands.push("right", 0.5, -0.5, 300);
        const at = await until("the mouse appearing", () => hands.mouse(), 10_000, 200);
        const [right, up] = [Math.round(at.x - width / 2), Math.round(height / 2 - at.y)];
        assert.ok(right > 40 && up > 40 && Math.abs(right - up) < 5, `it went ${right} px right and ${up} px up`);
        await sleep(1500); // the emulator draws a few frames a second
        screenshot("pad-mouse");
        return `the mouse went from the middle ${right} px right and ${up} px up in 0.3 s`;
    });
    await step("right trigger", async () => {
        const from = (await state()).tile;
        for (const [x, y] of [[0.4, 0.8], [0.3, 0.6], [0.62, 0.72], [0.5, 0.35]]) {
            await hands.steer(width * x, height * y);
            await hands.heard();
            await pad.press("r2");
            await hands.hears("mousedown 0", "mouseup 0"); // the left button of a real mouse
            await sleep(5000);
            const to = (await state()).tile;
            if (to !== from) return `walked from ${from} to ${to}`;
        }
        throw new Error(`still at ${from}`);
    });
    await step("left trigger", async () => {
        await hands.steer(width * 0.5, height * 0.4);
        await hands.heard();
        await pad.press("l2");
        await hands.hears("mousedown 2", "mouseup 2"); // the right one
        await soon("a menu", (now) => now.menu);
        await sleep(1500);
        screenshot("pad-menu");
        await hands.steer(width * 0.2, height * 0.85);
        if ((await state()).menu) await pad.press("r2");
        await soon("the menu closing", (now) => !now.menu);
        return "opened the menu";
    });
    await step("left stick", async () => {
        const turning = {};
        for (const [name, x] of [["full", 1], ["half", 0.55], ["left", -1]]) {
            pad.stick("left", x, 0);
            await sleep(700);
            turning[name] = await game.run(TURNING);
            pad.stick("left", 0, 0);
            await rest();
        }
        await game.run(ARROW("keydown"));
        await sleep(700);
        turning.arrow = await game.run(TURNING);
        await game.run(ARROW("keyup"));
        const all = JSON.stringify(turning);
        assert.ok(turning.full * turning.arrow > 0 && turning.full * turning.left < 0, `right is where the right arrow key turns: ${all}`);
        assert.ok(turning.half * turning.full > 0 && Math.abs(turning.full) > Math.abs(turning.half) * 1.5, `further is faster: ${all}`);
        await hands.push("left", 0, 1, 1200);
        const low = await settled("pitch");
        pad.stick("left", 0, -1); // as long as it takes: this slow, a game may not draw one frame in a second
        try {
            await soon("up raising the camera", (now) => now.pitch > low);
        } finally {
            pad.stick("left", 0, 0);
        }
        return `the camera turns ${all} units a second, and rises from ${low} to ${await settled("pitch")}`;
    });
    await step("shoulder buttons", async () => {
        await hands.steer(width * 0.5, height * 0.5);
        await hands.heard();
        const zooms = [];
        for (const button of ["l1", "r1"]) {
            for (let times = 0; times < 3; times++) {
                await pad.press(button);
                await sleep(150);
            }
            zooms.push(await settled("zoom"));
        }
        assert.deepEqual([...new Set(await hands.heard())], ["wheel down", "wheel up"]);
        assert.ok(zooms[1] > zooms[0], `L1 zooms out and R1 in: ${zooms}`);
        return `zoomed from ${zooms.join(" to ")}`;
    });
    await step("panels", async () => {
        const first = await state();
        for (const [button, panel] of [["y", panelOfY], ["right", "magic"], ["down", "equipment"], ["left", "combat"], ["up", "prayer"]]) {
            await opens(button, panel);
            await sleep(3000);
            screenshot(`pad-${panel}`);
        }
        await pad.press("up");
        await soon("up closing it again", (now) => now.panel === "");
        await opens("y", panelOfY);
        await pad.press("b");
        await soon("b closing it", (now) => now.panel === "");
        return `from ${first.panel || "none"} (${first.tab} marked as open) to each of them, and none again`;
    });
    await step("held Shift", async () => {
        pad.set("x", true);
        await soon("Shift", (now) => now.shift);
        await hands.push("right", 0.5, 0, 300);
        await sleep(700);
        assert.equal((await state()).shift, true, "still held while the mouse moves");
        pad.set("x", false);
        await soon("Shift let go", (now) => !now.shift);
        await hands.heard();
        await pad.press("a");
        await until("Space", async () => (await hands.heard()).includes("keydown Space"), 10_000, 200);
        return "held as long as X is, and A is Space";
    });
    await step("world map", async () => {
        await pad.press("r3");
        await until("the mouse in the middle", async () => { const { x, y } = await hands.mouse(); return Math.abs(x - width / 2) < 2 && Math.abs(y - height / 2) < 2; }, 10_000, 200);
        await pad.press("start");
        await soon("the map", (now) => now.map).catch(async (error) => { throw new Error(`${error.message}; there are ${await game.run(ORBS)}`); });
        await sleep(5000);
        screenshot("pad-world-map");
        await pad.press("start");
        await soon("start closing it", (now) => !now.map);
        await pad.press("start");
        await soon("the map again", (now) => now.map);
        await pad.press("b");
        await soon("b closing it", (now) => !now.map);
        return "Start opens it, Start and B close it";
    });
    await step("launcher", async () => {
        await pad.press("select");
        await until("the launcher", () => inFront("LauncherActivity"), 10_000, 500);
        const [known] = await until("the controller in the world's state", async () => (await launcher.world()).game?.controllers, 10_000, 500);
        assert.ok(known.startsWith(pad.name), known);
        await changeButton(launcher, pad);
        await until("the game again", () => inFront("GameActivity"), 10_000, 500);
        await hands.mouse(); // it draws again; this slow, Android would take it for dead if a button came before that
        await opens("y", panelOfY);
        return `Y got something else to do and does it. A problem report says: ${known}`;
    });
    if (!inFront("GameActivity")) await launcher.run('window.tsps.request("play")');
    await hands.mouse();
    await step("unplugged", async () => {
        pad.stick("left", 1, 0);
        pad.set("x", true);
        await soon("Shift", (now) => now.shift);
        pad.unplug();
        await soon("Shift let go", (now) => !now.shift);
        await rest();
        const turning = await game.run(TURNING);
        assert.equal(turning, 0, `the camera still turns by ${turning}`);
        return "nothing stays held";
    }, 1);
    await step("one that Android does not know", async () => {
        pad = await plugIn("stranger");
        hands = new Hands(game, pad);
        await hands.push("right", 0.5, 0.5, 300);
        const before = await until("the mouse", () => hands.mouse(), 10_000, 200);
        await hands.heard();
        await hands.push("right", -0.6, -0.6, 300);
        await sleep(500);
        const after = await hands.mouse();
        assert.ok(after.x < before.x && after.y < before.y, `left and up from ${JSON.stringify(before)} is ${JSON.stringify(after)}`);
        assert.deepEqual(await hands.heard(), [], "its triggers rest");
        await pad.press("l2");
        await hands.hears("mousedown 2", "mouseup 2");
        await pad.press("r2");
        await hands.hears("mousedown 0", "mouseup 0");
        return "its stick and triggers were found";
    }, 1);
    pad.unplug();
    assert.deepEqual(wrong, [], "with a controller");
}

/** The world's own panel knows nothing of controllers: there one is a mouse with a wheel, and B goes back. */
export async function browseWithController(panel) {
    const pad = await plugIn("handheld");
    const hands = new Hands(panel, pad);
    await hands.heard(); // the page listens from here on
    await make("the mouse on the panel", () => hands.push("right", 0.5, 0.3, 300), () => hands.mouse());
    await make("the wheel", () => pad.press("l1"), async () => (await hands.heard()).includes("wheel down"));
    screenshot("panel");
    await make("the way back from the panel", () => pad.press("b"), () => inFront("LauncherActivity"));
    pad.unplug();
}

/** In the launcher: opens the controls with the mouse, has Y open the skills, and goes back into the game. */
async function changeButton(launcher, pad) {
    const hands = new Hands(launcher, pad);
    const shows = (what, test) => until(what, () => launcher.run(test), 10_000, 200);
    await hands.click("[data-tab=controls]");
    await shows("the controls", "document.querySelector('h1')?.textContent === 'Controls'");
    await sleep(1500);
    screenshot("pad-controls");
    const changed = "document.querySelector('[data-button=y]').textContent.endsWith('Skills')";
    if (!await launcher.run(changed)) { // as it is when this is tried once more
        await hands.click("[data-button=y]");
        await shows("the choice", "Boolean(document.querySelector('[data-modal]'))");
        await pad.press("right");
        await shows("the next one", "document.activeElement.dataset.value === 'skills'");
        await sleep(1500);
        screenshot("pad-choice");
        await pad.press("a");
        await shows("the change", changed);
    }
    panelOfY = "skills";
    await pad.press("b");
    await shows("the first screen", "Boolean(document.querySelector('[data-action=play]'))");
    await hands.push("left", 0, 1, 150); // here the stick is a D-pad
    await shows("the focus on the way back", "document.activeElement.dataset.action === 'play'");
    // A stick that is let go late has gone further by then.
    await sleep(2000);
    await launcher.run("document.querySelector('[data-action=play]').focus()");
    await pad.press("a");
}
