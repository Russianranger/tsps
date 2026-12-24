"use strict";

// Bot script: hunt monsters, as a player out training does: attack a free one of its kind nearby, eat when hurt, bury the
// bones, again. A player who attacks it in the Wilderness it fights back with the PvP fighter's own turn
// (pvp-fighter/Fighter): prayers, food, running away. Hurt with nothing left to eat, or once it has hunted long enough, it is
// done: it ends, or gets clear of the fight and logs out. What it wears, carries and can do is the plan's.

const Eat = require("./pvp-fighter/Eat.BotScripts");
const Fighter = require("./pvp-fighter/Fighter.BotScripts");
const Gear = require("./pvp-fighter/Gear.BotScripts");
const { walkToward, distance } = require("./pvp-fighter/Movement.BotScripts");
const { profileOf } = require("./pvp-fighter/Profiles.BotScripts");
const { alive } = require("./pvp-fighter/Seek.BotScripts");

const SIGHT = 15; // tiles: as far as a client draws monsters
const PICK_FROM = 4; // it goes for one of the nearest few, so that hunters side by side do not all want the same one
const LOST = 48; // tiles from its ground: it does not find back
const HURT = 0.4; // of its hitpoints: with no food left it is time to go
const CLICK_MS = 4000; // a click that led to no fight by then did not work
const STUCK_MS = 12000; // neither walking nor striking for so long: it cannot get at this one
const REFUSED_MS = 45000; // how long it leaves a monster alone that gave it trouble
const RIVAL_MS = 8000; // how long after a player's last attack it stays on its guard
const DROP_MS = 4500; // how long it waits for what a kill leaves
const PROFILE = Object.freeze({ ...profileOf("standard"), eatAtHpRatio: 0.5 });

const plain = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const between = (min, max) => min + Math.random() * (max - min);

/** Its turn against a player who attacks it, where players may fight. True while that goes on. */
function fightPlayer({ sdk, nowMs }, hunt) {
  const { read, queries } = sdk.client;
  const me = read.self();
  const rival = [read.attacker(me), read.target(me)].find((other) => other && read.isPlayer(other) && alive(sdk, other) && queries.canAttack(me, other));
  if (rival) hunt.rivalAt = nowMs;
  if (!hunt.fight && !rival) return false;
  hunt.fight ??= {};
  if (!hunt.fight.retreat && nowMs - hunt.rivalAt > RIVAL_MS) {
    Fighter.stop(sdk, hunt.fight);
    hunt.fight = null;
    return false;
  }
  Fighter.turn(sdk, hunt.fight, { profile: PROFILE, combat: hunt.combat, seek: false, nowMs });
  hunt.prey = null;
  return true;
}

/** Whether the trip is over: time is up, it is lost, or it is hurt with nothing left to eat. */
function tripOver({ sdk, nowMs }, hunt) {
  const { read } = sdk.client;
  const me = read.self();
  const here = read.location(me);
  if (nowMs >= hunt.endsAt || here.z !== hunt.ground.z || distance(here, hunt.ground) > LOST) return true;
  return read.hitpoints(me) < read.maxLevel(me, "hitpoints") * HURT && !Eat.foodSlots(sdk).length;
}

/** Ends, or walks away from whatever is on it and clicks Logout until the game lets it go (10 seconds after a fight). */
function leave({ sdk, params, nowMs }, hunt) {
  hunt.leaving = true;
  if (params.whenDone !== "log out") return "stop";
  const { read, write } = sdk.client;
  const me = read.self();
  if (read.autoRetaliate(me)) write.setAutoRetaliate(false);
  if (nowMs < hunt.nextAt) return undefined;
  hunt.nextAt = nowMs + 2400;
  const pursuer = read.attacker(me);
  if (!pursuer) {
    write.logout();
    return undefined;
  }
  const here = read.location(me);
  const there = read.location(pursuer);
  walkToward(sdk, here.x + (Math.sign(here.x - there.x) || 1) * 8, here.y + Math.sign(here.y - there.y) * 8, here.z);
  return undefined;
}

function refuse(hunt, nowMs) {
  hunt.refused.set(hunt.prey.index, nowMs + REFUSED_MS);
  hunt.prey = null;
}

/** On its prey, or on the way to it. False once that is over: killed, gone, or given up. */
function onPrey({ sdk, nowMs }, hunt) {
  const { read, write } = sdk.client;
  const me = read.self();
  const target = read.target(me);
  if (target && !read.isPlayer(target) && alive(sdk, target)) {
    const index = read.index(target);
    if (hunt.prey?.index !== index) hunt.prey = { index, busyAt: nowMs };
    Object.assign(hunt.prey, { met: true, at: read.location(target) });
    if (read.moving(me) || read.animating(me)) hunt.prey.busyAt = nowMs;
    if (nowMs - hunt.prey.busyAt < STUCK_MS) return true;
    refuse(hunt, nowMs);
    write.interactionStop();
    return true;
  }
  if (!hunt.prey) return false;
  if (!hunt.prey.met) {
    if (nowMs - hunt.prey.busyAt < CLICK_MS) return true;
    refuse(hunt, nowMs);
    return false;
  }
  hunt.kill = { ...hunt.prey.at, until: nowMs + DROP_MS };
  hunt.prey = null;
  hunt.nextAt = nowMs + between(600, 1800);
  return false;
}

