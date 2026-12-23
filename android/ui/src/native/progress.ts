import { useEffect, useState } from "react";
import type { World } from "./types";

const KEY = "tsps.load-ms";
const FIRST_GUESS_MS = 30_000;
let loadingSince: number | null = null;

/** How long loading took the last time on this device. */
export function expectedLoadMs(): number {
    try {
        return Number(localStorage.getItem(KEY)) || FIRST_GUESS_MS;
    } catch {
        return FIRST_GUESS_MS;
    }
}

function remember(world: World): void {
    if (world.state === "starting" && world.phase === "loading") loadingSince ??= Date.now();
    else if (world.state === "running" && loadingSince !== null) {
        // A page that slept meanwhile would remember its nap.
        if (!document.hidden) try { localStorage.setItem(KEY, String(Date.now() - loadingSince)); } catch { /* only a guess is lost */ }
        loadingSince = null;
    } else if (world.state !== "starting") loadingSince = null;
}

/** 0 to 1 for the step the world is at, or undefined when nobody can tell. Loading goes by how long it took last time. */
export function useProgress(world: World): number | undefined {
    const [, again] = useState(0);
    const loading = world.state === "starting" && world.phase === "loading";
    remember(world);
    useEffect(() => {
        if (!loading) return;
        const timer = setInterval(() => again((count) => count + 1), 500);
        return () => clearInterval(timer);
    }, [loading]);
    if (loading) return Math.min(0.97, (Date.now() - (loadingSince ?? Date.now())) / expectedLoadMs());
    if (world.total) return (world.done ?? 0) / world.total;
    return undefined;
}
