"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const plugin = require("../plugin/AndroidOwner.plugin.js");

const PlayerRights = { NONE: { id: 0 }, OWNER: { id: 3 }, DEVELOPER: { id: 4 } };

/** Logs a character in on a world whose switch names `owner`; what the plugin made of it. */
function logIn(t, { owner, name = "Wayfarer", rights = PlayerRights.DEVELOPER, bot = false }) {
  const before = process.env.DEV_USERNAME;
  t.after(() => { if (before === undefined) delete process.env.DEV_USERNAME; else process.env.DEV_USERNAME = before; });
  if (owner === undefined) delete process.env.DEV_USERNAME;
  else process.env.DEV_USERNAME = owner;
  let login = null;
  const player = {
    rights, attributes: {}, crowns: 0,
    getUsername: () => name, isPlayerBot: () => bot, getRights() { return this.rights; }, setRights(value) { this.rights = value; },
    setAttribute(key, value) { this.attributes[key] = value; },
  };
  plugin.register({
    core: { PlayerRights }, onPlayerLogin: (handler) => { login = handler; },
    emitCustomEvent: (event, about) => { if (event === "account:refresh-chat-icons" && about.player === player) player.crowns++; },
  });
  login({ player });
  return player;
}

test("the owner keeps the powers and is as mortal as anyone", (t) => {
  for (const owner of ["Wayfarer", "someone, wayfarer "]) {
    const player = logIn(t, { owner });
    assert.equal(player.rights, PlayerRights.DEVELOPER);
    assert.deepEqual(player.attributes, { [plugin.MORTAL]: true });
  }
});

test("with the switch off, or for another character, the powers in the save end", (t) => {
  for (const owner of [undefined, "", "Someone"]) {
    const player = logIn(t, { owner });
    assert.equal(player.rights, PlayerRights.NONE);
    assert.equal(player.crowns, 1);
    assert.deepEqual(player.attributes, {});
  }
});

test("players, bots and ranks the world panel gave are left alone", (t) => {
  assert.deepEqual(logIn(t, { rights: PlayerRights.NONE }).attributes, {});
  assert.equal(logIn(t, { rights: PlayerRights.OWNER }).rights, PlayerRights.OWNER);
  assert.equal(logIn(t, { bot: true }).rights, PlayerRights.DEVELOPER);
});

test("the server still has the mark, for damage and for death", () => {
  const server = path.join(__dirname, "../../../server/src/main/typescript/elvarg");
  const mobile = fs.readFileSync(path.join(server, "game/entity/impl/Mobile.ts"), "utf8");
  assert.equal(/MORTAL_DEVELOPER_ATTRIBUTE = "([^"]+)"/.exec(mobile)?.[1], plugin.MORTAL);
  assert.match(mobile, /protectedDeveloper =[^;]*MORTAL_DEVELOPER_ATTRIBUTE\) !== true/);
  assert.match(fs.readFileSync(path.join(server, "game/task/impl/PlayerDeath.ts"), "utf8"), /MORTAL_DEVELOPER_ATTRIBUTE\) !== true/);
});
