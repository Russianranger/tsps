// Run: node --test tests/hunt-monsters.test.cjs
// The hunt_monsters bot script, played against a stand-in `sdk` (no server): which monster it goes for, what it does after a
// kill, when a player attacks it, when it cannot get at its prey, and how it leaves.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Fighter = require("../plugins/bots/bot-scripts/pvp-fighter/Fighter.BotScripts");
const Gear = require("../plugins/bots/bot-scripts/pvp-fighter/Gear.BotScripts");
Gear.combatIds = () => ({}); // for its fights with players, which have tests of their own
const { script } = require("../plugins/bots/bot-scripts/HuntMonsters.script");

const ME = "me";
const BREAD = 2309;
const BONES = 526;
const cow = (index, x, y, more = {}) => ({ index, id: 2790, name: "Cow", x, y, z: 0, hitpoints: 8, interactingIndex: -1, options: ["Attack"], ...more });

/** A field with monsters, a hunter in it and a clock. `turn()` is one tick of the script; the clicks it makes end up in `clicks`. */
function field({ params = {}, ...world } = {}) {
  const at = { x: 100, y: 100, z: 0 };
  const it = { at, hitpoints: 10, inventory: [{ id: BREAD, amount: 1 }], monsters: [], ground: [], target: null, attacker: null, players: {}, retaliate: false, moving: false, unreachable: new Set(), multi: false, ...world };
  const clicks = [];
  const read = {
    self: () => ME, location: (who) => (who === ME ? it.at : it.players[who] ?? it.monsters.find((each) => `npc ${each.index}` === who)),
    hitpoints: (who) => (who === ME ? it.hitpoints : 5), level: () => it.hitpoints, maxLevel: () => 10, dying: () => false, healthRatio: () => 1,
    teleporting: () => false, forceMoving: () => false, moving: () => it.moving, animating: () => false, autoRetaliate: () => it.retaliate,
    target: () => it.target, attacker: () => it.attacker, isPlayer: (who) => who === ME || who in it.players, index: (who) => (who === ME ? 1 : Number(String(who).split(" ")[1])),
    inventory: () => it.inventory, getInventory: () => it.inventory.map((item, slot) => ({ ...item, slot })), inventoryFull: () => it.inventory.length >= 28, equipment: () => [],
    getNearbyNpcs: () => [...it.monsters].sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y)),
    npcsNear: () => it.monsters.map((each) => `npc ${each.index}`), getGroundItems: () => it.ground,
  };
  const queries = {
    canAttack: () => true, inMulti: () => it.multi, canReachEntity: (_, who) => !it.unreachable.has(who), onCooldown: () => false,
  };
  const write = new Proxy({}, { get: (_, name) => (...args) => {
    clicks.push([name, ...args]);
    if (name === "setAutoRetaliate") it.retaliate = args[0];
  } });
  const sdk = { client: { read, queries, write, actions: {} }, data: {
    server: { isFood: (id) => id === BREAD, isComboFood: () => false, foodBite: () => ({ food: { heal: 5 }, bite: 0 }), eatDelay: () => 3, slots: { weapon: 3 } },
    db: { item: (id) => (id === BONES ? { actions: ["Bury"] } : { actions: [] }) }, cache: {},
  } };
  const defaults = Object.fromEntries(Object.entries(script.params).map(([name, param]) => [name, param.default]));
  const ctx = { sdk, params: { ...defaults, monsters: ["Cow"], ...params }, state: {}, nowMs: 1_000 };
  script.onStart(ctx);
  clicks.length = 0;
  const turn = (seconds = 0.6) => {
    ctx.nowMs += seconds * 1000;
    clicks.length = 0;
    return script.tick(ctx);
  };
  return { it, clicks, turn, hunt: ctx.state.hunt };
}

const named = (clicks, name) => clicks.filter(([each]) => each === name);

test("it attacks a free monster of its kind on its ground, and nothing else", () => {
  const { it, clicks, turn } = field({ monsters: [
    cow(1, 101, 100, { interactingIndex: 9 }), // someone else's
    cow(2, 102, 100, { name: "Farmer" }),
    cow(3, 103, 100, { hitpoints: 0 }),
    cow(4, 111, 100), // off its ground
    cow(5, 104, 100),
    cow(6, 105, 100),
  ] });
  it.unreachable.add("npc 5"); // behind a fence
  turn();
  assert.deepEqual(clicks, [["interactNpc", 6, "Attack"]]);
  turn();
  assert.deepEqual(clicks, [], "one click, then it goes there");
});

