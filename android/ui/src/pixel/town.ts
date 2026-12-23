// The town on the first screen. It is the world's status, not a decoration: night while the world is stopped, mist until
// the game data is there, dawn while it starts, day with one figure a bot while it runs, dusk while it saves, a storm
// when something failed. Drawn on a small canvas that the page shows enlarged, a few times a second.

export type Mood = "night" | "mist" | "dawn" | "day" | "dusk" | "storm";

export interface TownState {
    mood: Mood;
    /** 0 to 1: how far a download has cleared the mist, or a start has raised the sun. */
    progress: number;
    /** Figures in the street, one a bot. */
    folk: number;
    /** The player is in the world. */
    player: boolean;
    /** 0 to 1: the share of its 600 ms that a tick takes. A strained world has a labouring windmill. */
    load: number;
}

type Rgb = [number, number, number];
const hex = (value: string): Rgb => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as Rgb;
const css = ([r, g, b]: Rgb) => `rgb(${r | 0},${g | 0},${b | 0})`;
const mix = (a: Rgb, b: Rgb, share: number) => a.map((value, at) => value + (b[at] - value) * share) as Rgb;

const FRAME_MS = 110;
const CHANGE_MS = 1400;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** True for a share of the pixels, evenly spread: how a few colours make a gradient. */
const dithered = (x: number, y: number, share: number) => share * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5;

