// Runs in the game's page before the client does. Everything the app has to know about the client's insides is here; the
// rest of a controller reaches the client as a mouse and a keyboard.
(() => {
    // The camera (Camera.kt). To the client this is a standard gamepad of which only the right stick is ever touched:
    // that one turns the camera, the faster the further it is pushed.
    const button = () => ({ pressed: false, touched: false, value: 0 });
    const pad = { id: "TSPS controller", index: 0, connected: true, mapping: "standard", timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button), vibrationActuator: null };
    navigator.getGamepads = () => [pad];
    tspsPad.onmessage = ({ data }) => {
        const [x, y] = data.split(" ").map(Number);
        const wasMoving = pad.axes[2] || pad.axes[3];
        pad.axes = [0, 0, x, y];
        pad.timestamp = performance.now();
        if (wasMoving || (!x && !y)) return;
        const client = window.osrsClient;
        if (client?.renderer && typeof client.renderer.handleControllerInput !== "function") {
            pad.axes = [0, 0, 0, 0];
            tspsPad.postMessage("keys"); // it turns the camera some other way now; the arrow keys always do
            return;
        }
        // The client may have begun to listen for gamepads only now. And whoever turns the camera is not idle.
        window.dispatchEvent(Object.assign(new Event("gamepadconnected"), { gamepad: pad }));
        client?.inputManager?.noteActivity?.();
    };

    // What a button can ask for that no key does in the mobile layout (controls.json, "game").
    const inGame = (act) => (...given) => {
        const client = window.osrsClient;
        if (!client?.isLoggedIn?.()) return;
        client.inputManager.noteActivity();
        act(client, ...given);
    };
    /** The mobile layout, the cache's script behind its tab stones, and the list of panes that takes (gameframePanes.ts). */
    const [MOBILE, SWITCH_PANEL, MOBILE_PANES] = [601, 914, 1745];
    window.tspsGame = {
        /** Opens a side panel by its number, or closes it when it is the open one, as its stone does. */
        panel: inGame((client, number) => {
            // The client's F-keys end here too, but it has no list for the mobile layout: there they only confuse it.
            if (client.widgetManager.rootInterface !== MOBILE) return client.switchToTab(number);
            const { cs2Vm } = client;
            cs2Vm.run(cs2Vm.context.loadScript(SWITCH_PANEL), [1, MOBILE_PANES, number], []);
        }),

        /** Presses the orb by the minimap, which opens the world map and closes it. */
        worldMap: inGame((client) => {
            const { widgetManager } = client;
            for (const parent of widgetManager.interfaceParents.values()) {
                for (const widget of (parent && widgetManager.getGroup(parent.group))?.widgetsByUid.values() ?? []) {
                    const option = widget.actions?.findIndex((action) => /world map/i.test(action ?? "")) ?? -1;
                    if (option < 0 || widgetManager.isEffectivelyHidden(widget.uid)) continue;
                    client.handleWidgetAction({ widget, source: "shortcut", opIndex: option + 1, option: widget.actions[option], target: "" });
                    return;
                }
            }
            console.warn("The world map's orb is not there");
        }),
    };

    tspsPad.postMessage("ready");
})();
