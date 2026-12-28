"use strict";

// The bot trial: the world runs with 0, 25, 75 and 150 bots in turn, of every kind there is, and each
// step's tick time and memory are measured once it has settled. It answers one question: how many bots
// does this device carry? The same code runs on the phone and in CI, so the numbers compare.

const fs = require("node:fs");
const path = require("node:path");

const TICK_MS = 600;
const DEFAULT_STEPS = [0, 25, 75, 150];
/** How long a step waits for bots to come and go: one that was just in a fight stays up to a minute, as a player's does. */
const ARRIVE_LIMIT_MS = 90_000;

/** Whether the world has the bots of a step. Fighters die and come back, so a few of many may be on their way. */
const arrived = (bots, target) => Math.abs(bots - target) <= target / 20;

/** How a step went, from its slowest ticks: a tick has 600 ms, and the client needs the processor too. */
function verdictOf({ p95, max, late }) {
  if (p95 <= 200 && max <= TICK_MS) return "comfortable";
  if (p95 <= 400 && late <= 0.01) return "playable";
  return "struggling";
}

/** Waits, or rejects at once when the trial is cancelled. */
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("cancelled"));
    const onAbort = () => { clearTimeout(timer); reject(new Error("cancelled")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * `host` is the server plugin: setPopulation(counts), mixOf(count), stats(sinceMs) and bots(). Emits `trial` events:
 * step (settling, measuring with progress), row (a finished step) and done, cancelled or failed.
 */
async function runTrial({ steps = DEFAULT_STEPS, settleSeconds = 20, measureSeconds = 60, host, emit, signal, saveTo, now = Date.now }) {
  const wanted = steps.map(Number);
  if (!wanted.length || wanted.some((step) => !Number.isInteger(step) || step < 0 || step > 500)) throw new Error("Trial steps are whole numbers from 0 to 500");
  const before = host.population();
  const rows = [];
  const say = (state, extra = {}) => emit({ type: "trial", state, steps: wanted, ...extra });
  let outcome = "done";
  let message;
  try {
    for (const [index, target] of wanted.entries()) {
      say("step", { index, target, phase: "arriving", progress: 0 });
      await host.setPopulation(host.mixOf(target));
      const deadline = now() + ARRIVE_LIMIT_MS;
      while (!arrived(host.population().bots, target) && now() < deadline) await pause(500, signal);
      say("step", { index, target, phase: "settling", progress: 0, bots: host.population().bots });
      await pause(settleSeconds * 1000, signal);

      const from = now();
      const cpu = process.cpuUsage();
      const lengthMs = measureSeconds * 1000;
      let peakRss = 0;
      while (now() - from < lengthMs) {
        await pause(Math.min(1000, Math.max(1, lengthMs - (now() - from))), signal);
        peakRss = Math.max(peakRss, process.memoryUsage.rss());
        say("step", { index, target, phase: "measuring", progress: Math.min(1, (now() - from) / lengthMs), bots: host.population().bots });
      }
      const used = process.cpuUsage(cpu); // in µs; what stats() says goes for the time since it was last asked, by anyone
      const stats = host.stats(from);
      const failing = host.bots().filter((bot) => bot.error);
      const row = {
        target, bots: stats.bots, players: stats.players, seconds: measureSeconds, tick: stats.tick, cpu: Number(((used.user + used.system) / 1000 / (now() - from)).toFixed(2)),
        memory: { ...stats.memory, peakRss }, failing: failing.length, errors: [...new Set(failing.map((bot) => bot.error))].slice(0, 5),
        verdict: verdictOf(stats.tick),
      };
      rows.push(row);
      say("row", { index, row });
    }
  } catch (error) {
    outcome = signal?.aborted ? "cancelled" : "failed";
    message = error.message;
  }
  await host.setPopulation(before.target).catch(() => {});
  const result = { finishedAt: new Date(now()).toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`, tickBudgetMs: TICK_MS, settleSeconds, measureSeconds, rows };
  if (saveTo && rows.length) {
    fs.mkdirSync(saveTo, { recursive: true });
    fs.writeFileSync(path.join(saveTo, `${result.finishedAt.replace(/[:.]/g, "-")}.json`), `${JSON.stringify(result, null, 2)}\n`);
  }
  say(outcome, { result, ...(message && outcome === "failed" ? { message } : {}) });
  return { outcome, ...result };
}

module.exports = { runTrial, verdictOf, TICK_MS, DEFAULT_STEPS };
