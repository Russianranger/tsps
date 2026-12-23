"use strict";

// What a player leaves Tutorial Island with, for the characters of a world without the island: the island's own kit
// (areas/tutorialisland/Leave.TutorialIsland.js) and its coins in the bank, once for each, whether new or from before
// this plugin was there. Like AndroidHost it is part of the Android payload only.

const GIVEN = "android:starter-kit";
const ISLAND_PROGRESS = "tutorial-island:progress";
const LEFT_THE_ISLAND = 1000;
/** Kinds of world that have a kit of their own. */
const OWN_KIT = new Set(["league", "gridmaster"]);

/** ItemIdentifiers names, and how many when it is not one. */
const KIT = [
  ["BRONZE_AXE"], ["BRONZE_PICKAXE"], ["TINDERBOX"], ["SMALL_FISHING_NET"], ["SHRIMPS"],
  ["BRONZE_DAGGER"], ["BRONZE_SHORTSWORD"], ["WOODEN_SHIELD"], ["SHORTBOW"],
  ["BRONZE_ARROW", 25], ["AIR_RUNE", 25], ["MIND_RUNE", 15],
  ["BUCKET"], ["POT"], ["BREAD"],
  ["WATER_RUNE", 6], ["EARTH_RUNE", 4], ["BODY_RUNE", 2],
];
const BANK_COINS = 25;

let api = null;

function islandIsOpen() {
  const query = { available: false };
  api.emitCustomEvent("tutorial:availability", query);
  return query.available === true;
}

function needsKit(player) {
  if (player.isPlayerBot?.() || OWN_KIT.has(player.getProfile?.())) return false;
  return player.getAttribute(GIVEN) !== true && !(Number(player.getAttribute(ISLAND_PROGRESS)) >= LEFT_THE_ISLAND) && !islandIsOpen();
}

/** Into the pack, and into the bank what the pack has no room for. */
function give(player) {
  const { Item, ItemIdentifiers } = api.core;
  const pack = player.getInventory();
  const bank = player.getBank(0);
  for (const [name, amount = 1] of KIT) {
    const id = ItemIdentifiers[name];
    const carried = pack.getAddableAmount(new Item(id, amount));
    if (carried > 0) pack.adds(id, carried);
    if (carried < amount) bank.adds(id, amount - carried);
  }
  bank.adds(ItemIdentifiers.COINS, BANK_COINS);
  player.setAttribute(GIVEN, true);
  player.sendMessage("Your pack holds some basic equipment to get you started.");
}

module.exports = {
  name: "AndroidStarterKit",
  description: "Gives every character of a world without Tutorial Island the basic equipment that players leave the island with, once.",
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(GIVEN, false);
    api.persistAttribute(ISLAND_PROGRESS); // saved by the island's own plugin, which this world may not have
    api.onPlayerLogin(({ player }) => { if (player && needsKit(player)) give(player); });
  },
  KIT,
};
