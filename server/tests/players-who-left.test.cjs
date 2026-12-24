// Run after `yarn build`: node --test tests/players-who-left.test.cjs
// A player who has left the world, a bot above all (it has no disconnect that plugins could forget it on), is not kept in memory:
// by a skilling timer that ran for it, or by the sessions of those who saw it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const v8 = require("node:v8");
const vm = require("node:vm");
const { BotPlayerSession } = require("../dist/net/BotPlayerSession");
const SkillingTimer = require("../plugins/skills/SkillingTimer");

v8.setFlagsFromString("--expose_gc");
const collect = vm.runInNewContext("gc");

/** Whether someone `meet` was called with is still in memory after everyone else has let go. */
async function kept(meet) {
  const ref = (() => { const player = { name: "Hunter" }; meet(player); return new WeakRef(player); })();
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    collect();
  }
  return ref.deref() !== undefined;
}

test("a skilling timer does not keep its player", async () => {
  const roll = await kept((player) => { SkillingTimer.delay({ player, ticks: 4 }); SkillingTimer.roll(player, 10, 6); });
  assert.equal(roll, false);
});

test("a session does not keep those it has drawn", async () => {
  const session = new BotPlayerSession();
  assert.equal(await kept((player) => session.appearanceCache.set(player, Buffer.alloc(8))), false);
});
