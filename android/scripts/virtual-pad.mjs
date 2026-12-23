/**
 * A game controller that exists only inside the emulator. Android's own `uinput` command plugs it into the kernel, so
 * the app gets what a real one would send, through all of Android's input system.
 */
import { spawn } from "node:child_process";

const KEY = 1;
const AXIS = 3;
/** Linux's numbers for a controller's buttons. A D-pad of buttons says what a keyboard's arrows say. */
const BUTTONS = { a: 304, b: 305, x: 307, y: 308, l1: 310, r1: 311, l2: 312, r2: 313, select: 314, start: 315, l3: 317, r3: 318, up: 103, down: 108, left: 105, right: 106 };
const FACE = ["a", "b", "x", "y", "l1", "r1", "select", "start", "l3", "r3"];
const D_PAD = { up: ["hatY", -1], down: ["hatY", 1], left: ["hatX", -1], right: ["hatX", 1] };
const RANGES = { leftX: [-32768, 32767], leftY: [-32768, 32767], rightX: [-32768, 32767], rightY: [-32768, 32767], l2: [0, 255], r2: [0, 255], hatX: [-1, 1], hatY: [-1, 1] };

/** The three ways controllers differ that matter to PadLayout.kt. `axes` has Linux's numbers. */
const KINDS = {
    /** Android knows this one and puts the right stick on Z and RZ. Its triggers are axes only, its D-pad is a hat. */
    xbox: { name: "Xbox 360 Controller", vid: 0x045e, pid: 0x028e, axes: { leftX: 0, leftY: 1, l2: 2, rightX: 3, rightY: 4, r2: 5, hatX: 16, hatY: 17 }, buttons: FACE },
    /** Built to Android's own rules, as handhelds are: triggers are pedals and buttons at once, the D-pad is buttons. */
    handheld: { name: "TSPS Handheld", vid: 0x1209, pid: 0x7501, axes: { leftX: 0, leftY: 1, rightX: 2, rightY: 5, r2: 9, l2: 10 }, buttons: Object.keys(BUTTONS) },
    /** Android has never heard of this one and leaves its triggers on Z and RZ. */
    stranger: { name: "TSPS Stranger", vid: 0x1209, pid: 0x7502, axes: { leftX: 0, leftY: 1, l2: 2, rightX: 3, rightY: 4, r2: 5, hatX: 16, hatY: 17 }, buttons: FACE },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class VirtualPad {
    constructor(kind) {
        Object.assign(this, KINDS[kind]);
        this.said = "";
        this.process = spawn("adb", ["shell", "uinput", "-"], { stdio: ["pipe", "pipe", "pipe"] });
        for (const stream of [this.process.stdout, this.process.stderr]) stream.on("data", (text) => { this.said += text; });
        this.process.stdin.on("error", () => {}); // it is gone; whoever uses it next finds out
        this.send({
            command: "register", name: this.name, vid: this.vid, pid: this.pid, bus: "usb",
            // 100, 101 and 103 are the kernel's UI_SET_EVBIT, UI_SET_KEYBIT and UI_SET_ABSBIT.
            configuration: [
                { type: 100, data: [KEY, AXIS] },
                { type: 101, data: this.buttons.map((button) => BUTTONS[button]) },
                { type: 103, data: Object.values(this.axes) },
            ],
            abs_info: Object.entries(this.axes).map(([axis, code]) => ({ code, info: { value: 0, minimum: RANGES[axis][0], maximum: RANGES[axis][1], fuzz: 0, flat: 0, resolution: 0 } })),
        });
    }

    send(message) {
        this.process.stdin.write(`${JSON.stringify({ id: 1, ...message })}\n`);
    }

    /** `events` are [type, code, value]; the zeros at the end say that they belong together. */
    inject(...events) {
        this.send({ command: "inject", events: [...events.flat(), 0, 0, 0] });
    }

    /** From -1 to 1, right and down positive. */
    stick(side, x, y) {
        const value = (part) => Math.round(Math.max(-1, Math.min(1, part)) * 32767);
        this.inject([AXIS, this.axes[`${side}X`], value(x)], [AXIS, this.axes[`${side}Y`], value(y)]);
    }

    set(button, down) {
        const events = [];
        if (button in this.axes) events.push([AXIS, this.axes[button], down ? 255 : 0]);
        if (button in D_PAD && !this.buttons.includes(button)) events.push([AXIS, this.axes[D_PAD[button][0]], down ? D_PAD[button][1] : 0]);
        if (this.buttons.includes(button)) events.push([KEY, BUTTONS[button], down ? 1 : 0]);
        this.inject(...events);
    }

    async press(button, ms = 150) {
        this.set(button, true);
        await sleep(ms);
        this.set(button, false);
    }

    unplug() {
        this.process.stdin.end();
        this.process.kill();
    }
}
