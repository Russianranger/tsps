// Moving about with a D-pad, a stick or arrow keys: the focus goes to the nearest control in that direction.
// LauncherActivity turns a controller's A button into Enter; Android itself makes B Back.

const CONTROLS = "button:not(:disabled), input:not(:disabled), [tabindex='0']";
const DIRECTIONS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const middle = (box: DOMRect) => [box.x + box.width / 2, box.y + box.height / 2] as const;

/** Added to what is left or right in another row, so that it only counts when there is nothing in the same one. */
const OTHER_ROW = 10_000;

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
    return ahead + aside * 2 + (dx && aside ? OTHER_ROW : 0);
}

function candidates(): HTMLElement[] {
    const scope = document.querySelector("[data-modal]") ?? document;
    return [...scope.querySelectorAll<HTMLElement>(CONTROLS)].filter((control) => control.getClientRects().length > 0);
}

/** The first thing a controller should land on: the way forward, or else the tab of the screen it is on. */
function first(): HTMLElement | undefined {
    const all = candidates();
    return all.find((control) => control.classList.contains("forward")) ?? all.find((control) => control.ariaSelected === "true") ?? all[0];
}

function onKey(event: KeyboardEvent): void {
    const way = DIRECTIONS[event.key];
    if (!way || event.altKey || event.ctrlKey || event.metaKey) return;
    const now = document.activeElement as HTMLElement | null;
    const typing = now instanceof HTMLInputElement;
    if (typing && way[0] !== 0) return; // the arrows move the text cursor
    event.preventDefault();
    if (!now || now === document.body) return first()?.focus();
    const from = now.getBoundingClientRect();
    let best: [number, HTMLElement] | null = null;
    for (const control of candidates()) {
        if (control === now) continue;
        const far = distance(from, control.getBoundingClientRect(), way);
        if (far !== null && (!best || far < best[0])) best = [far, control];
    }
    if (best) {
        best[1].focus();
        best[1].scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
    }
    // Nothing further that way: scroll what is there.
    const dialog = document.querySelector("[data-modal]");
    (dialog ? dialog.querySelector(".scroll") : now.closest(".scroll"))?.scrollBy({ left: way[0] * 80, top: way[1] * 80 });
}

export function enableControllerFocus(): void {
    window.addEventListener("keydown", onKey);
}
