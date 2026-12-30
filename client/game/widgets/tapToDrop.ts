import type { WidgetManager } from "../../widgets/WidgetManager";
import type { WidgetNode } from "../../widgets/WidgetNode";

/** Whether a tap on an item drops it, which one of the phones' hotkeys turns on and off. */
const VARBIT = 16111;
/** The inventory, the frame of a side panel on phones, the red that warns of it (cache script 2386 shows it) and the stone behind the panel. */
const INVENTORY = 149;
const FRAME = (601 << 16) | 111;
export const RED = (601 << 16) | 112;
const STONE = (601 << 16) | 113;

/** Whether what lies in these roots drops at a tap: the player's inventory does, what a bank puts in its place does not. */
export const dropsAtATap = (roots: readonly WidgetNode[], varbits: { getVarbit(id: number): number }) =>
    roots.some(({ uid }) => uid >>> 16 === INVENTORY) && varbits.getVarbit(VARBIT) === 1;

/** Lays the red over the stone. It comes before it in the game's data, so that nobody would see it here. */
export function showRed(manager: WidgetManager): void {
    const parts = manager.getStaticChildrenByParentUid(FRAME);
    const [red, stone] = [RED, STONE].map((wanted) => parts.findIndex(({ uid }) => uid === wanted));
    if (red < 0 || stone < red) return;
    [parts[red], parts[stone]] = [parts[stone], parts[red]];
    manager.invalidateWidgetRender(parts[stone]);
}

// The frame is loaded with the interface it belongs to, at login or when the player changes his layout.
setInterval(() => {
    const manager = (window as { osrsClient?: { widgetManager?: WidgetManager } }).osrsClient?.widgetManager;
    if (manager?.rootInterface === FRAME >> 16) showRed(manager);
}, 1000);
