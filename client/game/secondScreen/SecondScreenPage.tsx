import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CacheSystem } from "../../rs/cache/CacheSystem";
import { SpriteLoader } from "../../rs/sprite/SpriteLoader";
import { spriteToCanvas } from "../../widgets/gl/texture-cache";
import { sendChat } from "../../network/ServerConnection";
import type { OsrsClient } from "../OsrsClient";
import { type Arrangement, type MenuEntry, ORB_COUNT, ORB_SIZE, PANEL, PANEL_SIZE, SecondScreen } from "./SecondScreen";
import { STYLE } from "./style";

/** Someone else in the world, for the list of them. */
export interface Someone {
    name: string;
    where: string;
    doing: string;
    /** Where on the map the place begins that he is in, when nobody can go straight to him: he is on a copy of it. */
    begins?: [x: number, y: number];
}

/** What the page that has this window wants of its host, which is the app on the handheld. */
export interface SecondScreenHost {
    /** Asks who else is about; the answer goes to `SecondScreenHandle.others`. Without this there is no list. */
    askOthers?(): void;
}

export interface SecondScreenHandle {
    /** `mayTravel` is whether the player may go to them and have them come, which are commands of a world's owner. */
    others(all: Someone[], mayTravel?: boolean): void;
    close(): void;
}

const OTHERS = -1;
/** The tabs in their order, with the pictures the game has on its own stones. The inventory needs none: it is always there. */
const TABS: readonly { panel: number; name: string; sprite?: number }[] = [
    { panel: PANEL.combat, name: "Combat", sprite: 774 },
    { panel: PANEL.skills, name: "Skills", sprite: 898 },
    { panel: PANEL.quests, name: "Quests", sprite: 2309 },
    { panel: PANEL.equipment, name: "Worn equipment", sprite: 901 },
    { panel: PANEL.prayer, name: "Prayer", sprite: 779 },
    { panel: PANEL.magic, name: "Magic", sprite: 780 },
    { panel: PANEL.emotes, name: "Emotes", sprite: 909 },
    { panel: PANEL.music, name: "Music", sprite: 910 },
    { panel: PANEL.settings, name: "Settings", sprite: 908 },
    { panel: OTHERS, name: "Bots" },
];
const INVENTORY_TAB = { panel: PANEL.inventory, name: "Inventory", sprite: 900 };
const [STONE, STONE_PRESSED] = [5767, 5769];
const STONE_SIZE = 40;
const ASK_EVERY_MS = 4000;

/** Pictures of the player's own copy of the game, made once. */
function useSprites(cache: CacheSystem | undefined): (id: number) => string | undefined {
    return useMemo(() => {
        const made = new Map<number, string | undefined>();
        return (id) => {
            if (!cache) return undefined;
            if (!made.has(id)) {
                const sprite = SpriteLoader.loadIntoIndexedSprite(cache.getIndex(8), id);
                made.set(id, sprite && spriteToCanvas(sprite).toDataURL());
            }
            return made.get(id);
        };
    }, [cache]);
}

/** Text with the game's colours in it: `Use <col=ff9040>Knife</col>`. */
function Coloured({ text }: { text: string }): ReactNode {
    let colour: string | undefined;
    return text.split(/(<[^>]*>)/).map((part, index) => {
        const tag = /^<(\/)?(\w+)(?:=([0-9a-f]+))?>$/i.exec(part);
        if (!tag) return part && <span key={index} style={colour ? { color: `#${colour}` } : undefined}>{part}</span>;
        if (tag[2] === "col") colour = tag[1] ? undefined : tag[3]?.padStart(6, "0");
        return null;
    });
}

/** How many times the game's size fits, in quarters. Two panels side by side need one row of stones, one alone needs two. */
export function layOut(width: number, height: number): { scale: number; columns: number; rows: number; height: number } {
    const fit = (across: number, rows: number) => Math.floor(4 * Math.min(width / across, height / (ORB_SIZE.height + PANEL_SIZE.height + rows * STONE_SIZE))) / 4;
    const [two, one] = [fit(2 * PANEL_SIZE.width, 1), fit(ORB_COUNT * ORB_SIZE.width, 2)];
    const columns = two >= 1 && two >= one - 1 ? 2 : 1;
    const [scale, rows] = [Math.max(1, columns === 2 ? two : one), 3 - columns];
    return { scale, columns, rows, height: Math.max(1, Math.floor(height - rows * STONE_SIZE * scale)) };
}