/** Picks up what its last kill left of the kinds it wants, and buries the bones it holds. True when it did, or still waits for the drop. */
function tidy({ sdk, nowMs }, hunt) {
  const { read, write } = sdk.client;
  const me = read.self();
  const bones = read.getInventory().find((item) => sdk.data.db.item(item.id)?.actions?.includes("Bury"));
  if (bones) {
    write.useItem(bones.slot, "Bury");
    hunt.nextAt = nowMs + between(1200, 1800);
    return true;
  }
  const { kill } = hunt;
  if (!kill) return false;
  if (nowMs >= kill.until || !hunt.loot || read.inventoryFull(me)) {
    hunt.kill = null;
    return false;
  }
  const drop = read.getGroundItems({ radius: SIGHT }).find((item) => hunt.loot.test(item.name) && distance(item, kill) <= 2);
  if (drop && !read.moving(me)) write.pickup(drop.x, drop.y, drop.id);
  return true;
}

/** The monster it goes for next: one of the nearest few of its kind on its ground, free and within reach; or null. */
function choose({ sdk, params, nowMs }, hunt) {
  const { read, queries } = sdk.client;
  const me = read.self();
  const mine = read.index(me);
  const multi = queries.inMulti(me);
  for (const [index, until] of hunt.refused) if (until <= nowMs) hunt.refused.delete(index);
  const free = read.getNearbyNpcs({ radius: SIGHT }).filter((npc) => npc.hitpoints > 0 && npc.options.includes("Attack") &&
    !hunt.refused.has(npc.index) && (!hunt.kinds.size || hunt.kinds.has(plain(npc.name))) && distance(npc, hunt.ground) <= params.radius &&
    (multi || npc.interactingIndex === -1 || npc.interactingIndex === mine)).slice(0, PICK_FROM);
  const seen = read.npcsNear(me, SIGHT);
  while (free.length) {
    const [npc] = free.splice(Math.floor(Math.random() * free.length), 1);
    const handle = seen.find((each) => read.index(each) === npc.index);
    if (handle && queries.canReachEntity(me, handle)) return npc;
  }
  return null;
}

/** With nothing to hunt it strolls about its ground, or walks back to it. */
function stroll({ sdk, params, nowMs }, hunt) {
  const { read } = sdk.client;
  const me = read.self();
  hunt.nextAt = nowMs + between(2400, 6000);
  if (read.moving(me)) return;
  const { ground } = hunt;
  const strayed = distance(read.location(me), ground) > params.radius;
  const off = () => (strayed ? 0 : Math.round(between(-params.radius, params.radius)));
  walkToward(sdk, ground.x + off(), ground.y + off(), ground.z);
}

const huntMonsters = {
  id: "hunt_monsters",
  name: "Hunt monsters",
  description: "Kills monsters in an area: attacks the nearest free one of the kinds it is given, eats when hurt, buries bones, fights back when a player attacks it, and leaves when its food is gone.",
  params: {
    monsters: { type: "list", label: "Monsters to hunt, by name; empty for any it can attack", default: [] },
    area: { type: "tile", label: "The middle of its ground (x y plane); empty for where it stands" },
    radius: { type: "number", label: "Tiles from there that it hunts in", default: 10, min: 2, max: 40 },
    loot: { type: "list", label: "What it picks up from a kill, by a word of the name", default: ["bones"] },
    minutes: { type: "number", label: "Minutes it hunts, give or take a quarter (0: as long as its food lasts)", default: 0, min: 0, max: 1440 },
    whenDone: { type: "choice", label: "When it is done", choices: ["stop", "log out"], default: "stop" },
  },
  onStart({ sdk, state, params, nowMs }) {
    const { read, write } = sdk.client;
    const me = read.self();
    const words = params.loot.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    state.hunt = {
      ground: params.area ?? read.location(me),
      kinds: new Set(params.monsters.map(plain)),
      loot: words.length ? new RegExp(`\\b(${words.join("|")})\\b`, "i") : null,
      endsAt: params.minutes ? nowMs + params.minutes * 60_000 * between(0.75, 1.25) : Infinity,
      combat: Gear.combatIds(sdk), refused: new Map(), meal: {}, prey: null, kill: null, fight: null, rivalAt: 0, nextAt: 0, leaving: false,
    };
    if (!read.autoRetaliate(me)) write.setAutoRetaliate(true);
  },
  tick(ctx) {
    const { sdk, state: { hunt }, nowMs } = ctx;
    const { read, write } = sdk.client;
    const me = read.self();
    if (read.hitpoints(me) <= 0 || read.dying(me)) {
      Object.assign(hunt, { prey: null, kill: null, fight: null });
      return undefined;
    }
    if (read.teleporting(me) || read.forceMoving(me) || fightPlayer(ctx, hunt)) return undefined;
    Eat.eat(sdk, hunt.meal, PROFILE, { nowMs });
    if (hunt.leaving || tripOver(ctx, hunt)) return leave(ctx, hunt);
    if (onPrey(ctx, hunt) || nowMs < hunt.nextAt || tidy(ctx, hunt)) return undefined;
    const next = choose(ctx, hunt);
    if (next) {
      write.interactNpc(next.index, "Attack");
      hunt.prey = { index: next.index, busyAt: nowMs, met: false, at: { x: next.x, y: next.y, z: next.z } };
    } else stroll(ctx, hunt);
    return undefined;
  },
  onStop(ctx) {
    try {
      if (ctx?.state?.hunt?.fight) Fighter.stop(ctx.sdk, ctx.state.hunt.fight);
    } catch {
      // Logged out: nothing to turn off.
    }
  },
};

module.exports = { script: huntMonsters };
