#!/usr/bin/env node
/**
 * Boots the packaged world for real, runs the bot trial the app has, and checks that it saves, stops and
 * starts again. Needs the network once, for the game cache (kept in --data).
 *
 *   node android/scripts/world-test.mjs --engine android/build/payload --data <folder> [--steps 0,25,50,100]
 *        [--settle 15] [--measure 45] [--out results.json]
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { option, startWorld } from "./world.mjs";

const engine = path.resolve(option("engine", "android/build/payload"));
const data = path.resolve(option("data", "android/build/world"));
const steps = option("steps", "0,25,50,100").split(",").map(Number);
const settleSeconds = Number(option("settle", "15"));
const measureSeconds = Number(option("measure", "45"));
const heapMb = Number(option("heap", "1536"));
const out = option("out", null);
const mb = (bytes) => Math.round(bytes / 1048576);

const lines = [];
const log = (line) => lines.push(line);
const tail = (count) => lines.slice(-count).join("\n");

async function firstRun() {
    const world = startWorld({ engine, data, heapMb, log, config: { owner: "Tester", population: 0 } });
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
        for (const row of done.result.rows) assert.equal(row.bots, row.target, `${row.target} bots were asked for`);

        // What the townsfolk are doing after a while: a plan whose bots stand about failing is no use.
        world.send({ cmd: "population", count: 25 });
        await world.waitFor((event) => event.type === "population" && event.target === 25, 60_000);
        await new Promise((resolve) => setTimeout(resolve, 45_000));
        const from = world.events.length;
        world.send({ cmd: "bots" });
        const { bots } = await world.waitFor((event) => event.type === "bots", 20_000, from);
        console.log("\nTownsfolk after 45 s:");
        for (const bot of bots) console.log(`  ${bot.username.padEnd(13)} ${(bot.script ?? "").padEnd(7)} ${bot.at.x},${bot.at.y}  ${bot.status ?? bot.state}${bot.error ? `  ERROR ${bot.error}` : ""}`);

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

/** The second start has everything on disk; the app going away (stdin closing) must save and stop it. */
async function secondRun() {
    const world = startWorld({ engine, data, heapMb, log, config: { owner: "Tester", population: 25 } });
    try {
        const ready = await world.waitFor((event) => event.type === "ready", 3 * 60_000);
        const metrics = await world.waitFor((event) => event.type === "metrics" && event.bots === 25, 60_000);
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
