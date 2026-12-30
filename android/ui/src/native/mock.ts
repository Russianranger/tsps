// A pretend device, so the interface can be built and looked at in a browser on a PC (npm run ui).
// ?world=stopped|first|downloading|starting|running|stopping|failed  &bots=0..100 (of each kind)  &bosses=on  &trial=running|done
// &webgpu=no is a device whose web view has none, as that of the AYN Thor  &offer=file is a backup that has just been chosen
// &screens=1 is a device with one screen

import { defaultControls } from "../controls";
import type { Backup, Bot, Character, Command, Hello, NativePort, Population, Settings, Trial, TrialRow, World } from "./types";

const FOLK: Record<keyof Population, [name: string, where: string, doing: string][]> = {
    bosses: [
        ["Templar", "God Wars Dungeon", "Fighting General Graardor"], ["Warlord", "Corporeal Beast's lair", "Fighting the Corporeal Beast"], ["Delver", "Prifddinas", "Hunting Zalcano"],
        ["Stoker", "Wintertodt Camp", "Holding off the Wintertodt"], ["Sailor", "Tempoross Cove", "Sailing against Tempoross"], ["Robber", "Barrows", "Fighting Dharok the Wretched"],
    ],
    hunters: [
        ["Hunter", "Lumbridge farms", "Fighting a Cow"], ["Hunter", "Al Kharid", "Fighting an Al Kharid warrior"], ["Hunter", "Edgeville Dungeon", "Looking for prey"],
        ["Hunter", "Wilderness, level 22", "Fighting a Green dragon"],
    ],
    pkers: [["Pker", "Wilderness, level 2", "Fighting Pker 1000"], ["Pker", "Wilderness, level 2", "Looking for a fight"], ["Pker", "Wilderness, level 19", "Fighting Hunter 1000"]],
    townsfolk: [
        ["Trader", "Grand Exchange", "Walking about"], ["Squire", "Varrock", "Walking about"], ["Pilgrim", "Lumbridge", "Walking about"], ["Knight", "Falador", "Walking about"], ["Scout", "Edgeville", "Walking about"],
        ["Logger", "Lumbridge woods", "Cutting trees"], ["Logger", "Draynor Village", "Cutting trees"], ["Angler", "Draynor Village", "Fishing"], ["Miner", "Varrock mine", "Mining"], ["Miner", "Varrock mine", "Mining"],
    ],
};

const wobble = (value: number, share = 0.2) => value * (1 - share / 2 + Math.random() * share);

function metricsFor(bots: number, players: number, uptimeMs: number): NonNullable<World["metrics"]> {
    const avg = wobble(4 + bots * 1.4);
    return {
        players, bots, npcs: 2535, cpu: Number((avg / 600 + 0.05).toFixed(2)), uptimeMs,
        tick: { count: 8, avg: Number(avg.toFixed(1)), p50: Math.round(avg), p95: Math.round(avg * 1.5), max: Math.round(avg * 2.1), late: 0 },
        memory: { rss: (1180 + bots * 4.3) * 1048576, heapUsed: (640 + bots * 4) * 1048576, heapTotal: 1200 * 1048576 },
    };
}

const device = () => ({ freeMb: Math.round(wobble(4200, 0.1)), lowMemory: false, thermal: 1, batteryPercent: 71, batteryCelsius: 33.4, charging: false });

function trialRow(target: number): TrialRow {
    const metrics = metricsFor(target, 1, 0);
    const slow = target >= 100 ? 2.6 : target >= 50 ? 1.9 : 1.4;
    const tick = { ...metrics.tick, avg: Math.round(metrics.tick.avg * slow), p95: Math.round(metrics.tick.p95 * slow), max: Math.round(metrics.tick.max * slow), count: 100 };
    return {
        ...metrics, target, seconds: 60, tick, memory: { ...metrics.memory, peakRss: metrics.memory.rss * 1.06 }, failing: 0, errors: [],
        verdict: tick.p95 <= 200 ? "comfortable" : tick.p95 <= 400 ? "playable" : "struggling", device: { ...device(), gameFps: 30 - Math.round(target / 25) },
    };
}

