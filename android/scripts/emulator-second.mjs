/**
 * The second screen's part of the emulator test. Android can pretend to have another display, which here gets the size of
 * the AYN Thor's lower one. The game has to show its side panels there, and the controller has to work the game whichever
 * screen was touched last.
 */
import assert from "node:assert/strict";
import { Page, inFront, make, processOf, say, screenshot, shell, shellOr, sleep, until } from "./emulator.mjs";
import { heardBy, plugIn } from "./emulator-pad.mjs";
import { playOnSecondScreen } from "./second-screen.mjs";

const DISPLAY = "1240x1080/320";
const WINDOW = "about:blank";
/** On a Thor the home screen lies under the panels, and counts as the app in use while that screen has the focus. Here it is this. */
const UNDERNEATH = "com.android.settings";
const displays = () => [...shellOr("dumpsys window displays").matchAll(/Display: mDisplayId=(\d+)/g)].map(([, id]) => Number(id));
const isShown = async () => (await Page.list()).some(({ url }) => url === WINDOW);
/** The display to which Android sends the controller. */
const focused = () => Number(/mTopFocusedDisplayId=(\d+)/.exec(shellOr("dumpsys window | grep mTopFocusedDisplayId"))?.[1]);
/** Which window has the focus on each display. Android 13 gives the two of the emulator one focus, Android 15 gives the second one its own. */
const windows = () => shellOr("dumpsys window displays").split("Display: mDisplayId=").slice(1)
    .map((part) => `${parseInt(part)}: ${/mCurrentFocus=Window\{\S+ \S+ ([^\s}]+)/.exec(part)?.[1].split("/").at(-1) ?? "none"}`).join(", ");
/** Touches the first screen, at a fraction of its width and height that is free of the picture of the other one. */
function touchFirst(x, y) {
    const [width, height] = shell("wm size").match(/(\d+)x(\d+)/).slice(1).map(Number).sort((a, b) => b - a); // it lies on its side
    shell(`input -d 0 tap ${Math.round(width * x)} ${Math.round(height * y)}`);
}

/** Which processors the game and its page may use: Android has a bigger share for the app in use ("top-app"). */
const share = () => shellOr("for p in $(pgrep -f 'tsps[:]game|sandboxed[_]process'); do cat /proc/$p/cpuset; done").split("\n").join(" and ");

/** Shift is held on the controller for what a finger touches, and with that finger the focus goes there and comes back. */
async function holdShift(game, touchSecond, touched) {
    const held = () => game.run("window.osrsClient.inputManager.shiftDown");
    const pad = await plugIn("handheld");
    try {
        pad.set("x", true);
        await until("Shift", held, 10_000, 200);
        await heardBy(game);
        await make("a touch on the second screen", touchSecond, touched);
        await until("the focus back on the first screen", () => focused() === 0, 10_000, 300);
        await sleep(3000);
        assert.equal(await held(), true, `a held button stays held when the other screen is touched; the game heard ${await heardBy(game)}`);
        pad.set("x", false);
        await until("Shift let go", async () => !await held(), 10_000, 200);
    } finally {
        pad.unplug();
    }
}

