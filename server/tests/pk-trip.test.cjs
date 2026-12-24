// Run: node --test tests/pk-trip.test.cjs
// The pk_trip bot script: the PvP fighter's own turn, Logout once its food is gone and nobody is on it, and long walks between
// fights. The fighter's turn has tests of its own (pvp-fighter-*.test.cjs), so here it is only counted.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { script: pvpFighter } = require("../plugins/bots/bot-scripts/PvpFighter.script");
const turns = [];
pvpFighter.tick = (ctx) => { turns.push(ctx); return undefined; };
const { script } = require("../plugins/bots/bot-scripts/PkTrip.script");

const SHARK = 385;

function trip(world) {
  const it = { inventory: [{ id: SHARK }], attacker: null, hitpoints: 50, dying: false, hotspot: "edge_low", at: { x: 3210, y: 3530, z: 0 }, ...world };
  const clicks = [];
  const read = {
    self: () => "me", inventory: () => it.inventory, attacker: () => it.attacker, target: () => null, hitpoints: () => it.hitpoints, dying: () => it.dying,
    location: () => it.at, moving: () => false, teleporting: () => false,
  };
  const queries = { wildernessTile: ({ y }) => y >= 3525, tileBlocked: () => false };
  const write = { logout: () => clicks.push("logout"), walk: (x, y) => { clicks.push("walk"); it.at = { x, y, z: 0 }; } };
  const sdk = { client: { read, queries, write, actions: {} }, data: { server: { isFood: (id) => id === SHARK }, cache: { water: () => false } } };
  const ctx = { sdk, state: { home: it.at }, params: { hotspot: it.hotspot }, nowMs: 1_000 };
  return { it, clicks, state: ctx.state, turn: (ms = 600) => { ctx.nowMs += ms; script.tick(ctx); return clicks.length; } };
}

test("it plays the PvP fighter's turn, with its parameters", () => {
  turns.length = 0;
  const { turn } = trip();
  assert.equal(turn(), 0, "it stays while it has food");
  assert.equal(turns.length, 1);
  assert.equal(script.params, pvpFighter.params);
  assert.equal(script.liveParams, true, "the plan keeps it told who is a bot");
});

test("without food it leaves, once nobody is on it", () => {
  const { it, turn } = trip({ inventory: [{ id: 1 }], attacker: "a player" });
  assert.equal(turn(), 0, "not in a fight");
  it.attacker = null;
  assert.equal(turn(), 1);
  assert.equal(turn(), 1, "a click, not one every turn");
  assert.equal(turn(2_400), 2, "and another, for the game refuses at first");
});

test("roaming, it crosses its map square between fights and stays in the Wilderness", () => {
  const { it, state, turn } = trip({ hotspot: "roaming" });
  const seen = { west: 9999, east: 0, south: 9999, north: 0 };
  for (let i = 0; i < 300; i++) {
    turn(3_000);
    const { x, y } = it.at;
    assert.ok(x >> 6 === 3210 >> 6 && y >> 6 === 3530 >> 6 && y >= 3525, `${x}, ${y} is its own ground`);
    Object.assign(seen, { west: Math.min(seen.west, x), east: Math.max(seen.east, x), south: Math.min(seen.south, y), north: Math.max(seen.north, y) });
  }
  assert.ok(seen.east - seen.west > 40 && seen.north - seen.south > 40, `it saw ${JSON.stringify(seen)}`);
  it.attacker = "a player";
  const before = { ...it.at };
  turn(3_000);
  assert.deepEqual(it.at, before, "not in a fight");
  assert.equal(state.goal, null);
});

test("at a hotspot it keeps to the fighter's own few steps", () => {
  const { turn, state } = trip();
  assert.equal(turn(10_000), 0);
  assert.equal(state.nextWanderAt, undefined);
});

test("the dead do not click", () => {
  assert.equal(trip({ inventory: [], hitpoints: 0 }).turn(), 0);
  assert.equal(trip({ inventory: [], dying: true }).turn(), 0);
});
