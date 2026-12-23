"use strict";

// Fetches the OSRS game cache the world runs on, once, from OpenRS2 (the archive the server itself uses).
// The server can do this too, but it holds the whole 215 MB archive in memory and says nothing meanwhile;
// here it goes to disk as it arrives, with progress for the app, and is unpacked file by file.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const OPENRS2 = "https://archive.openrs2.org";
const STALLED_MS = 60_000;
const PROGRESS_EVERY_MS = 250;
const HEADERS = { "User-Agent": "tsps-android (+https://github.com/Russianranger/tsps)" };
const mb = (bytes) => Math.round(bytes / 1048576);

/** Enough of a cache to start with; the server checks it properly. */
function hasCache(directory) {
  return ["main_file_cache.dat2", "main_file_cache.idx255", "info.json", "keys.json"].every((file) => fs.existsSync(path.join(directory, file)));
}

/** The archive entry for `target` (osrs-{revision}_{date}), chosen as the server chooses it. */
function pickEntry(entries, target) {
  const [, revision, date] = /^osrs-(\d+)_(\d{4}-\d{2}-\d{2})$/.exec(target) ?? [];
  if (!revision) throw new Error(`Invalid cache target "${target}"`);
  const candidates = entries
    .filter((entry) => entry.scope === "runescape" && entry.game === "oldschool" && entry.language === "en" && entry.builds[0]?.major === Number(revision))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const entry = candidates.find((candidate) => candidate.timestamp?.startsWith(date)) ?? candidates[0];
  if (!entry) throw new Error(`OpenRS2 has no game data for revision ${revision}`);
  return entry;
}

function reason(error) {
  const code = error.cause?.code ?? error.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "there is no internet connection";
  if (code === "ENOSPC") return "the storage is full";
  if (error.name === "TimeoutError") return "the connection stalled";
  return error.cause?.message ?? error.message;
}

/** fetch that gives up when nothing arrives for a minute, however long the whole download takes. */
async function get(url) {
  const stalled = new AbortController();
  const giveUp = () => stalled.abort(Object.assign(new Error("stalled"), { name: "TimeoutError" }));
  let timer = setTimeout(giveUp, STALLED_MS);
  const alive = () => { clearTimeout(timer); timer = setTimeout(giveUp, STALLED_MS); };
  const response = await fetch(url, { headers: HEADERS, signal: stalled.signal });
  if (!response.ok) { clearTimeout(timer); throw new Error(`OpenRS2 answered HTTP ${response.status}`); }
  const body = Readable.fromWeb(response.body).on("data", alive).on("close", () => clearTimeout(timer)).pause();
  return body;
}

async function getJson(url) {
  const parts = [];
  for await (const part of await get(url)) parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

/** The files of a zip archive on disk, from its central directory. */
function listZip(file) {
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd);
    const tail = Buffer.alloc(Math.min(size, 65_557));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) throw new Error("The download was cut short");
    const directory = Buffer.alloc(tail.readUInt32LE(end + 12));
    fs.readSync(fd, directory, 0, directory.length, tail.readUInt32LE(end + 16));
    const entries = [];
    for (let at = 0; at < directory.length && directory.readUInt32LE(at) === 0x02014b50;) {
      const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => directory.readUInt16LE(at + offset));
      const header = Buffer.alloc(30);
      const headerAt = directory.readUInt32LE(at + 42);
      fs.readSync(fd, header, 0, 30, headerAt);
      entries.push({
        name: directory.toString("utf8", at + 46, at + 46 + nameLength),
        method: directory.readUInt16LE(at + 10), crc: directory.readUInt32LE(at + 16),
        packed: directory.readUInt32LE(at + 20), size: directory.readUInt32LE(at + 24),
        start: headerAt + 30 + header.readUInt16LE(26) + header.readUInt16LE(28),
      });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

async function unpackEntry(archive, entry, target, onBytes) {
  let crc = 0;
  const check = new Transform({
    transform(chunk, _encoding, done) { crc = zlib.crc32(chunk, crc); onBytes(chunk.length); done(null, chunk); },
  });
  const source = entry.packed ? fs.createReadStream(archive, { start: entry.start, end: entry.start + entry.packed - 1 }) : Readable.from([]);
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`${entry.name} is packed in an unknown way`);
  await pipeline([source, ...(entry.method === 8 ? [zlib.createInflateRaw()] : []), check, fs.createWriteStream(target)]);
  if (crc >>> 0 !== entry.crc) throw new Error("The download is damaged");
}

/** Game data of earlier versions, some 300 MB each. Everything in it can be downloaded again. */
function removeOldCaches({ cachesDir, target }) {
  for (const name of fs.readdirSync(cachesDir)) {
    if (/^osrs-\d+_\d{4}-\d{2}-\d{2}$/.test(name) && name !== target) fs.rmSync(path.join(cachesDir, name), { recursive: true, force: true });
  }
}

/**
 * Puts the cache `world.target` into the world's caches folder unless it is there, and then drops older ones. `report`
 * gets { phase: "downloading" | "unpacking", done, total } in bytes, a few times a second.
 */
async function ensureCache(world, { report = () => {}, base = OPENRS2 } = {}) {
  const directory = path.join(world.cachesDir, world.target);
  if (hasCache(directory)) return false;
  const work = path.join(world.cachesDir, ".download");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(path.join(work, "cache"), { recursive: true });
  let last = 0;
  const say = (phase, done, total) => {
    const now = Date.now();
    if (done < total && now - last < PROGRESS_EVERY_MS) return;
    last = now;
    report({ phase, done: Math.min(done, total), total });
  };
  try {
    report({ phase: "downloading", done: 0, total: 0 });
    const entry = pickEntry(await getJson(`${base}/caches.json`), world.target);
    const free = fs.statfsSync(work);
    const needed = entry.size * 2.3;
    if (free.bavail * free.bsize < needed) throw new Error(`it needs ${mb(needed)} MB of free storage and ${mb(free.bavail * free.bsize)} MB is left`);

    const archive = path.join(work, "disk.zip");
    let done = 0;
    const body = await get(`${base}/caches/${entry.scope}/${entry.id}/disk.zip`);
    body.on("data", (chunk) => { done += chunk.length; say("downloading", done, Math.max(entry.size, done + 1)); });
    await pipeline(body, fs.createWriteStream(archive));

    const files = listZip(archive).filter((file) => /^cache\/[\w.]+$/.test(file.name));
    const total = files.reduce((sum, file) => sum + file.size, 0);
    let unpacked = 0;
    for (const file of files) {
      await unpackEntry(archive, file, path.join(work, file.name), (bytes) => { unpacked += bytes; say("unpacking", unpacked, total); });
    }
    const keys = {};
    // The archive has no map keys for current caches; without them the server uses none.
    for (const key of await getJson(`${base}/caches/${entry.scope}/${entry.id}/keys.json`).catch(() => [])) keys[String(key.group)] = key.key;
    fs.writeFileSync(path.join(work, "cache", "keys.json"), JSON.stringify(keys));
    fs.writeFileSync(path.join(work, "cache", "info.json"), JSON.stringify(entry));
    if (!hasCache(path.join(work, "cache"))) throw new Error("the archive is missing its main files");
    fs.rmSync(directory, { recursive: true, force: true });
    fs.renameSync(path.join(work, "cache"), directory);
    removeOldCaches(world);
    return true;
  } catch (error) {
    throw new Error(`The game data could not be downloaded: ${reason(error)}`, { cause: error });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { ensureCache, hasCache, listZip, pickEntry };
