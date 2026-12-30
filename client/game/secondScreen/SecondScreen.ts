import { ItemIconRenderer } from "../../ui/item/ItemIconRenderer";
import { GLRenderer } from "../../widgets/gl/renderer";
import { createSharedFontLoader } from "../../widgets/gl/sharedFontLoader";
import type { UIInputBridge } from "../../widgets/gl/ui-input";
import { type GLRenderOpts, beginWidgetUiFrame, detachGLUI, processWidgetUiInput, renderWidgetTreeGL } from "../../widgets/gl/widgets-gl";
import type { WidgetManager } from "../../widgets/WidgetManager";
import type { WidgetNode } from "../../widgets/WidgetNode";
import { ClientState } from "../ClientState";
import { ClickMode, InputManager } from "../InputManager";
import type { OsrsClient } from "../OsrsClient";
import { SIDE_MODAL_CHILD, STANDARD_GAMEFRAME_ROOT } from "../widgets/gameframePanes";
import { RED, dropsAtATap } from "../widgets/tapToDrop";
import { cancelTouchDrag, touchDragAt } from "../widgets/input/widgetTouchDrag";
import { collectInputWidgetsAtPoint } from "../widgets/interaction/widgetClickProbe";
import { WidgetInputController } from "../widgets/WidgetInputController";
import { WidgetInteractionController } from "../widgets/WidgetInteractionController";

/** The game's side panels by their number, as its tab stones count them. */
export const PANEL = {
    combat: 0, skills: 1, quests: 2, inventory: 3, equipment: 4, prayer: 5, magic: 6, settings: 11, emotes: 12, music: 13,
} as const;
/** The standard gameframe's child that the first of them is mounted in. */
const FIRST_PANEL_CHILD = 76;

/** What frames a side panel on phones, and how far in there the panel is. Every panel here gets it. */
const FRAME = { group: 601, child: 111, inset: 7 };
/** A framed panel, and one of the round gauges for health, prayer, run energy and special attacks, in the game's pixels. */
export const PANEL_SIZE = { width: 204, height: 275 };
export const ORB_SIZE = { width: 65, height: 34 };
const ORBS = { group: 897, children: [3, 14, 22, 30] };
export const ORB_COUNT = ORBS.children.length;

/**
 * Where a part of a panel was drawn last is kept on the part. A panel can be on both screens, so that is put aside for one
 * while something is done on the other.
 */
const DRAWN = [
    "_absX", "_absY", "_absWidth", "_absHeight", "_absLogicalX", "_absLogicalY", "_absScaleX", "_absScaleY", "_liveModelBounds",
    "__clickTargetId", "__clickPassRevision", "__clickPassState", "__clickPassX", "__clickPassY", "__clickPassW", "__clickPassH",
] as const;
/** How the pointer finds a root on its canvas (getRootRenderTransform), and that what holds it on the first screen does not clip it. */
const PLACED = ["__widgetRenderScale", "__widgetRenderScaleX", "__widgetRenderScaleY", "__widgetRenderOffsetX", "__widgetRenderOffsetY", "__renderSeparately"] as const;

/** How often something that changes is drawn: the orbs never stand still. Everything is drawn once in a while, whatever was missed. */
const PANEL_EVERY_MS = 60;
const ORBS_EVERY_MS = 250;
const REFRESH_EVERY_MS = 5000;

/** Something that can be done with what was pressed for long. */
export interface MenuEntry {
    option: string;
    target: string;
    choose(): void;
}

/** Where to show what: panels by number and all the orbs, by their top left corners in pixels of the canvas. */
export interface Arrangement {
    scale: number;
    /** Without a number it is an empty frame, for the page to put something in. */
    panels: readonly { panel?: number; x: number; y: number }[];
    orbs: readonly { x: number; y: number }[];
}

