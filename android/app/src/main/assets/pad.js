// Runs in the game's page before the client does (Camera.kt). To the client this is a standard gamepad of which only the
// right stick is ever touched: that one turns the camera. The app works out everything else a controller does itself.
(() => {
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
    tspsPad.postMessage("ready");
})();