export function createMock(): NativePort {
    const query = new URLSearchParams(location.search);
    Object.defineProperty(navigator, "gpu", { value: query.get("webgpu") === "no" ? undefined : {} });
    const wanted = query.get("world") ?? "stopped";
    let players = 0;
    const each = Number(query.get("bots") ?? 25);
    let folk: Population = { townsfolk: each, hunters: each, pkers: each, bosses: query.get("bosses") === "on" ? 25 : 0 };
    const total = () => Object.values(folk).reduce((sum, count) => sum + count, 0);
    let bots = total();
    let settings: Settings = { character: "Wayfarer", ownerPowers: true, tutorial: false, ...folk, xpRate: 1, heapMb: 2048, graphics: "auto", webgpu: false, secondScreen: true, controls: defaultControls };
    const [HOUR, NOW] = [3_600_000, Date.now()];
    const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();
    let characters: Character[] = wanted === "first" ? [] : [
        { login: "Wayfarer", name: "Wayfarer", level: 412, playedAt: at(0) }, { login: "Mossy", name: "Old Mossy", level: 96, playedAt: at(24) }, { login: "Third", name: "Bob the Bold", level: 33, playedAt: at(24 * 40) },
    ];
    const backup = (hoursAgo: number, more: Partial<Backup> = {}): Backup => ({ madeAt: NOW - hoursAgo * HOUR, version: "0.1.45", device: "AYN Thor", characters: characters.slice(0, 2), newer: false, ...more });
    const copies = [backup(3, { reason: "update", file: "2" }), backup(80, { reason: "restore", file: "1" })];
    let offer: Backup | null = query.has("offer") ? backup(30, { device: "AYN Odin3", characters: [{ login: "Hero", name: "Hero of Old", level: 1204 }] }) : null;
    let world: World = { state: "stopped" };
    let hasGameData = wanted !== "first" && wanted !== "downloading";
    let run = 0;

    const tell = (message: unknown) => setTimeout(() => port.onmessage?.({ data: JSON.stringify(message) }), 0);
    const show = (patch: Partial<World>) => tell({ event: "world", data: (world = { ...world, ...patch }) });
    const log = (...lines: string[]) => tell({ event: "log", data: { fromStart: false, lines } });
    const note = (text: string) => tell({ event: "note", data: { text, wrong: false } });
    const suggest = (next: Backup | null) => tell({ event: "offer", data: (offer = next) });
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    async function start() {
        const mine = ++run;
        const gone = () => mine !== run;
        world = { state: "starting", phase: "installing", done: 0, total: 204e6, trial: world.trial };
        show({});
        for (const [phase, total, steps] of [["installing", 204e6, 14], ...(hasGameData ? [] : [["downloading", 215336364, 40], ["unpacking", 226e6, 10]] as const)] as const) {
            for (let step = 0; step <= steps; step++) {
                if (gone()) return;
                show({ phase, done: Math.round((total * step) / steps), total });
                await pause(120);
            }
        }
        hasGameData = true;
        show({ phase: "loading", done: undefined, total: undefined });
        log("[CacheLoader] Loaded 34 indices", "[Plugins] 412 plugins loaded", "[World] Spawned 2535 NPCs");
        await pause(4500);
        if (gone()) return;
        running();
    }

    function running() {
        show({ state: "running", phase: undefined, since: Date.now(), ready: { bootMs: 14200 }, metrics: metricsFor(bots, players, 0), device: device() });
    }

    async function trial(steps: number[]) {
        const rows: TrialRow[] = [];
        const say = (patch: Partial<Trial>) => show({ trial: { state: "running", steps, index: 0, target: 0, phase: "arriving", progress: 0, rows, ...patch } });
        for (const [index, target] of steps.entries()) {
            bots = target;
            for (let step = 0; step <= 10; step++) {
                say({ index, target, phase: step < 3 ? "settling" : "measuring", progress: step < 3 ? 0 : (step - 2) / 8 });
                await pause(350);
            }
            rows.push(trialRow(target));
        }
        show({ trial: { state: "done", steps, index: steps.length - 1, target: steps.at(-1)!, phase: "measuring", progress: 1, rows, finishedAt: Date.now() } });
    }

    const botList = (): Bot[] => (Object.keys(FOLK) as (keyof Population)[]).flatMap((kind) => Array.from({ length: folk[kind] }, (_, index) => {
        const [name, where, doing] = FOLK[kind][index % FOLK[kind].length];
        return { username: `${name} ${1000 + ((index * 7919) % 9000)}`, where, doing };
    }));

    function command(asked: Command) {
        if (asked.cmd === "population") {
            const { cmd: _, ...counts } = asked;
            folk = { ...folk, ...counts };
            bots = total();
            setTimeout(() => show({ metrics: metricsFor(bots, players, 0) }), 700);
        }
        else if (asked.cmd === "bots") show({ bots: botList() });
        else if (asked.cmd === "trial") void trial(asked.steps);
        else show({ trial: { ...world.trial!, state: "cancelled" } });
    }

    const answers: Record<string, (args: never) => unknown> = {
        hello: (): Hello => ({
            app: {
                version: "0.1.0", engine: { id: "18c3f0a9d2b47e61", commit: "cd426abb", cacheTarget: "osrs-243_2026-12-09", bytes: 204e6 }, hasGameData,
                device: { model: "AYN Thor", android: "13", chip: "QCS8550", memoryMb: 11400, cores: 8, secondScreen: query.get("screens") !== "1", screens: ["0 Built-in Screen 1920x1080 at 420 dpi", "4 Built-in Screen 1240x1080 at 320 dpi"] }, webView: "146.0.7680.31", webViewBits: 64,
            },
            settings, characters, offer, world, lines: ["[Server] Offline world", "[Server] Loading plugins"],
        }),
        save: (patch: Partial<Settings>) => (settings = { ...settings, ...patch }),
        rename: ({ name }: { name: string }) => {
            if (characters.some((each) => each.name === name)) throw new Error("Another character has that name");
            characters = characters.map((each) => (each.login === settings.character ? { ...each, name } : each));
            tell({ event: "characters", data: characters });
            note(`Renamed to ${name}`);
        },
        create: ({ name }: { name: string }) => tell({ event: "settings", data: (settings = { ...settings, character: name }) }),
        backup: () => note("Backup saved"),
        copies: () => copies,
        choose: ({ file }: { file?: string }) => suggest(copies.find((each) => each.file === file) ?? backup(30, { device: "AYN Odin3", characters: [{ login: "Hero", name: "Hero of Old", level: 1204 }] })),
        decline: () => suggest(null),
        restore: () => {
            characters = offer!.characters;
            settings = { ...settings, character: characters[0].login };
            tell({ event: "settings", data: settings });
            tell({ event: "characters", data: characters });
            suggest(null);
            note("The backup is in place");
        },
        start: () => void start(),
        stop: () => { run++; show({ state: "stopping", phase: undefined }); setTimeout(() => show({ state: "stopped", metrics: undefined, bots: undefined }), 2500); },
        command,
        play: () => void (players = 1),
        copy: ({ text }: { text: string }) => console.log(text),
        share: ({ name, text }: { name: string; text: string }) => console.log(name, text),
    };

    const port: NativePort = {
        onmessage: null,
        postMessage(text) {
            const { id, method, args } = JSON.parse(text);
            try {
                tell({ id, result: answers[method]?.(args as never) ?? null });
            } catch (error) {
                tell({ id, error: (error as Error).message });
            }
        },
    };

    setInterval(() => { if (world.state === "running") show({ metrics: metricsFor(bots, players, Date.now() - (world.since ?? 0)), device: device() }); }, 5000);
    if (query.get("trial")) {
        const steps = [0, 25, 75, 150];
        const finished = query.get("trial") === "done";
        world.trial = { state: finished ? "done" : "running", steps, index: 2, target: 75, phase: "measuring", progress: 0.4, rows: steps.slice(0, finished ? 4 : 2).map(trialRow), finishedAt: Date.now() };
    }
    if (wanted === "running") { players = 1; running(); }
    else if (wanted === "starting") world = { state: "starting", phase: "loading", trial: world.trial };
    else if (wanted === "downloading") world = { state: "starting", phase: "downloading", done: 96e6, total: 215336364 };
    else if (wanted === "stopping") world = { state: "stopping" };
    else if (wanted === "failed") world = { state: "failed", message: "The game data could not be downloaded: there is no internet connection" };
    return port;
}