function arrangementOf(width: number, height: number, panels: number[]): { size: [number, number]; arrangement: Arrangement } {
    const { scale, columns, height: room } = layOut(width, height);
    const spare = Math.max(0, room - (ORB_SIZE.height + PANEL_SIZE.height) * scale);
    const gap = Math.floor((width - columns * PANEL_SIZE.width * scale) / (columns + 1));
    const top = Math.floor(spare / 3);
    return {
        size: [width, room],
        arrangement: {
            scale,
            orbs: Array.from({ length: ORB_COUNT }, (_, index) => ({ x: Math.floor((width / ORB_COUNT) * (index + 0.5) - (ORB_SIZE.width * scale) / 2), y: top })),
            panels: panels.map((panel, index) => ({ panel: panel === OTHERS ? undefined : panel, x: gap + index * (PANEL_SIZE.width * scale + gap), y: 2 * top + Math.floor(ORB_SIZE.height * scale) })),
        },
    };
}

const sizeOf = ({ innerWidth, innerHeight, devicePixelRatio }: Window) => ({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio });

function Page({ client, page, host, listen }: { client: OsrsClient; page: Window; host: SecondScreenHost; listen(hear: SecondScreenHandle["others"]): void }) {
    const [size, setSize] = useState(() => sizeOf(page));
    const [tab, setTab] = useState<number>(PANEL.equipment);
    const [menu, setMenu] = useState<MenuEntry[]>([]);
    const [others, setOthers] = useState<Someone[]>();
    const [mayTravel, setMayTravel] = useState(false);
    const [playing, setPlaying] = useState(client.isLoggedIn());
    const canvas = useRef<HTMLCanvasElement>(null);
    const screen = useRef<SecondScreen>(undefined);
    const sprite = useSprites(playing ? client.cacheSystem : undefined);

    const [width, height] = [Math.round(size.width * size.ratio), Math.round(size.height * size.ratio)];
    const { scale, columns, rows } = layOut(width, height);
    const { size: [across, down], arrangement } = arrangementOf(width, height, columns === 1 ? [tab] : [tab, PANEL.inventory]);
    /** The inside of the first frame, for what is not the game's. */
    const place = (ratio: number): CSSProperties => {
        const [{ x, y }] = arrangement.panels;
        return { left: x / ratio, top: y / ratio, width: (PANEL_SIZE.width * scale) / ratio, height: (PANEL_SIZE.height * scale) / ratio };
    };
    const tabs = [...(columns === 1 ? [INVENTORY_TAB] : []), ...TABS].filter(({ panel }) => panel !== OTHERS || host.askOthers);

    useEffect(() => {
        const measure = () => {
            const now = sizeOf(page);
            setSize((was) => (was.width === now.width && was.height === now.height && was.ratio === now.ratio ? was : now));
        };
        page.addEventListener("resize", measure);
        const timer = setInterval(() => {
            setPlaying(client.isLoggedIn());
            measure(); // a window that has only just got its place may say its old size when it says that it has another
        }, 500);
        listen((all, may = false) => {
            setOthers(all);
            setMayTravel(may);
        });
        return () => {
            page.removeEventListener("resize", measure);
            clearInterval(timer);
        };
    }, [client, page, listen]);

    useEffect(() => {
        if (!playing || !canvas.current) return;
        const shown = (screen.current = new SecondScreen(client, canvas.current));
        shown.onMenu = setMenu;
        return () => {
            screen.current = undefined;
            shown.close();
        };
    }, [client, playing]);

    useEffect(() => {
        setMenu([]);
        screen.current?.arrange(across, down, arrangement);
    }, [width, height, columns, tab, playing]);

    useEffect(() => {
        if (tab !== OTHERS || !playing) return;
        host.askOthers?.();
        const timer = setInterval(() => host.askOthers?.(), ASK_EVERY_MS);
        return () => clearInterval(timer);
    }, [host, tab, playing]);

    const goTo = ({ name, begins }: Someone) => {
        if (!mayTravel) return;
        const target = `<col=ffffff>${name}</col>`;
        setMenu([
            { option: "Go to", target, choose: () => sendChat(begins ? `::tele ${begins.join(" ")} 0` : `::teleto ${name}`) },
            { option: "Bring here", target, choose: () => sendChat(`::teletome ${name}`) },
        ]);
    };

    return (
        <div className="second" style={{ "--px": `${scale / size.ratio}px` } as never}>
            {!playing && <p className="waiting">Your panels come here once you are in the game.</p>}
            <canvas ref={canvas} hidden={!playing} data-arrangement={JSON.stringify(arrangement)} style={{ width: size.width, height: down / size.ratio }} />
            {playing && tab === OTHERS && <Others all={others} place={place(size.ratio)} onPick={goTo} />}
            {playing && (
                <nav style={{ gridTemplateColumns: `repeat(${Math.ceil(tabs.length / rows)}, auto)` }}>
                    {tabs.map(({ panel, name, sprite: picture }) => (
                        <button
                            key={panel} type="button" aria-label={name} aria-pressed={panel === tab} data-panel={panel}
                            style={{ backgroundImage: `url(${sprite(panel === tab ? STONE_PRESSED : STONE)})` }} onPointerDown={() => setTab(panel)}
                        >
                            {picture === undefined ? <Person /> : <img src={sprite(picture)} alt="" draggable={false} />}
                        </button>
                    ))}
                </nav>
            )}
            {menu.length > 0 && <Menu entries={menu} onClose={() => setMenu([])} />}
        </div>
    );
}

