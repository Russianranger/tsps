import { useState } from "react";
import { actionName, defaultControls, groups } from "../controls";
import { Button, Choice, Dialog, KeyCap, Toggle, complain, say } from "../kit";
import { saveSettings, useApp } from "../native/bridge";
import type { Controls } from "../native/types";
import { dpad } from "../pixel/dpad";
import { Sprite } from "../pixel/Sprite";

interface PadButton {
    id: string;
    name: string;
    /** What is printed on it. */
    print?: string;
}

/** The buttons on either side of a controller, from the back over the face down to the middle. */
const LEFT: PadButton[] = [
    { id: "l2", print: "L2", name: "Left trigger" }, { id: "l1", print: "L1", name: "Left shoulder button" },
    { id: "up", name: "D-pad up" }, { id: "right", name: "D-pad right" }, { id: "down", name: "D-pad down" }, { id: "left", name: "D-pad left" },
    { id: "l3", print: "L3", name: "Left stick, pressed in" }, { id: "select", print: "Select", name: "Select" },
];
const RIGHT: PadButton[] = [
    { id: "r2", print: "R2", name: "Right trigger" }, { id: "r1", print: "R1", name: "Right shoulder button" },
    { id: "y", print: "Y", name: "Y" }, { id: "b", print: "B", name: "B" }, { id: "a", print: "A", name: "A" }, { id: "x", print: "X", name: "X" },
    { id: "r3", print: "R3", name: "Right stick, pressed in" }, { id: "start", print: "Start", name: "Start" },
];
const SPEEDS = [{ value: 0.6, label: "Slow" }, { value: 1, label: "Normal" }, { value: 1.5, label: "Fast" }];

export function ControlsScreen() {
    const { settings: { controls } } = useApp();
    const [changing, setChanging] = useState<PadButton | null>(null);
    const save = (patch: Partial<Controls>) => saveSettings({ controls: { ...controls, ...patch } });
    const set = (patch: Partial<Controls>) => void save(patch).catch(complain);
    const restore = () => void save(defaultControls).then(() => say("Defaults restored"), complain);

    const buttons = (side: PadButton[]) => (
        <div className="bindings">
            {side.map((button) => {
                const does = actionName(controls.buttons[button.id]);
                return (
                    <button key={button.id} type="button" className="binding cut sunk focusable" data-button={button.id} aria-label={`${button.name}: ${does}`} onClick={() => setChanging(button)}>
                        <KeyCap>{button.print ?? <Sprite picture={dpad[button.id]} scale={0.67} />}</KeyCap>
                        <span>{does}</span>
                    </button>
                );
            })}
        </div>
    );

    return (
        <div className="scroll fill">
            <div className="columns">
                <div className="stack">
                    <Choice name="Left stick turns the camera" value={controls.cameraSpeed} options={SPEEDS} onChange={(cameraSpeed) => set({ cameraSpeed })} />
                    {buttons(LEFT)}
                    <Toggle name="Invert the camera" hint="Pushing the stick up lowers it." on={controls.invertCamera} onChange={(invertCamera) => set({ invertCamera })} />
                </div>
                <div className="stack">
                    <Choice name="Right stick moves the mouse" value={controls.cursorSpeed} options={SPEEDS} onChange={(cursorSpeed) => set({ cursorSpeed })} />
                    {buttons(RIGHT)}
                    <div className="buttons"><Button action="restore" onPress={restore}>Restore defaults</Button></div>
                </div>
            </div>
            {changing && <Dialog title={changing.name} onClose={() => setChanging(null)}>
                <div className="stack">
                    {groups.map(({ name, actions }) => (
                        <Choice
                            key={name} name={name} value={controls.buttons[changing.id]} options={actions.map((action) => ({ value: action.id, label: action.name }))}
                            onChange={(action) => { set({ buttons: { ...controls.buttons, [changing.id]: action } }); setChanging(null); }}
                        />
                    ))}
                </div>
            </Dialog>}
        </div>
    );
}
