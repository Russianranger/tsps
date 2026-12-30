#!/usr/bin/env node
/**
 * Boots the packaged world for real, runs the bot trial the app has, checks that hunters and PKers find their
 * fights and that the boss teams set out, and that the world saves, stops and starts again. Needs the network once,
 * for the game cache (kept in --data).
 *
 *   node android/scripts/world-test.mjs --engine android/build/payload --data <folder> [--steps 0,25,75,150]
 *        [--settle 15] [--measure 45] [--out results.json]
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { option, startWorld } from "./world.mjs";

const engine = path.resolve(option("engine", "android/build/payload"));
const data = path.resolve(option("data", "android/build/world"));
const steps = option("steps", "0,25,75,150").split(",").map(Number);
const settleSeconds = Number(option("settle", "15"));
const measureSeconds = Number(option("measure", "45"));
const heapMb = Number(option("heap", "1536"));
const out = option("out", null);
const mb = (bytes) => Math.round(bytes / 1048576);

const began = new Date().toISOString();
const lines = [];
const log = (line) => lines.push(line);
const tail = (count) => lines.slice(-count).join("\n");
const ALL = { townsfolk: 25, hunters: 25, pkers: 25, bosses: 25 };
/** The scripts of the boss teams, and those of their bosses that are not far from where they log in. */
const TEAMS = ["boss_fighter", "wintertodt", "tempoross", "barrows"];
const NEAR = ["Wintertodt", "Tempoross Cove"];

async function firstRun() {
    const world = startWorld({ engine, data, heapMb, log, config: { owner: "Tester" } });
    try {
        const ready = await world.waitFor((event) => event.type === "ready", 10 * 60_000);
        console.log(`Ready after ${(ready.bootMs / 1000).toFixed(1)} s`);
        const client = await fetch(`http://127.0.0.1:${ready.clientPort}/`);
        assert.equal(client.status, 200);
        assert.match(await client.text(), /<div id="root">/);
        const caches = await (await fetch(`http://127.0.0.1:${ready.clientPort}/caches/caches.json`)).json();
        const range = await fetch(`http://127.0.0.1:${ready.clientPort}/caches/${caches[0].name}/main_file_cache.dat2`, { headers: { Range: "bytes=0-519" } });
        assert.equal(range.status, 206, "the client streams the cache in ranges");
        assert.equal((await range.arrayBuffer()).byteLength, 520);

        world.send({ cmd: "trial", steps, settleSeconds, measureSeconds });
        let printed = 0;
        const done = await world.waitFor((event) => {
            if (event.type === "command-failed") throw new Error(`${event.cmd}: ${event.message}`);
            if (event.type === "trial" && event.state === "row" && ++printed) {
                const { row } = event;
                console.log(`${String(row.target).padStart(4)} bots: ${row.bots} online, tick avg ${row.tick.avg} p95 ${row.tick.p95} max ${row.tick.max} ms over ${row.tick.count}, cpu ${row.cpu}, rss ${mb(row.memory.peakRss)} MB, heap ${mb(row.memory.heapUsed)} MB, ${row.failing} failing, ${row.verdict}`);
                for (const error of row.errors) console.log(`        ${error}`);
            }
            return event.type === "trial" && ["done", "failed", "cancelled"].includes(event.state);
        }, steps.length * (settleSeconds + measureSeconds + 100) * 1000);
        assert.equal(done.state, "done", done.message);
        for (const row of done.result.rows) assert.ok(Math.abs(row.bots - row.target) <= row.target / 20, `${row.target} bots were asked for, ${row.bots} are there`);

        // What they are doing after a while: a plan whose bots stand about failing is no use.
        world.send({ cmd: "population", ...ALL });
        await world.waitFor((event) => event.type === "population" && event.target.pkers === ALL.pkers, 60_000);
        const { bots, foes } = await watch(world, 120);
        for (const [username, { bot, seen }] of foes) console.log(`  ${username.padEnd(13)} ${(bot.script ?? "").padEnd(13)} ${bot.at.x},${bot.at.y}  ${[...seen].join(", ") || (bot.status ?? bot.state)}${bot.error ? `  ERROR ${bot.error}` : ""}`);
        const fought = (script, players) => [...foes.values()].filter(({ bot, seen }) => bot.script === script && [...seen].some((foe) => /\d/.test(foe) === players)).length;
        const hunters = fought("hunt_monsters", false);
        const pkers = fought("pk_trip", true);
        console.log(`${hunters} hunters fought a monster, ${pkers} PKers a player`);
        assert.ok(hunters >= 20, "hunters find their prey");
        assert.ok(pkers >= 10, "PKers find each other");
        const teams = [...foes.values()].filter(({ bot }) => TEAMS.includes(bot.script));
        const there = NEAR.map((place) => teams.filter(({ places }) => places.has(place)).length);
        console.log(`${teams.length} are in the boss teams; ${NEAR.map((place, index) => `${there[index]} have come to ${place}`).join(", ")}`);
        assert.ok(teams.length >= ALL.bosses, "the boss teams are there");
        assert.ok(there.every((count) => count >= 3), "and get to their bosses");
        assert.deepEqual([...foes.values()].map(({ bot }) => bot.error).filter(Boolean), [], "no script fails");

        const stop = await world.stop();
        assert.equal(stop.stopped.type, "stopped", JSON.stringify(stop.stopped));
        assert.equal(stop.code, 0, "a clean stop");
        return { ready, result: done.result, bots };
    } catch (error) {
        console.error(tail(60));
        world.kill();
        throw error;
    }
}

