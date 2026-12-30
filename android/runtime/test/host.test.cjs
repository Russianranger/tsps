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
  const plans = ["offline-towns", "offline-hunters", "offline-pkers", "offline-bosses"].map(planOf);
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
  assert.deepEqual(await host.setPopulation({ townsfolk: 50, hunters: 25, pkers: 0 }), { target: { townsfolk: 50, hunters: 25, pkers: 0, bosses: 0 }, bots: 75, problems: [] });
  assert.deepEqual(running(), ["offline-hunters", "offline-towns", "offline-towns"]);
  await host.setPopulation({ pkers: 25 });
  assert.deepEqual(running(), ["offline-hunters", "offline-pkers", "offline-towns", "offline-towns"]);
  assert.equal(host.population().bots, 100, "a copy of each plan is 25 bots, without those who come to a player");
  await host.setPopulation({ townsfolk: 0, hunters: 0, bosses: 25 });
  assert.deepEqual(running(), ["offline-bosses", "offline-pkers"]);
  assert.equal(host.population().bots, 50, "the boss teams are 25 as well");
  await host.setPopulation({ bosses: 0 });
  assert.deepEqual(running(), ["offline-pkers"]);
  assert.deepEqual(host.population().target, { townsfolk: 0, hunters: 0, pkers: 25, bosses: 0 });
  await assert.rejects(host.setPopulation({ dragons: 25 }), /dragons/);
  await assert.rejects(host.setPopulation({ hunters: "many" }), /hunters many/);
});

test("a trial's bots are of every kind there can be many of, in turn, and the boss teams stay out of it", () => {
  const { host } = world();
  assert.deepEqual(host.mixOf(0), { townsfolk: 0, hunters: 0, pkers: 0, bosses: 0 });
  assert.deepEqual(host.mixOf(25), { townsfolk: 25, hunters: 0, pkers: 0, bosses: 0 });
  assert.deepEqual(host.mixOf(75), { townsfolk: 25, hunters: 25, pkers: 25, bosses: 0 });
  assert.deepEqual(host.mixOf(100), { townsfolk: 50, hunters: 25, pkers: 25, bosses: 0 });
});

test("the list says whom each bot fights", () => {
  const { host } = world();
  assert.deepEqual(host.bots().map(({ username, foe }) => [username, foe]), [
    ["Hunter 1", { name: "Cow", player: false }], ["Hunter 2", { name: "Pker 1", player: true }], ["Trader 1", null],
  ]);
});

/** The plugin on a server with one character in the world, whose names are kept as DisplayNames.ts keeps them. */
function characters({ taken = [], saved = { saved: 1, failed: 0 } } = {}) {
  const said = [];
  const happened = [];
  const hero = {
    name: "Wayfarer", getDisplayName() { return this.name; }, setDisplayName(name) { this.name = name; }, sendMessage: (text) => said.push(text),
  };
  plugin.register({
    core: {
      ServerPerf: { beginTick() {}, endTick() {} },
      World: { getPlayerByName: (login) => (login === "Wayfarer" ? hero : null), savePlayers: (reason) => { happened.push(`save ${reason}`); return saved; } },
      DisplayNames: {
        refusal: (login, name) => (taken.includes(name) ? "That name is not available." : null),
        nameOf: (login) => login,
        set: (login, name, now, holdMs) => happened.push(`${login} is ${name}, his old name held for ${holdMs} ms`),
      },
      Accounts: { flush: () => happened.push("accounts") },
      GameConstants: { PLAYER_PERSISTENCE: { flush: async () => { happened.push("on disk"); } } },
    },
    onServerStartup() {},
    emitCustomEvent: (event, { player, previous, name }) => happened.push(`${event}: ${player === hero ? "hero" : "?"} ${previous} ${name}`),
  });
  return { host: globalThis[Symbol.for("tsps.android.host")], hero, said, happened };
}

test("a character is renamed where everybody can see it, or while he is away", () => {
  const { host, hero, said, happened } = characters({ taken: ["Pker 1"] });
  assert.deepEqual(host.rename("Wayfarer", "Sir Pixel"), { login: "Wayfarer", name: "Sir Pixel" });
  assert.equal(hero.name, "Sir Pixel");
  assert.deepEqual(said, ["Your display name is now Sir Pixel."]);
  assert.deepEqual(happened.splice(0), ["Wayfarer is Sir Pixel, his old name held for 0 ms", "display-names:changed: hero Wayfarer Sir Pixel"]);
  assert.deepEqual(host.rename("Old Hero", "Bob"), { login: "Old Hero", name: "Bob" });
  assert.deepEqual(happened.splice(0), ["Old Hero is Bob, his old name held for 0 ms"]);
  assert.throws(() => host.rename("Wayfarer", "Pker 1"), /not available/);
  assert.deepEqual(happened, []);
});

test("saving ends when everything is on disk, and fails when somebody could not be saved", async () => {
  const { host, happened } = characters();
  await host.save();
  assert.deepEqual(happened, ["save backup", "accounts", "on disk"]);
  await assert.rejects(characters({ saved: { saved: 0, failed: 1 } }).host.save(), /could not be saved/);
});

test("the server still has what renaming and saving need", () => {
  const server = path.join(__dirname, "../../../server/src/main/typescript/elvarg");
  const read = (file) => fs.readFileSync(path.join(server, file), "utf8");
  const names = read("game/entity/impl/player/DisplayNames.ts");
  assert.match(names, /public static refusal\(username: string, name: string, now/);
  assert.match(names, /public static set\(username: string, name: string, now: number, holdMs: number[,)]/);
  const core = read("plugins/PluginManager.ts");
  for (const name of ["DisplayNames", "Accounts", "GameConstants", "World"]) assert.match(core, new RegExp(`^ +${name}: require`, "m"));
  assert.match(fs.readFileSync(path.join(server, "../../../../plugins/commands/DisplayName.plugin.js"), "utf8"), /emitCustomEvent\("display-names:changed", \{ player, previous, name \}\)/);
});
