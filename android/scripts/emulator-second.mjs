/**
 * The second screen's part of the emulator test. Android can pretend to have another display, which here gets the size of
 * the AYN Thor's lower one. The game has to show its side panels there, and the controller has to work the game whichever
 * screen was touched last.
 */
import assert from "node:assert/strict";
import { Page, inFront, make, processOf, say, screenshot, shell, shellOr, sleep, until } from "./emulator.mjs";
import { plugIn } from "./emulator-pad.mjs";
import { playOnSecondScreen } from "./second-screen.mjs";

const DISPLAY = "1240x1080/320";
const WINDOW = "about:blank";
/** On a Thor the home screen lies under the panels, and has the controller as soon as they do not take it. Here it is this. */
const UNDERNEATH = "com.android.settings";
const displays = () => [...shellOr("dumpsys window displays").matchAll(/Display: mDisplayId=(\d+)/g)].map(([, id]) => Number(id));
const isShown = async () => (await Page.list()).some(({ url }) => url === WINDOW);
/** The display to which Android sends the controller. */
const focused = () => Number(/mTopFocusedDisplayId=(\d+)/.exec(shellOr("dumpsys window | grep mTopFocusedDisplayId"))?.[1]);
/** Touches the first screen, at a fraction of its width and height that is free of the picture of the other one. */
function touchFirst(x, y) {
    const [width, height] = shell("wm size").match(/(\d+)x(\d+)/).slice(1).map(Number).sort((a, b) => b - a); // it lies on its side
    shell(`input -d 0 tap ${Math.round(width * x)} ${Math.round(height * y)}`);
}

/** Shift is held on the controller for what a finger touches, and that touch takes the focus from one screen to the other. */
async function holdShift(game, touchSecond, display) {
    const held = () => game.run("window.osrsClient.inputManager.shiftDown");
    await make("the first screen having the controller", () => touchFirst(0.62, 0.72), () => focused() === 0);
    const pad = await plugIn("handheld");
    try {
        pad.set("x", true);
        await until("Shift", held, 10_000, 200);
        await make("the second screen having it", touchSecond, () => focused() === display);
        await sleep(1500);
        assert.equal(await held(), true, "a held button stays held when the other screen is touched");
        pad.set("x", false);
        await until("Shift let go", async () => !await held(), 10_000, 200);
    } finally {
        pad.unplug();
    }
}

/** The chat is on the first screen. Its keyboard has to come there while the second one has the focus. */
async function typeOnScreen(game, display) {
    const isUp = () => /mInputShown=true/.test(shellOr("dumpsys input_method"));
    shell("settings put secure show_ime_with_hard_keyboard 1");
    try {
        assert.equal(focused(), display, "the second screen has the focus");
        await make("the keyboard on the screen", () => game.run("window.osrsClient.mobileChatKeyboard.show()"), isUp);
        await sleep(2000);
        const typed = () => game.run("document.querySelector('[data-mobile-chat-input]').value");
        const before = await typed();
        await make("a letter", () => touchFirst(0.5, 0.78), async () => await typed() !== before);
        screenshot("second-screen-keyboard");
        const after = await typed();
        await game.run("window.osrsClient.mobileChatKeyboard.hide()");
        await until("the keyboard going", () => !isUp(), 10_000, 300);
        return after;
    } finally {
        shellOr("settings delete secure show_ime_with_hard_keyboard");
    }
}

/** The app notes in the log how many of the controller's clicks it made and how many the game's page heard. */
async function clicksInTheLog(launcher) {
    const lines = async () => (await launcher.run("window.tsps.lines()")).filter((line) => /controller/i.test(line));
    const said = await until("the clicks in the log", async () => (await lines()).findLast((line) => line.includes("has clicked")), 10_000, 500);
    const [made, heard] = /clicked (\d+) times.* heard (\d+)/.exec(said).slice(1).map(Number);
    assert.ok(made > 0 && heard >= made, said);
    return [...new Set(await lines())];
}

/**
 * `inTheGame` gives the page of the game that has just been opened, signed in, and `crash` that of the one that comes after a
 * crash. `steps` takes the game through some of the controller's steps.
 */
