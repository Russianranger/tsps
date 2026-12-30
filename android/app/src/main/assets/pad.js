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

    // The graphics chosen in the launcher ("low", "medium", "high"), or "auto" to leave them to the client. That keeps its own
    // choice among the settings of its Performance plugin, which it reads as it starts and again when another tab changes them:
    // ConfigManager.ts, ConfigProfiles.ts and PerformanceConfig.ts there. The mark says that the choice was made here, not in the game.
    const [PRESETS, MARK] = [{ low: "Low", medium: "Medium", high: "High" }, "tsps.graphics"];
    const graphics = (wanted) => {
        const { active = "default" } = JSON.parse(localStorage.getItem("rl.profiles")) ?? {};
        const key = `${active === "default" ? "rl.config." : `rl.profile.${active}.`}performance.mode`;
        const preset = PRESETS[wanted];
        if (!preset && !localStorage.getItem(MARK)) return;
        const [oldValue, newValue] = [localStorage.getItem(key), preset ?? "Auto"];
        if (preset) localStorage.setItem(MARK, wanted);
        else localStorage.removeItem(MARK);
        if (oldValue === newValue) return;
        localStorage.setItem(key, newValue);
        window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue, storageArea: localStorage }));
    };
    try { graphics(new URLSearchParams(location.search).get("graphics")); } catch (error) { console.warn(`The graphics stay as they are: ${error}`); }

    // What a button can ask for that no key does in the mobile layout (controls.json, "game").
    const inGame = (act) => (...given) => {
        const client = window.osrsClient;
        if (!client?.isLoggedIn?.()) return;
        client.inputManager.noteActivity();
        act(client, ...given);
    };
    // The mobile layout and the first of its fourteen panes, the cache's script behind the tab stones and the list of
    // panes that takes (client/game/widgets/gameframePanes.ts), and where the client keeps which panel is open.
    const [MOBILE, FIRST_PANE, SWITCH_PANEL, MOBILE_PANES, OPEN_PANEL] = [601, 116, 914, 1745, 171];
    window.tspsGame = {
        graphics,

        /** How often this page has heard a button of the mouse, for a problem report (GameActivity.kt). */
        clicks: 0,

        /** Opens a side panel by its number, or closes it when it is the open one, as its stone does. */
        panel: inGame((client, number) => {
            const { widgetManager, varManager, cs2Vm } = client;
            // The client's F-keys end here too, but it has no list for the mobile layout: there they only confuse it.
            if (widgetManager.rootInterface !== MOBILE) return client.switchToTab(number);
            const press = () => cs2Vm.run(cs2Vm.context.loadScript(SWITCH_PANEL), [1, MOBILE_PANES, number], []);
            // A window that needs the room hides a panel and leaves it marked as open; a press would only take the mark away.
            const marked = varManager.getVarcInt(OPEN_PANEL) === number;
            if (marked && widgetManager.isEffectivelyHidden((MOBILE << 16) | (FIRST_PANE + number))) press();
            press();
        }),

        /** Presses the orb by the minimap. It opens the world map, and while that is open it says "Close Floating panel". */
        worldMap: inGame((client) => {
            const { widgetManager } = client;
            for (const parent of widgetManager.interfaceParents.values()) {
                for (const widget of (parent && widgetManager.getGroup(parent.group))?.widgetsByUid.values() ?? []) {
                    const option = widget.actions?.findIndex((action) => /world map|floating panel/i.test(action ?? "")) ?? -1;
                    if (option < 0 || widgetManager.isEffectivelyHidden(widget.uid)) continue;
                    client.handleWidgetAction({ widget, source: "shortcut", opIndex: option + 1, option: widget.actions[option], target: "" });
                    return;
                }
            }
            console.warn("The world map's orb is not there");
        }),
    };

    window.addEventListener("mousedown", ({ isTrusted }) => { if (isTrusted) window.tspsGame.clicks++; }, true);

    // The second screen of a handheld that has two (SecondScreen.kt). The app says when to open a window for it, once there is a
    // game to show the side panels of (client/game/secondScreen).
    if (window.tspsSecond) {
        let [handle, opened] = [undefined, 0];
        const host = { askOthers: () => tspsSecond.postMessage("bots") };
        tspsSecond.onmessage = async ({ data }) => {
            if (data === "open") {
                const mine = ++opened;
                // It takes a moment for a page to hear that it may open windows. Until then it gets none, or itself.
                let page;
                for (let tries = 0; !page || page === window; tries++) {
                    if (tries) await new Promise((later) => setTimeout(later, 250));
                    if (mine !== opened) return;
                    if (tries === 20) return tspsSecond.postMessage("failed");
                    page = window.open("", "", "popup");
                }
                const made = await window.openSecondScreen(page, host);
                if (mine === opened) return (handle = made);
                made.close(); // it was closed before it was there
                page.close();
            } else if (data === "close") {
                opened++;
                handle?.close();
                handle = undefined;
            } else {
                const { all, mayTravel } = JSON.parse(data);
                handle?.others(all.map(({ username, where, doing, begins }) => ({ name: username, where, doing, begins })), mayTravel);
            }
        };
        const waiting = setInterval(() => {
            if (!window.osrsClient || !window.openSecondScreen) return;
            clearInterval(waiting);
            tspsSecond.postMessage("ready");
        }, 500);
    }

    // The world keeps a character for up to a minute when its player goes in the middle of a fight, and turns away whoever
    // signs in as him until then. When the game is opened anew that is the app itself, so it asks again.
    const [LOGIN_SCREEN, ASK_AGAIN_MS] = [10, 3000];
    const character = new URLSearchParams(location.search).get("username"); // the client takes it out of the address
    setInterval(() => {
        const client = window.osrsClient;
        const { username, response1 } = client?.loginState ?? {};
        if (client?.gameState === LOGIN_SCREEN && username === character && /already logged in/i.test(response1)) client.submitLoginFromKeyboard();
    }, ASK_AGAIN_MS);

    tspsPad.postMessage("ready");
})();
