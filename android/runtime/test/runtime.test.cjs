"use strict";

// node --test android/runtime/test/*.test.cjs   (no build and no game cache needed)

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const zlib = require("node:zlib");
const { test } = require("node:test");
const { ensureCache } = require("../lib/cache.cjs");
const { parseEvent, PREFIX } = require("../lib/protocol.cjs");
const { prepareWorld, writeCacheManifest, keepWorldSettings, worldSettings, rotateLogs, LOG_LIMIT_BYTES } = require("../lib/prepare.cjs");
const { copyWorld } = require("../lib/copy.cjs");
const { runTrial, verdictOf } = require("../lib/trial.cjs");
const { placeOf, doing, inWords } = require("../lib/whereabouts.cjs");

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
  const { pluginConfig: _, ...settings } = JSON.parse(fs.readFileSync(second.engineSettingsFile, "utf8"));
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
  const made = (saved, config) => { const { pluginConfig: _, ...settings } = worldSettings(saved, config); return settings; };
  assert.deepEqual(made({ plugins: { TutorialIsland: false, A: true } }, { tutorial: true }), { plugins: { A: true } });
  assert.deepEqual(made(null, { tutorial: false }), { plugins: { TutorialIsland: false } });
  assert.deepEqual(made({ experienceMultiplier: 3 }, { xpRate: null }), { experienceMultiplier: 3 });
});

test("a name can be changed at any time and is not asked for twice, unless the world panel says otherwise", () => {
  const names = { "DisplayName:cooldownDays": 0, "DisplayName:holdDays": 0, "DisplayName:newAccountScreen": false };
  assert.deepEqual(worldSettings(null, {}).pluginConfig, names);
  assert.deepEqual(worldSettings({ pluginConfig: { "DisplayName:cooldownDays": 28, other: 1 } }, {}).pluginConfig, { ...names, "DisplayName:cooldownDays": 28, other: 1 });
  const commands = path.join(__dirname, "../../../server/plugins/commands");
  const plugin = ["DisplayName.plugin.js", "TutorialScreen.DisplayName.js"].map((file) => fs.readFileSync(path.join(commands, file), "utf8")).join();
  for (const name of Object.keys(names)) assert.ok(plugin.includes(`"${name}"`), `the server still knows ${name}`);
});

test("the copy of a running world has all that is in its database, and stands on its own", (t) => {
  const { DatabaseSync } = require("node:sqlite");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-it's a copy-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const world = prepareWorld({ engineDir: engine(root, "engine"), dataDir: path.join(root, "world") });
  const database = new DatabaseSync(path.join(world.savesDir, "players.sqlite"));
  t.after(() => database.close());
  // As the server has it: with a journal beside the database, which nobody has yet written into it.
  database.exec("PRAGMA journal_mode = WAL; CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL); INSERT INTO player_saves VALUES ('hero', '{}')");
  assert.ok(fs.statSync(path.join(world.savesDir, "players.sqlite-wal")).size > 0);
  fs.mkdirSync(path.join(world.savesDir, "recovery"));
  for (const [name, text] of [["display-names.json", "{}"], ["recovery/hero.json", "1"], ["clans.json.tmp", "half"], ["players.sqlite.pid", "1"]]) fs.writeFileSync(path.join(world.savesDir, name), text);
  const files = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name))).sort();
  for (const round of ["the first", "the next, over it"]) {
    const copy = copyWorld(world);
    assert.deepEqual(files(copy), ["config/world.local.json", "saves/Bans.txt", "saves/display-names.json", "saves/players.sqlite", "saves/recovery/hero.json"], round);
    const copied = new DatabaseSync(path.join(copy, "saves", "players.sqlite"), { readOnly: true });
    assert.deepEqual(copied.prepare("SELECT username FROM player_saves").all().map((row) => row.username), ["hero"]);
    copied.close();
  }
  database.exec("INSERT INTO player_saves VALUES ('villain', '{}')"); // the world goes on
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

/** A world that has 25 bots of a kind of their own before the trial's. */
function fakeHost({ slowPerBot = 1 } = {}) {
  let target = { mine: 25 };
  let bots = 25;
  const set = [];
  return {
    set,
    population: () => ({ target, bots }),
    mixOf: (count) => ({ any: count }),
    setPopulation: async (counts) => { set.push(counts); target = counts; bots = counts.any ?? counts.mine; },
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
  assert.deepEqual(host.set, [{ any: 0 }, { any: 25 }, { any: 100 }, { mine: 25 }], "the population the world had comes back");
  assert.equal(events.at(-1).state, "done");
  assert.equal(events.filter((event) => event.state === "row").length, 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(saveTo, fs.readdirSync(saveTo)[0]), "utf8")).rows.length, 3);
});

