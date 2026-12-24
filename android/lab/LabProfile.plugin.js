"use strict";
// Where the processor time goes, for the lab only: a profile of LAB_PROFILE seconds, started LAB_PROFILE_AFTER seconds after start-up.
const inspector = require("node:inspector");
const path = require("node:path");
module.exports = {
  name: "LabProfile",
  description: "Prints where the processor time goes.",
  register(api) {
    const seconds = Number(process.env.LAB_PROFILE ?? 0);
    if (!seconds) return;
    api.onServerStartup(() => setTimeout(() => {
      const session = new inspector.Session();
      session.connect();
      session.post("Profiler.enable", () => session.post("Profiler.setSamplingInterval", { interval: 500 }, () => session.post("Profiler.start", () => setTimeout(() => session.post("Profiler.stop", (_, { profile }) => {
        const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
        const parent = new Map();
        for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
        const total = profile.samples.length;
        const self = new Map();
        const all = new Map();
        const nameOf = ({ callFrame: { functionName, url, lineNumber } }) => `${functionName || "(anonymous)"} ${path.basename(url)}:${lineNumber + 1}`;
        for (const id of profile.samples) {
          self.set(nameOf(nodes.get(id)), (self.get(nameOf(nodes.get(id))) ?? 0) + 1);
          const seen = new Set();
          for (let at = id; at; at = parent.get(at)) { const name = nameOf(nodes.get(at)); if (!seen.has(name)) { seen.add(name); all.set(name, (all.get(name) ?? 0) + 1); } }
        }
        const top = (map, count) => [...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, count_]) => `${(100 * count_ / total).toFixed(1).padStart(5)}% ${name}`);
        console.log(`[lab] profile of ${seconds} s, ${total} samples, idle ${(100 * (self.get("(idle) :0") ?? 0) / total).toFixed(0)}%`);
        for (const line of top(self, 28)) console.log(`[lab] self ${line}`);
        for (const line of top(all, 90)) console.log(`[lab] all  ${line}`);
      }), seconds * 1000))));
    }, Number(process.env.LAB_PROFILE_AFTER ?? 60) * 1000));
  },
};