export async function playOnTwoScreens(launcher, inTheGame, crash, steps) {
    shell(`settings put global overlay_display_devices ${DISPLAY}`);
    try {
        const display = await until("the second display", () => displays().find((id) => id !== 0), 20_000, 500);
        // Android draws it over a part of the first, where a finger would move it about: the launcher is not worked by touch here.
        const play = async () => {
            await launcher.run('window.tsps.request("play")');
            await until("the game in front", () => inFront("GameActivity"), 30_000, 500);
        };
        await launcher.run("window.before = true; location.reload()").catch(() => {});
        await until("a launcher that knows of it", () => launcher.run("!window.before && Boolean(window.tsps?.ready)").catch(() => false), 30_000);
        // First for a game that was open before there was a second screen, then for one that is opened with it.
        await play();
        (await inTheGame()).close();
        (await Page.find(WINDOW, 30_000)).close();
        screenshot("second-screen-plugged-in");
        const before = processOf(":game");
        shell(`su 0 kill -9 ${before}`);
        await until("the end of the game", () => processOf(":game") !== before && inFront("LauncherActivity"), 15_000, 300);
        await play();
        const game = await inTheGame();
        const second = await Page.find(WINDOW, 30_000);
        const ratio = await second.run("devicePixelRatio");
        assert.equal(await second.run("[innerWidth, innerHeight].map((side) => Math.round(side * devicePixelRatio)).join('x')"), DISPLAY.split("/")[0], "it has the whole display");
        await until("the game's fonts", () => second.run("[...document.fonts].filter(({ status }) => status === 'loaded').length === 2"), 30_000, 500);
        assert.equal(focused(), 0, "the first screen has the controller before any touch");
        await steps(game, ["right trigger"]);
        await make("something else under the panels", () => shell(`am start --display ${display} -a android.settings.SETTINGS -p ${UNDERNEATH}`), () => focused() === display);
        await steps(game, ["right trigger"]);
        const pixels = (at) => at.map((each) => Math.round(each * ratio)).join(" ");
        const on = {
            run: (expression) => second.run(expression), shoot: screenshot,
            async touch(at, { holdMs = 0, to } = {}) {
                if (to) shell(`input -d ${display} swipe ${pixels(at)} ${pixels(to)} 1500`);
                else if (holdMs) shell(`input -d ${display} swipe ${pixels(at)} ${pixels(at)} ${holdMs * 2}`);
                else shell(`input -d ${display} tap ${pixels(at)}`);
            },
        };
        await playOnSecondScreen({ run: (expression) => game.run(expression), until: (what, look, limitMs) => until(what, look, limitMs * 2, 400), say, on });
        const tab = await second.run("(() => { const { x, y, width, height } = document.querySelector('[aria-label=Skills]').getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()");
        await holdShift(game, () => on.touch(tab), display);
        await steps(game, ["right trigger", "left trigger", "left stick", "shoulder buttons", "panels", "held Shift", "world map"]);
        const typed = await typeOnScreen(game, display);
        assert.equal(focused(), display, "the screen that was touched last has the controller all the time");
        say(`second screen: the controller comes in there and works the game, a held button stays held, and the first screen's keyboard typed "${typed}"`);
        second.close();
        // One page draws both screens, so a crash takes the panels too.
        const again = await crash(game);
        await until("the panels, back with the game", isShown, 30_000, 500);
        again.close();
        shell("input keyevent KEYCODE_BACK");
        await until("the second screen going with the game", async () => !await isShown(), 15_000, 500);
        await play();
        const last = await inTheGame();
        await steps(last, ["right trigger"]);
        last.close();
        shell("input keyevent KEYCODE_BACK");
        for (const line of await clicksInTheLog(launcher)) say(`log: ${line}`);

        await launcher.run("document.querySelector('[data-tab=settings]').click()");
        await until("the switch", () => launcher.run("document.querySelector('[data-action=second-screen]')?.ariaChecked === 'true'"), 10_000, 300);
        await launcher.run("document.querySelector('[data-action=second-screen]').click()");
        await until("the choice", () => launcher.run("document.querySelector('[data-action=second-screen]').ariaChecked === 'false'"), 10_000, 300);
        await play();
        await sleep(5000);
        assert.equal(await isShown(), false, "it stays away when it is switched off");
        shell("input keyevent KEYCODE_BACK");
        say("second screen: the panels came back after a crash, and left with the game and when they were switched off");
    } finally {
        shellOr(`am force-stop ${UNDERNEATH}`); // or it would move to the first screen
        shellOr("settings delete global overlay_display_devices");
    }
}
