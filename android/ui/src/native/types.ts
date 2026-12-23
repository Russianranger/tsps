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

export interface Bot {
    username: string;
    at: { x: number; y: number };
    script: string | null;
    status: string | null;
    error: string | null;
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
    population?: { target: number; bots: number; problems: string[] };
    device?: DeviceSample;
    bots?: Bot[];
    trial?: Trial;
    notice?: { message: string; at: number };
    game?: { state: number; fps: number };
}

export interface Settings {
    character: string;
    ownerPowers: boolean;
    tutorial: boolean;
    population: number;
    xpRate: number;
    heapMb: number;
}

export interface About {
    version: string;
    engine: { id: string; commit: string; cacheTarget: string; bytes: number };
    hasGameData: boolean;
    device: { model: string; android: string; chip: string; memoryMb: number; cores: number };
    webView: string | null;
}

export interface Hello {
    app: About;
    settings: Settings;
    world: World;
    lines: string[];
    game: boolean;
}

export type Command =
    | { cmd: "population"; count: number }
    | { cmd: "bots" }
    | { cmd: "trial"; steps: number[]; settleSeconds: number; measureSeconds: number }
    | { cmd: "trial-cancel" };

/** Everything the launcher can ask the app for: its arguments and what comes back. */
export interface Requests {
    hello: [args: void, result: Hello];
    save: [args: Partial<Settings>, result: Settings];
    start: [args: void, result: null];
    stop: [args: void, result: null];
    command: [args: Command, result: null];
    play: [args: void, result: null];
    panel: [args: void, result: null];
    gameLines: [args: void, result: string[]];
    copy: [args: { text: string }, result: null];
    share: [args: { name: string; text: string }, result: null];
    open: [args: { url: string }, result: null];
}

/** What the app says unasked. */
export type News =
    | { event: "world"; data: World }
    | { event: "log"; data: { fromStart: boolean; lines: string[] } }
    | { event: "game"; data: boolean };

/** The object Android puts on the page, or the pretend device of a PC browser (mock.ts). */
export interface NativePort {
    postMessage(message: string): void;
    onmessage: ((event: { data: string }) => void) | null;
}
