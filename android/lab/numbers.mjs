/** What each kind of bot costs, and what they get done. node android/lab/numbers.mjs --engine <e> --data <d> */
import fs from "node:fs";
import path from "node:path";
import { option, startWorld } from "../scripts/world.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const from = Date.now();
const say = (text) => console.log(`[${((Date.now() - from) / 1000).toFixed(1).padStart(6)} s] ${text}`);
const mb = (bytes) => Math.round(bytes / 1048576);
const lines = [];
const whole = option("log", null) ? fs.createWriteStream(option("log")) : null;
const world = startWorld({
    engine: path.resolve(option("engine")), data: path.resolve(option("data")), heapMb: Number(option("heap", "1536")), config: { owner: "Tester" },
    log: (line) => { lines.push(line); whole?.write(`${line}\n`); if (/^\[lab\]|\berror\b|exception|failed|\[Bots\]|No item/i.test(line)) say(line.slice(0, 900)); },
});
await world.waitFor((event) => event.type === "ready", 10 * 60_000);
say("ready");
const steps = JSON.parse(option("steps"));
for (const [counts, seconds] of steps) {
    const at = world.events.length;
    world.send({ cmd: "population", ...counts });
    const done = await world.waitFor((event) => event.type === "population" || event.type === "command-failed", 120_000, at);
    say(`${JSON.stringify(counts)}: ${JSON.stringify(done)}`);
    await sleep(25_000);
    const measured = world.events.length;
    await sleep(seconds * 1000);
    const seen = world.events.slice(measured).filter((event) => event.type === "metrics");
    const avg = seen.reduce((sum, { tick }) => sum + tick.avg, 0) / seen.length;
    const tops = seen.map(({ tick }) => tick.max).sort((a, b) => a - b);
    const last = seen.at(-1);
    say(`== ${JSON.stringify(counts)}: ${last.bots} bots, ${last.npcs} npcs, tick avg ${avg.toFixed(1)}, 5-second maxima median ${tops[tops.length >> 1]} worst ${tops.at(-1)} ms, cpu ${last.cpu}, rss ${mb(last.memory.rss)} MB, heap ${mb(last.memory.heapUsed)} MB`);
}
await world.stop();
say("stopped");
