/**
 * The second screen's part of the emulator test. Android can pretend to have another display, which here gets the size of
 * the AYN Thor's lower one. The game has to show its side panels there, and touches there must leave the controller with it.
 */
import assert from "node:assert/strict";
import { Page, inFront, processOf, say, screenshot, shell, shellOr, sleep, until } from "./emulator.mjs";
import { playOnSecondScreen } from "./second-screen.mjs";

const DISPLAY = "1240x1080/320";
const WINDOW = "about:blank";
const displays = () => [...shellOr("dumpsys window displays").matchAll(/Display: mDisplayId=(\d+)/g)].map(([, id]) => Number(id));
const isShown = async () => (await Page.list()).some(({ url }) => url === WINDOW);
const PRAYER_OPEN = "(() => { const { widgetManager } = window.osrsClient; return !widgetManager.isEffectivelyHidden(widgetManager.getContainerUidForGroup(541)); })()";

/** `inTheGame` gives the page of the game that has just been opened, signed in, and `crash` that of the one that comes after a crash. */
export async function playOnTwoScreens(launcher, inTheGame, crash) {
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
        const pixels = (at) => at.map((each) => Math.round(each * ratio)).join(" ");
        await playOnSecondScreen({
            run: (expression) => game.run(expression), until: (what, look, limitMs) => until(what, look, limitMs * 2, 400), say,
            on: {
                run: (expression) => second.run(expression), shoot: screenshot,
                async touch(at, { holdMs = 0, to } = {}) {
                    if (to) shell(`input -d ${display} swipe ${pixels(at)} ${pixels(to)} 1500`);
                    else if (holdMs) shell(`input -d ${display} swipe ${pixels(at)} ${pixels(at)} ${holdMs * 2}`);
                    else shell(`input -d ${display} tap ${pixels(at)}`);
                },
            },
        });
        assert.match(shellOr("dumpsys window | grep mTopFocusedDisplayId"), /=0\b/, "the first screen keeps the focus");
        shell("input gamepad keyevent KEYCODE_DPAD_UP");
        await until("the controller working the game", () => game.run(PRAYER_OPEN), 15_000, 400);
        second.close();
        // One page draws both screens, so a crash takes the panels too.
        const again = await crash(game);
        await until("the panels, back with the game", isShown, 30_000, 500);
        again.close();
        shell("input keyevent KEYCODE_BACK");
        await until("the second screen going with the game", async () => !await isShown(), 15_000, 500);

        await launcher.run("document.querySelector('[data-tab=settings]').click()");
        await until("the switch", () => launcher.run("document.querySelector('[data-action=second-screen]')?.ariaChecked === 'true'"), 10_000, 300);
        await launcher.run("document.querySelector('[data-action=second-screen]').click()");
        await until("the choice", () => launcher.run("document.querySelector('[data-action=second-screen]').ariaChecked === 'false'"), 10_000, 300);
        await play();
        await sleep(5000);
        assert.equal(await isShown(), false, "it stays away when it is switched off");
        shell("input keyevent KEYCODE_BACK");
        say("second screen: the controller stayed with the game, the panels came back after a crash, and left with the game and when they were switched off");
    } finally {
        shellOr("settings delete global overlay_display_devices");
    }
}
