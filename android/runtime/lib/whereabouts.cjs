"use strict";

// Where the bots are and what they do, in words, for the launcher and the game's second screen.

/** The middle of each place the bots go to, and how far it reaches when not the usual way. What is under the ground lies 6400 squares further north. */
const PLACES = [
  ["Grand Exchange", 3165, 3487], ["Varrock", 3213, 3428], ["Varrock mine", 3285, 3366], ["Lumbridge", 3222, 3218],
  ["Lumbridge woods", 3190, 3246], ["Lumbridge farms", 3253, 3275], ["Draynor Village", 3088, 3236], ["Falador", 2965, 3380], ["Edgeville", 3088, 3493],
  ["Al Kharid", 3293, 3180], ["Barbarian Village", 3082, 3420], ["Port Sarim", 3029, 3217], ["Edgeville Dungeon", 3110, 9860],
  // The bosses, and the roads to them.
  ["Taverley", 2895, 3440], ["Burthorpe", 2899, 3545], ["Trollheim", 2890, 3690], ["God Wars Dungeon", 2880, 5320, 70],
  ["Corporeal Beast's lair", 2985, 4255], ["Prifddinas", 3264, 6080, 60], ["Trahaearn mine", 3280, 12450, 60], ["Zalcano's prison", 3034, 6050],
  ["Wintertodt Camp", 1630, 3942], ["Wintertodt", 1630, 4000], ["Ruins of Unkah", 3150, 2840], ["Tempoross Cove", 3044, 2850],
  ["Barrows", 3565, 3290], ["Barrows", 3552, 9694, 50], ["Burgh de Rott", 3496, 3212], ["Falador Mole Lair", 1757, 5185, 70], ["Varrock Sewers", 3255, 9885, 60],
];
const REACH = 45;
/** From its ditch to the north, a level deeper every 8 squares, but for the one refuge in it. */
const WILDERNESS = { west: 2944, east: 3392, south: 3523, north: 3968, levelOne: 3520 };
const FEROX_ENCLAVE = { west: 3123, east: 3156, south: 3617, north: 3641 };
/** A game that is played on a copy of its place lies beyond the edge of the map, where nobody can follow. It begins on the map, though. */
const COPIES_FROM = 6400;
const COPIES = { tempoross: { name: "Tempoross Cove", begins: [3148, 2840] } };
const copyOf = (at, script) => (at.x >= COPIES_FROM ? COPIES[script] ?? { name: "Somewhere apart" } : null);

/** What someone does who is not in a fight. The trade of most is in the name; what the script is called says less. */
const TRADES = {
  Logger: "Cutting trees", Angler: "Fishing", Miner: "Mining",
  Templar: "Hunting General Graardor", Warlord: "Hunting the Corporeal Beast", Delver: "Hunting Zalcano", Digger: "Hunting the Giant Mole", Ratter: "Hunting Scurrius",
  Stoker: "Holding off the Wintertodt", Sailor: "Sailing against Tempoross", Robber: "Raiding the Barrows",
};
const IDLE = { gather: "Gathering", hunt_monsters: "Looking for prey", pk_trip: "Looking for a fight" };

const within = ({ west, east, south, north }, { x, y }) => x >= west && x < east && y >= south && y < north;

function placeOf(at, script) {
  const copy = copyOf(at, script);
  if (copy) return copy.name;
  if (within(FEROX_ENCLAVE, at)) return "Ferox Enclave";
  if (within(WILDERNESS, at)) return `Wilderness, level ${Math.floor((at.y - WILDERNESS.levelOne) / 8) + 1}`;
  const [near] = PLACES.map(([name, x, y, reach = REACH]) => ({ name, reach, far: Math.max(Math.abs(x - at.x), Math.abs(y - at.y)) })).sort((a, b) => a.far - a.reach - (b.far - b.reach));
  return near.far <= near.reach ? near.name : near.far <= near.reach + 75 ? `Near ${near.name}` : "Far from town";
}

/** Monsters there is only one of go by their name, or as "the" one. */
const NAMED = /^(General|Sergeant|Zalcano|Scurrius)\b| the /;
const THE_ONE = new Set(["Corporeal Beast", "Giant Mole"]);
const called = (monster) => (NAMED.test(monster) ? monster : `${THE_ONE.has(monster) ? "the" : /^[aeiou]/i.test(monster) ? "an" : "a"} ${monster}`);

function doing({ username, script, foe, error }) {
  if (error) return error;
  if (foe) return `Fighting ${foe.player ? foe.name : called(foe.name)}`;
  return TRADES[username.split(" ")[0]] ?? IDLE[script] ?? "Walking about";
}

/** The bot with where he is and what he does, and with where his place `begins` when a visitor cannot go straight to him. */
const inWords = (bot) => ({ ...bot, where: placeOf(bot.at, bot.script), doing: doing(bot), begins: copyOf(bot.at, bot.script)?.begins });

module.exports = { placeOf, doing, inWords };
