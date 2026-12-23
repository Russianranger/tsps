import type { Picture } from "./Sprite";

/** A D-pad with one of its arms lit. */
const up = `
...ooo...
...ooo...
...ooo...
#########
#########
#########
...###...
...###...
...###...`.trim().split("\n");

/** A quarter turn to the right. */
const turned = (rows: string[]): string[] => [...rows[0]].map((_, x) => rows.map((row) => row[x]).reverse().join(""));
const picture = (rows: string[]): Picture => ({ rows, palette: { "#": "#8796a0", o: "#e8b04a" } });

export const dpad: Record<string, Picture> = {
    up: picture(up),
    right: picture(turned(up)),
    down: picture(turned(turned(up))),
    left: picture(turned(turned(turned(up)))),
};
