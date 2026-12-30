"use strict";

// The app's eyes and hands inside the game server: tick times, memory and who is online, how many
// bots of each kind the world has, and the names and saves of its characters. It is added to the server's plugins only in the Android payload
// (android/scripts/build-payload.mjs); host.cjs finds it through the global below.
//
// It decides nothing about bots: each kind is a shipped plan (plugins/bots/plans), and it asks
// `bots:control` to run or stop copies of them, as ::bots and the world panel do.

const HOST = Symbol.for("tsps.android.host");
const PLANS = Object.freeze({ townsfolk: "offline-towns", hunters: "offline-hunters", pkers: "offline-pkers", bosses: "offline-bosses" });
const KINDS = Object.keys(PLANS);
/** Kinds the world can have any number of. The boss teams are the others: there is one of each boss to go to. */
const MANY = Object.freeze(["townsfolk", "hunters", "pkers"]);
const KEPT_TICKS = 2_000; // 20 minutes of ticks
const TICK_MS = 600;

let api = null;
/** How many bots of a kind one copy of its plan logs in, and how many the app asked for. */
const perCopy = Object.fromEntries(KINDS.map((kind) => [kind, 25]));
const target = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
let busy = Promise.resolve();
const ticks = [];
let cpu = { at: performance.now(), usage: process.cpuUsage() };

/** Every tick's length and how late it started, as the engine reports them to ServerPerf. */
function watchTicks(ServerPerf) {
  const { beginTick, endTick } = ServerPerf;
  let drift = 0;
  ServerPerf.beginTick = function beginWatchedTick(number, driftMs, ...rest) {
    drift = driftMs;
    return beginTick.call(this, number, driftMs, ...rest);
  };
  ServerPerf.endTick = function endWatchedTick(durationMs, ...rest) {
    ticks.push({ at: Date.now(), ms: durationMs, drift });
    if (ticks.length > KEPT_TICKS) ticks.splice(0, ticks.length - KEPT_TICKS);
    return endTick.call(this, durationMs, ...rest);
  };
}

const round = (value, digits = 1) => Number(value.toFixed(digits));

/** count, average, median, 95th percentile and longest of the ticks since `since`; `late` is the share past 600 ms. */
function tickSummary(since) {
  const seen = ticks.filter((tick) => tick.at >= since);
  if (!seen.length) return { count: 0, avg: 0, p50: 0, p95: 0, max: 0, maxDrift: 0, late: 0 };
  const lengths = seen.map((tick) => tick.ms).sort((a, b) => a - b);
  const at = (share) => lengths[Math.min(lengths.length - 1, Math.ceil(share * lengths.length) - 1)];
  return {
    count: seen.length,
    avg: round(lengths.reduce((sum, ms) => sum + ms, 0) / lengths.length),
    p50: at(0.5), p95: at(0.95), max: lengths.at(-1),
    maxDrift: Math.max(...seen.map((tick) => tick.drift)),
    late: round(lengths.filter((ms) => ms > TICK_MS).length / lengths.length, 3),
  };
}

function counts() {
  const { World } = api.core;
  let players = 0;
  let bots = 0;
  World.getPlayers().forEach((player) => {
    if (!player) return;
    if (player.isPlayerBot?.()) bots++;
    else players++;
  });
  return { players, bots, npcs: World.getNpcs().sizeReturn() };
}

/** The processor time used since the last call, as a share of one core. */
function cpuShare() {
  const now = performance.now();
  const used = process.cpuUsage(cpu.usage);
  const share = (used.user + used.system) / 1000 / Math.max(1, now - cpu.at);
  cpu = { at: now, usage: process.cpuUsage() };
  return round(share, 2);
}

function stats(since) {
  const { rss, heapUsed, heapTotal, external } = process.memoryUsage();
  return { ...counts(), tick: tickSummary(since), cpu: cpuShare(), memory: { rss, heapUsed, heapTotal, external }, uptimeMs: Math.round(process.uptime() * 1000) };
}

function control(action, args = {}) {
  const event = { action, ...args };
  api.emitCustomEvent("bots:control", event);
  if (event.error) throw new Error(event.error);
  return event.result;
}

/** Who or what a bot is fighting: `{ name, player }`, or null. */
function foeOf(username) {
  const foe = api.core.World.getPlayerByName(username)?.getCombat().getTarget();
  if (!foe) return null;
  return foe.isPlayer() ? { name: foe.getAsPlayer().getUsername(), player: true } : { name: foe.getAsNpc().getCurrentDefinition().getName(), player: false };
}

