import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./kit/kit.css";
import "./shell.css";
import { Icon, Notes, complain, goBack, onBack, say } from "./kit";
import { enableControllerFocus } from "./kit/focus";
import { appState, request, useApp } from "./native/bridge";
import scimitar from "./pixel/scimitar.json";
import { Sprite } from "./pixel/Sprite";
import { TownView, pixelUnit, townFor } from "./pixel/TownView";
import { screens } from "./screens";
import { OfferedBackup } from "./screens/Backups";

const HOME = screens[0].id;

function Shell() {
    const [open, setOpen] = useState(() => new URLSearchParams(location.search).get("screen") ?? HOME);
    const { ready, world, app, note, offer } = useApp();
    const entry = screens.find((each) => each.id === open) ?? screens[0];
    const Screen = entry.screen;

    useEffect(() => {
        window.tspsTab = (step) => setOpen((now) => screens[(screens.findIndex((each) => each.id === now) + step + screens.length) % screens.length].id);
        Object.assign(window.tsps!, { home: () => setOpen(HOME), tabs: () => screens.slice(1).map((each) => each.id) });
    }, []);
    useEffect(() => (entry.id === HOME ? undefined : onBack(() => setOpen(HOME))), [entry.id]);
    // The world tells of a command that failed; say it once, wherever the person is.
    useEffect(() => { if (world.notice) complain(world.notice.message); }, [world.notice?.at]);
    useEffect(() => { if (note) (note.wrong ? complain : say)(note.text); }, [note]);

    if (!ready) return null;
    return (
        <div className="shell">
            <nav className="rail" role="tablist" aria-label="Screens">
                <div className="mark"><Sprite picture={scimitar} scale={0.67} label="TSPS" /></div>
                {screens.map((each) => (
                    <button key={each.id} type="button" role="tab" aria-selected={each.id === entry.id} className="focusable" data-tab={each.id} onClick={() => setOpen(each.id)}>
                        <Icon name={each.icon} />
                        <span>{each.name}</span>
                    </button>
                ))}
            </nav>
            <main key={entry.id}>
                {!entry.bare && <header>
                    <TownView strip state={townFor(world, app?.hasGameData ?? true)} />
                    <h1>{entry.name}</h1>
                </header>}
                {entry.bare ? <Screen /> : <div className="page"><Screen /></div>}
            </main>
            {offer && <OfferedBackup backup={offer} />}
            <Notes />
        </div>
    );
}

const setPixel = () => document.documentElement.style.setProperty("--u", `${pixelUnit()}px`);
setPixel();
window.addEventListener("resize", setPixel);
enableControllerFocus();
window.tspsBack = goBack;
window.tsps = { request, world: () => appState().world, about: () => appState().app, lines: () => appState().lines, characters: () => appState().characters, note: () => appState().note?.text, get ready() { return appState().ready; } };
createRoot(document.getElementById("app")!).render(<Shell />);
