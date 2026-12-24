import { useEffect } from "react";
import { Panel, Stepper, Table, complain } from "../kit";
import { plural } from "../format";
import { request, saveSettings, useApp } from "../native/bridge";
import type { Bot, Population } from "../native/types";
import { placeOf } from "../places";

const STEP = 25;
const MOST = 100;

const KINDS: { kind: keyof Population; name: string; hint: string }[] = [
    { kind: "townsfolk", name: "Townsfolk", hint: "Chop, mine and fish in the towns." },
    { kind: "hunters", name: "Hunters", hint: "Kill monsters all over the world." },
    { kind: "pkers", name: "PKers", hint: "Attack you too, in the Wilderness." },
];

/** What someone does who is not in a fight. The trade of a townsperson is in the name; what the script is called says less. */
const TRADES: Record<string, string> = { Logger: "Cutting trees", Angler: "Fishing", Miner: "Mining" };
const IDLE: Record<string, string> = { gather: "Gathering", hunt_monsters: "Looking for prey", pvp_fighter: "Looking for a fight" };

function doing({ username, script, foe, error }: Bot): string {
    if (error) return error;
    if (foe) return `Fighting ${foe.player ? "" : /^[aeiou]/i.test(foe.name) ? "an " : "a "}${foe.name}`;
    return TRADES[username.split(" ")[0]] ?? IDLE[script ?? ""] ?? "Walking about";
}

export function BotsScreen() {
    const { world, settings } = useApp();
    const running = world.state === "running";
    const onTrial = running && world.trial?.state === "running";
    const all = KINDS.reduce((sum, { kind }) => sum + settings[kind], 0);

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

    return (
        <div className="columns lean-right">
            <div className="stack">
                {KINDS.map(({ kind, name, hint }) => (
                    <Stepper key={kind} action={kind} name={name} hint={hint} value={settings[kind]} step={STEP} max={MOST} disabled={onTrial} onChange={(count) => set({ [kind]: count })} />
                ))}
                <p className="quiet">{onTrial ? "The trial is choosing the numbers right now." : `${plural(all, "bot", "bots")} in all.`}</p>
            </div>
            <Panel sunk className="fill">
                {running && world.bots?.length
                    ? <div className="scroll focusable list" tabIndex={0}>
                        <Table
                            label="Bots" rows={world.bots} rowKey={(bot) => bot.username}
                            columns={[{ name: "Name", cell: (bot) => bot.username }, { name: "Where", cell: (bot) => placeOf(bot.at) }, { name: "Doing", cell: doing }]}
                        />
                    </div>
                    : <p className="empty">{running ? "Nobody is about." : "The world is not running, so nobody is about."}</p>}
            </Panel>
        </div>
    );
}
