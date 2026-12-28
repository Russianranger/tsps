import { useEffect, useState } from "react";
import { Button, Choice, Dialog, Toggle, complain } from "../kit";
import { gigabytes } from "../format";
import { request, saveSettings, useApp } from "../native/bridge";
import type { Graphics, Settings } from "../native/types";
import { BackupField } from "./Backups";
import { CharacterField } from "./Character";

const RATES = [1, 5, 10, 50];
const MEMORY = [1536, 2048, 3072];
/** This page runs in the same web view as the game, so what the one has the other has. */
const hasWebGpu = () => Boolean((navigator as { gpu?: unknown }).gpu);

/** The presets of the game's own Performance panel, and what they come to on a handheld. */
const GRAPHICS: { value: Graphics; label: string; hint: string }[] = [
    { value: "auto", label: "Auto", hint: "The game decides. On a handheld that is 30 frames a second, and a scene at half the screen's resolution." },
    { value: "low", label: "Low", hint: "Like Auto, with softer text and fewer shades of colour." },
    { value: "medium", label: "Medium", hint: "60 frames a second, a sharper scene and a longer view." },
    { value: "high", label: "High", hint: "As many frames a second as the screen can show, and the longest view. The battery empties faster." },
];

function Licences({ onClose }: { onClose: () => void }) {
    const [text, setText] = useState("");
    useEffect(() => { fetch("licences.txt").then((file) => file.text()).then(setText).catch(complain); }, []);
    return <Dialog title="Licences" onClose={onClose}><pre className="raw">{text}</pre></Dialog>;
}

export function SettingsScreen() {
    const { app, settings, world } = useApp();
    const [licences, setLicences] = useState(false);
    const set = (patch: Partial<Settings>) => void saveSettings(patch).catch(complain);
    const up = world.state !== "stopped" && world.state !== "failed";
    return (
        <div className="scroll fill">
            {up && <p className="notice">The world is running. Most changes here count from its next start.</p>}
            <div className="columns">
                <div className="stack roomy">
                    <CharacterField />
                    <Choice name="Experience" value={settings.xpRate} options={RATES.map((value) => ({ value, label: `${value}×` }))} onChange={(xpRate) => set({ xpRate })} />
                    <Toggle name="Tutorial Island" hint="New characters start there instead of in Lumbridge." on={settings.tutorial} onChange={(tutorial) => set({ tutorial })} />
                    <Toggle name="Owner powers" hint="Every :: command works, and a click on the world map takes you there." on={settings.ownerPowers} onChange={(ownerPowers) => set({ ownerPowers })} />
                    <BackupField />
                </div>
                <div className="stack roomy">
                    <Choice
                        name="Graphics" value={settings.graphics} options={GRAPHICS} onChange={(graphics) => set({ graphics })}
                        hint={`${GRAPHICS.find(({ value }) => value === settings.graphics)?.hint} Counts when you next press Play.`}
                    />
                    {app?.device.secondScreen && <Toggle
                        name="Second screen" action="second-screen" on={settings.secondScreen} onChange={(secondScreen) => set({ secondScreen })}
                        hint="Your side panels and the bots, worked by touch while you play. Counts when you next press Play."
                    />}
                    <Choice
                        name="Memory for the world" value={settings.heapMb} options={MEMORY.map((value) => ({ value, label: gigabytes(value) }))} onChange={(heapMb) => set({ heapMb })}
                        hint={app && `The most it may take. This device has ${gigabytes(app.device.memoryMb)}, and the game needs about 1\u00a0GB beside it.`}
                    />
                    <Toggle
                        name="WebGPU graphics" action="webgpu" on={settings.webgpu} disabled={!hasWebGpu() && !settings.webgpu} onChange={(webgpu) => set({ webgpu })}
                        hint={hasWebGpu()
                            ? "A newer way to draw the game, which some graphics chips get wrong. Counts when you next press Play."
                            : "A newer way to draw the game, which this device's web view does not have."}
                    />
                    <div className="field">
                        <span className="name">World panel</span>
                        <span className="hint">The server's own controls: plugins, rates, players and plans.</span>
                        <div className="buttons"><Button onPress={() => request("panel").catch(complain)} disabled={world.state !== "running"}>Open the panel</Button></div>
                    </div>
                    {app && <div className="field">
                        <span className="name">About</span>
                        <span className="hint">
                            TSPS {app.version}, engine {app.engine.id.slice(0, 7)} from commit {app.engine.commit.slice(0, 7)}, game data {app.engine.cacheTarget.replace("osrs-", "").replace("_", " of ")}.<br />
                            {app.device.model}, Android {app.device.android}, {app.device.chip}, WebView {app.webView?.split(".")[0] ?? "missing"}.
                        </span>
                        <div className="buttons"><Button action="licences" onPress={() => setLicences(true)}>Licences</Button></div>
                    </div>}
                </div>
            </div>
            {licences && <Licences onClose={() => setLicences(false)} />}
        </div>
    );
}
