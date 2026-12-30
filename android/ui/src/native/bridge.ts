import { useSyncExternalStore } from "react";
import { createMock } from "./mock";
import type { About, Backup, Character, Hello, NativePort, News, Requests, Settings, World } from "./types";

declare global {
    interface Window {
        tspsNative?: NativePort;
        /** For the emulator test and the browser console. */
        tsps?: Record<string, unknown>;
        /** Android's back button: true when the page has dealt with it. */
        tspsBack?: () => boolean;
        /** The shoulder buttons: the tab before or after this one. */
        tspsTab?: (step: number) => void;
    }
}

/** What the launcher knows; screens read it with `useApp()` and change it only by asking the app. */
export interface AppState {
    ready: boolean;
    app: About | null;
    settings: Settings;
    characters: Character[] | null;
    /** A backup that is ready to take the world's place, if the person says so. */
    offer: Backup | null;
    /** What the app has to say, for a moment. */
    note: { text: string; wrong: boolean } | null;
    world: World;
    lines: string[];
}

const KEPT_LINES = 600;
const port: NativePort = window.tspsNative ?? createMock();
const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
const listeners = new Set<() => void>();
let next = 0;
let state: AppState = {
    ready: false,
    app: null,
    settings: { character: "", ownerPowers: true, tutorial: false, townsfolk: 0, hunters: 0, pkers: 0, bosses: 0, xpRate: 1, heapMb: 1536, graphics: "auto", webgpu: false, secondScreen: true, controls: { buttons: {}, cursorSpeed: 1, cameraSpeed: 1, invertCamera: false } },
    characters: null,
    offer: null,
    note: null,
    world: { state: "stopped" },
    lines: [],
};

function change(patch: Partial<AppState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
}

/** Asks the app for something. Rejects with a sentence the person can read. */
export function request<M extends keyof Requests>(
    method: M,
    ...[args]: Requests[M][0] extends void ? [] : [args: Requests[M][0]]
): Promise<Requests[M][1]> {
    return new Promise<Requests[M][1]>((resolve, reject) => {
        const id = ++next;
        waiting.set(id, { resolve: resolve as (value: never) => void, reject });
        port.postMessage(JSON.stringify({ id, method, args: args ?? {} }));
    });
}

function onNews(news: News): void {
    if (news.event === "world") {
        change({ world: news.data });
        // The app says whether the game data is there only once, when the page opens; loading it settles the question.
        const { app } = state;
        if (app && !app.hasGameData && (news.data.phase === "loading" || news.data.state === "running")) change({ app: { ...app, hasGameData: true } });
    } else if (news.event === "log") change({ lines: [...(news.data.fromStart ? [] : state.lines), ...news.data.lines].slice(-KEPT_LINES) });
    else change({ [news.event]: news.data });
}

port.onmessage = ({ data }) => {
    const message = JSON.parse(data) as News | { id: number; result?: unknown; error?: string };
    if ("event" in message) return onNews(message);
    const asked = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error !== undefined) asked?.reject(new Error(message.error));
    else asked?.resolve(message.result as never);
};

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
    change({ settings: await request("save", patch) });
}

const known = (login: string) => login.replaceAll("_", " ").toLowerCase();

/** Whoever is played, as far as anything is known of him: a new character has not been in the world yet. */
export function hero({ characters, settings: { character } }: AppState): Character {
    return characters?.find(({ login }) => known(login) === known(character)) ?? { login: character, name: character };
}

export const appState = (): AppState => state;

export function useApp(): AppState {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, appState);
}

void request("hello").then((hello: Hello) =>
    change({ ready: true, app: hello.app, settings: hello.settings, characters: hello.characters, offer: hello.offer, world: hello.world, lines: hello.lines }),
);
