// Moving about with a D-pad, a stick or arrow keys: the focus goes to the nearest control in that direction.
// LauncherActivity turns a controller's A button into Enter; Android itself makes B Back.

const CONTROLS = "button:not(:disabled), input:not(:disabled), [tabindex='0']";
const DIRECTIONS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const middle = (box: DOMRect) => [box.x + box.width / 2, box.y + box.height / 2] as const;

/** How far `to` is from `from` in that direction, or null when it lies another way. Sideways distance counts double. */
export function distance(from: DOMRect, to: DOMRect, [dx, dy]: [number, number]): number | null {
    const [fromX, fromY] = middle(from);
    const [toX, toY] = middle(to);
    const ahead = dx ? (toX - fromX) * dx : (toY - fromY) * dy;
    if (ahead <= 4) return null;
    // Controls that overlap across the way count as straight ahead, however wide they are.
    const aside = dx
        ? Math.max(0, Math.max(from.top, to.top) - Math.min(from.bottom, to.bottom))
        : Math.max(0, Math.max(from.left, to.left) - Math.min(from.right, to.right));
    return ahead + aside * 2;
}

function candidates(): HTMLElement[] {
    const scope = document.querySelector("[data-modal]") ?? document;
    return [...scope.querySelectorAll<HTMLElement>(CONTROLS)].filter((control) => control.getClientRects().length > 0);
}

/** The first thing a controller should land on: a dialog's or a screen's way forward. */
function first(): HTMLElement | undefined {
    const all = candidates();
    return all.find((control) => control.classList.contains("forward")) ?? all[0];
}

/**
 * Marks where the controller is (kit.css draws the corners). Not left to :focus-visible, which stays off for a D-pad in
 * Android's web view: seen on 13 and 15.
 */
function mark(control: Element | null): void {
    for (const old of document.querySelectorAll("[data-here]")) if (old !== control) old.removeAttribute("data-here");
    control?.setAttribute("data-here", "");
}

let byKeys = false;

function moveTo(control: HTMLElement | undefined): void {
    if (!control) return;
    control.focus();
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    mark(control);
}

function onKey(event: KeyboardEvent): void {
    byKeys = true;
    const way = DIRECTIONS[event.key];
    if (!way || event.altKey || event.ctrlKey || event.metaKey) return;
    const now = document.activeElement as HTMLElement | null;
    const typing = now instanceof HTMLInputElement;
    if (typing && way[0] !== 0) return; // the arrows move the text cursor
    event.preventDefault();
    if (!now || now === document.body) return moveTo(first());
    const from = now.getBoundingClientRect();
    let best: [number, HTMLElement] | null = null;
    for (const control of candidates()) {
        if (control === now) continue;
        const far = distance(from, control.getBoundingClientRect(), way);
        if (far !== null && (!best || far < best[0])) best = [far, control];
    }
    if (best) return moveTo(best[1]);
    // Nothing further that way: scroll what is there.
    now.closest(".scroll")?.scrollBy({ left: way[0] * 80, top: way[1] * 80 });
}

export function enableControllerFocus(): void {
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", (event) => { if (byKeys) mark(event.target as Element); }); // the Tab key
    window.addEventListener("pointerdown", () => { byKeys = false; mark(null); }); // a finger needs no mark
}
