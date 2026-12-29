/**
 * The backup's part of the emulator test. A character is renamed and saved to a file like any person would, by touch and
 * through Android's own file picker. Then the app is uninstalled, which takes the world with it, and that file has to bring
 * it back.
 */
import assert from "node:assert/strict";
import { APP, asApp, inFront, make, say, screenshot, shell, shellOr, sleep, until } from "./emulator.mjs";

export const NEW_NAME = "Sir Pixel";
const DOWNLOADS = "/sdcard/Download";
const FILE_PICKER = "Android's file picker";

/** Touches something of another app, by the words on it or those that are read out for it. Says where that was. */
async function touch(words, what, limitMs = 40_000) {
    const at = await until(what, () => {
        shellOr("uiautomator dump /sdcard/screen.xml");
        const nodes = shellOr("cat /sdcard/screen.xml").match(/<node [^>]*>/g) ?? [];
        const node = nodes.find((each) => ["text", "content-desc"].some((name) => words.test(new RegExp(` ${name}="([^"]*)"`).exec(each)?.[1] ?? "")));
        return node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).slice(1).map(Number);
    }, limitMs, 1000);
    shell(`input tap ${Math.round((at[0] + at[2]) / 2)} ${Math.round((at[1] + at[3]) / 2)}`);
    return at;
}

/**
 * Chooses the backup in Android's file picker, which starts among the recent files, the downloads or where it was last. As
 * a list, that is: as tiles a file's name can lie under the bar at the bottom, and a touch on its picture does nothing.
 */
async function pickBackup() {
    const file = /^TSPS-backup-.*\.zip/;
    for (let tries = 1; ; tries++) {
        await touch(/^list view$/i, "the choice of a list", 6_000).then(() => sleep(1500), () => {}); // it may be one already
        const at = await touch(file, "Android's list of files", 12_000).catch(async () => {
            await touch(/^show roots$/i, "Android's list of places");
            await touch(/^downloads?$/i, "the downloads");
            await sleep(1500);
        });
        const chosen = at && await until("the launcher", () => inFront("LauncherActivity"), 8_000, 500).catch(() => false);
        if (chosen) return;
        if (at) say(`touched the backup at ${at} in vain`);
        if (tries === 5) throw new Error("The backup could not be chosen");
    }
}

const settings = async (launcher) => {
    await launcher.press("[data-tab=settings]", "the settings", () => launcher.run("Boolean(document.querySelector('[data-action=rename]'))"));
};
const people = (launcher) => launcher.run("window.tsps.characters()");
const noted = (launcher, words, limitMs = 30_000) => until(`the word "${words}"`, async () => (await launcher.run("window.tsps.note()"))?.includes(words), limitMs, 300);
const files = () => shellOr(`ls ${DOWNLOADS}`).split("\n").filter((name) => /^TSPS-backup-.*\.zip$/.test(name));

/** Renames the character in the launcher, with the keyboard of the device. The world may be running or not. */
export async function rename(launcher, name) {
    await settings(launcher);
    await launcher.press("[data-action=rename]", "the box for the name", () => launcher.run("document.activeElement?.tagName === 'INPUT'"));
    shell("input keycombination KEYCODE_CTRL_LEFT KEYCODE_A");
    shell(`input text '${name.replaceAll(" ", "%s")}'`);
    await until("the name in the box", () => launcher.run(`document.activeElement?.value === ${JSON.stringify(name)}`), 10_000, 300);
    screenshot("rename");
    await launcher.press("[data-action=done]", "the new name", async () => (await people(launcher)).some((each) => each.name === name));
    const [character] = await people(launcher);
    assert.equal(character.login, "Wayfarer", "to the server he stays who he was");
    assert.equal(character.level, 33, "and the app can read his levels, which are a new character's");
    say(`renamed the character: ${JSON.stringify(character)}`);
}

/** Saves a backup to the device's downloads. */
export async function backUp(launcher) {
    assert.deepEqual(files(), [], "there is no backup yet");
    await settings(launcher);
    await launcher.press("[data-action=backup]", FILE_PICKER, () => inFront("documentsui"));
    await make("Android's way back", () => touch(/^save$/i, "Android's question where to put the backup"), () => inFront("LauncherActivity"));
    await noted(launcher, "Backup saved");
    const [file] = files();
    const inside = shell(`unzip -l ${DOWNLOADS}/${file}`);
    for (const name of ["backup.json", "saves/players.sqlite", "saves/display-names.json", "config/world.local.json"]) assert.ok(inside.includes(name), `${name} is in the backup`);
    assert.equal(asApp("ls files/world").includes("copy"), false, "the world's own copy is cleared away");
    say(`saved ${file}: ${shell(`stat -c %s ${DOWNLOADS}/${file}`)} bytes`);
}

/** In an app that has just been installed: the backup is the way in. */
export async function restore(launcher) {
    assert.deepEqual(await people(launcher), [], "nobody is left");
    await launcher.press("[data-action=restore]", "the choice of a backup", () => launcher.run("Boolean(document.querySelector('[data-action=choose]'))"));
    await launcher.press("[data-action=choose]", FILE_PICKER, () => inFront("documentsui"));
    await pickBackup();
    await until("what is in the backup", () => launcher.run("Boolean(document.querySelector('[data-action=confirm]'))"), 30_000, 300);
    await sleep(800);
    screenshot("restore");
    assert.match(await launcher.run("document.querySelector('[data-modal]').innerText"), new RegExp(`1 character: ${NEW_NAME}`));
    await launcher.press("[data-action=confirm]", "the start of the restore", async () => !await launcher.run("Boolean(document.querySelector('[data-action=confirm]:enabled'))"));
    await noted(launcher, "The backup is in place");
    const found = await until("the characters", async () => { const all = await people(launcher); return all.length ? all : null; }, 15_000, 300);
    assert.deepEqual(found.map(({ login, name }) => [login, name]), [["Wayfarer", NEW_NAME]]);
    say(`installed anew and restored: ${JSON.stringify(found)}`);
    await sleep(3500); // the note goes
    screenshot("restored");
}

/** The app copies the world by itself before another version first starts it: here one that has forgotten which it was. */
export const forgetVersion = () => asApp("rm files/world/version");
export async function copiesOfItsOwn(launcher) {
    const copies = asApp("ls files/backups").split("\n").filter(Boolean);
    assert.equal(copies.length, 1, `one copy from before the update, not ${copies}`);
    await settings(launcher);
    await launcher.press("[data-action=restore]", "the copy in the list", () => launcher.run("document.querySelectorAll('[data-pick]').length === 1"));
    await sleep(800);
    screenshot("copies");
    say(`the app's own copy: ${await launcher.run("document.querySelector('[data-pick]').innerText.replaceAll('\\n', ', ')")}`);
    await launcher.run("window.tspsBack()");
    await launcher.run("window.tsps.home()");
}

/** Takes the app away with everything in it, as uninstalling does. The backup is the person's and stays. */
export function uninstall() {
    shell(`pm uninstall ${APP}`);
    assert.equal(files().length, 1, "the backup outlives the app");
}
