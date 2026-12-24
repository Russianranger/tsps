// Run: node --test tests/pk-trip.test.cjs
// The pk_trip bot script: the PvP fighter's own turn, and Logout once its food is gone and nobody is on it. The fighter's turn
// has tests of its own (pvp-fighter-*.test.cjs), so here it is only counted.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { script: pvpFighter } = require("../plugins/bots/bot-scripts/PvpFighter.script");
const turns = [];
pvpFighter.tick = (ctx) => { turns.push(ctx); return undefined; };
const { script } = require("../plugins/bots/bot-scripts/PkTrip.script");

const SHARK = 385;

function trip(world) {
  const it = { inventory: [{ id: SHARK }], attacker: null, hitpoints: 50, dying: false, ...world };
  const clicks = [];
  const read = { self: () => "me", inventory: () => it.inventory, attacker: () => it.attacker, hitpoints: () => it.hitpoints, dying: () => it.dying };
  const sdk = { client: { read, queries: {}, write: { logout: () => clicks.push("logout") }, actions: {} }, data: { server: { isFood: (id) => id === SHARK } } };
  const ctx = { sdk, state: {}, params: {}, nowMs: 1_000 };
  return { it, clicks, turn: (ms = 600) => { ctx.nowMs += ms; script.tick(ctx); return clicks.length; } };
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

test("the dead do not click", () => {
  assert.equal(trip({ inventory: [], hitpoints: 0 }).turn(), 0);
  assert.equal(trip({ inventory: [], dying: true }).turn(), 0);
});