/** The chat is on the first screen. A touch on the second one, which has the focus for that moment, can ask for the chat's keyboard. */
async function typeOnScreen(game, touchSecond) {
    const isUp = () => /mInputShown=true/.test(shellOr("dumpsys input_method"));
    shell("settings put secure show_ime_with_hard_keyboard 1");
    try {
        await make("the keyboard on the screen", async () => {
            await touchSecond();
            await game.run("window.osrsClient.mobileChatKeyboard.show()");
        }, isUp);
        await until("the focus back on the first screen", () => focused() === 0, 10_000, 300);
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

/** What the app notes in the log when the game is left: how many clicks the controller made and how many the game's page heard, and what the game had of the device. */
async function summary(launcher) {
    const last = (text) => until(`"${text}" in the log`, async () => (await launcher.run("window.tsps.lines()")).findLast((line) => line.includes(text)), 10_000, 500);
    const clicks = await last("The controller has clicked");
    const [made, heard] = /clicked (\d+) times.* heard (\d+) clicks/.exec(clicks).slice(1).map(Number);
    assert.ok(made > 0 && heard >= made, clicks);
    const had = await last("The game was in use");
    assert.ok(Number(/took the focus back (\d+) times/.exec(had)?.[1]) > 0 && /\d s in top-app on cores [\d,-]+, at \d+ frames/.test(had), had);
    await last("The focus was on the second screen without a touch");
    await last("The focus stays on the second screen");
    return `${clicks} ${had}`;
}

/**
 * `inTheGame` gives the page of the game that has just been opened, signed in, and `crash` that of the one that comes after a
 * crash. `steps` takes the game through some of the controller's steps.
 */
export async function playOnTwoScreens(launcher, inTheGame, crash, steps) {
    shell(`settings put global overlay_display_devices ${DISPLAY}`);
    try {
        const display = await until("the second display", () => displays().find((id) => id !== 0), 20_000, 500);
        /** Something comes to the front there, under the panels, and so that screen has the focus without a finger. */
        const underneath = () => shell(`am start -S --display ${display} -a android.settings.SETTINGS -p ${UNDERNEATH}`);
        // Android draws it over a part of the first, where a finger would move it about: the launcher is not worked by touch here.
        const play = async () => {
            await launcher.run('window.tsps.request("play")');
            await until("the game in front", () => inFront("GameActivity"), 30_000, 500);
        };
        const leave = async () => {
            await make("the way back to the launcher", () => shell("input keyevent KEYCODE_BACK"), () => !inFront("GameActivity"));
            await until("the second screen going with the game", async () => !await isShown(), 15_000, 500);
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
        // The other screen has the focus as the panels open there. The game takes it, or it would get less of the processor.
        await make("something else in use on the second screen", underneath, () => focused() === display);
        const game = await inTheGame();
        let second = await Page.find(WINDOW, 30_000);
        await until("the focus on the first screen", () => focused() === 0, 15_000, 300);
        const ratio = await second.run("devicePixelRatio");
        assert.equal(await second.run("[innerWidth, innerHeight].map((side) => Math.round(side * devicePixelRatio)).join('x')"), DISPLAY.split("/")[0], "it has the whole display");
        await until("the game's fonts", () => second.run("[...document.fonts].filter(({ status }) => status === 'loaded').length === 2"), 30_000, 500);
        await steps(game, ["right trigger"]);
        assert.equal(focused(), 0, "the first screen keeps the controller");
        const own = share();
        assert.match(own, /top-app/);

        say(`second screen: the game took the focus as it opened, and the windows that have it are ${windows()}`);

        // A device can insist, as a Thor does that has been told to keep the focus there. Then the game leaves it there after a few tries.
        const pad = await plugIn("handheld");
        let since = Date.now();
        await until("a game that leaves the focus there", async () => {
            if (focused() === display) {
                await pad.press("r3"); // only that tells the game of it where the second screen has a focus of its own
                return Date.now() - since > 15_000;
            }
            underneath();
            since = Date.now();
            return false;
        }, 90_000, 200).finally(() => pad.unplug());
        say(`second screen: the game has left the focus there, and the windows that have it are ${windows()}`);
        await steps(game, ["right trigger", "left trigger", "left stick", "shoulder buttons", "panels", "held Shift", "world map"]);
        assert.equal(focused(), display, "the second screen has had the controller all the time");
        say(`second screen: the controller came in there and worked the game, whose processes ran in ${share()} meanwhile, and in ${own} before`);
        second.close();
        await leave();
        await play();
        second = await Page.find(WINDOW, 30_000);

        // A finger brings the focus there too, but then it goes back.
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
        await until("the focus back on the first screen", () => focused() === 0, 10_000, 300);
        say(`second screen: the focus is back after the touches there, and the game's processes run in ${share()}`);
        await steps(game, ["right trigger"]);
        const tab = (what) => second.run(`(() => { const tab = document.querySelector('[aria-label=Skills]'); const { x, y, width, height } = tab.getBoundingClientRect(); return ${what}; })()`);
        const at = await tab("[x + width / 2, y + height / 2]");
        await holdShift(game, () => on.touch(at), () => tab("tab.ariaPressed === 'true'"));
        const typed = await typeOnScreen(game, () => on.touch(at));
        second.close();
        await leave();
        say(`second screen: a touch there takes the controller from the game only for a moment and lets go of nothing that is held, and the chat's keyboard typed "${typed}". The log: ${await summary(launcher)}`);
        await play();
        await until("the panels, back with the game", isShown, 30_000, 500);

        // One page draws both screens, so a crash takes the panels too.
        const again = await crash(game);
        await until("the panels, back after the crash", isShown, 30_000, 500);
        await steps(again, ["right trigger"]);
        again.close();
        await leave();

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
