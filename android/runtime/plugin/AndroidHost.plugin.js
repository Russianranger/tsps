"use strict";

// The app's eyes and hands inside the game server: tick times, memory and who is online, and how
// many townsfolk bots the world has. It is added to the server's plugins only in the Android payload
// (android/scripts/build-payload.mjs); host.cjs finds it through the global below.
//
// It decides nothing about bots: it asks `bots:control` to run or stop copies of the shipped plan
// `offline-towns` (plugins/bots/plans), as ::bots and the world panel do.

const HOST = Symbol.for("tsps.android.host");
const TOWN_PLAN = "offline-towns";
const KEPT_TICKS = 2_000; // 20 minutes of ticks
const TICK_MS = 600;

let api = null;
let townsPerCopy = 25;
let target = 0;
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
  return { ...counts(), target, tick: tickSummary(since), cpu: cpuShare(), memory: { rss, heapUsed, heapTotal, external }, uptimeMs: Math.round(process.uptime() * 1000) };
}

function control(action, args = {}) {
  const event = { action, ...args };
  api.emitCustomEvent("bots:control", event);
  if (event.error) throw new Error(event.error);
  return event.result;
}

const townCopies = () => (control("plans").find((plan) => plan.id === TOWN_PLAN)?.instances ?? []).map((copy) => copy.name);

/** Every bot with what it is doing and its last error, if its script has one. */
function bots() {
  return control("list").map(({ username, at, script, status, state, lastError }) => ({
    username, at, script: script?.id ?? null, state, status: typeof status === "string" ? status : status?.text ?? status?.message ?? null,
    error: lastError ? String(lastError.message ?? lastError) : null,
  }));
}

const population = () => ({ target, bots: counts().bots, step: townsPerCopy });

/** Runs or stops copies of the town plan until the world has about `count` townsfolk. One change at a time. */
function setPopulation(count) {
  const wanted = Math.max(0, Math.round(Number(count) / townsPerCopy));
  if (!Number.isFinite(wanted)) return Promise.reject(new Error("The population is a number of bots"));
  target = wanted * townsPerCopy;
  busy = busy.catch(() => {}).then(async () => {
    const problems = [];
    let copies = townCopies();
    while (copies.length > wanted) {
      control("plan-stop", { id: copies.pop() });
      copies = townCopies();
    }
    while (copies.length < wanted) {
      const run = control("plan-deploy", { id: TOWN_PLAN, source: "app" });
      problems.push(...(run?.problems ?? []));
      const next = townCopies();
      if (next.length <= copies.length) throw new Error(problems[0] ?? "The townsfolk could not log in");
      copies = next;
      await new Promise((resolve) => setTimeout(resolve, TICK_MS)); // a copy logs in per tick, not all at once
    }
    return { ...population(), problems };
  });
  return busy;
}

function start() {
  const plan = control("plans").find((entry) => entry.id === TOWN_PLAN);
  if (plan) townsPerCopy = plan.rows.reduce((sum, row) => sum + (Number(row.count) || 0), 0) || townsPerCopy;
  else console.warn(`[android-host] the plan ${TOWN_PLAN} is missing, so the world has no townsfolk`);
}

function install(pluginApi) {
  api = pluginApi;
  watchTicks(api.core.ServerPerf);
  globalThis[HOST] = { stats, bots, population, setPopulation };
}

module.exports = {
  name: "AndroidHost",
  description: "Reports tick time, memory and bots to the Android app, and sets how many townsfolk the offline world has.",
  register(pluginApi) {
    install(pluginApi);
    pluginApi.onServerStartup(start);
  },
  tickSummary,
  ticks,
};