/** The same numbers every time, so the town looks the same every time. */
function numbers(seed: number): () => number {
    let value = seed;
    return () => {
        value = (value + 0x6d2b79f5) | 0;
        let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

interface Look {
    sky: string[];
    /** What the light does to the town's own colours. */
    light: string;
    far: string;
    near: string;
    /** The share of the windows with a light in them. */
    lit: number;
    cloud: string | null;
}

const LOOKS: Record<Mood, Look> = {
    night: { sky: ["#101a2b", "#15233a", "#1b2e4b", "#253c5c", "#314d6c"], light: "#5b73a3", far: "#1c2f49", near: "#192a3f", lit: 0.25, cloud: null },
    mist: { sky: ["#152233", "#1f3044", "#2c4155", "#3c5366", "#4d6575"], light: "#66809c", far: "#33495c", near: "#28394a", lit: 0.12, cloud: null },
    dawn: { sky: ["#2b3a62", "#5a5282", "#a0658a", "#dd8a77", "#f6c78a"], light: "#c79a9c", far: "#6d5a82", near: "#544a6b", lit: 0.6, cloud: "#e9a98f" },
    day: { sky: ["#3c7fb4", "#5798c2", "#7cb2cd", "#a6cbd2", "#cfe2cf"], light: "#ffffff", far: "#7fa7b0", near: "#6a9a7c", lit: 0, cloud: "#f2efe0" },
    dusk: { sky: ["#262b52", "#51386a", "#944a6c", "#d6704f", "#f0ab62"], light: "#b98a86", far: "#5b3f66", near: "#443353", lit: 0.8, cloud: "#c9705f" },
    storm: { sky: ["#171c24", "#222932", "#303943", "#414b55", "#525c64"], light: "#76828e", far: "#2f3841", near: "#262e36", lit: 0.3, cloud: "#3a434c" },
};

const INK = {
    outline: "#2b2430", plaster: "#dcc9a2", plasterShade: "#bfa87e", timber: "#6e4d36", timberDark: "#4b3428",
    tile: "#b04c3c", tileLight: "#cb6a52", tileDark: "#8a362f", slate: "#51708e", slateLight: "#7090ab", slateDark: "#3b556f",
    thatch: "#c79c4c", thatchLight: "#e0bd6d", thatchDark: "#9c7533", stone: "#a3a8a9", stoneLight: "#c3c6c2", stoneDark: "#777f84",
    grass: "#67a052", grassLight: "#86ba62", grassDark: "#4d8344", path: "#c4a777", pathLight: "#d8c094", pathDark: "#a58a5e",
    leaf: "#458f4c", leafLight: "#67ad59", leafDark: "#2f6e41", trunk: "#5e4131", glass: "#3f5468", cloth: "#d8574a", clothLight: "#efe3c8",
};
type Ink = keyof typeof INK;

const GLOW = "#ffd27a";

/** A canvas with a brush that only paints whole pixels. */
class Sheet {
    readonly pen: CanvasRenderingContext2D;

    constructor(readonly canvas: HTMLCanvasElement) {
        this.pen = canvas.getContext("2d")!;
    }

    static blank(width: number, height: number): Sheet {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        return new Sheet(canvas);
    }

    get width(): number { return this.canvas.width; }
    get height(): number { return this.canvas.height; }

    box(x: number, y: number, width: number, height: number, colour: string): void {
        this.pen.fillStyle = colour;
        this.pen.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
    }

    dot(x: number, y: number, colour: string): void {
        this.box(x, y, 1, 1, colour);
    }

    line(x0: number, y0: number, x1: number, y1: number, colour: string): void {
        const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
        this.pen.fillStyle = colour;
        for (let step = 0; step <= steps; step++) {
            this.pen.fillRect(Math.round(x0 + ((x1 - x0) * step) / steps), Math.round(y0 + ((y1 - y0) * step) / steps), 1, 1);
        }
    }
}

type Roof = "tile" | "slate" | "thatch";
interface Light { x: number; y: number; width: number; height: number; order: number }

/** Paints the fixed part of the town in daylight colours and remembers where the windows and moving parts are. */
class Builder {
    readonly sheet: Sheet;
    readonly lights: Light[] = [];
    readonly chimneys: { x: number; y: number }[] = [];
    mill: { x: number; y: number } | null = null;
    flag: { x: number; y: number } | null = null;
    private readonly random = numbers(41);

    constructor(width: number, height: number, readonly ground: number) {
        this.sheet = Sheet.blank(width, height);
    }

    private ink(x: number, y: number, width: number, height: number, ink: Ink): void {
        this.sheet.box(x, y, width, height, INK[ink]);
    }

    window(x: number, y: number, width = 3, height = 3): void {
        this.ink(x - 1, y - 1, width + 2, height + 2, "timberDark");
        this.ink(x, y, width, height, "glass");
        this.lights.push({ x, y, width, height, order: this.random() });
    }

    /** A gabled roof: rows that widen downwards, a lighter edge to the left and a line of shadow between courses. */
    private gable(x: number, bottom: number, width: number, height: number, roof: Roof): void {
        for (let row = 0; row < height; row++) {
            const half = Math.round(((row + 1) / height) * (width / 2 + 1));
            const y = bottom - height + row;
            const middle = x + width / 2;
            this.ink(middle - half, y, half * 2, 1, row % 3 === 2 ? `${roof}Dark` : roof);
            this.ink(middle - half, y, Math.max(1, Math.round(half * 0.35)), 1, `${roof}Light`);
            this.ink(middle - half - 1, y, 1, 1, "outline");
            this.ink(middle + half, y, 1, 1, "outline");
        }
        this.ink(x - 2, bottom, width + 4, 1, "outline");
    }

    house(x: number, width: number, wall: number, roofHeight: number, roof: Roof, chimney = false): void {
        const top = this.ground - wall;
        if (chimney) {
            this.ink(x + width - 5, top - roofHeight + 1, 3, roofHeight - 2, "stoneDark");
            this.ink(x + width - 5, top - roofHeight + 1, 1, roofHeight - 2, "stone");
            this.ink(x + width - 6, top - roofHeight, 5, 1, "outline");
            this.chimneys.push({ x: x + width - 4, y: top - roofHeight - 1 });
        }
        this.ink(x, top, width, wall, "plaster");
        this.ink(x + width - 3, top, 3, wall, "plasterShade");
        for (const beam of [x, x + width - 1]) this.ink(beam, top, 1, wall, "timber");
        this.ink(x, top + Math.round(wall * 0.45), width, 1, "timber");
        this.ink(x, this.ground - 1, width, 1, "stoneDark");
        if (wall < 10) {
            this.gable(x, top, width, roofHeight, roof); // far off: no door or windows to see
            return;
        }
        const door = x + Math.round(width / 2) - 2;
        this.ink(door - 1, this.ground - 7, 6, 7, "timberDark");
        this.ink(door, this.ground - 6, 4, 6, "timber");
        this.ink(door + 3, this.ground - 3, 1, 1, "thatchLight");
        if (width >= 16 && wall >= 10) {
            this.window(x + 3, top + Math.round(wall * 0.45) + 2);
            this.window(x + width - 6, top + Math.round(wall * 0.45) + 2);
        }
        this.gable(x, top, width, roofHeight, roof);
        if (roofHeight >= 10) this.window(x + Math.round(width / 2) - 1, top - Math.round(roofHeight * 0.42), 2, 3);
    }

    tower(x: number, width: number, height: number, flag = false): void {
        const top = this.ground - height;
        this.ink(x, top, width, height, "stone");
        this.ink(x, top, 2, height, "stoneLight");
        this.ink(x + width - 3, top, 3, height, "stoneDark");
        for (let y = top + 3; y < this.ground - 2; y += 4) {
            for (let at = x + 2 + ((y >> 2) & 1) * 3; at < x + width - 3; at += 6) this.ink(at, y, 3, 1, "stoneDark");
        }
        this.ink(x - 1, top - 1, width + 2, 2, "stoneDark");
        for (let at = x - 1; at < x + width + 1; at += 4) {
            this.ink(at, top - 4, 2, 3, "stone");
            this.ink(at, top - 4, 1, 3, "stoneLight");
        }
        this.window(x + Math.round(width / 2) - 1, top + 6, 2, 4);
        if (height > 34) this.window(x + Math.round(width / 2) - 1, top + 18, 2, 4);
        if (flag) {
            this.ink(x + Math.round(width / 2), top - 15, 1, 12, "timberDark");
            this.flag = { x: x + Math.round(width / 2) + 1, y: top - 15 };
        }
    }

    chapel(x: number): void {
        this.house(x + 9, 20, 13, 11, "slate");
        const top = this.ground - 24;
        this.ink(x, top, 11, 24, "stone");
        this.ink(x, top, 2, 24, "stoneLight");
        this.ink(x + 8, top, 3, 24, "stoneDark");
        this.window(x + 4, top + 4, 3, 5);
        this.ink(x + 3, this.ground - 7, 5, 7, "timberDark");
        this.gable(x - 1, top, 13, 15, "slate");
        this.ink(x + 5, top - 19, 1, 5, "thatchLight");
        this.ink(x + 4, top - 17, 3, 1, "thatchLight");
    }

    windmill(x: number, rise: number): void {
        for (let row = 0; row < rise; row++) {
            const half = Math.round(24 + (row / rise) * 12);
            this.ink(x - half, this.ground - rise + row, half * 2, 1, row < 1 ? "grassLight" : "grass");
        }
        const foot = this.ground - rise + 1;
        for (let row = 0; row < 26; row++) {
            const half = 4 + Math.round((row / 26) * 3);
            this.ink(x - half, foot - 26 + row, half * 2, 1, "plaster");
            this.ink(x + half - 3, foot - 26 + row, 3, 1, "plasterShade");
        }
        for (let row = 0; row < 6; row++) this.ink(x - 1 - row, foot - 32 + row, 2 + row * 2, 1, row % 2 ? "tileDark" : "tile");
        this.ink(x - 6, foot - 26, 12, 1, "outline");
        this.window(x - 1, foot - 14, 2, 3);
        this.ink(x - 2, foot - 6, 4, 6, "timberDark");
        this.mill = { x, y: foot - 24 };
    }

    tree(x: number, size: number, foot = this.ground): void {
        this.ink(x - 1, foot - size, 2, size, "trunk");
        const middle = foot - size - Math.round(size * 0.35);
        for (let row = -size; row <= size * 0.7; row++) {
            const half = Math.round(Math.sqrt(Math.max(0, 1 - (row / size) ** 2)) * size * 0.85);
            this.ink(x - half, middle + row, half * 2, 1, row > size * 0.25 ? "leafDark" : "leaf");
            if (row < 0) this.ink(x - half + 1, middle + row, Math.max(1, Math.round(half * 0.8)), 1, "leafLight");
        }
        for (let spot = 0; spot < size * 2; spot++) {
            const across = (this.random() - 0.5) * size * 1.3;
            this.ink(x + across, middle + (this.random() - 0.5) * size, 1, 1, this.random() < 0.5 ? "leafDark" : "leafLight");
        }
    }

    pine(x: number, height: number): void {
        this.ink(x, this.ground - 3, 1, 3, "trunk");
        for (let row = 0; row < height; row++) {
            const half = Math.floor((row % 6) / 2 + row / 5);
            this.ink(x - half, this.ground - 3 - height + row, half * 2 + 1, 1, row % 6 === 5 ? "leafDark" : "leaf");
            this.ink(x - half, this.ground - 3 - height + row, Math.max(1, half), 1, "leafLight");
        }
    }

    stall(x: number): void {
        for (const post of [x, x + 14]) this.ink(post, this.ground - 9, 1, 11, "timberDark");
        for (let stripe = 0; stripe < 8; stripe++) this.ink(x - 1 + stripe * 2, this.ground - 12, 2, stripe % 2 ? 3 : 4, stripe % 2 ? "clothLight" : "cloth");
        this.ink(x, this.ground - 3, 15, 5, "timber");
        this.ink(x, this.ground - 3, 15, 1, "timberDark");
        for (let ware = 0; ware < 5; ware++) this.ink(x + 2 + ware * 2.5, this.ground - 5, 2, 2, (["tileLight", "grassLight", "thatchLight"] as Ink[])[ware % 3]);
    }

    lamp(x: number, foot: number): void {
        this.ink(x, foot - 11, 1, 11, "timberDark");
        this.ink(x - 1, foot - 14, 3, 3, "glass");
        this.ink(x - 1, foot - 15, 3, 1, "outline");
        this.lights.push({ x: x - 1, y: foot - 14, width: 3, height: 3, order: 0 });
    }

    land(): void {
        const { width, height } = this.sheet;
        this.ink(0, this.ground, width, height - this.ground, "grass");
        for (let spot = 0; spot < (width * (height - this.ground)) / 26; spot++) {
            this.ink(this.random() * width, this.ground + 1 + this.random() * (height - this.ground), 1 + Math.round(this.random() * 2), 1, this.random() < 0.5 ? "grassDark" : "grassLight");
        }
        const top = this.ground + 4;
        const depth = Math.max(6, Math.round((height - this.ground) * 0.62));
        for (let x = 0; x < width; x++) {
            const edge = Math.round(Math.sin(x / 17) * 1.2 + Math.sin(x / 7.3) * 0.8);
            this.ink(x, top + edge, 1, depth - edge, "path");
            this.ink(x, top + edge, 1, 1, "pathDark");
            this.ink(x, top + depth, 1, 1, "pathDark");
        }
        for (let spot = 0; spot < width * 0.7; spot++) {
            this.ink(this.random() * width, top + 2 + this.random() * (depth - 3), 1 + Math.round(this.random() * 2), 1, this.random() < 0.6 ? "pathDark" : "pathLight");
        }
    }
}

const FOLK = [
    ["..hh..", ".hhhh.", ".hsss.", "..sss.", ".tttt.", "tttttt", "sttTts", ".ttTt.", ".l..l.", ".b..b."],
    ["..hh..", ".hhhh.", ".hsss.", "..sss.", ".tttt.", "tttttt", "stttTs", ".tttt.", "..ll..", "..bb.."],
];
const HERO = ["..hh....g", ".hhhh..gG", ".hsss..gG", "..sss.gG.", ".tttt.gG.", "ttttttyy.", "sttTtsb..", ".ttTt....", ".l..l....", ".b..b...."];
const TUNICS = ["#b8483f", "#3f7f9c", "#c08a35", "#6a7f3a", "#7b5a93", "#d3c3a0", "#4c5d78", "#a55f35"];
const HAIR = ["#4a3224", "#7a4a26", "#c99a4a", "#2c2730", "#a8a39a", "#8f3f2a"];
const SKIN = ["#e8bd94", "#c98f64", "#8d5a3c", "#f0cfae"];

function paintFigure(sheet: Sheet, x: number, y: number, rows: string[], look: Record<string, string>, flip: boolean): void {
    rows.forEach((row, dy) => {
        for (let dx = 0; dx < row.length; dx++) {
            const colour = look[row[flip ? row.length - 1 - dx : dx]];
            if (colour) sheet.dot(x + dx, y + dy, colour);
        }
    });
}

interface Walker { lane: number; from: number; span: number; pace: number; start: number; look: number }

/** One mood's picture in two layers: sun, moon and clouds pass between them. */
interface Scene { sky: HTMLCanvasElement; front: HTMLCanvasElement }

/** Draws the town into `canvas`; call `resize` with the canvas's size on screen, `show` with what to show. */
export class Town {
    private readonly screen: Sheet;
    private width = 0;
    private height = 0;
    private ground = 0;
    private state: TownState = { mood: "night", progress: 0, folk: 0, player: false, load: 0 };
    private built: Builder | null = null;
    private readonly scenes = new Map<Mood, Scene>();
    private readonly tints = new Map<string, HTMLCanvasElement>();
    private before: { mood: Mood; at: number } | null = null;
    private shown = false;
    private clouds: HTMLCanvasElement[] = [];
    private figures: HTMLCanvasElement | null = null;
    private mist: Sheet | null = null;
    private walkers: Walker[] = [];
    private present = 0;
    private turn = 0;
    private timer = 0;
    private last = 0;
    private readonly still = matchMedia("(prefers-reduced-motion: reduce)");

    /** `strip` is the low band behind a screen's title: rooftops and sky only. */
    constructor(private readonly canvas: HTMLCanvasElement, private readonly strip = false) {
        this.screen = new Sheet(canvas);
    }

    resize(width: number, height: number): void {
        if (width === this.width && height === this.height) return;
        this.width = this.canvas.width = Math.max(40, width);
        this.height = this.canvas.height = Math.max(16, height);
        this.ground = this.strip ? this.height - 2 : Math.round(this.height * (this.height > this.width ? 0.72 : 0.7));
        this.scenes.clear();
        this.tints.clear();
        this.mist = null;
        this.build();
        this.draw(performance.now());
    }

    show(state: TownState): void {
        if (state.mood !== this.state.mood && this.shown) this.before = { mood: this.state.mood, at: performance.now() };
        if (!this.shown) this.present = state.folk; // a page opened on a running world finds the street busy
        this.shown = true;
        this.state = state;
        if (this.still.matches) { this.before = null; this.present = state.folk; this.draw(performance.now()); }
    }

    start(): void {
        const step = (now: number) => {
            this.timer = requestAnimationFrame(step);
            if (now - this.last < FRAME_MS || this.still.matches) return;
            this.last = now;
            this.draw(now);
        };
        this.draw(performance.now());
        this.timer = requestAnimationFrame(step);
    }

    stop(): void {
        cancelAnimationFrame(this.timer);
    }

    private build(): void {
        const { width, height, ground } = this;
        const town = new Builder(width, height, ground);
        const at = (share: number) => Math.round(width * share);
        town.land();
        if (this.strip) {
            // The left stays open for the title.
            town.pine(at(0.62), 9);
            town.tower(at(0.68), 9, 11);
            town.house(at(0.77), 13, 5, 7, "tile");
            town.tree(at(0.87), 4);
            town.house(at(0.9), 12, 4, 6, "slate");
        } else if (width >= 170) {
            town.windmill(at(0.87), 9);
            town.pine(at(0.03), 20);
            town.pine(at(0.065), 14);
            town.house(at(0.1), 20, 13, 11, "thatch", true);
            town.tower(at(0.215), 15, 40, true);
            town.house(at(0.3), 24, 16, 12, "tile", true);
            town.tree(at(0.44), 8);
            town.house(at(0.48), 18, 12, 9, "slate");
            town.chapel(at(0.575));
            town.tree(at(0.735), 7);
            town.pine(at(0.965), 17);
            town.stall(at(0.4));
            for (const share of [0.19, 0.55, 0.77]) town.lamp(at(share), ground + 3);
        } else {
            town.windmill(at(0.8), 8);
            town.pine(at(0.03), 18);
            town.house(at(0.09), 20, 13, 11, "thatch", true);
            town.tower(at(0.32), 13, 38, true);
            town.house(at(0.45), 20, 14, 11, "tile", true);
            for (const share of [0.28, 0.66]) town.lamp(at(share), ground + 3);
        }
        this.built = town;

        const random = numbers(7);
        this.clouds = Array.from({ length: this.strip ? 2 : 4 }, () => {
            const cloud = Sheet.blank(22 + random() * 22, 9);
            for (let puff = 0; puff < 5; puff++) {
                const half = 4 + random() * 5;
                const x = half + random() * (cloud.width - half * 2);
                for (let row = 0; row < half; row++) {
                    const reach = Math.sqrt(half * half - row * row);
                    cloud.box(x - reach, 8 - row, reach * 2, 1, "#fff");
                }
            }
            return cloud.canvas;
        });

        const people = numbers(23);
        const lanes = Math.max(3, height - ground - 13);
        this.walkers = Array.from({ length: 100 }, () => ({
            lane: Math.floor(people() ** 0.8 * lanes), from: people() * width, span: 14 + people() * width * 0.45, pace: 2.2 + people() * 3.4, start: people() * 1000, look: Math.floor(people() * 24),
        })).sort((a, b) => a.lane - b.lane);
        this.figures = null;
    }

    /** Sky, hills and town in one mood's light: painted once and kept. */
    private scene(mood: Mood): Scene {
        const ready = this.scenes.get(mood);
        if (ready) return ready;
        const { width, height, ground } = this;
        const look = LOOKS[mood];
        const town = this.built!;
        const sky = Sheet.blank(width, height);
        const pixels = sky.pen.createImageData(width, height);
        const bands = look.sky.map(hex);
        for (let y = 0; y < height; y++) {
            const place = (Math.min(y, ground) / ground) * (bands.length - 1);
            const band = Math.min(bands.length - 2, Math.floor(place));
            for (let x = 0; x < width; x++) {
                const [r, g, b] = bands[dithered(x, y, place - band) ? band + 1 : band];
                pixels.data.set([r, g, b, 255], (y * width + x) * 4);
            }
        }
        sky.pen.putImageData(pixels, 0, 0);

        if (mood === "night" || mood === "mist") {
            const random = numbers(5);
            for (let star = 0; star < (width * ground) / 190; star++) sky.dot(random() * width, random() * ground * 0.62, random() < 0.3 ? "#cfdcf0" : "#6f87ab");
        }

        const front = Sheet.blank(width, height);
        const ridge = (level: number, rise: number, seed: number, colour: string, snow?: string) => {
            const [a, b, c] = [numbers(seed)(), numbers(seed + 1)(), numbers(seed + 2)()].map((value) => value * 6);
            for (let x = 0; x < width; x++) {
                const jag = Math.abs(Math.sin(x / 23 + a)) * 0.6 + Math.abs(Math.sin(x / 9.7 + b)) * 0.25 + Math.abs(Math.sin(x / 41 + c)) * 0.4;
                const top = Math.round(level - jag * rise);
                front.box(x, top, 1, ground - top, colour);
                if (snow && jag > 0.85) front.box(x, top, 1, Math.round((jag - 0.85) * rise * 0.7) + 1, snow);
            }
        };
        const horizon = bands.at(-1)!;
        if (!this.strip) ridge(ground - height * 0.12, height * 0.3, 11, css(mix(hex(look.far), horizon, 0.25)), css(mix(horizon, [255, 255, 255], mood === "day" ? 0.6 : 0.2)));
        ridge(ground - height * 0.03, height * (this.strip ? 0.3 : 0.17), 29, look.near);

        const lit = Sheet.blank(width, height);
        lit.pen.drawImage(town.sheet.canvas, 0, 0);
        if (mood !== "day") {
            lit.pen.globalCompositeOperation = "multiply";
            lit.box(0, 0, width, height, look.light);
            lit.pen.globalCompositeOperation = "destination-in";
            lit.pen.drawImage(town.sheet.canvas, 0, 0);
            lit.pen.globalCompositeOperation = "source-over";
        }
        for (const light of town.lights) {
            if (light.order >= look.lit) continue;
            lit.box(light.x, light.y, light.width, light.height, GLOW);
            lit.dot(light.x + light.width - 1, light.y + light.height - 1, "#e09a45");
        }
        front.pen.drawImage(lit.canvas, 0, 0);
        const scene = { sky: sky.canvas, front: front.canvas };
        this.scenes.set(mood, scene);
        return scene;
    }

    /** 24 looks of two steps each, in rows; drawn once and copied for every figure. */
    private sheetOfFigures(): HTMLCanvasElement {
        if (this.figures) return this.figures;
        const sheet = Sheet.blank(24 * 12, 20);
        for (let look = 0; look < 24; look++) {
            const tunic = TUNICS[look % TUNICS.length];
            const colours = {
                h: HAIR[look % HAIR.length], s: SKIN[(look * 7) % SKIN.length], t: tunic, T: css(mix(hex(tunic), [0, 0, 0], 0.3)),
                l: ["#4d4038", "#5c5a4c", "#3c4457"][look % 3], b: "#33261f",
            };
            for (const [flip, column] of [[false, 0], [true, 6]] as const) {
                FOLK.forEach((rows, step) => paintFigure(sheet, look * 12 + column, step * 10, rows, colours, flip));
            }
        }
        return (this.figures = sheet.canvas);
    }

    private drawFolk(now: number): void {
        const { width, ground } = this;
        const { pen } = this.screen;
        const sheet = this.sheetOfFigures();
        // They come out of (and go back into) the houses a few at a time.
        const wanted = this.state.mood === "day" ? Math.min(100, this.state.folk) : 0;
        this.present += Math.sign(wanted - this.present) * Math.min(Math.abs(wanted - this.present), 2);
        // Every hundredth walker or so belongs to a small crowd; taking them evenly keeps the street balanced.
        const step = 100 / Math.max(1, this.present);
        const hero = this.state.player && this.state.mood === "day" ? Math.round(this.walkers.length * 0.55) : -1;
        for (let index = 0, taken = 0; index < this.walkers.length; index++) {
            if (index === hero) {
                const x = Math.round(width * 0.47);
                paintFigure(this.screen, x, ground + 6 + Math.round((this.height - ground - 13) * 0.4), HERO, { h: "#7a4a26", s: "#e8bd94", t: "#e4dcc4", T: "#b9ad8c", l: "#4d4038", b: "#33261f", g: "#9be892", G: "#2f9a55", y: "#f0c75a" }, false);
            }
            if (taken >= this.present || index < taken * step) continue;
            taken++;
            const walker = this.walkers[index];
            const time = this.still.matches ? walker.start : now / 1000 + walker.start;
            // There, a rest, back again, another rest.
            const loop = (time * walker.pace) % (walker.span * 2 + 40);
            const resting = (loop > walker.span && loop < walker.span + 20) || loop > walker.span * 2 + 20;
            const forward = loop <= walker.span + 20;
            const along = forward ? Math.min(loop, walker.span) : Math.max(0, walker.span * 2 + 20 - loop);
            const x = Math.round((((walker.from + along) % (width + 12)) + width + 12) % (width + 12)) - 6;
            const foot = resting ? 0 : Math.floor(along / 2) % 2;
            pen.drawImage(sheet, walker.look * 12 + (forward ? 0 : 6), foot * 10, 6, 10, x, ground - 3 + walker.lane, 6, 10);
        }
    }

    private drawSails(light: Rgb, now: number): void {
        const mill = this.built?.mill;
        if (!mill) return;
        const { mood, load } = this.state;
        const working = mood === "day" || mood === "storm";
        // Steady up to a third of the budget; from there it slows and catches, as the world does.
        const strain = Math.min(1, Math.max(0, (load - 0.33) / 0.67));
        if (working) this.turn += (mood === "storm" ? 0.3 : 0.11 * (1 - strain * 0.8)) * (strain > 0.4 && Math.sin(now / 300) > 0.6 ? 0 : 1);
        const brush = this.screen;
        const tone = (ink: Ink) => css(hex(INK[ink]).map((value, at) => (value * light[at]) / 255) as Rgb);
        for (let sail = 0; sail < 4; sail++) {
            const angle = this.turn + (sail * Math.PI) / 2;
            const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
            for (let out = 4; out <= 15; out++) {
                for (let across = 1; across <= 4; across++) {
                    const cloth = out % 4 === 0 || across === 4 ? "timber" : "clothLight";
                    brush.dot(mill.x + dx * out - dy * across, mill.y + dy * out + dx * across, tone(cloth));
                }
            }
            brush.line(mill.x, mill.y, mill.x + dx * 16, mill.y + dy * 16, tone("timberDark"));
        }
        brush.box(mill.x - 1, mill.y - 1, 2, 2, tone("outline"));
    }

    private drawSky(now: number): void {
        const { width, ground, state } = this;
        const { pen } = this.screen;
        const brush = this.screen;
        const disc = (x: number, y: number, radius: number, colour: string) => {
            for (let row = -radius; row <= radius; row++) {
                const half = Math.round(Math.sqrt(radius * radius - row * row) + 0.2);
                brush.box(x - half, y + row, half * 2, 1, colour);
            }
        };
        const x = Math.round(width * (this.strip ? 0.55 : 0.71));
        const size = this.strip ? 0.6 : 1;
        if (state.mood === "night" || state.mood === "mist") {
            const y = Math.round(ground * (this.strip ? 0.42 : 0.26));
            disc(x, y, Math.round(8 * size), "#e9e3c4");
            disc(x + Math.round(4 * size), y - 2, Math.round(7 * size), LOOKS[state.mood].sky[1]);
        } else if (state.mood === "dawn" || state.mood === "dusk") {
            const y = Math.round(ground * (state.mood === "dawn" ? 0.86 - state.progress * 0.64 : 0.62));
            disc(x, y, Math.round(10 * size), state.mood === "dawn" ? "#f9d79a" : "#f2a25a");
            disc(x, y, Math.round(8 * size), state.mood === "dawn" ? "#fff0c4" : "#fbc877");
        } else if (state.mood === "day") {
            const y = Math.round(ground * (this.strip ? 0.36 : 0.2));
            disc(x, y, Math.round(9 * size), "#f7e7a6");
            disc(x, y, Math.round(7 * size), "#fffbe2");
        }
        const tint = LOOKS[state.mood].cloud;
        if (!tint) return;
        this.clouds.forEach((cloud, index) => {
            const speed = state.mood === "storm" ? 9 : 1.6;
            const at = Math.round(((index * 0.29 + 0.05) * width + (now / 1000) * speed * (1 + index * 0.25)) % (width + 60)) - 50;
            const y = Math.round(ground * (0.1 + ((index * 0.37) % 0.42)));
            pen.globalAlpha = 0.92;
            pen.drawImage(this.tinted(cloud, tint), at, y);
            pen.globalAlpha = 1;
        });
    }

    private tinted(cloud: HTMLCanvasElement, colour: string): HTMLCanvasElement {
        const key = `${this.clouds.indexOf(cloud)} ${colour}`;
        let ready = this.tints.get(key);
        if (!ready) {
            const sheet = Sheet.blank(cloud.width, cloud.height);
            sheet.pen.drawImage(cloud, 0, 0);
            sheet.pen.globalCompositeOperation = "source-in";
            sheet.box(0, 0, cloud.width, cloud.height, colour);
            this.tints.set(key, (ready = sheet.canvas));
        }
        return ready;
    }

    private drawWeather(now: number): void {
        const { width, height, state } = this;
        const { pen } = this.screen;
        if (state.mood === "day" || state.mood === "dusk" || state.mood === "dawn") {
            for (const [index, chimney] of (this.built?.chimneys ?? []).entries()) {
                for (let puff = 0; puff < 4; puff++) {
                    const age = ((now / 1000) * 0.45 + puff / 4 + index * 0.37) % 1;
                    pen.fillStyle = `rgba(236,230,214,${(1 - age) * 0.6})`;
                    const size = 1 + Math.round(age * 3);
                    pen.fillRect(Math.round(chimney.x + Math.sin(age * 5 + index) * 2 + age * 5), Math.round(chimney.y - age * 15), size, size);
                }
            }
        }
        if (state.mood === "storm") {
            pen.fillStyle = "rgba(170,190,205,0.55)";
            const random = numbers(3);
            for (let drop = 0; drop < (width * height) / 280; drop++) {
                const speed = 0.16 + random() * 0.08;
                const y = (random() * height + now * speed) % height;
                pen.fillRect(Math.round((random() * width + y * 0.4) % width), Math.round(y), 1, 3);
            }
        }
        if (state.mood === "mist") this.drawMist(now);
        const flag = this.built?.flag;
        if (flag) {
            const wave = this.still.matches ? 0 : now / 260;
            for (let x = 0; x < 9; x++) {
                const lift = Math.round(Math.sin(wave - x / 2) * (x / 7));
                pen.fillStyle = state.mood === "day" ? "#2f9a55" : "#1f5a48";
                pen.fillRect(flag.x + x, flag.y + lift, 1, 5 - (x > 6 ? 1 : 0));
            }
        }
    }

    /** Drifting banks of mist that thin out as the download goes on; every pixel of them, so in one buffer. */
    private drawMist(now: number): void {
        const { width, height, ground } = this;
        const sheet = (this.mist ??= Sheet.blank(width, height));
        const pixels = sheet.pen.createImageData(width, height);
        const cells = new Uint32Array(pixels.data.buffer);
        const top = Math.round(ground * 0.4);
        const left = 1 - this.state.progress;
        for (let y = top; y < height; y++) {
            const depth = Math.min(1, (y - top) / (ground * 0.35)) * left;
            for (let x = 0; x < width; x++) {
                const drift = Math.sin((x + now / 260) / 21 + y / 6) * 0.16 + Math.sin((x - now / 410) / 9 + y / 11) * 0.09;
                const share = (0.72 + drift) * depth;
                if (dithered(x, y, share)) cells[y * width + x] = share > 0.62 ? 0xffaea38f : 0xff958771; // #8fa3ae and #718795, byte by byte
            }
        }
        sheet.pen.putImageData(pixels, 0, 0);
        this.screen.pen.drawImage(sheet.canvas, 0, 0);
    }

    private draw(now: number): void {
        if (!this.built) return;
        const { pen } = this.screen;
        const { mood } = this.state;
        const { sky, front } = this.scene(mood);
        pen.drawImage(sky, 0, 0);
        this.drawSky(now);
        pen.drawImage(front, 0, 0);
        this.drawSails(hex(LOOKS[mood].light), now);
        if (!this.strip) this.drawFolk(now);
        this.drawWeather(now);
        if (!this.before) return;
        const age = (now - this.before.at) / CHANGE_MS;
        if (age >= 1) {
            this.before = null;
            return;
        }
        const old = this.scene(this.before.mood); // the light changes in eight steps
        pen.globalAlpha = 1 - Math.floor(age * 8) / 8;
        pen.drawImage(old.sky, 0, 0);
        pen.drawImage(old.front, 0, 0);
        pen.globalAlpha = 1;
    }
}
