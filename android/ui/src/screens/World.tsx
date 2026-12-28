import { useState } from "react";
import { Button, Meter, Panel, complain } from "../kit";
import { duration, millions, plural } from "../format";
import { hero, request, useApp, type AppState } from "../native/bridge";
import { expectedLoadMs, useProgress } from "../native/progress";
import { TownView, townFor } from "../pixel/TownView";
import { ChooseBackup } from "./Backups";

const DOWNLOAD_MB = 215;

/** What the sign under the town says: a line of the story, then what is really going on. */
function wording(state: AppState): [title: string, text: string] {
    const { world, app } = state;
    const { name } = hero(state);
    const fresh = app?.hasGameData === false;
    const { done = 0, total = 0, metrics, trial } = world;
    switch (world.state) {
        case "stopped":
            return fresh
                ? ["Lost in the mist", `The first start downloads the game data, ${DOWNLOAD_MB}\u00a0MB. After that the world needs no internet.`]
                : ["The town sleeps", `Start the world to wake it. ${name}'s progress is kept on this device.`];
        case "starting":
            switch (world.phase) {
                case "installing": return [fresh ? "The mist is lifting" : "Dawn is breaking", "Unpacking the game. This happens once for each version of the app."];
                case "downloading": return ["The mist is lifting", total ? `Downloading game data: ${millions(done)} of ${millions(total)}\u00a0MB` : "Finding the game data"];
                case "unpacking": return ["The mist is lifting", "Unpacking the game data"];
                case "opening": return ["Dawn is breaking", "Opening the gates"];
                default: return ["Dawn is breaking", `Loading the world, about ${duration(expectedLoadMs())}`];
            }
        case "running": {
            if (trial?.state === "running") return ["On trial", `Step ${trial.index + 1} of ${trial.steps.length}: ${plural(trial.target, "bot", "bots")}`];
            if (!metrics) return ["The town is up", "The gates are open."];
            const about = [metrics.bots && plural(metrics.bots, "bot", "bots"), metrics.players && name].filter(Boolean);
            const folk = !about.length ? "The streets are empty." : `${about.join(" and ")} ${metrics.bots + metrics.players === 1 ? "is" : "are"} about.`;
            return ["The town is up", `${folk} A tick takes ${Math.round(metrics.tick.avg)} of its 600\u00a0ms.`];
        }
        case "stopping":
            return ["Night is falling", "Saving the world"];
        case "failed":
            return ["A storm broke", `${world.message ?? "The world stopped"}.`];
    }
}

export function WorldScreen() {
    const state = useApp();
    const { world, app } = state;
    const progress = useProgress(world);
    const [title, text] = wording(state);
    const [restoring, setRestoring] = useState(false);
    /** An app that nobody has played in yet may be the next home of a world from elsewhere. */
    const empty = world.state === "stopped" && state.characters?.length === 0;
    const trialShare = world.trial?.state === "running" && world.state === "running" ? (world.trial.index + world.trial.progress) / world.trial.steps.length : undefined;
    const start = () => request("start").catch(complain);
    const stop = () => request("stop").catch(complain);
    return (
        <div className="home">
            <div className="view"><TownView state={{ ...townFor(world, app?.hasGameData ?? true), progress: progress ?? 0 }} /></div>
            <Panel className="sign">
                <div className="words">
                    <h1>{title}</h1>
                    <p>{text}</p>
                    {(world.state === "starting" || world.state === "stopping") && <Meter value={progress} label={text} />}
                    {trialShare !== undefined && <Meter value={trialShare} label={text} />}
                </div>
                <div className={empty ? "actions stacked" : "actions"}>
                    {world.state === "stopped" && <Button kind="forward" action="start" onPress={start}>{app?.hasGameData === false ? "Download and start" : "Start world"}</Button>}
                    {empty && <Button action="restore" onPress={() => setRestoring(true)}>Restore a backup</Button>}
                    {world.state === "failed" && <Button kind="forward" action="start" onPress={start}>Try again</Button>}
                    {world.state === "starting" && <Button action="stop" onPress={stop}>Cancel</Button>}
                    {world.state === "running" && <>
                        <Button action="stop" onPress={stop}>Save and stop</Button>
                        <Button kind="forward" action="play" onPress={() => request("play").catch(complain)}>Play</Button>
                    </>}
                </div>
            </Panel>
            {restoring && <ChooseBackup onClose={() => setRestoring(false)} />}
        </div>
    );
}