test("a step is not measured before the last bot of the one before has left", async () => {
  const host = fakeHost({ slowPerBot: 1 });
  const settled = host.population;
  let held = 3; // hit in a fight a moment ago, so the world keeps them for a while
  host.population = () => ({ ...settled(), bots: settled().bots + (settled().bots === 0 && held > 0 ? held-- : 0) });
  const events = [];
  const { outcome } = await runTrial({ steps: [0], settleSeconds: 0.01, measureSeconds: 0.02, host, emit: (event) => events.push(event) });
  assert.equal(outcome, "done");
  assert.equal(held, 0);
  assert.equal(events.find((event) => event.phase === "settling").bots, 0);
});

test("of many bots that die and come back, a few may be on their way", async () => {
  const host = fakeHost();
  const { population } = host;
  host.population = () => ({ ...population(), bots: Math.round(population().bots * 0.96) });
  const from = Date.now();
  const { rows } = await runTrial({ steps: [100], settleSeconds: 0.01, measureSeconds: 0.02, host, emit() {} });
  assert.equal(rows.length, 1);
  assert.ok(Date.now() - from < 5_000, "it does not wait for the very last");
});

test("a cancelled trial stops at once and still puts the population back", async () => {
  const events = [];
  const host = fakeHost();
  const abort = new AbortController();
  const running = runTrial({ steps: [50, 100], settleSeconds: 60, measureSeconds: 60, host, emit: (event) => events.push(event), signal: abort.signal });
  setTimeout(() => abort.abort(), 20);
  assert.equal((await running).outcome, "cancelled");
  assert.equal(events.at(-1).state, "cancelled");
  assert.deepEqual(host.set, [{ any: 50 }, { mine: 25 }]);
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

/** A zip as a server that makes it on the fly writes it: sizes and checksums follow each file. */
function streamedZip(files) {
  const parts = [];
  const directory = [];
  let at = 0;
  const push = (buffer) => { parts.push(buffer); at += buffer.length; };
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const packed = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);
    const start = at;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    push(local); push(Buffer.from(name)); push(packed);
    const after = Buffer.alloc(16);
    after.writeUInt32LE(0x08074b50, 0); after.writeUInt32LE(crc, 4); after.writeUInt32LE(packed.length, 8); after.writeUInt32LE(data.length, 12);
    push(after);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 8); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(start, 42);
    directory.push(entry, Buffer.from(name));
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

async function archive(t, zip, entries) {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    const body = { "/caches.json": JSON.stringify(entries), "/caches/runescape/7/disk.zip": zip, "/caches/runescape/7/keys.json": "[]" }[request.url];
    response.writeHead(body ? 200 : 404).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { base: `http://127.0.0.1:${server.address().port}`, asked };
}

const cacheEntry = (id, timestamp, extra = {}) => ({ id, scope: "runescape", game: "oldschool", environment: "live", language: "en", builds: [{ major: 243 }], timestamp, size: 4000, ...extra });

test("the game data is downloaded once, checked, and reported as it goes", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const big = Buffer.alloc(300_000, "map square ");
  const zip = streamedZip({ "cache/main_file_cache.dat2": big, "cache/main_file_cache.idx255": "index", "cache/main_file_cache.idx7": "", "../escape": "no" });
  const { base, asked } = await archive(t, zip, [cacheEntry(9, "2026-12-16T10:00:00Z"), cacheEntry(7, "2026-12-09T10:00:00Z"), cacheEntry(3, "2026-12-09T10:00:00Z", { game: "runescape" })]);
  const world = { cachesDir: path.join(root, "caches"), target: TARGET };
  for (const folder of ["osrs-242_2026-11-20", "something-else"]) fs.mkdirSync(path.join(world.cachesDir, folder), { recursive: true });
  const reports = [];
  assert.equal(await ensureCache(world, { base, report: (event) => reports.push(event) }), true);
  const directory = path.join(world.cachesDir, TARGET);
  assert.deepEqual(fs.readFileSync(path.join(directory, "main_file_cache.dat2")), big);
  assert.equal(fs.readFileSync(path.join(directory, "main_file_cache.idx7"), "utf8"), "");
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "info.json"), "utf8")).id, 7, "the target's own date, not the newest");
  assert.deepEqual(fs.readdirSync(directory).sort(), ["info.json", "keys.json", "main_file_cache.dat2", "main_file_cache.idx255", "main_file_cache.idx7"]);
  assert.deepEqual(fs.readdirSync(root), ["caches"], "nothing is written outside the world");
  assert.deepEqual(fs.readdirSync(world.cachesDir).sort(), [TARGET, "something-else"], "older game data goes once the new is there");
  assert.deepEqual([...new Set(reports.map((event) => event.phase))], ["downloading", "unpacking"]);
  assert.deepEqual(reports.at(-1), { phase: "unpacking", done: 300_005, total: 300_005 });
  const requests = asked.length;
  assert.equal(await ensureCache(world, { base }), false, "it is there now");
  assert.equal(asked.length, requests);
});

