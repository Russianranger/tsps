import { useEffect } from "react";
import { Choice, Panel, Table, complain } from "../kit";
import { request, saveSettings, useApp } from "../native/bridge";
import type { Bot } from "../native/types";
import { placeOf } from "../places";

export const TOWN_SIZES = [0, 25, 50, 75, 100];

/** A bot's trade is in its name; what its script is called says less. */
const WORK: Record<string, string> = { Logger: "Cutting trees", Angler: "Fishing", Miner: "Mining" };
const workOf = (bot: Bot) => bot.error ?? WORK[bot.username.split(" ")[0]] ?? (bot.script === "gather" ? "Gathering" : "Walking about");

export function TownsfolkScreen() {
    const { world, settings } = useApp();
    const running = world.state === "running";
    const onTrial = running && world.trial?.state === "running";

    useEffect(() => {
        if (!running) return;
        const ask = () => void request("command", { cmd: "bots" }).catch(() => {});
        ask();
        const timer = setInterval(ask, 4000);
        return () => clearInterval(timer);
    }, [running]);

    const setSize = (count: number) => {
        saveSettings({ population: count }).then(() => (running ? request("command", { cmd: "population", count }) : null)).catch(complain);
    };

    return (
        <div className="columns lean-right">
            <div className="stack">
                <Choice
                    name="How many" value={settings.population} disabled={onTrial} onChange={setSize}
                    options={TOWN_SIZES.map((value) => ({ value, label: value === 0 ? "None" : String(value) }))}
                    hint={onTrial ? "The trial is choosing the number right now." : running ? "They come and go within seconds." : "They arrive when the world starts."}
                />
                <p className="quiet aside">Townsfolk are bots that play by a player's rules: they walk, chop, mine and fish in the towns of Misthalin and Asgarnia.</p>
            </div>
            <Panel sunk className="fill">
                {running && world.bots?.length
                    ? <div className="scroll focusable list" tabIndex={0}>
                        <Table
                            label="Townsfolk" rows={world.bots} rowKey={(bot) => bot.username}
                            columns={[{ name: "Name", cell: (bot) => bot.username }, { name: "Where", cell: (bot) => placeOf(bot.at) }, { name: "Doing", cell: workOf }]}
                        />
                    </div>
                    : <p className="empty">{running ? "Nobody is about." : "The world is not running, so nobody is about."}</p>}
            </Panel>
        </div>
    );
}
