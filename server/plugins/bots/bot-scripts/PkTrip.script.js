"use strict";

// Bot script: a PK trip. It is the PvP fighter (PvpFighter.script.js) in all it does in a fight, but it comes and goes: it has
// what it carries and no more, and once its food is gone and nobody is on it, it clicks Logout, where the PvP fighter waits for
// its plan to restock it. In a plan that keeps its rows filled another PKer then takes its place, so the Wilderness never fills
// with bots at rest. Roaming, it walks its map square from end to end between fights, so that it meets who is there.

const { script: pvpFighter, boundsFor } = require("./PvpFighter.script");
const { foodSlots } = require("./pvp-fighter/Eat.BotScripts");
const { walkToward, distance } = require("./pvp-fighter/Movement.BotScripts");

const LOGOUT_MS = 2400; // the game refuses for 10 seconds after a fight, so it clicks again
const STEP_MS = [1200, 3000]; // between two walk clicks
const LEG_MS = 45_000; // how long it keeps to one goal: it may lie behind a wall
const between = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** Somewhere in its map square, in the Wilderness and open; or null after a few tries. */
function goalIn(sdk, { minX, maxX, minY, maxY, z }) {
  const { read, queries } = sdk.client;
  const me = read.self();
  for (let attempt = 0; attempt < 12; attempt++) {
    const tile = { x: between(minX, maxX), y: between(minY, maxY), z };
    if (queries.wildernessTile(tile) && !queries.tileBlocked(me, tile) && !sdk.data.cache.water(tile)) return tile;
  }
  return null;
}

/** With nobody to fight it goes from one goal to the next. */
function roam({ sdk, state, nowMs }) {
  const { read } = sdk.client;
  const me = read.self();
  state.nextWanderAt = Infinity; // the fighter's own few steps about where it stands
  if (read.attacker(me) || read.target(me) || state.foeName || state.retreat || read.teleporting(me)) {
    state.goal = null;
    return;
  }
  if (read.moving(me) || nowMs < (state.nextStepAt ?? 0)) return;
  if (!state.goal || nowMs >= state.goalUntil || distance(read.location(me), state.goal) <= 3) {
    state.goal = goalIn(sdk, boundsFor(sdk, null, state.home));
    state.goalUntil = nowMs + LEG_MS;
  }
  state.nextStepAt = nowMs + between(...STEP_MS);
  if (state.goal) walkToward(sdk, state.goal.x, state.goal.y, state.goal.z);
}

const pkTrip = {
  ...pvpFighter,
  id: "pk_trip",
  name: "PK trip",
  description: "Fights players in the Wilderness as the PvP fighter does, with its kit and skill, and logs out when its food is gone.",
  tick(ctx) {
    const { sdk, state, params, nowMs } = ctx;
    const { read, write } = sdk.client;
    const result = pvpFighter.tick(ctx);
    const me = read.self();
    if (read.hitpoints(me) <= 0 || read.dying(me)) return result;
    if (foodSlots(sdk).length) {
      if (params.hotspot === "roaming") roam(ctx);
    } else if (!read.attacker(me) && nowMs >= (state.logoutAt ?? 0)) {
      state.logoutAt = nowMs + LOGOUT_MS;
      write.logout();
    }
    return result;
  },
};

module.exports = { script: pkTrip };
