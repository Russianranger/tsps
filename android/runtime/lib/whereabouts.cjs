"use strict";

// Where the bots are and what they do, in words, for the launcher and the game's second screen.

/** The middle of each place the bots go to. What is under the ground lies 6400 squares further north. */
const PLACES = [
  ["Grand Exchange", 3165, 3487], ["Varrock", 3213, 3428], ["Varrock mine", 3285, 3366], ["Lumbridge", 3222, 3218],
  ["Lumbridge woods", 3190, 3246], ["Lumbridge farms", 3253, 3275], ["Draynor Village", 3088, 3236], ["Falador", 2965, 3380], ["Edgeville", 3088, 3493],
  ["Al Kharid", 3293, 3180], ["Barbarian Village", 3082, 3420], ["Port Sarim", 3029, 3217], ["Edgeville Dungeon", 3110, 9860],
];
/** From its ditch to the north, a level deeper every 8 squares. */
const WILDERNESS = { west: 2944, east: 3392, south: 3523, north: 3968, levelOne: 3520 };

/** What someone does who is not in a fight. The trade of a townsperson is in the name; what the script is called says less. */
const TRADES = { Logger: "Cutting trees", Angler: "Fishing", Miner: "Mining" };
const IDLE = { gather: "Gathering", hunt_monsters: "Looking for prey", pk_trip: "Looking for a fight" };

function placeOf({ x, y }) {
  if (x >= WILDERNESS.west && x < WILDERNESS.east && y >= WILDERNESS.south && y < WILDERNESS.north) return `Wilderness, level ${Math.floor((y - WILDERNESS.levelOne) / 8) + 1}`;
  const [near] = PLACES.map(([name, px, py]) => ({ name, far: Math.max(Math.abs(px - x), Math.abs(py - y)) })).sort((a, b) => a.far - b.far);
  return near.far <= 45 ? near.name : near.far <= 120 ? `Near ${near.name}` : "Far from town";
}

function doing({ username, script, foe, error }) {
  if (error) return error;
  if (foe) return `Fighting ${foe.player ? "" : /^[aeiou]/i.test(foe.name) ? "an " : "a "}${foe.name}`;
  return TRADES[username.split(" ")[0]] ?? IDLE[script] ?? "Walking about";
}

module.exports = { placeOf, doing, inWords: (bot) => ({ ...bot, where: placeOf(bot.at), doing: doing(bot) }) };