/** Everyone who was there in the next so many seconds, with all they fought and all their places, and the bots there at the end. */
async function watch(world, seconds) {
    const foes = new Map();
    let bots = [];
    for (const until = Date.now() + seconds * 1000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 3000))) {
        const from = world.events.length;
        world.send({ cmd: "bots" });
        ({ bots } = await world.waitFor((event) => event.type === "bots", 20_000, from));
        for (const bot of bots) {
            const known = foes.get(bot.username) ?? { seen: new Set(), places: new Set() };
            if (bot.foe) known.seen.add(bot.foe.name);
            known.places.add(bot.where);
            foes.set(bot.username, { ...known, bot });
        }
    }
    return { bots, foes };
}

/** The second start has everything on disk; the app going away (stdin closing) must save and stop it. */
async function secondRun() {
    const world = startWorld({ engine, data, heapMb, log, config: { owner: "Tester", ...ALL } });
    try {
        const ready = await world.waitFor((event) => event.type === "ready", 3 * 60_000);
        const metrics = await world.waitFor((event) => event.type === "metrics" && event.bots >= 95, 60_000);
        console.log(`\nSecond start: ready after ${(ready.bootMs / 1000).toFixed(1)} s, ${metrics.bots} bots, ${metrics.npcs} NPCs`);
        world.closeInput();
        const { code } = await world.exit;
        assert.equal(code, 0, "losing the app is a clean stop");
        assert.ok(world.events.some((event) => event.type === "stopped" && event.saved));
        return { bootMs: ready.bootMs, npcs: metrics.npcs };
    } catch (error) {
        console.error(tail(60));
        world.kill();
        throw error;
    }
}

const first = await firstRun();
const second = await secondRun();
const problems = lines.filter((line) => /\berror\b|failed to initialize/i.test(line) && !/\b0 errors?\b/i.test(line));
console.log(`\n${lines.length} log lines, ${problems.length} mention an error`);
for (const line of [...new Set(problems.map((each) => each.slice(0, 200)))].slice(0, 15)) console.log(`  ${line}`);

// What goes wrong in every blow of every fight does no harm that anybody sees, but it fills the device with its log.
const errors = fs.readFileSync(path.join(data, "logs/server.log"), "utf8").split("\n").filter((line) => line >= began && /^\S+ \[ERROR\]/.test(line));
const kinds = Map.groupBy(errors, (line) => line.replace(/^\S+ /, "").replace(/\d+/g, "N").slice(0, 200));
console.log(`The server's log has ${errors.length} errors`);
for (const [kind, { length }] of [...kinds].sort(([, a], [, b]) => b.length - a.length).slice(0, 15)) console.log(`${String(length).padStart(6)} times ${kind}`);
if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify({ heapMb, bootMs: first.ready.bootMs, secondBootMs: second.bootMs, npcs: second.npcs, trial: first.result, bots: first.bots }, null, 2)}\n`);
    fs.writeFileSync(`${out}.log`, `${lines.join("\n")}\n`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = first.result.rows.map((row) => `| ${row.target} | ${row.tick.avg} | ${row.tick.p95} | ${row.tick.max} | ${row.cpu} | ${mb(row.memory.peakRss)} | ${mb(row.memory.heapUsed)} | ${row.verdict} |`);
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ["## Bot trial on the Actions runner", "", `First start ${(first.ready.bootMs / 1000).toFixed(1)} s, second ${(second.bootMs / 1000).toFixed(1)} s, ${second.npcs} NPCs.`, "",
        "| Bots | Tick avg (ms) | p95 | max | CPU (cores) | Peak RSS (MB) | Heap (MB) | |", "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |", ...rows, ""].join("\n"));
}
assert.ok(errors.length <= 50, "the server's log is not flooded with errors");
