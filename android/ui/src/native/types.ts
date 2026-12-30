// What the app tells the launcher (WorldState.kt, Device.kt, Settings.kt, LauncherActivity.kt).

export type WorldStatus = "stopped" | "starting" | "running" | "stopping" | "failed";

/** What a starting world is busy with, in this order. The two in the middle only happen on the first start. */
export type Phase = "installing" | "preparing" | "downloading" | "unpacking" | "loading" | "opening";

export interface Ticks {
    count: number;
    avg: number;
    p50: number;
    p95: number;
    max: number;
    late: number;
}

export interface Memory {
    rss: number;
    heapUsed: number;
    heapTotal: number;
}

export interface Metrics {
    players: number;
    bots: number;
    npcs: number;
    tick: Ticks;
    cpu: number;
    memory: Memory;
    uptimeMs: number;
}

export interface DeviceSample {
    freeMb: number;
    lowMemory: boolean;
    /** Android's scale: 0 is cool, 3 and up means the device is slowing itself down. */
    thermal: number;
    batteryPercent: number;
    batteryCelsius: number;
    charging: boolean;
    /** Only while the game is on screen. */
    gameFps?: number;
}

export interface TrialRow {
    target: number;
    bots: number;
    players: number;
    seconds: number;
    tick: Ticks;
    cpu: number;
    memory: Memory & { peakRss: number };
    failing: number;
    errors: string[];
    verdict: "comfortable" | "playable" | "struggling";
    device?: DeviceSample;
}

export interface Trial {
    state: "running" | "done" | "cancelled" | "failed";
    steps: number[];
    index: number;
    target: number;
    phase: "arriving" | "settling" | "measuring";
    progress: number;
    rows: TrialRow[];
    message?: string;
    finishedAt?: number;
}

/** `where` and `doing` are in words (runtime/lib/whereabouts.cjs). */
export interface Bot {
    username: string;
    where: string;
    doing: string;
}

/** How many bots of each kind. The boss teams are there, all 25 of them, or not. */
export interface Population {
    townsfolk: number;
    hunters: number;
    pkers: number;
    bosses: number;
}

export interface World {
    state: WorldStatus;
    since?: number;
    phase?: Phase;
    done?: number;
    total?: number;
    message?: string;
    ready?: { bootMs: number };
    metrics?: Metrics;
    population?: { target: Population; bots: number; problems: string[] };
    device?: DeviceSample;
    bots?: Bot[];
    trial?: Trial;
    notice?: { message: string; at: number };
    /** `controllers` says of each one used in the game what it is and has. */
    game?: { state: number; fps: number; controllers?: string[] };
}

/** What a controller does in the game: for each of its buttons an entry of app/src/main/assets/controls.json. */
export interface Controls {
    buttons: Record<string, string>;
    /** How fast the sticks are, where 1 is normal. */
    cursorSpeed: number;
    cameraSpeed: number;
    invertCamera: boolean;
}

/** How the game is drawn: one of its own presets, or `auto` to leave the choice to the game. */
export type Graphics = "auto" | "low" | "medium" | "high";

export interface Settings extends Population {
    /** The `login` of whoever is played. */
    character: string;
    ownerPowers: boolean;
    tutorial: boolean;
    xpRate: number;
    heapMb: number;
    graphics: Graphics;
    /** Whether the game is drawn with WebGPU. Otherwise it is WebGL, whatever the web view has. */
    webgpu: boolean;
    /** Whether a handheld with two screens shows the side panels on the second. */
    secondScreen: boolean;
    controls: Controls;
}

/** Somebody of the world who has been played. `login` is what he was made as and stays to the server; `name` is what he is called. */
export interface Character {
    login: string;
    name: string;
    /** All his skills' levels together. */
    level?: number;
    playedAt?: string;
}

/** What a backup says of itself (Backups.kt). */
export interface Backup {
    madeAt: number;
    version: string;
    device: string;
    characters: Character[];
    /** From a newer version of the app than this. */
    newer: boolean;
    /** Only the app's own copies have these: what each was made before, and what to ask for it by. */
    reason?: "update" | "restore";
    file?: string;
}

export interface About {
    version: string;
    engine: { id: string; commit: string; cacheTarget: string; bytes: number };
    hasGameData: boolean;
    device: { model: string; android: string; chip: string; memoryMb: number; cores: number; secondScreen: boolean; screens: string[] };
    webView: string | null;
    /** How wide its pages' process is: in 32 bits they have 4 GB to live in, however much the device has. */
    webViewBits?: 32 | 64;
}

export interface Hello {
    app: About;
    settings: Settings;
    /** Null until the app has looked. */
    characters: Character[] | null;
    offer: Backup | null;
    world: World;
    lines: string[];
}

export type Command =
    | ({ cmd: "population" } & Partial<Population>)
    | { cmd: "bots" }
    | { cmd: "trial"; steps: number[]; settleSeconds: number; measureSeconds: number }
    | { cmd: "trial-cancel" };

/** Everything the launcher can ask the app for: its arguments and what comes back. */
export interface Requests {
    hello: [args: void, result: Hello];
    save: [args: Partial<Settings>, result: Settings];
    /** Gives the character that is played another name. */
    rename: [args: { name: string }, result: null];
    /** Plays a new character from now on. */
    create: [args: { name: string }, result: null];
    /** Makes a backup and asks where to put it. */
    backup: [args: void, result: null];
    /** The app's own copies of the world. */
    copies: [args: void, result: Backup[]];
    /** Opens one of those, or whatever file the person picks. It comes back as an `offer`, to `restore` or to `decline`. */
    choose: [args: { file?: string }, result: null];
    decline: [args: void, result: null];
    restore: [args: void, result: null];
    start: [args: void, result: null];
    stop: [args: void, result: null];
    command: [args: Command, result: null];
    play: [args: void, result: null];
    panel: [args: void, result: null];
    copy: [args: { text: string }, result: null];
    share: [args: { name: string; text: string }, result: null];
    open: [args: { url: string }, result: null];
}

/** What the app says unasked. */
export type News =
    | { event: "world"; data: World }
    | { event: "settings"; data: Settings }
    | { event: "characters"; data: Character[] }
    | { event: "offer"; data: Backup | null }
    | { event: "note"; data: { text: string; wrong: boolean } }
    | { event: "log"; data: { fromStart: boolean; lines: string[] } };

/** The object Android puts on the page, or the pretend device of a PC browser (mock.ts). */
export interface NativePort {
    postMessage(message: string): void;
    onmessage: ((event: { data: string }) => void) | null;
}