/** A part of the interface in its place on the canvas. */
interface Piece {
    key: string;
    /** What it is mounted in, which counts as open here. */
    holder?: WidgetNode;
    roots: WidgetNode[];
    /** What to add to the roots' own places, in pixels. */
    left: number;
    top: number;
    box: { x: number; y: number; width: number; height: number };
    framed: boolean;
    groups: Set<number>;
    everyMs: number;
    drawnAt: number;
    stale: boolean;
}

const scaled = ({ width, height }: { width: number; height: number }, scale: number) => ({ width: Math.ceil(width * scale), height: Math.ceil(height * scale) });

type Loose = Record<string, unknown>;
const loose = (thing: unknown) => thing as Loose;

/**
 * The game's side panels and orbs on a canvas in another window: that of the second screen some handhelds have. What draws
 * them on the first screen draws them here and what works them there works them here, with a canvas, a pointer and a drag of
 * their own. On the first screen they can be open or shut; while something is done here, those that are here count as open.
 */
export class SecondScreen {
    /** Hears what can be done with something after a long press on it. */
    onMenu: (entries: MenuEntry[]) => void = () => {};

    private readonly input = new InputManager();
    private readonly interaction: WidgetInteractionController;
    private readonly controller: WidgetInputController;
    private readonly renderer = new GLRenderer(document.createElement("canvas"));
    private readonly fonts = createSharedFontLoader(() => this.client.cacheSystem);
    private icons?: ItemIconRenderer;
    /** The client as the drawing knows it: with the pointer and the drag of this screen. */
    private readonly seen: OsrsClient;

    private arrangement: Arrangement = { scale: 1, panels: [], orbs: [] };
    private pieces: Piece[] = [];
    private wasBusy = false;
    /** The item or spell that waits for something to be used on, which is marked. */
    private chosen = "";
    private watched?: WidgetManager;
    private readonly elsewhere = new WeakMap<WidgetNode, unknown[]>();
    private readonly undo: (() => void)[] = [];
    private request = 0;

    constructor(private readonly client: OsrsClient, private readonly canvas: HTMLCanvasElement) {
        const { input, renderer } = this;
        this.interaction = new WidgetInteractionController({
            getWidgetManager: () => client.widgetManager,
            getInputManager: () => input,
            getRendererCanvas: () => renderer.canvas,
            getChatRequestsByName: () => new Map(),
        });
        this.controller = new WidgetInputController({
            ...client["widgetInputController"]["deps"],
            getInputManager: () => input,
            getWidgetInteraction: () => this.interaction,
            getRenderer: () => ({ canvas: renderer.canvas }) as never,
            // The map, the chat and the menu of the first screen are not here, and go on there meanwhile.
            getWorldMap: () => ({ handleWorldMapDragInput: () => false, updateWorldMapIconHover() {} }) as never,
            getChatKeyboard: () => ({ show() {}, hide() {} }),
            getMenuOpen: () => false,
            getMenuJustClosed: () => false,
            setMenuJustClosed() {},
            applyMinimapWheelZoom() {},
            openWidgetMenuAt: (x, y) => (loose(renderer.canvas).__inputBridge as UIInputBridge | undefined)?.openMenuAt(x, y),
        });
        this.seen = Object.create(client, {
            inputManager: { value: input },
            widgetInteraction: { value: this.interaction },
            getWorldMapMenuEntriesAt: { value: () => [] },
            isChatboxClickThrough: { value: () => false },
        });
        // The menu's hooks are those of the first screen; which one is open is this screen's own.
        loose(renderer.canvas).__ui = Object.assign(Object.create((loose(client.renderer.canvas).__ui ??= {}) as object), {
            menu: undefined, g4: undefined, raf: undefined, closeWorldMenu: undefined, __widgetRoots: [], __menuRt: undefined,
        });

        input.init(canvas);
        // Shift is held on the keyboard or the controller, which belong to the first screen.
        loose(input).setShiftHeld = () => { input.shiftDown = client.inputManager.shiftDown; };
        input.onCanvasTouchStart = (x, y) => this.here(() => touchDragAt(collectInputWidgetsAtPoint(client.widgetManager, x, y), client.widgetManager));
        input.onCanvasTouchCancel = () => cancelTouchDrag(this.interaction, client.cs2Vm);
        // Whoever plays here is not away.
        for (const type of ["touchstart", "mousedown"]) canvas.addEventListener(type, () => client.inputManager.noteActivity());

        // A panel hears of what has changed only while it is open.
        const scripts = client["widgetTransmitProcessor"];
        for (const name of ["processWidgetTransmits", "processWidgetTimers"] as const) this.wrap(scripts, name, (run) => this.opened(run));
        this.request = requestAnimationFrame(this.frame);
    }

