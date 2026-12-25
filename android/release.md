# TSPS 0.1.39 for Android

An offline world in one app: the game server, the bots who live in it and the client to play it with, all on your device.

## New since 0.1.35

The app now has a signing key of its own instead of a public test key; Android 10 to 12 keep to the old one. Nothing else has changed. It installs over 0.1.35 and keeps your world. Going back to 0.1.35 after that takes an uninstall, which deletes the world.

## Install

1. Download **TSPS-0.1.39.apk** under Assets below and open it on the device. Android asks once whether your browser or file manager may install apps.
2. Open TSPS and press **Download and start**. The first start downloads the game data (215 MB) from [OpenRS2](https://archive.openrs2.org); after that no internet is needed.
3. Press **Play**.

It needs a 64-bit ARM device with Android 10 or later and about 1 GB of free storage. 8 GB of memory or more is best; with less, keep the number of bots low.

## What is in it

- **Three kinds of bots**, 25 of each to start with. Townsfolk chop, mine and fish in the towns. Hunters kill monsters, from the cows of Lumbridge to the green dragons of the Wilderness. PKers fight each other, the hunters and you, in the Wilderness only. The Bots tab sets how many of each.
- **Controllers**: the right stick moves the mouse, R2 is its left button and L2 its right one, and the left stick turns the camera. The Controls tab sets the speed of the sticks and what every button does. Touch works too.
- **Your character** starts in Lumbridge with basic equipment, or on Tutorial Island if you switch that on. Settings has the experience rate, from 1× to 50×.
- **Owner powers** are on to begin with: every `::` command works, and a click on the world map takes you there. Switch them off in Settings to play as an ordinary player.
- **The Bot trial** measures how many bots your device can carry.

## Good to know

- PKers near your level attack you in the Wilderness, so bank what you don't want to lose.
- A newer version installs over this one and keeps your world. Uninstalling the app deletes it.
- The APK is the very one that [run 39](https://github.com/Russianranger/tsps/actions/runs/51644334340) built and tested. Install it only from this page.
- The world itself is the work of [RSPSApp/tsps](https://github.com/RSPSApp/tsps). This app packs it for Android and adds the launcher, the controller support and the hunters.
- This is a fan project and has no connection with Jagex.
