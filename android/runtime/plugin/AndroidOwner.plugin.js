"use strict";

// The launcher's "Owner powers": the server makes the character that DEV_USERNAME names (host.cjs) a developer, who may
// use every :: command. To the server a developer is not there to play: no damage, nothing lost on death, and once it is
// in his save he stays one whatever the switch says. At every login this makes him play by the rules, or takes the rank
// back when the switch is off. Like AndroidHost it is part of the Android payload only.

/** The server's own mark for a developer who is hurt and dies like anyone (Mobile.ts). ::mortal changes it until he logs out. */
const MORTAL = "dev:mortal";

let api = null;

/** As the server reads it (NetworkBuilder.isConfiguredDeveloperUsername). */
function hasPowers(player) {
  const name = player.getUsername().toLowerCase();
  return (process.env.DEV_USERNAME ?? "").split(",").some((developer) => developer.trim().toLowerCase() === name);
}

function login({ player }) {
  const { PlayerRights } = api.core;
  if (!player || player.isPlayerBot?.() || player.getRights() !== PlayerRights.DEVELOPER) return;
  if (hasPowers(player)) {
    player.setAttribute(MORTAL, true);
    return;
  }
  player.setRights(PlayerRights.NONE);
  api.emitCustomEvent("account:refresh-chat-icons", { player }); // the crown goes with the rank
}

module.exports = {
  name: "AndroidOwner",
  description: "Lets the owner of the offline world use every :: command and still be hurt and die like any player, and ends the rank when Owner powers are off.",
  register(pluginApi) {
    api = pluginApi;
    api.onPlayerLogin(login);
  },
  MORTAL,
};
