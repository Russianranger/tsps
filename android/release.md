# TSPS 0.1.67 for Android

An offline world in one app: the game server, the bots who live in it and the client to play it with, all on your device.

## New since 0.1.63

- **Boss teams**: one more switch in the *Bots* tab sends out 25 players who take on bosses. There are teams at General Graardor, the Corporeal Beast, Zalcano, the Wintertodt and Tempoross, and others at the Barrows, the Giant Mole and Scurrius. The switch is off to start with, because they take about a third more of your device's time, and 400 MB more of its memory. With Owner powers you can go to them from the list of bots on the second screen, and stand right in front of the boss: type `::mortal` first and nothing hurts you, until you type it again.
- **The game's own hotkeys**: a bar on the left of the screen that you can fold up. It has running, tap-to-drop, and tags for monsters, things on the ground and tiles. While tap-to-drop is on, a tap on an item drops it, and your inventory is red on both screens.
- **The world as of 29 December**: some 380 more changes that RSPSApp/tsps has made. Many people have the right words for you after their quests, weapons and tools ask for the levels and quests they do in the original, and the portals to Varrock, Camelot and the Watchtower in your house work. A tap on a window over the minimap no longer makes you walk.

It installs over older versions and keeps your world.

## Install

1. Download **TSPS-0.1.67.apk** under Assets below and open it on the device. Android asks once whether your browser or file manager may install apps.
2. Open TSPS and press **Download and start**. The first start downloads the game data (215 MB) from [OpenRS2](https://archive.openrs2.org); after that no internet is needed.
3. Press **Play**.

It needs a 64-bit ARM device with Android 10 or later and about 1 GB of free storage. 8 GB of memory or more is best; with less, keep the number of bots low.

## What is in it

- **Four kinds of bots**. Townsfolk chop, mine and fish in the towns. Hunters kill monsters, from the cows of Lumbridge to the green dragons of the Wilderness. PKers fight each other, the hunters and you, in the Wilderness only. There are 25 of each to start with, and the Bots tab sets how many. The boss teams are the fourth, if you want them.
- **Controllers**: the right stick moves the mouse, R2 is its left button and L2 its right one, and the left stick turns the camera. The Controls tab sets the speed of the sticks and what every button does. Touch works too.
- **The second screen** of a handheld that has one, such as the AYN Thor, shows your inventory, your other side panels and the bots, for your fingers.
- **Your character** starts in Lumbridge with basic equipment, or on Tutorial Island if you switch that on. Settings has the experience rate, from 1× to 50×.
- **Owner powers** are on to begin with: every `::` command works, and a click on the world map takes you there. Switch them off in Settings to play as an ordinary player.
- **The Bot trial** measures how many bots your device can carry.

## Good to know

- PKers near your level attack you in the Wilderness, so bank what you don't want to lose.
- A newer version installs over an older one and keeps your world. Uninstalling the app deletes it, so save a backup first.
- The APK is the very one that [run 67](https://github.com/Russianranger/tsps/actions/runs/52696233152) built and tested. Install it only from this page.
- The source is on the [`main` branch](https://github.com/Russianranger/tsps/tree/main/android) of this repository.
- The world itself is the work of [RSPSApp/tsps](https://github.com/RSPSApp/tsps). This app packs it for Android and adds the launcher, the controller support and the hunters.
- This is a fan project and has no connection with Jagex.
