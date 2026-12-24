"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const plugin = require("../plugin/AndroidHost.plugin.js");

const PLANS = path.join(__dirname, "../../../server/plugins/bots/plans");
const planOf = (id) => JSON.parse(fs.readFileSync(path.join(PLANS, `${id}.json`), "utf8"));

/** The plugin on a server with the shipped plans, whose bots log in as they are asked to. Its `copies` are the plans that run. */
function world() {
  const copies = [];
  const plans = ["offline-towns", "offline-hunters", "offline-pkers"].map(planOf);
  const people = () => copies.flatMap(({ plan }) => plan.rows.filter((row) => !row.near).flatMap((row) => Array.from({ length: row.count }, () => row)));
  const person = (fields) => ({ isPlayerBot: () => true, getCombat: () => ({ getTarget: () => null }), ...fields });
  const cow = { isPlayer: () => false, getAsNpc: () => ({ getCurrentDefinition: () => ({ getName: () => "Cow" }) }) };
  const pker = { isPlayer: () => true, getAsPlayer: () => ({ getUsername: () => "Pker 1" }) };
  const known = { "Hunter 1": person({ getCombat: () => ({ getTarget: () => cow }) }), "Hunter 2": person({ getCombat: () => ({ getTarget: () => pker }) }), "Trader 1": person({}) };
  const actions = {
    plans: () => plans.map((plan) => ({ ...plan, instances: copies.filter((copy) => copy.plan === plan).map(({ name }) => ({ name })) })),
    "plan-deploy": ({ id }) => {
      const plan = plans.find((each) => each.id === id);
      copies.push({ name: `${id} #${copies.length + 1}`, plan });
      return { problems: [] };
    },
    "plan-stop": ({ id }) => void copies.splice(copies.findIndex((copy) => copy.name === id), 1),
    list: () => Object.keys(known).map((username) => ({ username, at: { x: 1, y: 2, z: 0 }, script: { id: "hunt_monsters" }, state: "running its script", status: null, lastError: null })),
  };
  let start = null;
  plugin.register({
    core: {
      ServerPerf: { beginTick() {}, endTick() {} },
      World: { getPlayers: () => people().map(() => person({})), getNpcs: () => ({ sizeReturn: () => 9 }), getPlayerByName: (name) => known[name] ?? null },
    },
    onServerStartup: (handler) => { start = handler; },
    emitCustomEvent: (_, event) => { event.result = actions[event.action](event); },
  });
  start();
  const host = globalThis[Symbol.for("tsps.android.host")];
  return { host, running: () => copies.map(({ plan }) => plan.id).sort() };
}

test("each kind of bot is so many copies of its plan, and only the kinds that were named change", async () => {
  const { host, running } = world();
  assert.deepEqual(await host.setPopulation({ townsfolk: 50, hunters: 25, pkers: 0 }), { target: { townsfolk: 50, hunters: 25, pkers: 0 }, bots: 75, problems: [] });
  assert.deepEqual(running(), ["offline-hunters", "offline-towns", "offline-towns"]);
  await host.setPopulation({ pkers: 25 });
  assert.deepEqual(running(), ["offline-hunters", "offline-pkers", "offline-towns", "offline-towns"]);
  assert.equal(host.population().bots, 100, "a copy of each plan is 25 bots, without those who come to a player");
  await host.setPopulation({ townsfolk: 0, hunters: 0 });
  assert.deepEqual(running(), ["offline-pkers"]);
  assert.deepEqual(host.population().target, { townsfolk: 0, hunters: 0, pkers: 25 });
  await assert.rejects(host.setPopulation({ dragons: 25 }), /dragons/);
  await assert.rejects(host.setPopulation({ hunters: "many" }), /hunters many/);
});

test("a trial's bots are of every kind, in turn", () => {
  const { host } = world();
  assert.deepEqual(host.mixOf(0), { townsfolk: 0, hunters: 0, pkers: 0 });
  assert.deepEqual(host.mixOf(25), { townsfolk: 25, hunters: 0, pkers: 0 });
  assert.deepEqual(host.mixOf(75), { townsfolk: 25, hunters: 25, pkers: 25 });
  assert.deepEqual(host.mixOf(100), { townsfolk: 50, hunters: 25, pkers: 25 });
});

test("the list says whom each bot fights", () => {
  const { host } = world();
  assert.deepEqual(host.bots().map(({ username, foe }) => [username, foe]), [
    ["Hunter 1", { name: "Cow", player: false }], ["Hunter 2", { name: "Pker 1", player: true }], ["Trader 1", null],
  ]);
});
