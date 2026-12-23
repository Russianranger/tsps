"use strict";

// node --test android/runtime/test/*.test.cjs   (no build and no game cache needed)

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { parseEvent, PREFIX } = require("../lib/protocol.cjs");
const { prepareWorld, writeCacheManifest, keepWorldSettings, worldSettings, rotateLogs, LOG_LIMIT_BYTES } = require("../lib/prepare.cjs");
const { runTrial, verdictOf } = require("../lib/trial.cjs");

const TARGET = "osrs-243_2026-12-09";

function engine(root, name) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, "server", "data", "saves"), { recursive: true });
  fs.mkdirSync(path.join(dir, "server", "data", "definitions"), { recursive: true });
  fs.writeFileSync(path.join(dir, "server", "target.txt"), `${TARGET}\n`);
  fs.writeFileSync(path.join(dir, "server", "data", "saves", "Bans.txt"), "");
  return dir;
}

test("a world outlives its engine: saves, logs and panel settings carry over an app update", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-prepare-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const dataDir = path.join(root, "world");
  const first = prepareWorld({ engineDir: engine(root, "engine-1"), dataDir, worldName: "Gielinor", xpRate: 5, tutorial: true });
  assert.equal(fs.readFileSync(path.join(dataDir, "saves", "Bans.txt"), "utf8"), "", "the engine's seed files are copied");
  fs.writeFileSync(path.join(first.serverDir, "data", "saves", "players.sqlite"), "hero");
  assert.equal(fs.readFileSync(path.join(dataDir, "saves", "players.sqlite"), "utf8"), "hero", "the server's writes land in the world");
  // The world panel turns a plugin off, and the world stops cleanly.
  const edited = JSON.parse(fs.readFileSync(first.engineSettingsFile, "utf8"));
  fs.writeFileSync(first.engineSettingsFile, JSON.stringify({ ...edited, plugins: { PvpMode: true } }));
  keepWorldSettings(first);

  const second = prepareWorld({ engineDir: engine(root, "engine-2"), dataDir, worldName: "Gielinor", xpRate: 10, tutorial: false });
  assert.equal(fs.readFileSync(path.join(second.serverDir, "data", "saves", "players.sqlite"), "utf8"), "hero");
  const settings = JSON.parse(fs.readFileSync(second.engineSettingsFile, "utf8"));
  assert.deepEqual(settings, { name: "Gielinor", experienceMultiplier: 10, plugins: { PvpMode: true, TutorialIsland: false } });
  // Starting the same engine again keeps the links as they are.
  prepareWorld({ engineDir: path.join(root, "engine-2"), dataDir, worldName: "Gielinor" });
  assert.ok(fs.lstatSync(path.join(second.serverDir, "caches")).isSymbolicLink());
});

test("existing saves are never replaced by an engine's seed files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-seed-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const dataDir = path.join(root, "world");
  fs.mkdirSync(path.join(dataDir, "saves"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "saves", "Bans.txt"), "griefer\n");
  prepareWorld({ engineDir: engine(root, "engine"), dataDir, worldName: "x" });
  assert.equal(fs.readFileSync(path.join(dataDir, "saves", "Bans.txt"), "utf8"), "griefer\n");
});

test("the tutorial switch only touches its own plugin", () => {
  assert.deepEqual(worldSettings({ plugins: { TutorialIsland: false, A: true } }, { tutorial: true }), { plugins: { A: true } });
  assert.deepEqual(worldSettings(null, { tutorial: false }), { plugins: { TutorialIsland: false } });
  assert.deepEqual(worldSettings({ experienceMultiplier: 3 }, { xpRate: null }), { experienceMultiplier: 3 });
});

