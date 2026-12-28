"use strict";

// The game's own window to change a name (Account, "Change Name") opens so low that a small screen shows the top of it only:
// it is made for a container as large as the screen, and gets the 512 by 334 of the windows in the middle. This moves it to
// the middle of those. Like AndroidHost it is part of the Android payload only.

const NAME_WINDOW = 980; // displayname_menu
const ROOM = [512, 334];
const SIZE = [232, 278];
const FRAME = (NAME_WINDOW << 16) | 1;

module.exports = {
  name: "AndroidNameWindow",
  description: "Opens the Name Changer in the middle of the screen, where all of it fits a small one.",
  register(api) {
    api.onCustomEvent("interface:opened", ({ player, groupId }) => {
      if (groupId === NAME_WINDOW) player.getPacketSender().sendInterfacePosition(FRAME, ...ROOM.map((room, at) => (room - SIZE[at]) / 2));
    });
  },
};