function Others({ all, place, onPick }: { all?: Someone[]; place: CSSProperties; onPick(one: Someone): void }) {
    return (
        <section className="others" style={place}>
            <h1>{all ? `Bots about: ${all.length}` : "Looking who is about"}</h1>
            <ul>
                {all?.map((one) => (
                    <li key={one.name}>
                        <button type="button" onClick={() => onPick(one)}>
                            <b>{one.name}</b>
                            <span>{one.where}</span>
                            <i>{one.doing}</i>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** "Choose Option", with rows for fingers. */
function Menu({ entries, onClose }: { entries: MenuEntry[]; onClose(): void }) {
    const outside = (event: PointerEvent) => { if (event.target === event.currentTarget) onClose(); };
    const choose = (entry: MenuEntry) => {
        onClose();
        entry.choose();
    };
    return (
        <div className="veil" onPointerDown={outside}>
            <div className="menu" role="menu">
                <h1>Choose Option</h1>
                {entries.map((entry, index) => (
                    <button key={index} type="button" role="menuitem" onClick={() => choose(entry)}>
                        <Coloured text={entry.option} /> <Coloured text={`<col=ff9040>${entry.target}`} />
                    </button>
                ))}
                <button type="button" role="menuitem" onClick={onClose}>Cancel</button>
            </div>
        </div>
    );
}

/** Two people in the game's pixels, for the tab of the bots, which the game has no picture for. */
function Person() {
    const rows = ["....hhh......", "...hhhhh..kk.", "...hssss.kkkk", "...hssss.kss.", "....sss..kss.", "..bbbbbb.rrr.", ".bbbbbbb.rrrr", ".bbbbbbb.rrrr", ".sbbbbbs.rrrr", "...ddd...ddd.", "...d.d...d.d.", "...d.d...d.d.", "..kk.kk.kk.kk"];
    const colours: Record<string, string> = { h: "#6b4423", s: "#d9a679", b: "#3d6b8f", r: "#8f3d3d", d: "#3a3127", k: "#1c1712" };
    return (
        <svg viewBox="-1 -1 15 15" shapeRendering="crispEdges" aria-hidden="true">
            {rows.flatMap((row, y) => [...row].map((cell, x) => colours[cell] && <rect key={`${x} ${y}`} x={x} y={y} width="1" height="1" fill={colours[cell]} />))}
        </svg>
    );
}

/** The game's own fonts. They are given to the window as they are: not every web view lets it load them by itself. */
const FONTS = { "OSRS Bold": new URL("../../media/RuneScape-Bold-12.ttf", import.meta.url), "OSRS Plain": new URL("../../media/RuneScape-Plain-12.ttf", import.meta.url) };

function giveFonts({ document: paper, FontFace }: Window & typeof globalThis): void {
    for (const [name, address] of Object.entries(FONTS)) {
        void fetch(address).then((file) => file.arrayBuffer()).then((bytes) => new FontFace(name, bytes).load()).then((face) => paper.fonts.add(face))
            .catch((error) => console.warn(`The second screen has no ${name}: ${error}`));
    }
}

/** Puts the side panels, and who else is about, in `page`: the empty window of a second screen. */
export function showSecondScreen(client: OsrsClient, page: Window, host: SecondScreenHost): SecondScreenHandle {
    const { document: paper } = page;
    paper.title = "Side panels";
    paper.head.innerHTML = `<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">`;
    paper.head.append(Object.assign(paper.createElement("style"), { textContent: STYLE }));
    giveFonts(page as Window & typeof globalThis);
    const root = createRoot(paper.body.appendChild(paper.createElement("main")));
    let hear: SecondScreenHandle["others"] = () => {};
    root.render(<Page client={client} page={page} host={host} listen={(one) => { hear = one; }} />);
    const close = () => {
        clearInterval(watching);
        root.unmount();
    };
    const watching = setInterval(() => { if (page.closed) close(); }, 1000);
    return { others: (...given) => hear(...given), close };
}
