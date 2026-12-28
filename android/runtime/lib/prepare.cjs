"use strict";

// Lays a world out around an installed engine. The engine (code and shipped data) is replaced on
// every app update; the world (saves, game cache, logs, settings) must outlive it. The server finds
// everything relative to its own folder, so the world's folders are linked into the engine's:
//
//   <engine>/server/data/saves   -> <world>/saves
//   <engine>/server/caches       -> <world>/caches
//   <engine>/server/logs         -> <world>/logs
//   <engine>/server/data/definitions/world.local.json  <- <world>/config/world.local.json (copied)

const fs = require("node:fs");
const path = require("node:path");

const LOG_LIMIT_BYTES = 4 * 1024 * 1024;

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temporary, file);
}

/** `link` becomes a link to `target`. A real folder in the way is the engine's seed: what the world lacks is copied over first. */
function linkFolder(link, target) {
  fs.mkdirSync(target, { recursive: true });
  const found = fs.lstatSync(link, { throwIfNoEntry: false });
  if (found?.isSymbolicLink()) {
    if (fs.readlinkSync(link) === target) return;
    fs.unlinkSync(link);
  } else if (found) {
    fs.cpSync(link, target, { recursive: true, force: false, errorOnExist: false });
    fs.rmSync(link, { recursive: true });
  }
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, "dir");
}

/** A log that has grown past the limit starts over; one older copy is kept. */
function rotateLogs(folder) {
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".log")) continue;
    const file = path.join(folder, name);
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size > LOG_LIMIT_BYTES) fs.renameSync(file, `${file}.old`);
  }
}

/** The world's settings with the app's own on top. Whatever else the world panel saved there stays. */
function worldSettings(saved, config) {
  const settings = { ...(saved ?? {}) };
  if (config.worldName) settings.name = config.worldName;
  if (Number.isFinite(config.xpRate) && config.xpRate > 0) settings.experienceMultiplier = config.xpRate;
  if (config.tutorial === false) settings.plugins = { ...(settings.plugins ?? {}), TutorialIsland: false };
  else if (settings.plugins) {
    const { TutorialIsland: _shippedChoice, ...plugins } = settings.plugins;
    settings.plugins = plugins;
  }
  // Whoever has a world to himself may change his name whenever he likes. OSRS has him wait for 28 days, and keeps the old name from
  // others for 35. And the launcher has asked for a name already, so the game need not ask a new character again.
  settings.pluginConfig = { "DisplayName:cooldownDays": 0, "DisplayName:holdDays": 0, "DisplayName:newAccountScreen": false, ...(settings.pluginConfig ?? {}) };
  return settings;
}

function prepareWorld(config) {
  const serverDir = path.join(config.engineDir, "server");
  const world = {
    serverDir,
    savesDir: path.join(config.dataDir, "saves"),
    cachesDir: path.join(config.dataDir, "caches"),
    logsDir: path.join(config.dataDir, "logs"),
    copyDir: path.join(config.dataDir, "copy"),
    settingsFile: path.join(config.dataDir, "config", "world.local.json"),
    engineSettingsFile: path.join(serverDir, "data", "definitions", "world.local.json"),
    target: fs.readFileSync(path.join(serverDir, "target.txt"), "utf8").trim(),
  };
  fs.mkdirSync(path.dirname(world.settingsFile), { recursive: true });
  linkFolder(path.join(serverDir, "data", "saves"), world.savesDir);
  linkFolder(path.join(serverDir, "caches"), world.cachesDir);
  linkFolder(path.join(serverDir, "logs"), world.logsDir);
  rotateLogs(world.logsDir);
  // The engine's copy is newer when the world panel changed it and the world then ended without a clean stop.
  const settings = worldSettings(readJson(world.engineSettingsFile) ?? readJson(world.settingsFile), config);
  writeJson(world.settingsFile, settings);
  writeJson(world.engineSettingsFile, settings);
  return world;
}

/** The world panel edits the engine's copy: keep it with the world. */
function keepWorldSettings(world) {
  const settings = readJson(world.engineSettingsFile);
  if (settings) writeJson(world.settingsFile, settings);
}

/**
 * caches.json, which tells the client which cache the world runs. The server writes the same file, but only
 * once it has started; written here the client can load meanwhile. False when the cache is not on disk yet.
 */
function writeCacheManifest(world) {
  const info = readJson(path.join(world.cachesDir, world.target, "info.json"));
  if (!info || !fs.existsSync(path.join(world.cachesDir, world.target, "main_file_cache.dat2"))) return false;
  const [, revision, date] = /^osrs-(\d+)_(\d{4}-\d{2}-\d{2})$/.exec(world.target) ?? [];
  const manifest = JSON.stringify([{
    name: world.target, game: info.game ?? "oldschool", environment: info.environment ?? "live",
    revision: Number(revision), timestamp: info.timestamp ?? date, size: info.size ?? 0,
  }]);
  const file = path.join(world.cachesDir, "caches.json");
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== manifest) fs.writeFileSync(file, manifest);
  return true;
}

module.exports = { prepareWorld, writeCacheManifest, keepWorldSettings, worldSettings, linkFolder, rotateLogs, LOG_LIMIT_BYTES };