test("a cut-short, damaged or missing download fails with a reason and leaves nothing behind", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-cache-bad-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const zip = streamedZip({ "cache/main_file_cache.dat2": Buffer.alloc(50_000, "abc"), "cache/main_file_cache.idx255": "index" });
  const damaged = Buffer.from(zip);
  damaged[zip.lastIndexOf("cache/main_file_cache.dat2") - 46 + 16] ^= 0xff; // its checksum in the file list
  for (const [body, message] of [[zip.subarray(0, 120), /cut short/], [damaged, /is damaged/]]) {
    const world = { cachesDir: path.join(root, "caches"), target: TARGET };
    const { base } = await archive(t, body, [cacheEntry(7, "2026-12-09T10:00:00Z")]);
    await assert.rejects(ensureCache(world, { base }), message);
    assert.deepEqual(fs.readdirSync(world.cachesDir), []);
  }
  const { base } = await archive(t, zip, [cacheEntry(7, "2026-12-09T10:00:00Z", { builds: [{ major: 240 }] })]);
  await assert.rejects(ensureCache({ cachesDir: path.join(root, "caches"), target: TARGET }, { base }), /no game data for revision 243/);
  await assert.rejects(ensureCache({ cachesDir: path.join(root, "caches"), target: TARGET }, { base: "http://127.0.0.1:1" }), /could not be downloaded/);
});

test("a bot is in or near a town, or on a level of the Wilderness", () => {
  assert.equal(placeOf({ x: 3164, y: 3490 }), "Grand Exchange");
  assert.equal(placeOf({ x: 3029, y: 3267 }), "Near Port Sarim");
  assert.equal(placeOf({ x: 1200, y: 3000 }), "Far from town");
  assert.equal(placeOf({ x: 3111, y: 9838 }), "Edgeville Dungeon");
  assert.equal(placeOf({ x: 3090, y: 3519 }), "Edgeville", "south of the ditch");
  assert.equal(placeOf({ x: 3090, y: 3524 }), "Wilderness, level 1");
  assert.equal(placeOf({ x: 3336, y: 3692 }), "Wilderness, level 22");
  assert.equal(placeOf({ x: 3135, y: 3632 }), "Ferox Enclave", "a refuge in the Wilderness");
});

test("a bot at a boss is at that boss's place, on the map or on a copy of it", () => {
  for (const [name, x, y] of [
    ["God Wars Dungeon", 2867, 5358], ["Corporeal Beast's lair", 2998, 4252], ["Zalcano's prison", 3029, 6039], ["Wintertodt", 1640, 4018], ["Wintertodt Camp", 1641, 3944],
    ["Barrows", 3577, 3282], ["Barrows", 3534, 9704], ["Varrock Sewers", 3298, 9867], ["Falador Mole Lair", 1752, 5137], ["Prifddinas", 3295, 6059],
  ]) assert.equal(placeOf({ x, y }), name, `${x}, ${y}`);
  assert.equal(placeOf({ x: 8464, y: 1633 }, "tempoross"), "Tempoross Cove");
  assert.equal(placeOf({ x: 8464, y: 1633 }, "roam"), "Somewhere apart");
  const sailor = { username: "Sailor 1", script: "tempoross", foe: null, error: null };
  assert.deepEqual(inWords({ ...sailor, at: { x: 8464, y: 1633, z: 0 } }).begins, [3148, 2840], "a visitor goes to where the boat leaves");
  assert.equal(inWords({ ...sailor, at: { x: 3134, y: 2840, z: 0 } }).begins, undefined);
});

test("what a bot does is said as people say it", () => {
  const bot = { username: "Hunter 1000", script: "hunt_monsters", foe: null, error: null };
  assert.equal(doing(bot), "Looking for prey");
  assert.equal(doing({ ...bot, foe: { name: "Al Kharid warrior", player: false } }), "Fighting an Al Kharid warrior");
  assert.equal(doing({ ...bot, foe: { name: "Pker 12", player: true } }), "Fighting Pker 12");
  assert.equal(doing({ ...bot, username: "Miner 1", script: "gather" }), "Mining");
  assert.equal(doing({ ...bot, script: "roam" }), "Walking about");
  assert.equal(doing({ ...bot, error: "No path" }), "No path");
  for (const [foe, said] of [
    ["General Graardor", "General Graardor"], ["Sergeant Steelwill", "Sergeant Steelwill"], ["Zalcano", "Zalcano"], ["Scurrius", "Scurrius"], ["Dharok the Wretched", "Dharok the Wretched"],
    ["Corporeal Beast", "the Corporeal Beast"], ["Giant Mole", "the Giant Mole"], ["Golem", "a Golem"], ["Giant rat", "a Giant rat"],
  ]) assert.equal(doing({ ...bot, foe: { name: foe, player: false } }), `Fighting ${said}`);
});

test("each of the boss teams says what it is after", () => {
  const { rows } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../server/plugins/bots/plans/offline-bosses.json"), "utf8"));
  const after = rows.map(({ prefix, script }) => doing({ username: `${prefix} 1234`, script, foe: null, error: null }));
  assert.equal(new Set(after).size, rows.length, after.join(", "));
  assert.ok(!after.includes("Walking about"));
});
