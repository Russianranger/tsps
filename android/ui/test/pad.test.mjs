// What the app does inside the game's page (app/src/main/assets/pad.js), against a page made of plain objects.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const script = fs.readFileSync(new URL("../../app/src/main/assets/pad.js", import.meta.url), "utf8");

function open(osrsClient) {
    const page = {
        told: [], heard: [], navigator: {}, performance, Event, console: { warn: (text) => page.told.push(text) }, tspsPad: { postMessage: (text) => page.told.push(text) },
        URLSearchParams, location: { search: "?username=Bob%20the%20Bold&password=secret&renderer=webgl" }, setInterval: (act) => { page.wait = act; },
    };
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

/** A client with one interface mounted, on which the map's orb is one widget of several. */
function client({ loggedIn = true, orb = "Floating World Map", hidden = [], layout = 601, marked = -1 } = {}) {
    const asked = [];
    const widgets = new Map([[1, { uid: 1 }], [2, { uid: 2, actions: ["Toggle Run"] }], [3, { uid: 3, actions: [undefined, orb] }]]);
    return {
        asked, isLoggedIn: () => loggedIn, inputManager: { noteActivity: () => asked.push("active") },
        switchToTab: (tab) => asked.push(`tab ${tab}`),
        varManager: { getVarcInt: (id) => (id === 171 ? marked : 0) },
        cs2Vm: { context: { loadScript: (id) => `script ${id}` }, run: (script, numbers) => asked.push(`${script} with ${numbers}`) },
        handleWidgetAction: ({ widget, source, opIndex, option }) => asked.push(`${source} ${widget.uid} option ${opIndex} ${option}`),
        widgetManager: { rootInterface: layout, interfaceParents: new Map([[7, undefined], [8, { group: 897 }]]), getGroup: (group) => group === 897 && { widgetsByUid: widgets }, isEffectivelyHidden: (uid) => hidden.includes(uid) },
    };
}

test("a button opens a panel, and presses the world map's orb", () => {
    const osrsClient = client();
    const { window } = open(osrsClient);
    window.tspsGame.panel(3);
    window.tspsGame.worldMap();
    assert.deepEqual(osrsClient.asked, ["active", "script 914 with 1,1745,3", "active", "shortcut 3 option 2 Floating World Map"]);
});

test("the orb closes the world map again, by the name it has then", () => {
    const osrsClient = client({ orb: "Close <col=ff9040>Floating panel</col>" });
    open(osrsClient).window.tspsGame.worldMap();
    assert.deepEqual(osrsClient.asked, ["active", "shortcut 3 option 2 Close <col=ff9040>Floating panel</col>"]);
});

test("a panel that is marked as open but hidden opens at the first press", () => {
    const pane = (601 << 16) | 119;
    for (const [state, presses] of [[{ marked: 3, hidden: [pane] }, 2], [{ marked: 3 }, 1], [{ marked: 5, hidden: [pane] }, 1]]) {
        const osrsClient = client(state);
        open(osrsClient).window.tspsGame.panel(3);
        assert.equal(osrsClient.asked.filter((each) => each.startsWith("script 914")).length, presses, JSON.stringify(state));
    }
});

test("in the layouts of a PC the client's own switch opens the panels", () => {
    const osrsClient = client({ layout: 161 });
    open(osrsClient).window.tspsGame.panel(5);
    assert.deepEqual(osrsClient.asked, ["active", "tab 5"]);
});

test("without the orb the log says so, and on the login screen a button does nothing", () => {
    const without = open(client({ hidden: [3] }));
    without.window.tspsGame.worldMap();
    assert.match(without.told.at(-1), /orb is not there/);
    const outside = client({ loggedIn: false });
    const { window } = open(outside);
    window.tspsGame.panel(3);
    window.tspsGame.worldMap();
    assert.deepEqual(outside.asked, []);
});

test("before the client is there nothing happens", () => {
    const { told, push, window } = open(undefined);
    push("0.5 0");
    push("0 0");
    window.tspsGame.panel(3);
    assert.deepEqual(told, ["ready"]);
});

test("the app signs its character in again while the world still keeps him", () => {
    const signedIn = [];
    const loginState = { username: "Bob the Bold", response1: "Your account is already logged in." };
    const osrsClient = { gameState: 10, loginState, submitLoginFromKeyboard: () => signedIn.push(loginState.username) };
    const { wait } = open(osrsClient);
    wait();
    wait();
    assert.equal(signedIn.length, 2);
    Object.assign(osrsClient, { gameState: 20 }); // it is on its way
    wait();
    Object.assign(osrsClient, { gameState: 10 });
    loginState.response1 = "Incorrect username or password.";
    wait();
    loginState.response1 = "Your account is already logged in.";
    loginState.username = "Hunter 1000"; // somebody typed this one, and it is none of the app's business
    wait();
    assert.equal(signedIn.length, 2);
    open(undefined).wait(); // the client has yet to start
});