    close(): void {
        cancelAnimationFrame(this.request);
        this.interaction.clearWidgetInteractionState();
        this.input.cleanUp();
        detachGLUI(this.renderer);
        this.renderer.gl.getExtension("WEBGL_lose_context")?.loseContext();
        for (const undo of this.undo.splice(0).reverse()) undo();
    }

    arrange(width: number, height: number, arrangement: Arrangement): void {
        this.arrangement = arrangement;
        if (this.canvas.width !== width || this.canvas.height !== height) {
            Object.assign(this.canvas, { width, height });
            this.renderer.resize(width, height);
        }
        loose(this.canvas).__uiRenderScale = arrangement.scale; // a finger's slack is in the game's pixels
        this.forget();
    }

    /** Puts something round a method until this screen closes: `around` runs in its place, and gets it to run. */
    private wrap<T extends object, K extends keyof T>(owner: T, name: K, around: (run: () => unknown, given: unknown) => unknown): void {
        const own = owner[name] as unknown as (...given: unknown[]) => unknown;
        const had = Object.prototype.hasOwnProperty.call(owner, name);
        owner[name] = ((...given: unknown[]) => around(() => own.apply(owner, given), given[0])) as unknown as T[K];
        this.undo.push(() => { if (had) owner[name] = own as unknown as T[K]; else delete owner[name]; });
    }

    /** Has the panels say when something in them changes. */
    private watch(manager: WidgetManager): void {
        if (this.watched === manager) return;
        this.watched = manager;
        for (const name of ["invalidateWidgetRender", "invalidateWidgetContent", "invalidateWidgetRect", "beginChildRebuild"] as const) {
            this.wrap(manager, name, (run, widget) => {
                const group = (((widget as WidgetNode | null)?.uid ?? -1) >>> 16) & 0xffff;
                for (const piece of this.pieces) if (piece.groups.has(group)) piece.stale = true;
                return run();
            });
        }
    }

