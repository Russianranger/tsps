// Run after `yarn build`: node --test tests/offline-bots.test.cjs   (needs the game cache)
// The shipped plans offline-hunters, offline-bosses and offline-pkers on the real server, with a clock of their own (600 ms a
// tick, as fast as it goes) and seeded dice: a bot of every row logs in with its gear, the hunters find their prey and log out
// when their time is up, the boss teams beat their bosses, and PKers find each other.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const TICK_MS = 600;
const planOf = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, `plugins/bots/plans/${id}.json`), "utf8"));
const middleOf = ({ x, y, z }) => ({ x, y, z: z ?? 0 });

let World;
let PM;
let clock = 1_800_000_000_000;
/** When this tick began, for bots who plan long roads: they do so for part of each tick, by the clock. */
let began = null;
/** What each bot has fought since it logged in: monsters by name, and "a player". */
const fought = new Map();

function seeded(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

before(async () => {
  delete process.env.DISABLE_PLAYER_BOTS;
  require("../dist/Server").Server.installProductionPathResolver();
  require("./helpers/pvp-mode-off.cjs");
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  const { RegionManager } = require("../dist/game/collision/RegionManager");
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  Math.random = seeded(7);
  Date.now = () => clock + (began === null ? 0 : Math.min(TICK_MS - 1, Math.round(performance.now() - began)));
  PM.pluginConfigCache = { "Bots:allowedActivities": ["developer"] };
  const { log, info, warn } = console;
  console.log = console.info = console.warn = () => {};
  try {
    await CachePipeline.initialize(ROOT);
    PM.loadFromDirectory(path.join(ROOT, "plugins"));
    PM.emitServerStartup({});
    RegionManager.init();
    // The monsters, each region's as someone comes near.
    for (const name of ["NpcDefinitionLoader", "NpcSpawnDefinitionLoader"]) new (require(`../dist/game/definition/loader/impl/${name}`)[name])().load();
  } finally {
    Object.assign(console, { log, info, warn });
  }
  ({ World } = PM.getCoreApi());
  await play(2);
});

/** So many ticks, or until it is enough. */
async function play(ticks, enough = () => false) {
  for (let tick = 0; tick < ticks && !enough(); tick++) {
    clock += TICK_MS;
    if (began !== null) began = performance.now();
    World.process();
    await new Promise((resolve) => setImmediate(resolve));
    for (const [name, foes] of fought) {
      const foe = playerOf(name)?.getCombat().getTarget();
      if (foe) foes.add(foe.isPlayer() ? "a player" : foe.getAsNpc().getCurrentDefinition().getName());
    }
  }
}

function control(action, args) {
  const event = { action, ...args };
  PM.emitCustomEvent("bots:control", event);
  if (event.error) throw new Error(event.error);
  return event.result;
}

const playerOf = (name) => [...World.getPlayers()].find((player) => player?.getUsername() === name && player.isRegistered());

/** Logs in `count` bots of a plan's row, as the plan does, with some of its parameters changed. Returns their names. */
async function logIn({ script, params, location, setup }, count, changes = {}) {
  const { spawned } = control("deploy", { script, count, params: { ...params, ...changes }, location: middleOf(location), setup, prefix: "Test", source: "test" });
  assert.equal(spawned.length, count);
  for (const name of spawned) fought.set(name, new Set());
  await play(8, () => spawned.every(playerOf));
  await play(3); // its gear comes a tick or two after it
  return spawned;
}

const errorsOf = (names) => control("list").filter(({ username, lastError }) => names.includes(username) && lastError).map(({ username, lastError }) => `${username}: ${lastError.message ?? lastError}`);

test("every hunter finds its prey, and leaves when its time is up", async () => {
  const hunters = new Map();
  for (const row of planOf("offline-hunters").rows) {
    assert.deepEqual([row.keep, row.params.whenDone], [true, "log out"], "a hunter who leaves is replaced");
    const [name] = await logIn(row, 1, { minutes: 2 });
    const { equipment = [] } = [row.setup].flat().at(-1);
    const worn = new Set(playerOf(name).getEquipment().getItems().map((item) => item?.getDefinition?.().getName()));
    for (const item of equipment) assert.ok(worn.has([item].flat()[0]), `${row.params.monsters[0]}: wears its ${[item].flat()[0]}`);
    hunters.set(name, row.params.monsters);
  }
  await play(400, () => ![...hunters.keys()].some(playerOf));
  for (const [name, prey] of hunters) {
    const foes = fought.get(name);
    assert.ok(prey.some((monster) => foes.has(monster)), `${name} fought ${[...foes].join(", ") || "nothing"}, and looked for ${prey.join(", ")}`);
    assert.equal(playerOf(name), undefined, `${name} has logged out`);
  }
  assert.deepEqual(errorsOf([...hunters.keys()]), []);
});

test("the boss teams have enough in the bank for days", () => {
  const { expandSetup } = require("../plugins/player-sdk/plan/Plan.PlayerSdk");
  const usedUp = /potion\(4\)$|^Shark$| rune$| key$| teleport$/;
  for (const { script, params, setup, prefix } of planOf("offline-bosses").rows) {
    const [packed, banked] = [new Map(), new Map()];
    const add = (to, items = []) => { for (const [name, amount = 1] of items.map((item) => [item].flat())) to.set(name, (to.get(name) ?? 0) + amount); };
    for (const { replace = [], inventory, bank } of expandSetup({ script, params, setup })) {
      if (replace.includes("inventory")) packed.clear();
      add(packed, inventory);
      add(banked, bank);
    }
    for (const [name, amount] of packed) if (usedUp.test(name)) assert.ok(banked.get(name) >= 500 * amount, `${prefix}: ${amount} ${name} for each trip, ${banked.get(name)} in the bank`);
  }
});

test("each of the boss teams finds its way to its boss and beats it", async () => {
  const { rows } = planOf("offline-bosses");
  assert.equal(rows.reduce((sum, { count }) => sum + count, 0), 25, "as many as the launcher says");
  for (const { prefix } of rows) assert.ok(prefix.length <= 7, `${prefix} and a number make a name`);
  began = performance.now();
  assert.deepEqual(control("plan-deploy", { id: "offline-bosses", source: "test" }).problems, []);
  // What the scripts say when they have done what they came for.
  const beaten = () => new Set(control("list").filter(({ run }) => run?.main?.logs.some((line) => /^(Kill \d+:|(Round|Fight) \d+: rewarded)/.test(line))).map(({ username }) => username.split(" ")[0]));
  let ticks = 0;
  await play(2500, () => ++ticks % 20 === 0 && beaten().size === rows.length);
  const done = beaten();
  assert.deepEqual(rows.map(({ prefix }) => prefix).filter((prefix) => !done.has(prefix)), [], "of these nobody has");
  began = null;
  control("plan-stop", { id: "offline-bosses" });
});

test("PKers of every row come with their gear and find each other", async () => {
  const { rows: every } = planOf("offline-pkers");
  const rows = every.filter((row) => !row.near);
  const groups = [];
  for (const row of rows) groups.push({ row, names: await logIn(row, row.count) });
  const all = groups.flatMap(({ names }) => names);
  assert.equal(all.length, 25);
  for (const { row, names } of groups) {
    const { band } = row.setup.pvpKit ?? {};
    for (const name of names) {
      const level = playerOf(name).getSkillManager().getCombatLevel();
      if (band) assert.ok(level >= band.min && level <= band.max, `${name} at ${row.params.hotspot} is level ${level}`);
      assert.ok(playerOf(name).getEquipment().getItems().some((item) => item?.getId() > 0), `${name} wears something`);
    }
  }
  await play(500);
  assert.deepEqual(errorsOf(all), []);
  const fighters = all.filter((name) => fought.get(name).has("a player")).length;
  assert.ok(fighters >= 15, `${fighters} of 25 fought a player`);

  // Those who come to where a player is: of every level, so that anyone has someone to fight.
  const levels = [];
  for (const row of every.filter(({ near, setup }) => near && setup)) {
    const [name] = await logIn({ ...row, location: { x: 3216, y: 3562 } }, 1);
    const worn = new Set(playerOf(name).getEquipment().getItems().map((item) => item?.getDefinition?.().getName()));
    for (const item of row.setup.equipment) assert.ok(worn.has(item), `${name} wears its ${item}`);
    levels.push(playerOf(name).getSkillManager().getCombatLevel());
  }
  assert.deepEqual(levels, [6, 15, 27, 45]);
});