/** Every bot with what it is doing and its last error, if its script has one. */
function bots() {
  return control("list").map(({ username, at, script, status, state, lastError }) => ({
    username, at, script: script?.id ?? null, foe: foeOf(username), state, status: typeof status === "string" ? status : status?.text ?? status?.message ?? null,
    error: lastError ? String(lastError.message ?? lastError) : null,
  }));
}

const population = () => ({ target: { ...target }, bots: counts().bots });

/** `count` bots as a mix of the kinds there can be many of: a copy of each in turn, the townsfolk first. */
function mixOf(count) {
  const mix = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (let left = count, turn = 0; left > 0; turn++) {
    const kind = MANY[turn % MANY.length];
    mix[kind] += perCopy[kind];
    left -= perCopy[kind];
  }
  return mix;
}

/** Runs or stops copies of a plan until there are `wanted`. Returns what went wrong for some of its bots. */
async function setCopies(id, wanted) {
  const running = () => (control("plans").find((plan) => plan.id === id)?.instances ?? []).map((copy) => copy.name);
  const problems = [];
  let copies = running();
  while (copies.length > wanted) {
    control("plan-stop", { id: copies.pop() });
    copies = running();
  }
  while (copies.length < wanted) {
    const run = control("plan-deploy", { id, source: "app" });
    problems.push(...(run?.problems ?? []));
    const next = running();
    if (next.length <= copies.length) throw new Error(problems[0] ?? `The bots of ${id} could not log in`);
    copies = next;
    await new Promise((resolve) => setTimeout(resolve, TICK_MS)); // a copy logs in per tick, not all at once
  }
  return problems;
}

/** Sees to it that the world has about this many bots of each kind named: `{ townsfolk, hunters, pkers, bosses }`. One change at a time. */
async function setPopulation(counts) {
  const wanted = Object.entries(counts).map(([kind, count]) => {
    const copies = Math.max(0, Math.round(Number(count) / perCopy[kind]));
    if (!Number.isFinite(copies)) throw new Error(`Not a number of bots of a kind there is: ${kind} ${count}`);
    return [kind, copies];
  });
  for (const [kind, copies] of wanted) target[kind] = copies * perCopy[kind];
  busy = busy.catch(() => {}).then(async () => {
    const problems = [];
    for (const [kind, copies] of wanted) problems.push(...await setCopies(PLANS[kind], copies));
    return { ...population(), problems };
  });
  return busy;
}

/**
 * Gives a character another name to go by, from the next tick on when he is in the world. What he was made as stays what the
 * server knows him by (docs/display-names.md), so he keeps all he has. Unlike ::displayname this asks for no wait and no PIN:
 * it comes from the owner of the world.
 */
function rename(login, name) {
  const { DisplayNames, World } = api.core;
  const now = Date.now();
  const refusal = DisplayNames.refusal(login, name, now);
  if (refusal) throw new Error(refusal);
  const player = World.getPlayerByName(login);
  const previous = player?.getDisplayName() ?? DisplayNames.nameOf(login);
  DisplayNames.set(login, name, now, 0);
  if (player) {
    player.setDisplayName(name);
    player.sendMessage(`Your display name is now ${name}.`);
    api.emitCustomEvent("display-names:changed", { player, previous, name });
  }
  return { login, name };
}

/** Writes everybody's progress to disk, as a stop does. */
async function save() {
  const { World, GameConstants, Accounts } = api.core;
  const { failed } = World.savePlayers("backup");
  if (failed) throw new Error("A character could not be saved");
  Accounts.flush();
  await GameConstants.PLAYER_PERSISTENCE.flush();
}

function start() {
  const plans = control("plans");
  for (const kind of KINDS) {
    const plan = plans.find((entry) => entry.id === PLANS[kind]);
    // Bots that turn up near a player in the Wilderness come on top.
    if (plan) perCopy[kind] = plan.rows.reduce((sum, row) => sum + (row.near ? 0 : Number(row.count) || 0), 0) || perCopy[kind];
    else console.warn(`[android-host] the plan ${PLANS[kind]} is missing, so the world has no ${kind}`);
  }
}

function install(pluginApi) {
  api = pluginApi;
  watchTicks(api.core.ServerPerf);
  globalThis[HOST] = { stats, bots, population, mixOf, setPopulation, rename, save };
}

module.exports = {
  name: "AndroidHost",
  description: "Reports tick time, memory and bots to the Android app, sets how many bots of each kind the offline world has, and renames and saves its characters.",
  register(pluginApi) {
    install(pluginApi);
    pluginApi.onServerStartup(start);
  },
  tickSummary,
  ticks,
};