test("where many may fight one, it joins in", () => {
  const { clicks, turn } = field({ multi: true, monsters: [cow(1, 101, 100, { interactingIndex: 9 })] });
  turn();
  assert.deepEqual(clicks, [["interactNpc", 1, "Attack"]]);
});

test("after a kill it takes the bones and buries them, then goes on", () => {
  const { it, clicks, turn } = field({ monsters: [cow(1, 101, 100), cow(2, 103, 100)] });
  turn();
  const prey = clicks[0][1];
  it.target = `npc ${prey}`;
  turn();
  const { x, y } = it.monsters.find((each) => each.index === prey);
  it.monsters = it.monsters.filter((each) => each.index !== prey);
  it.target = null;
  it.ground = [{ id: 1739, name: "Cowhide", x, y }, { id: BONES, name: "Bones", x, y }, { id: BONES, name: "Bones", x: x + 6, y }];
  turn();
  turn(2);
  assert.deepEqual(clicks, [["pickup", x, y, BONES]], "its own kill's, and only what it wants");
  it.ground = [];
  it.inventory.push({ id: BONES, amount: 1 });
  turn(2);
  assert.deepEqual(clicks, [["useItem", 1, "Bury"]]);
  it.inventory.pop();
  turn(2);
  assert.equal(named(clicks, "interactNpc").length, 1);
});

test("a monster it cannot get at is left alone for a while", () => {
  const { it, clicks, turn } = field({ monsters: [cow(1, 101, 100)] });
  turn();
  it.target = "npc 1";
  turn();
  turn(13);
  assert.deepEqual(clicks, [["interactionStop"]]);
  it.target = null;
  turn(3);
  assert.equal(named(clicks, "interactNpc").length, 0);
  turn(60);
  assert.equal(named(clicks, "interactNpc").length, 1);
});

test("a player who attacks it is fought until he has been gone a few seconds", (t) => {
  const { it, clicks, turn } = field({ monsters: [cow(1, 101, 100)], players: { pker: { x: 102, y: 100, z: 0 } } });
  const turns = t.mock.method(Fighter, "turn", () => "fighting");
  const stops = t.mock.method(Fighter, "stop", () => {});
  it.attacker = "pker";
  turn();
  assert.equal(turns.mock.callCount(), 1);
  assert.deepEqual(clicks, [], "no monster meanwhile");
  it.attacker = null;
  delete it.players.pker;
  turn(5);
  assert.equal(turns.mock.callCount(), 2, "still on its guard");
  turn(5);
  assert.equal(stops.mock.callCount(), 1);
  assert.equal(named(clicks, "interactNpc").length, 1, "back to work");
});

test("hurt with nothing left to eat it is done: it ends, or gets away and logs out", () => {
  const alone = field({ hitpoints: 3, inventory: [], monsters: [cow(1, 101, 100)] });
  assert.equal(alone.turn(), "stop");

  const { it, clicks, turn, hunt } = field({ params: { whenDone: "log out" }, hitpoints: 3, inventory: [], retaliate: true, monsters: [cow(1, 101, 100)] });
  it.attacker = "npc 1";
  assert.equal(turn(), undefined);
  assert.deepEqual(clicks, [["setAutoRetaliate", false], ["walk", 92, 100]], "away from it");
  it.attacker = null;
  turn(3);
  assert.deepEqual(clicks, [["logout"]]);
  it.hitpoints = 10;
  turn(3);
  assert.deepEqual(clicks, [["logout"]], "until the game lets it go");
  assert.equal(hunt.leaving, true);
});

test("it eats before it is that far", () => {
  const { clicks, turn } = field({ hitpoints: 5, monsters: [cow(1, 101, 100)] });
  turn();
  assert.ok(named(clicks, "useItem").some(([, slot]) => slot === 0), JSON.stringify(clicks));
});

test("a trip of so many minutes ends by the clock", () => {
  const { turn } = field({ params: { minutes: 10 }, monsters: [] });
  assert.equal(turn(60), undefined);
  assert.equal(turn(15 * 60), "stop");
});
