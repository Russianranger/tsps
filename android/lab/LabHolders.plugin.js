"use strict";
// Who holds on to a player that has left, for the lab only: at tick LAB_HOLDERS, everything that points at one of them, a few steps up.
const inspector = require("node:inspector");
const v8 = require("node:v8");
const vm = require("node:vm");
module.exports = {
  name: "LabHolders",
  description: "Prints who holds on to a player that has left.",
  register(api) {
    const at = Number(process.env.LAB_HOLDERS ?? 0);
    if (!at) return;
    v8.setFlagsFromString("--expose_gc");
    const gc = vm.runInNewContext("gc");
    const gone = [];
    let tick = 0;
    api.onPlayerLogout(({ player }) => { if (player?.isPlayerBot?.()) gone.push({ ref: new WeakRef(player), name: player.getUsername(), tick }); });
    const session = new inspector.Session();
    /** What only the player itself holds, and this lab's own notes. */
    const OWN = new Set(["Combat", "MovementQueue", "PacketSender", "Appearance", "SkillManager", "PlayerRelations", "QuickPrayers", "Inventory", "Equipment", "AggressionTolerance", "Trading", "DialogueManager", "BotPlayerSession", "PlayerItemContainer", "HitQueue", "Bank", "ClientConnection", "Player"]);
    const mine = new WeakSet();
    const describe = (object) => {
      if (typeof object === "function") return `function ${object.name}`;
      const type = object?.constructor?.name ?? "null";
      if (object instanceof Map) return `Map(${object.size}) first key ${String([...object.keys()][0]?.constructor?.name ?? "")} ${typeof [...object.keys()][0] === "string" ? [...object.keys()][0] : ""}`;
      if (object instanceof Set) return `Set(${object.size})`;
      if (Array.isArray(object)) return `Array(${object.length}) of ${object.slice(0, 3).map((each) => each?.constructor?.name ?? typeof each).join("/")}`;
      return `${type} {${Object.keys(object).slice(0, 14).join(" ")}}`;
    };
    /** Every object of a kind that points at one of `targets`: [holder, how, target]. */
    function holders(targets) {
      const found = [];
      mine.add(found);
      globalThis.__labTargets = new Set(targets);
      globalThis.__labFound = found;
      const search = `function (skip) {
        const targets = globalThis.__labTargets, found = globalThis.__labFound;
        for (const each of this) {
          if (each === targets || each === found || each === this) continue;
          try {
            if (each instanceof Map) { for (const [key, value] of each) { if (targets.has(key)) found.push([each, "key (its value: " + (value && typeof value === "object" ? (value.constructor?.name ?? "") + " " + (value instanceof Map ? "of " + value.size + " " + [...value].slice(0, 3).map(([k, v]) => String(typeof k === "object" ? k?.constructor?.name : k).slice(0, 40) + "=" + (typeof v === "object" && v ? Object.keys(v).slice(0, 8).join("/") : String(v).slice(0, 40))).join(",") : JSON.stringify(Object.keys(value).slice(0, 12)) + " " + Object.values(value).slice(0, 6).map((v) => typeof v === "object" ? v?.constructor?.name : String(v).slice(0, 50)).join("|")) : String(value).slice(0, 160)) + ")", key]); if (targets.has(value)) found.push([each, "value of " + (typeof key === "object" ? key?.constructor?.name : String(key).slice(0, 60)), value]); } }
            else if (each instanceof Set) { for (const value of each) if (targets.has(value)) found.push([each, "member", value]); }
            const names = Object.getOwnPropertyNames(each);
            if (names.length > 5000) continue;
            for (const name of names) { const slot = Object.getOwnPropertyDescriptor(each, name); if (slot && "value" in slot && slot.value !== null && typeof slot.value === "object" && targets.has(slot.value)) found.push([each, "." + name, slot.value]); }
          } catch {}
        }
        return found.length;
      }`;
      session.post("Runtime.evaluate", { expression: "Object.prototype", objectGroup: "lab" }, (_, { result }) => {
        session.post("Runtime.queryObjects", { prototypeObjectId: result.objectId, objectGroup: "lab" }, (error, answer) => {
          if (error) return console.log(`[lab] query ${error.message}`);
          console.log(`[lab] looking through ${answer.objects.description}`);
          session.post("Runtime.callFunctionOn", { objectId: answer.objects.objectId, functionDeclaration: search, returnByValue: true }, (failed, done) => { if (failed || done.exceptionDetails) console.log(`[lab] search ${failed?.message ?? done.exceptionDetails.exception?.description}`); });
        });
      });
      session.post("Runtime.releaseObjectGroup", { objectGroup: "lab" });
      globalThis.__labTargets = null;
      return found;
    }
    class Look extends api.core.Task {
      execute() {
        if (++tick !== at) return;
        session.connect();
        gc(); gc();
        const left = gone.filter((each) => tick - each.tick > Number(process.env.LAB_AGE ?? 40));
        const still = left.filter((each) => each.ref.deref());
        console.log(`[lab] of ${left.length} who left more than ${process.env.LAB_AGE ?? 40} ticks ago, ${still.length} are still in memory: ${still.map((each) => `${each.name} (${tick - each.tick})`).join(", ")}`);
        let targets = still.slice(0, 1).map((each) => each.ref.deref());
        const seen = new Set(targets);
        mine.add(seen).add(targets).add(still).add(left).add(gone);
        for (let step = 1; step <= 6 && targets.length; step++) {
          const found = holders(targets);
          const kinds = new Map();
          const next = [];
          mine.add(next);
          for (const triple of found) mine.add(triple);
          for (const [holder, how, target] of found) {
            if (mine.has(holder) || OWN.has(holder.constructor?.name) || (Array.isArray(holder) && holder.length > 0 && holder.every((each) => mine.has(each) || OWN.has(each?.constructor?.name) && each?.constructor?.name !== "Player"))) continue;
            let more = "";
            try { if (holder.unit !== undefined || holder.onComplete || (Object.keys(holder).length < 3 && holder.player)) more = ` ${JSON.stringify(Object.fromEntries(Object.entries(holder).filter(([, value]) => typeof value !== "object")))} ${String(holder.onComplete ?? "").replace(/\s+/g, " ").slice(0, 240)}`; } catch { /* only a hint */ }
            const text = `${describe(target)} <- ${how} of ${describe(holder)}${more}`.replace(/Player \{[^}]*\}/g, "Player").slice(0, 900);
            kinds.set(text, (kinds.get(text) ?? 0) + 1);
            if (!seen.has(holder)) { seen.add(holder); next.push(holder); }
          }
          for (const [text, count] of [...kinds].slice(0, 60)) console.log(`[lab] step ${step}: ${count}x ${text}`);
          targets = next.slice(0, 40);
        }
      }
    }
    api.onServerStartup(() => api.core.TaskManager.submit(new Look(1)));
  },
};
