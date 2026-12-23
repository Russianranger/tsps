// The script that shows the game's page a gamepad (app/src/main/assets/pad.js), against a page made of plain objects.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const script = fs.readFileSync(new URL("../../app/src/main/assets/pad.js", import.meta.url), "utf8");

function open(osrsClient) {
    const page = { told: [], heard: [], navigator: {}, performance, Event, tspsPad: { postMessage: (text) => page.told.push(text) } };
    page.window = { osrsClient, dispatchEvent: (event) => page.heard.push(event) };
    vm.runInNewContext(script, page);
    return { ...page, push: (data) => page.tspsPad.onmessage({ data }), pad: () => page.navigator.getGamepads()[0] };
}

test("the page sees a standard gamepad that only ever moves its right stick", () => {
    let active = 0;
    const { told, heard, push, pad } = open({ renderer: { handleControllerInput() {} }, inputManager: { noteActivity: () => active++ } });
    assert.deepEqual(told, ["ready"]);
    assert.equal(pad().mapping, "standard");
    push("0.45 -0.2");
    push("0.7 0");
    assert.deepEqual([...pad().axes], [0, 0, 0.7, 0]);
    assert.equal(heard.length, 1, "it comes forward when the stick leaves its rest, not at every change");
    assert.equal(heard[0].type, "gamepadconnected");
    assert.equal(heard[0].gamepad.index, 0);
    push("0 0");
    push("0 0.3");
    assert.equal(heard.length, 2);
    assert.equal(active, 2, "and whoever turns the camera is not idle");
    assert.ok(pad().buttons.every(({ pressed, value }) => !pressed && value === 0));
});

test("a client that no longer takes gamepads gets the arrow keys instead", () => {
    const { told, heard, push, pad } = open({ renderer: {} });
    push("0.5 0");
    assert.deepEqual(told, ["ready", "keys"]);
    assert.equal(heard.length, 0);
    assert.deepEqual([...pad().axes], [0, 0, 0, 0]);
});

test("before the client is there nothing happens", () => {
    const { told, push } = open(undefined);
    push("0.5 0");
    push("0 0");
    assert.deepEqual(told, ["ready"]);
});
