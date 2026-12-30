import { defaultControls } from "./controls";
import type { AppState } from "./native/bridge";
import type { TrialRow } from "./native/types";

const mb = (bytes: number) => Math.round(bytes / 1048576);
const line = (cells: (string | number)[]) => cells.map((cell) => String(cell).padStart(9)).join("");

function rowLine({ bots, tick, cpu, memory, device, verdict }: TrialRow): string {
    return line([bots, tick.avg, tick.p95, tick.max, `${Math.round(tick.late * 100)}%`, cpu, mb(memory.peakRss), device?.freeMb ?? "", device?.gameFps ?? "-", device?.thermal ?? "", device?.batteryCelsius ?? "", verdict.slice(0, 8)]);
}

export const reportName = (what: "trial" | "log"): string => `tsps-${what}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.txt`;

/** Everything needed to see how the world runs on this device, as plain text to send to someone. */
export function report({ app, settings, world, lines }: AppState, { withLog = true } = {}): string {
    const { trial } = world;
    const changed = Object.entries(settings.controls.buttons).filter(([button, action]) => defaultControls.buttons[button] !== action);
    const parts = [
        app && [
            `TSPS ${app.version}, engine ${app.engine.id}, commit ${app.engine.commit.slice(0, 10)}, game data ${app.engine.cacheTarget}`,
            `${app.device.model}, Android ${app.device.android}, ${app.device.chip}, ${app.device.cores} cores, ${app.device.memoryMb} MB, WebView ${app.webView ?? "none"}${app.webViewBits ? ` (${app.webViewBits}-bit)` : ""}, set to ${settings.webgpu ? "WebGPU" : "WebGL"}, ${settings.graphics} graphics`,
            ...(app.device.screens.length > 1 ? [`Second screen ${settings.secondScreen ? "on" : "off"}: ${app.device.screens.join("; ")}`] : []),
        ].join("\n"),
        `World ${world.state}${world.message ? ` (${world.message})` : ""}, ${settings.heapMb} MB for the world, ${settings.townsfolk} townsfolk, ${settings.hunters} hunters, ${settings.pkers} PKers, ${settings.bosses ? "" : "no "}boss teams, ${settings.xpRate}x experience${world.ready ? `, started in ${(world.ready.bootMs / 1000).toFixed(1)} s` : ""}`,
        [
            ...(world.game?.controllers ?? []).map((controller) => `Controller ${controller}`),
            ...(changed.length ? [`Changed buttons: ${changed.map((each) => each.join(" ")).join(", ")}`] : []),
        ].join("\n"),
        trial?.rows.length && [
            `Bot trial, ${trial.state}${trial.finishedAt ? ` ${new Date(trial.finishedAt).toISOString()}` : ""} (times in ms, memory in MB)`,
            line(["bots", "tick", "95%", "max", "late", "cpu", "world", "free", "fps", "thermal", "battery", "result"]),
            ...trial.rows.map(rowLine),
        ].join("\n"),
        withLog && lines.length > 0 && `World log\n${lines.join("\n")}`,
    ];
    return `${parts.filter(Boolean).join("\n\n")}\n`;
}
