"use strict";
// Says why monsters near a player do or do not attack. For the lab only.
module.exports = {
  name: "LabProbe",
  description: "Says why monsters near a player do or do not attack.",
  register(api) {
    let tick = 0;
    api.onPlayerProcess(({ player }) => {
      if (!player || player.isPlayerBot?.() || ++tick % 12) return;
      const { CombatFactory } = api.core;
      const here = player.getLocation();
      const text = (fn) => { try { return String(fn()); } catch (error) { return `(${error.message.slice(0, 60)})`; } };
      const near = tick > 100 ? [] : player.getLocalNpcs().filter((npc) => npc && npc.getLocation().getDistance(here) < 9).slice(0, 3);
      console.log(`[client] probe tick ${tick}: ${here.getX()},${here.getY()} hp ${player.getHitpoints()} rights ${player.getRights().getId()} mortal ${player.getAttribute("dev:mortal")} area ${text(() => player.getArea()?.constructor?.name)} tolerance ${text(() => player.getAggressionTolerance().finished())} fighting ${text(() => CombatFactory.inCombat(player))} untargetable ${text(() => player.isUntargetable())} teleporting ${text(() => player.isTeleportingReturn())} interface ${text(() => player.getInterfaceId())} monsters ${player.getLocalNpcs().length}`);
      for (const npc of near) {
        const definition = npc.getCurrentDefinition();
        console.log(`[client]   ${definition.getName()} ${npc.getId()} at ${npc.getLocation().getX()},${npc.getLocation().getY()} from ${text(() => npc.getSpawnPosition().getX())},${text(() => npc.getSpawnPosition().getY())}: aggressive ${text(() => definition.isAggressive())} by level ${text(() => npc.isAggressiveTo(player))} hunts ${text(() => definition.getHuntRangeFor(1))} reach ${text(() => definition.getAggressionRange(1))} may ${text(() => CombatFactory.canAttack(npc, CombatFactory.getMethod(npc), player))} target ${text(() => npc.getCombat().getTarget()?.getUsername?.() ?? npc.getCombat().getTarget()?.getId?.())}`);
      }
    });
  },
};
