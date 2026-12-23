"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const plugin = require("../plugin/AndroidStarterKit.plugin.js");

const ItemIdentifiers = Object.fromEntries([...plugin.KIT.map(([name]) => name), "COINS"].map((name, index) => [name, index + 1]));
const nameOf = (id) => Object.keys(ItemIdentifiers)[id - 1];
const kit = Object.fromEntries(plugin.KIT.map(([name, amount = 1]) => [name, amount]));

/** The plugin on a pretend world: `login(player)` as the server announces one. */
function world({ island = false } = {}) {
  let login = null;
  const persisted = new Set();
  plugin.register({
    core: { ItemIdentifiers, Item: class { constructor(id, amount) { Object.assign(this, { id, amount }); } } },
    emitCustomEvent: (name, query) => { if (name === "tutorial:availability" && island) query.available = true; },
    persistAttribute: (key) => persisted.add(key),
    onPlayerLogin: (handler) => { login = handler; },
  });
  return { login: (player) => login({ player }), persisted };
}

function character({ slots = 28, bot = false, profile = "main", attributes = {} } = {}) {
  const kept = new Map(Object.entries(attributes));
  const container = (room) => {
    const items = {};
    return { items, getAddableAmount: ({ id, amount }) => (Object.keys(items).length < room || items[nameOf(id)] ? amount : 0), adds: (id, amount) => { items[nameOf(id)] = (items[nameOf(id)] ?? 0) + amount; } };
  };
  const [pack, bank] = [container(slots), container(400)];
  return {
    pack: pack.items, bank: bank.items, said: [], kept,
    isPlayerBot: () => bot, getProfile: () => profile, getInventory: () => pack, getBank: () => bank,
    getAttribute: (key) => kept.get(key), setAttribute: (key, value) => kept.set(key, value), sendMessage(text) { this.said.push(text); },
  };
}

test("a character without the kit gets it at login, once", () => {
  const { login, persisted } = world();
  const player = character();
  login(player);
  assert.deepEqual(player.pack, kit);
  assert.deepEqual(player.bank, { COINS: 25 });
  assert.equal(player.said.length, 1);
  assert.ok([...player.kept.keys()].every((key) => persisted.has(key)), "what it remembers is saved with the character");
  login(player);
  assert.deepEqual([player.pack, player.bank, player.said.length], [kit, { COINS: 25 }, 1]);
});

test("what a full pack has no room for goes to the bank", () => {
  const player = character({ slots: 4 });
  world().login(player);
  assert.equal(Object.keys(player.pack).length, 4);
  assert.deepEqual({ ...player.bank, ...player.pack }, { ...kit, COINS: 25 });
});

test("nobody gets it who has it from elsewhere, or is a bot", () => {
  for (const [who, player, options] of [
    ["townsfolk", character({ bot: true })],
    ["a character of a world with a kit of its own", character({ profile: "league" })],
    ["one who has left the island", character({ attributes: { "tutorial-island:progress": 1000 } })],
    ["one of a world with the island", character(), { island: true }],
  ]) {
    world(options).login(player);
    assert.deepEqual([player.pack, player.bank], [{}, {}], who);
  }
  const halfway = character({ attributes: { "tutorial-island:progress": 30 } });
  world().login(halfway);
  assert.deepEqual(halfway.pack, kit, "one who never got to its end does");
});

test("the kit is still the island's", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../../server/plugins/areas/tutorialisland/Leave.TutorialIsland.js"), "utf8");
  const captured = source.slice(source.indexOf("function capturedStarterKit"), source.indexOf("function starterItemId"));
  const singles = captured.slice(captured.indexOf("...["), captured.indexOf("].map("));
  const island = Object.fromEntries([
    ...[...singles.matchAll(/Items\.(\w+)/g)].map(([, name]) => [name, 1]),
    ...[...captured.matchAll(/id: Items\.(\w+), amount: (\d+)/g)].map(([, name, amount]) => [name, Number(amount)]),
  ]);
  assert.deepEqual(kit, island);
});