test("caches.json is only written for a cache that is on disk", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const world = prepareWorld({ engineDir: engine(root, "engine"), dataDir: path.join(root, "world") });
  assert.equal(writeCacheManifest(world), false);
  const cache = path.join(world.cachesDir, TARGET);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(cache, "main_file_cache.dat2"), "x");
  fs.writeFileSync(path.join(cache, "info.json"), JSON.stringify({ game: "oldschool", environment: "live", timestamp: "2026-12-09T12:15:05Z", size: 215336364 }));
  assert.equal(writeCacheManifest(world), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(world.cachesDir, "caches.json"), "utf8")), [
    { name: TARGET, game: "oldschool", environment: "live", revision: 243, timestamp: "2026-12-09T12:15:05Z", size: 215336364 },
  ]);
});

test("a log past the limit starts over with one old copy", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-logs-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.writeFileSync(path.join(root, "server.log"), Buffer.alloc(LOG_LIMIT_BYTES + 1));
  fs.writeFileSync(path.join(root, "small.log"), "x");
  rotateLogs(root);
  assert.deepEqual(fs.readdirSync(root).sort(), ["server.log.old", "small.log"]);
});

test("only marked lines are events", () => {
  assert.deepEqual(parseEvent(`${PREFIX}{"type":"ready"}`), { type: "ready" });
  assert.equal(parseEvent("[network] client websocket listening on 43594"), null);
  assert.equal(parseEvent(`${PREFIX}not json`), null);
});

function fakeHost({ slowPerBot = 1 } = {}) {
  let target = 25;
  let bots = 25;
  const set = [];
  return {
    set,
    population: () => ({ target, bots, step: 25 }),
    setPopulation: async (count) => { set.push(count); target = count; bots = count; },
    stats: () => ({ bots, players: 1, cpu: 0.1, tick: { count: 1, avg: 5 + bots * slowPerBot, p50: 5, p95: 5 + bots * slowPerBot, max: 10 + bots * slowPerBot, maxDrift: 0, late: 0 }, memory: { rss: 1, heapUsed: 1 } }),
    bots: () => [{ username: "Miner 1", error: bots ? "no rocks" : null }],
  };
}

test("a trial measures each step, puts the population back and saves its result", async (t) => {
  const saveTo = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-trial-"));
  t.after(() => fs.rmSync(saveTo, { recursive: true }));
  const events = [];
  const host = fakeHost({ slowPerBot: 5 });
  const result = await runTrial({ steps: [0, 25, 100], settleSeconds: 0.01, measureSeconds: 0.05, host, emit: (event) => events.push(event), saveTo });
  assert.equal(result.outcome, "done");
  assert.deepEqual(result.rows.map((row) => [row.target, row.verdict, row.failing]), [[0, "comfortable", 0], [25, "comfortable", 1], [100, "struggling", 1]]);
  assert.deepEqual(host.set, [0, 25, 100, 25], "the population the world had comes back");
  assert.equal(events.at(-1).state, "done");
  assert.equal(events.filter((event) => event.state === "row").length, 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(saveTo, fs.readdirSync(saveTo)[0]), "utf8")).rows.length, 3);
});

test("a cancelled trial stops at once and still puts the population back", async () => {
  const events = [];
  const host = fakeHost();
  const abort = new AbortController();
  const running = runTrial({ steps: [50, 100], settleSeconds: 60, measureSeconds: 60, host, emit: (event) => events.push(event), signal: abort.signal });
  setTimeout(() => abort.abort(), 20);
  assert.equal((await running).outcome, "cancelled");
  assert.equal(events.at(-1).state, "cancelled");
  assert.deepEqual(host.set, [50, 25]);
});

test("a trial refuses nonsense steps", async () => {
  await assert.rejects(runTrial({ steps: [-1], host: fakeHost(), emit() {} }), /whole numbers/);
});

test("verdicts follow the slowest ticks", () => {
  assert.equal(verdictOf({ p95: 80, max: 300, late: 0 }), "comfortable");
  assert.equal(verdictOf({ p95: 80, max: 900, late: 0.005 }), "playable");
  assert.equal(verdictOf({ p95: 390, max: 590, late: 0 }), "playable");
  assert.equal(verdictOf({ p95: 390, max: 900, late: 0.05 }), "struggling");
  assert.equal(verdictOf({ p95: 450, max: 500, late: 0 }), "struggling");
});
