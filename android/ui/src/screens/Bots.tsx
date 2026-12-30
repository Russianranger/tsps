import { useEffect } from "react";
import { Panel, Stepper, Table, Toggle, complain } from "../kit";
import { plural } from "../format";
import { request, saveSettings, useApp } from "../native/bridge";
import type { Population } from "../native/types";

const STEP = 25;
const MOST = 100;
/** How many bots fit in the world's memory: it needs some 770 MB itself and 4 to 5 for each of them, with a fifth to spare. */
const roomFor = (heapMb: number) => Math.floor((heapMb * 0.8 - 770) / 4.5 / STEP) * STEP;

const KINDS: { kind: Exclude<keyof Population, "bosses">; name: string; hint: string }[] = [
    { kind: "townsfolk", name: "Townsfolk", hint: "Chop, mine and fish in the towns." },
    { kind: "hunters", name: "Hunters", hint: "Kill monsters all over the world." },
    { kind: "pkers", name: "PKers", hint: "Attack you too, in the Wilderness." },
];
/** The boss teams come as they are: a team for each of their bosses. */
const TEAMS = 25;

export function BotsScreen() {
    const { world, settings } = useApp();
    const running = world.state === "running";
    const onTrial = running && world.trial?.state === "running";
    const all = KINDS.reduce((sum, { kind }) => sum + settings[kind], settings.bosses);
    const room = roomFor(settings.heapMb);

    useEffect(() => {
        if (!running) return;
        const ask = () => void request("command", { cmd: "bots" }).catch(() => {});
        ask();
        const timer = setInterval(ask, 4000);
        return () => clearInterval(timer);
    }, [running]);

    const set = (change: Partial<Population>) => {
        saveSettings(change).then(() => (running ? request("command", { cmd: "population", ...change }) : null)).catch(complain);
    };

    const total = `${plural(all, "bot", "bots")} in all${running ? "" : ", once the world runs"}.`;

    return (
        <div className="columns lean-right">
            <div className="stack scroll">
                {KINDS.map(({ kind, name, hint }) => (
                    <Stepper key={kind} action={kind} name={name} hint={hint} value={settings[kind]} step={STEP} max={MOST} disabled={onTrial} onChange={(count) => set({ [kind]: count })} />
                ))}
                <Toggle action="bosses" name="Boss teams" hint={`${TEAMS} who fight the bosses.`} on={settings.bosses > 0} disabled={onTrial} onChange={(on) => set({ bosses: on ? TEAMS : 0 })} />
            </div>
            <div className="stack">
                {onTrial
                    ? <p className="quiet">The trial is choosing the numbers right now.</p>
                    : all > room
                        ? <p className="warning">{all} bots, but memory for about {room}. Settings can change that.</p>
                        : <p className="quiet">{total}</p>}
                <Panel sunk className="fill">
                    {running && world.bots?.length
                        ? <div className="scroll focusable list" tabIndex={0}>
                            <Table
                                label="Bots" rows={world.bots} rowKey={(bot) => bot.username}
                                columns={[{ name: "Name", cell: (bot) => bot.username }, { name: "Where", cell: (bot) => bot.where }, { name: "Doing", cell: (bot) => bot.doing }]}
                            />
                        </div>
                        : <p className="empty">{!running ? "The world is not running, so nobody is about." : world.bots ? "Nobody is about." : "Looking who is about."}</p>}
                </Panel>
            </div>
        </div>
    );
}
