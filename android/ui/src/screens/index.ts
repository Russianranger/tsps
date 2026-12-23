import type { ComponentType } from "react";
import type { IconName } from "../pixel/icons";
import { ControlsScreen } from "./Controls";
import { LogScreen } from "./Log";
import { SettingsScreen } from "./Settings";
import { TownsfolkScreen } from "./Townsfolk";
import { TrialScreen } from "./Trial";
import { WorldScreen } from "./World";

export interface ScreenEntry {
    id: string;
    name: string;
    icon: IconName;
    screen: ComponentType;
    /** Fills the page itself, without a title. */
    bare?: boolean;
}

/** The launcher's screens, in the order of their tabs. A new screen is a component and a line here. */
export const screens: ScreenEntry[] = [
    { id: "world", name: "World", icon: "world", screen: WorldScreen, bare: true },
    { id: "folk", name: "Townsfolk", icon: "folk", screen: TownsfolkScreen },
    { id: "controls", name: "Controls", icon: "controls", screen: ControlsScreen },
    { id: "trial", name: "Bot trial", icon: "trial", screen: TrialScreen },
    { id: "log", name: "Log", icon: "log", screen: LogScreen },
    { id: "settings", name: "Settings", icon: "settings", screen: SettingsScreen },
];
