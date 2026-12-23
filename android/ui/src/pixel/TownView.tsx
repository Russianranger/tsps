import { useEffect, useRef } from "react";
import type { World } from "../native/types";
import { Town, type TownState } from "./town";

/** The town's mood and people for a state of the world. */
export function townFor(world: World, hasGameData: boolean): TownState {
    const quiet = { folk: 0, player: false, load: 0, progress: 0 };
    switch (world.state) {
        case "running":
            return { mood: "day", progress: 1, folk: world.metrics?.bots ?? 0, player: (world.metrics?.players ?? 0) > 0, load: (world.metrics?.tick.p95 ?? 0) / 600 };
        case "starting":
            // The mist is the game data that is not there yet.
            return { ...quiet, mood: world.phase === "downloading" || (world.phase === "installing" && !hasGameData) ? "mist" : "dawn" };
        case "stopping":
            return { ...quiet, mood: "dusk" };
        case "failed":
            return { ...quiet, mood: "storm" };
        default:
            return { ...quiet, mood: hasGameData ? "night" : "mist" };
    }
}

/** The size of the interface's pixel: about three CSS pixels, but always whole pixels of the screen. */
export function pixelUnit(ratio = window.devicePixelRatio || 1): number {
    return Math.max(1, Math.round(3 * ratio)) / ratio;
}

/** The living town, as large as its box. `strip` is the band of sky and roofs behind a screen's title. */
export function TownView({ state, strip = false }: { state: TownState; strip?: boolean }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const town = useRef<Town>(null);

    useEffect(() => {
        const element = canvas.current!;
        const made = (town.current = new Town(element, strip));
        const fit = () => {
            const box = element.parentElement!.getBoundingClientRect();
            const unit = pixelUnit();
            if (box.width && box.height) made.resize(Math.ceil(box.width / unit), Math.ceil(box.height / unit));
        };
        const watch = new ResizeObserver(fit);
        watch.observe(element.parentElement!);
        fit();
        const onVisibility = () => (document.hidden ? made.stop() : made.start());
        document.addEventListener("visibilitychange", onVisibility);
        made.start();
        return () => {
            made.stop();
            watch.disconnect();
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [strip]);

    useEffect(() => town.current?.show(state));

    return <canvas ref={canvas} className="town" aria-hidden />;
}