    /** Whatever is where now: all of it is drawn anew and nothing is held. */
    private forget(): void {
        this.pieces = [];
        this.interaction.clearWidgetInteractionState();
        const canvas = loose(this.renderer.canvas);
        for (const kept of ["__input", "__inputBridge", "__clicks", "__clickTargetCache", "__clickMetaMap"]) canvas[kept] = undefined;
        this.renderer.gl.disable(this.renderer.gl.SCISSOR_TEST);
        this.renderer.clear(0, 0, 0, 0);
        this.canvas.getContext("2d")!.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    /** What is to be seen here, as far as the game has it now. */
    private look(manager: WidgetManager): Omit<Piece, "groups" | "drawnAt" | "stale">[] {
        const { scale, panels, orbs } = this.arrangement;
        const mountAt = (child: number) => manager.getWidgetByUid(this.client["mapGameframeTargetUid"]((STANDARD_GAMEFRAME_ROOT << 16) | child));
        const found: Omit<Piece, "groups" | "drawnAt" | "stale">[] = [];
        for (const { panel, x, y } of panels) {
            const box = { x, y, ...scaled(PANEL_SIZE, scale) };
            if (panel === undefined) {
                found.push({ key: "frame", roots: [], left: x, top: y, box, framed: true, everyMs: PANEL_EVERY_MS });
                continue;
            }
            // The inventory makes way for what the game puts in its place, such as a bank's.
            const instead = panel === PANEL.inventory ? mountAt(SIDE_MODAL_CHILD) : undefined;
            const holder = instead && manager.getSubInterface(instead.uid) ? instead : mountAt(FIRST_PANEL_CHILD + panel);
            const group = holder && manager.getSubInterface(holder.uid)?.group;
            if (!holder || group === undefined) continue;
            found.push({
                key: `${holder.uid}:${group}`, holder, roots: manager.getAllGroupRoots(group), left: x + Math.round(FRAME.inset * scale), top: y + Math.round(FRAME.inset * scale),
                box, framed: true, everyMs: PANEL_EVERY_MS,
            });
        }
        if (manager.getContainerUidForGroup(ORBS.group) === undefined) return found;
        orbs.forEach(({ x, y }, index) => {
            const orb = manager.getWidgetByUid((ORBS.group << 16) | ORBS.children[index]);
            if (!orb) return;
            found.push({
                key: String(orb.uid), holder: orb, roots: [orb], left: Math.round(x - orb.x * scale), top: Math.round(y - orb.y * scale),
                box: { x, y, ...scaled(ORB_SIZE, scale) }, framed: false, everyMs: ORBS_EVERY_MS,
            });
        });
        return found;
    }

    private groupsIn(roots: readonly WidgetNode[]): Set<number> {
        const { interfaceParents } = this.client.widgetManager;
        const groups = new Set(roots.map(({ uid }) => (uid >>> 16) & 0xffff));
        for (const group of groups) for (const [uid, mounted] of interfaceParents) if (((uid >>> 16) & 0xffff) === group && group !== ORBS.group) groups.add(mounted.group);
        return groups;
    }

    private readonly frame = (now: number) => {
        this.request = requestAnimationFrame(this.frame);
        const { client, input, canvas } = this;
        if (!canvas.width || !canvas.height) return; // its window has yet to get its place
        input.onFrameStart();
        if (client.isLoggedIn() && client.widgetManager?.rootInterface >= 0) this.play(client.widgetManager, now);
        else if (this.pieces.length) this.forget();
        input.onFrameEnd();
    };

    private play(manager: WidgetManager, now: number): void {
        const { client, input, interaction, renderer } = this;
        this.watch(manager);
        const found = this.look(manager);
        if (found.length !== this.pieces.length || found.some(({ key }, index) => key !== this.pieces[index].key)) {
            this.forget();
            this.pieces = found.map((piece) => ({ ...piece, groups: this.groupsIn(piece.roots), drawnAt: -Infinity, stale: true }));
        } else {
            found.forEach((piece, index) => Object.assign(this.pieces[index], piece)); // an interface that was loaded anew has new roots
        }
        const chosen = [ClientState.isItemSelected, ClientState.selectedItemWidget, ClientState.selectedItemSlot, ClientState.isSpellSelected, ClientState.selectedSpellWidget].join();
        if (chosen !== this.chosen) for (const piece of this.pieces) piece.stale = true;
        this.chosen = chosen;
        const busy = input.clickMode1 !== ClickMode.NONE || input.clickMode2 !== ClickMode.NONE || input.mouseWheelDown || input.mouseX >= 0 || input.wheelDeltaY !== 0 || !!interaction.clickedWidget;
        const active = busy || this.wasBusy;
        const due = () => this.pieces.filter(({ stale, drawnAt, everyMs }) => (stale && now - drawnAt >= (active ? 0 : everyMs)) || now - drawnAt >= REFRESH_EVERY_MS);
        if (!active && !due().length) return;
        this.wasBusy = busy;
        input.shiftDown = client.inputManager.shiftDown;
        this.here(() => {
            if (active) this.controller.handleUiInput();
            this.draw(manager, due(), now);
            if (active) processWidgetUiInput(renderer, input);
        });
        this.takeMenu();
    }

    /** Runs `work` with what is here open, as if it had been chosen on the first screen. */
    private opened<T>(work: () => T): T {
        const { widgetManager } = this.client;
        const shut: WidgetNode[] = [];
        for (const { holder } of this.pieces) {
            for (let node: WidgetNode | undefined = holder; node; node = node.parentUid === undefined ? undefined : widgetManager.getWidgetByUid(node.parentUid)) {
                if (!node.hidden) continue;
                node.hidden = false;
                shut.push(node);
            }
        }
        try {
            return work();
        } finally {
            for (const node of shut) node.hidden = true;
        }
    }

    /** Runs `work` as if what is here were all there is: under the pointer, and where it is on this canvas. */
    private here<T>(work: () => T): T {
        const { client: { widgetManager }, pieces, arrangement: { scale } } = this;
        const roots = pieces.flatMap((piece) => piece.roots);
        const were = roots.map((root) => PLACED.map((key) => loose(root)[key]));
        for (const { roots: own, left, top } of pieces) {
            const at = [scale, scale, scale, left, top, true];
            for (const root of own) PLACED.forEach((key, index) => { loose(root)[key] = at[index]; });
        }
        const parts = this.partsOf(roots);
        this.exchange(parts);
        widgetManager.getInputRoots = () => roots;
        try {
            return this.opened(work);
        } finally {
            delete (widgetManager as Partial<WidgetManager>).getInputRoots;
            this.exchange(this.partsOf(roots, parts)); // with those that scripts have made meanwhile
            roots.forEach((root, index) => PLACED.forEach((key, at) => { loose(root)[key] = were[index][at]; }));
        }
    }

    private partsOf(roots: readonly WidgetNode[], into = new Set<WidgetNode>()): Set<WidgetNode> {
        const { widgetManager } = this.client;
        const visit = (part: WidgetNode | null | undefined) => {
            if (!part) return;
            into.add(part);
            for (const child of widgetManager.getStaticChildrenByParentUid(part.uid)) visit(child);
            for (const child of part.children ?? []) visit(child);
            const mounted = widgetManager.interfaceParents.get(part.uid);
            if (mounted) for (const root of widgetManager.getAllGroupRoots(mounted.group)) visit(root);
        };
        for (const root of roots) visit(root);
        return into;
    }

    private exchange(parts: Iterable<WidgetNode>): void {
        for (const part of parts) {
            const other = this.elsewhere.get(part);
            this.elsewhere.set(part, DRAWN.map((key) => loose(part)[key]));
            DRAWN.forEach((key, index) => { loose(part)[key] = other?.[index]; });
        }
    }

    private draw(manager: WidgetManager, pieces: Piece[], now: number): void {
        const { renderer, canvas, client, arrangement: { scale } } = this;
        const { cacheSystem, objTypeLoader, modelLoader, textureLoader } = client;
        if (!pieces.length || !cacheSystem || !objTypeLoader || !modelLoader || !textureLoader) return;
        const icons = (this.icons ??= new ItemIconRenderer(objTypeLoader, modelLoader, textureLoader, cacheSystem));
        const options: GLRenderOpts = {
            spriteIndex: cacheSystem.getIndex(8),
            fontLoader: this.fonts,
            visible: new Map(),
            debug: false,
            hostW: canvas.width,
            hostH: canvas.height,
            itemIconCanvas: (itemId, quantity, outline, shadow, quantityMode, width, height) => icons.renderToCanvas(itemId, quantity ?? 1, { outline, shadow, quantityMode, width, height }),
            objLoader: objTypeLoader,
            game: { osrsClient: this.seen, playerEcs: client.playerEcs, controlledPlayerServerId: client.controlledPlayerServerId },
            getCacheSystem: () => cacheSystem,
            widgetManager: manager,
            requestRepaintAll() {},
            skipTooltip: true,
            rootScaleX: scale,
            rootScaleY: scale,
        };
        const { gl } = renderer;
        const paper = canvas.getContext("2d")!;
        beginWidgetUiFrame(renderer);
        for (const piece of pieces) {
            const { x, y, width, height } = piece.box;
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(x, canvas.height - y - height, width, height);
            renderer.clear(0, 0, 0, 0);
            const clipped = { ...options, rootClip: { x0: x, y0: y, x1: x + width, y1: y + height } };
            if (piece.framed) this.drawFrame(manager, clipped, x, y, dropsAtATap(piece.roots, client.varManager));
            for (const root of piece.roots) renderWidgetTreeGL(renderer, root, { ...clipped, rootOffsetX: piece.left, rootOffsetY: piece.top });
            renderer.flush();
            piece.stale = false;
            piece.drawnAt = now;
        }
        gl.flush();
        for (const { box: { x, y, width, height } } of pieces) {
            paper.clearRect(x, y, width, height);
            paper.drawImage(renderer.canvas, x, y, width, height, x, y, width, height);
        }
        // What the pointer looks through for a menu: the drawing has also noted the frames there.
        (loose(renderer.canvas).__ui as Loose).__widgetRoots = this.pieces.flatMap(({ roots }) => roots);
    }

    /** The stone round a panel, as phones have it, and the red over it while a tap drops an item. Nothing in there says where it is on this screen. */
    private drawFrame(manager: WidgetManager, options: GLRenderOpts, x: number, y: number, red: boolean): void {
        const { renderer, arrangement: { scale } } = this;
        const frame = manager.rootInterface === FRAME.group ? manager.getWidgetByUid((FRAME.group << 16) | FRAME.child) : undefined;
        if (!frame) {
            const { width, height } = PANEL_SIZE;
            const colours: [number, number, number, number][] = [[0.055, 0.055, 0.047, 1], [0.44, 0.4, 0.33, 1], [0.243, 0.208, 0.161, 1]];
            colours.forEach((colour, ring) => renderer.drawRect(x + ring * scale, y + ring * scale, (width - 2 * ring) * scale, (height - 2 * ring) * scale, colour));
            return;
        }
        const inside = manager.getStaticChildrenByParentUid(frame.uid);
        const visible = new Map(inside.map(({ uid, type }) => [uid, (type ?? 0) !== 0])); // all but what it holds
        const parts = [frame, ...inside, ...(frame.children ?? [])].filter((part): part is WidgetNode => !!part);
        const were = parts.map((part) => DRAWN.map((key) => loose(part)[key]));
        const warning = manager.getWidgetByUid(RED);
        const hidden = [frame.hidden, warning?.hidden];
        frame.hidden = false;
        if (warning) warning.hidden = !red;
        renderWidgetTreeGL(renderer, frame, { ...options, visible, rootOffsetX: x - frame.x * scale, rootOffsetY: y - frame.y * scale });
        frame.hidden = hidden[0];
        if (warning) warning.hidden = hidden[1];
        parts.forEach((part, index) => DRAWN.forEach((key, at) => { loose(part)[key] = were[index][at]; }));
    }

    /** Hands what a long press found to the page, which has room for fingers. */
    private takeMenu(): void {
        const ui = loose(this.renderer.canvas).__ui as { menu?: { open?: boolean; entries?: { option?: string; target?: string; onClick?(x: number, y: number): void }[] } };
        if (!ui.menu?.open) return;
        const entries = ui.menu.entries ?? [];
        ui.menu = undefined;
        this.onMenu(entries.filter(({ option }) => option && !/^\s*cancel\s*$/i.test(option)).map(({ option, target, onClick }) => ({
            option: option!, target: target ?? "", choose: () => this.here(() => onClick?.(0, 0)),
        })));
    }
}
