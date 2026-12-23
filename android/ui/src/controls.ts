import catalog from "../../app/src/main/assets/controls.json";
import type { Controls } from "./native/types";

/** Everything a controller's button can do in the game, in groups: { Mouse: { "left-click": "Left click", … }, … }. */
export const groups = Object.entries(catalog.groups).map(([name, actions]) => ({
    name,
    actions: Object.entries(actions).map(([id, action]) => ({ id, name: action.name })),
}));

const names = new Map(groups.flatMap(({ actions }) => actions.map(({ id, name }) => [id, name] as const)));

/** What the entry `id` of the list does, in words. */
export const actionName = (id: string): string => names.get(id) ?? "Nothing";

export const defaultControls: Controls = { buttons: catalog.defaults, cursorSpeed: 1, cameraSpeed: 1, invertCamera: false };
