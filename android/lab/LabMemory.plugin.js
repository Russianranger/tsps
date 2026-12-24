"use strict";
// How much memory is really in use, for the lab only: with LAB_GC set, a full collection every 100 ticks, and what is left.
const v8 = require("node:v8");
const vm = require("node:vm");
/** Classes worth counting, found through a living bot. */
function classesOf(api) {
  const out = {};
  let bot = null;
  api.core.World.getPlayers().forEach((player) => { if (player?.isPlayerBot?.()) bot ??= player; });
  if (!bot) return out;
  const add = (name, object) => { const type = object?.constructor; if (type && type !== Object && type !== Map && type !== Set && type !== Array) out[`${name}:${type.name}`] = type; };
  add("player", bot);
  add("session", bot.getSession?.());
  add("combat", bot.getCombat());
  add("inventory", bot.getInventory());
  return out;
}

module.exports = {
  name: "LabMemory",
  description: "Prints how much memory is really in use.",
  register(api) {
    if (!process.env.LAB_GC && !process.env.LAB_SAMPLE) return;
    v8.setFlagsFromString("--expose_gc");
    const gc = vm.runInNewContext("gc");
    // LAB_SAMPLE: what is allocated from tick 100 on and still in use at that tick, by who asked for it.
    const sampleUntil = Number(process.env.LAB_SAMPLE ?? 0);
    if (sampleUntil) {
      const inspector = require("node:inspector");
      const session = new inspector.Session();
      session.connect();
      class Sample extends api.core.Task {
        constructor() { super(1); this.at = 0; }
        execute() {
          if (++this.at === 100) { gc(); session.post("HeapProfiler.startSampling", { samplingInterval: 32768 }); }
          if (this.at !== sampleUntil) return;
          gc(); gc();
          session.post("HeapProfiler.getSamplingProfile", (_, { profile }) => {
            const self = new Map();
            const paths = new Map();
            let total = 0;
            const walk = (node, trail) => {
              const { functionName, url, lineNumber } = node.callFrame;
              const name = `${functionName || "(anonymous)"} ${url.split("/").at(-1)}:${lineNumber + 1}`;
              const next = [...trail, name];
              if (node.selfSize) {
                total += node.selfSize;
                self.set(name, (self.get(name) ?? 0) + node.selfSize);
                const key = next.slice(-7).reverse().join(" < ");
                paths.set(key, (paths.get(key) ?? 0) + node.selfSize);
              }
              for (const child of node.children ?? []) walk(child, next);
            };
            walk(profile.head, []);
            const top = (map, count) => [...map].sort((a, b) => b[1] - a[1]).slice(0, count);
            console.log(`[lab] still in use: ${(total / 1048576).toFixed(1)} MB allocated since tick 100`);
            for (const [name, bytes] of top(self, 25)) console.log(`[lab] kept ${(bytes / 1048576).toFixed(1).padStart(6)} MB ${name}`);
            for (const [name, bytes] of top(paths, 25)) console.log(`[lab] path ${(bytes / 1048576).toFixed(1).padStart(6)} MB ${name}`);
          });
        }
      }
      api.onServerStartup(() => api.core.TaskManager.submit(new Sample()));
    }
    let tick = 0;
    let logins = 0;
    let logouts = 0;
    api.onPlayerLogin(() => logins++);
    api.onPlayerLogout(() => logouts++);
    class Report extends api.core.Task {
      execute() {
        if (!process.env.LAB_GC || ++tick % Number(process.env.LAB_GC)) return;
        gc(); gc();
        const { World } = api.core;
        let here = 0;
        World.getPlayers().forEach((player) => { if (player) here++; });
        console.log(`[lab] memory at tick ${tick}: ${(process.memoryUsage().heapUsed / 1048576).toFixed(0)} MB used, ${here} here, ${logins} logins, ${logouts} logouts, ${World.getNpcs().sizeReturn()} npcs`);
        if (process.env.LAB_COUNT) try {
          const counted = [];
          const inspector = require("node:inspector");
          const session = new inspector.Session();
          session.connect();
          globalThis.__labClasses = classesOf(api);
          for (const name of Object.keys(globalThis.__labClasses)) {
            session.post("Runtime.evaluate", { expression: `globalThis.__labClasses[${JSON.stringify(name)}].prototype`, objectGroup: "lab" }, (error, found) => {
              if (error) return counted.push(`${name} ?`);
              session.post("Runtime.queryObjects", { prototypeObjectId: found.result.objectId, objectGroup: "lab" }, (_, answer) => counted.push(`${name} ${/\((\d+)\)/.exec(answer?.objects?.description ?? "")?.[1] ?? answer?.objects?.description}`));
            });
          }
          session.post("Runtime.releaseObjectGroup", { objectGroup: "lab" });
          session.disconnect();
          console.log(`[lab] alive: ${counted.join(", ")}`);
        } catch (error) {
          console.log(`[lab] count failed: ${error.stack}`);
        }
        if (process.env.LAB_SNAPSHOT === String(tick)) console.log(`[lab] snapshot ${v8.writeHeapSnapshot(`/tmp/heap-${tick}.heapsnapshot`)}`);
      }
    }
    api.onServerStartup(() => api.core.TaskManager.submit(new Report(1)));
  },
};
