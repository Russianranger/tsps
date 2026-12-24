import { Bar, Button, Meter, Panel, Table, Verdict, complain, say } from "../kit";
import { gigabytes, plural } from "../format";
import { appState, request, useApp } from "../native/bridge";
import type { TrialRow } from "../native/types";
import { report, reportName } from "../report";

/** How many bots, of all kinds together; as many as fit in the memory that the world may use. */
const stepsFor = (heapMb: number) => (heapMb >= 2048 ? [0, 25, 75, 150] : [0, 25, 50, 100]);
const SETTLE_SECONDS = 20;
const MEASURE_SECONDS = 60;
const TICK_MS = 600;

const GRADES = { comfortable: ["good", "Comfortable"], playable: ["fair", "Playable"], struggling: ["bad", "Struggling"] } as const;
const DOING = { arriving: "coming and going", settling: "settling in", measuring: "measuring" } as const;

/** Two cells: how much of a tick's 600 ms is used, and the number itself. */
const columns = [
    { name: "Bots", number: true, cell: (row: TrialRow) => row.bots },
    { name: `Tick, of ${TICK_MS} ms`, cell: (row: TrialRow) => <Bar share={row.tick.p95 / TICK_MS} /> },
    { name: "", number: true, cell: (row: TrialRow) => `${Math.round(row.tick.p95)} ms` },
    { name: "World", number: true, extra: true, cell: (row: TrialRow) => gigabytes(row.memory.peakRss / 1048576) },
    { name: "Free", number: true, extra: true, cell: (row: TrialRow) => (row.device ? gigabytes(row.device.freeMb) : "") },
    { name: "Game fps", number: true, extra: true, cell: (row: TrialRow) => row.device?.gameFps ?? "closed" },
    { name: "Result", cell: (row: TrialRow) => <Verdict grade={GRADES[row.verdict][0]}>{GRADES[row.verdict][1]}</Verdict> },
];

export function TrialScreen() {
    const { world, settings } = useApp();
    const { trial } = world;
    const steps = stepsFor(settings.heapMb);
    const minutes = Math.round((steps.length * (SETTLE_SECONDS + MEASURE_SECONDS + 6)) / 60);
    const up = world.state === "running";
    const going = up && trial?.state === "running";
    const finished = !going && Boolean(trial?.rows.length);
    const run = () => request("command", { cmd: "trial", steps, settleSeconds: SETTLE_SECONDS, measureSeconds: MEASURE_SECONDS }).catch(complain);
    const share = () => request("share", { name: reportName("trial"), text: report(appState()) }).catch(complain);
    const copy = () => request("copy", { text: report(appState(), { withLog: false }) }).then(() => say("Report copied")).catch(complain);

    return (
        <div className="stack tall">
            <div className="bar-of-actions">
                <p className="grow">
                    {going
                        ? `Step ${trial.index + 1} of ${trial.steps.length}: ${plural(trial.target, "bot", "bots")}, ${DOING[trial.phase]}`
                        : finished
                            ? "The last trial on this device. The report has every number behind it."
                            : `How many bots can this device carry? The trial runs the world with ${steps.slice(0, -1).join(", ")} and ${steps.at(-1)} of them, about ${minutes} minutes in all. Play meanwhile to measure both together.`}
                </p>
                {going && <Button onPress={() => request("command", { cmd: "trial-cancel" }).catch(complain)}>Cancel the trial</Button>}
                {finished && up && <Button action="trial" onPress={run}>Run again</Button>}
                {finished && <Button onPress={copy}>Copy</Button>}
                {finished && <Button kind="forward" action="share" onPress={share}>Share report</Button>}
                {!finished && !going && up && <Button kind="forward" action="trial" onPress={run}>Run the trial</Button>}
                {!finished && (world.state === "stopped" || world.state === "failed") && <Button kind="forward" action="start" onPress={() => request("start").catch(complain)}>Start world</Button>}
            </div>
            {going && <Meter value={(trial.index + trial.progress) / trial.steps.length} label="Bot trial" />}
            <Panel sunk className="fill">
                {trial?.rows.length
                    ? <div className="scroll list">
                        <Table label="Trial results" rows={trial.rows} rowKey={(row) => row.target} columns={columns} />
                        <p className="footnote quiet">95 of 100 ticks stayed within this time.<span className="extra"> World and Free: memory used and left.</span></p>
                        {trial.state === "failed" && <p className="problem">The trial stopped: {trial.message}</p>}
                        {trial.rows.flatMap((row) => row.errors).slice(0, 3).map((error) => <p key={error} className="problem">{error}</p>)}
                    </div>
                    : <p className="empty">{going ? "The first result is on its way." : "No trial on this device yet."}</p>}
            </Panel>
        </div>
    );
}
