"use strict";
// Counts what the fighting bots do. For the lab only.
const HOST = Symbol.for("tsps.android.lab");
let api = null;
const labels = new Map(); // username -> label
const stats = new Map(); // label -> { logins, kills: {}, deaths: {}, out: 0 }
const of = (label) => { if (!stats.has(label)) stats.set(label, { logins: 0, outs: 0, kills: {}, deaths: {} }); return stats.get(label); };
const add = (box, key) => { box[key] = (box[key] ?? 0) + 1; };
function labelOf(player) {
  if (!player?.isPlayer?.()) return "?";
  const name = player.getUsername();
  if (!player.isPlayerBot()) return name;
  if (!labels.has(name)) {
    const params = player.getAttribute("bots:params") ?? {};
    const at = player.getLocation();
    const label = params.monsters ? `H ${params.monsters[0]}` : params.hotspot ? `P ${params.hotspot}${params.hotspot === "roaming" ? ` ${at.getX() >> 6}.${at.getY() >> 6}${params.profile === "novice" ? ` c${player.getSkillManager().getCombatLevel()}` : ""}` : ""}` : `T ${name.split(" ")[0]}`;
    labels.set(name, label);
  }
  return labels.get(name);
}
function report() {
  const control = { action: "list" };
  api.emitCustomEvent("bots:control", control);
  const now = new Map();
  for (const bot of control.result ?? []) {
    const player = api.core.World.getPlayerByName(bot.username);
    if (!player) continue;
    const label = labelOf(player);
    if (!now.has(label)) now.set(label, []);
    const at = player.getLocation();
    const foe = player.getCombat().getTarget();
    const food = player.getInventory().getValidItems().length;
    now.get(label).push(`${at.getX()},${at.getY()} c${player.getSkillManager().getCombatLevel()} hp${player.getHitpoints()}/${player.getSkillManager().getMaxLevel(api.core.Skill.HITPOINTS)} i${food}${foe ? ` >${foe.isPlayer() ? foe.getAsPlayer().getUsername() : foe.getAsNpc().getCurrentDefinition().getName()}` : ""}${bot.lastError ? ` ERROR ${bot.lastError}` : ""}${bot.status?.error ? ` STATUS ${JSON.stringify(bot.status.error).slice(0, 160)}` : ""}`);
  }
  const lines = [];
  for (const label of [...new Set([...now.keys(), ...stats.keys()])].sort()) {
    if (label.startsWith("T ")) continue;
    const s = of(label);
    lines.push(`${label.padEnd(26)} here ${(now.get(label) ?? []).length} in ${s.logins} out ${s.outs} kills ${JSON.stringify(s.kills)} deaths ${JSON.stringify(s.deaths)} | ${(now.get(label) ?? []).join(" ; ")}`);
  }
  return lines;
}
module.exports = {
  name: "LabCombat",
  description: "Counts what the fighting bots do.",
  register(pluginApi) {
    api = pluginApi;
    globalThis[HOST] = { report };
    // The one who takes the pictures is hard to kill, and has met Death before.
    if (process.env.LAB_STURDY) api.onPlayerLogin(({ player }) => {
      if (player.isPlayerBot()) return;
      player.setAttribute("account:onboarded", true);
      const { Skill } = api.core;
      player.getSkillManager().setMaxLevel(Skill.HITPOINTS, 99).setCurrentLevel(Skill.HITPOINTS, 99);
    });
    api.onPlayerLogin(({ player }) => { if (player?.isPlayerBot?.()) setTimeout(() => of(labelOf(player)).logins++, 700); });
    api.onPlayerLogout?.(({ player }) => { if (player?.isPlayerBot?.()) of(labelOf(player)).outs++; });
    api.onNpcDeath(({ npc, killer }) => { if (killer?.isPlayer?.()) add(of(labelOf(killer.getAsPlayer?.() ?? killer)).kills, npc.getCurrentDefinition().getName()); });
    api.onCustomEvent("player:death-began", ({ player, killer }) => {
      const foe = player.getCombat().getLastAttacker?.() ?? player.getCombat().getAttacker?.();
      const by = killer?.isPlayer?.() ? labelOf(killer) : foe?.isNpc?.() ? foe.getAsNpc().getCurrentDefinition().getName() : foe ? labelOf(foe) : "nobody";
      add(of(labelOf(player)).deaths, by);
      if (killer?.isPlayer?.()) add(of(labelOf(killer)).kills, `(${labelOf(player)})`);
    });
    let tick = 0;
    class Report extends api.core.Task { execute() { if (++tick % 100) return; for (const line of report()) console.log(`[lab] ${line}`); console.log(`[lab] -- tick ${tick}`); } }
    api.onServerStartup(() => api.core.TaskManager.submit(new Report(1)));
  },
};
