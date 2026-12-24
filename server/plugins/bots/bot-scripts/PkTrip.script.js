"use strict";

// Bot script: a PK trip. It is the PvP fighter (PvpFighter.script.js) in all it does, but it comes with what it carries and
// no more: once its food is gone and nobody is on it, it clicks Logout, where the PvP fighter waits for its plan to restock
// it. In a plan that keeps its rows filled another PKer then takes its place, so the Wilderness never fills with bots at rest.

const { script: pvpFighter } = require("./PvpFighter.script");
const { foodSlots } = require("./pvp-fighter/Eat.BotScripts");

const LOGOUT_MS = 2400; // the game refuses for 10 seconds after a fight, so it clicks again

const pkTrip = {
  ...pvpFighter,
  id: "pk_trip",
  name: "PK trip",
  description: "Fights players in the Wilderness as the PvP fighter does, with its kit and skill, and logs out when its food is gone.",
  tick(ctx) {
    const { sdk, state, nowMs } = ctx;
    const { read, write } = sdk.client;
    const result = pvpFighter.tick(ctx);
    const me = read.self();
    if (foodSlots(sdk).length || read.attacker(me) || read.hitpoints(me) <= 0 || read.dying(me)) return result;
    if (nowMs >= (state.logoutAt ?? 0)) {
      state.logoutAt = nowMs + LOGOUT_MS;
      write.logout();
    }
    return result;
  },
};

module.exports = { script: pkTrip };
