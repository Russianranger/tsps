import { useEffect, useState } from "react";
import { Button, Choice, Dialog, TextField, Toggle, complain } from "../kit";
import { gigabytes } from "../format";
import { request, saveSettings, useApp } from "../native/bridge";
import type { Settings } from "../native/types";

const RATES = [1, 5, 10, 50];
const MEMORY = [1536, 2048, 3072];
/** This page runs in the same web view as the game, so what the one has the other has. */
const hasWebGpu = () => Boolean((navigator as { gpu?: unknown }).gpu);

const checkName = (name: string) => (/^[A-Za-z0-9][A-Za-z0-9 _-]{0,11}$/.test(name) ? null : "Use 1 to 12 letters, digits or spaces.");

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
                    <TextField name="Character" hint="Each name is a character of its own. Go back to a name to go back to its progress." value={settings.character} maxLength={12} check={checkName} onSave={(character) => set({ character })} />
                    <Choice name="Experience" value={settings.xpRate} options={RATES.map((value) => ({ value, label: `${value}×` }))} onChange={(xpRate) => set({ xpRate })} />
                    <Toggle name="Tutorial Island" hint="New characters start there instead of in Lumbridge." on={settings.tutorial} onChange={(tutorial) => set({ tutorial })} />
                    <Toggle name="Owner powers" hint="Every :: command works, and a click on the world map takes you there." on={settings.ownerPowers} onChange={(ownerPowers) => set({ ownerPowers })} />
                </div>
                <div className="stack roomy">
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
