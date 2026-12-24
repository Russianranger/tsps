/** The windows a new character is welcomed with, one after the other: their group, and where a finger closes them. */
const WINDOWS = [
    { group: 679, name: "The character creator", at: [0.457, 0.869] }, // Confirm
    { group: 890, name: "The Ironman setup", at: [0.717, 0.323] }, // its cross
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Closes them. `run` evaluates in the client's page, `touch` taps at a fraction of its width and height. A page that is drawn without a GPU
 * may see the finger leave so late that the tap passes for a long press, which opens a menu instead. So in the tests that takes a minute.
 */
export async function closeWelcome({ run, touch }) {
    await run(`(() => {
        const { inputManager } = window.osrsClient;
        inputManager.touchAdapter.setConfig({ holdMs: 60_000 });
        inputManager.setMinimenuLongPressMs = () => {}; // the character's own setting for it arrives now and then
    })()`);
    for (const { group, name, at } of WINDOWS) {
        const shown = () => run(`[...window.osrsClient.widgetManager.interfaceParents.values()].some((parent) => parent.group === ${group})`);
        const becomes = async (wanted, seconds) => {
            for (const deadline = Date.now() + seconds * 1000; await shown() !== wanted; await sleep(250)) if (Date.now() > deadline) return false;
            return true;
        };
        if (!await becomes(true, 30)) throw new Error(`${name} did not open`);
        await sleep(1000); // it is drawn a moment after it is there
        for (let taps = 1; ; taps++) {
            await touch(...at);
            if (await becomes(false, 5)) break;
            if (taps === 6) throw new Error(`${name} stayed open however often it was tapped`);
            console.log(`${name} is still open after ${taps} tap${taps > 1 ? "s" : ""}`);
        }
    }
}
