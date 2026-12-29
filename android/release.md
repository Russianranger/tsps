# TSPS 0.1.63 for Android

An offline world in one app: the game server, the bots who live in it and the client to play it with, all on your device.

## New since 0.1.44

- **The second screen**: on a handheld with two, such as the AYN Thor, the other one shows the game's side panels for your fingers. The inventory is always there, and next to it your equipment, prayers, spells, skills, quests and more. Tap to use something, hold for its menu, drag to move it. The last tab lists the bots, where they are and what they are doing; with Owner powers you can go to them or bring them to you. The controller works the game whichever screen you touched last, and Settings has a switch.
- **The world as of 28 December**: some 900 changes that RSPSApp/tsps has made in three days. More than a hundred quests follow the original more closely, with their lines, scenes and music. So do Chambers of Xeric, Tombs of Amascut, Theatre of Blood, Sailing and the player-owned house.
- **Faster teleports**: the place you go to is built while the animation still plays.
- **A sharper minimap**, drawn anew for every zoom.
- **Typing on the screen's keyboard**: every letter gets into the chat line, and only once.
- **Backups**: *Save a backup* in Settings puts your characters and settings into one small file, wherever you like. *Restore* brings them back from it, on another device too. Before an update and before a restore the app also makes a copy by itself, and it keeps the last five.
- **Another name for your character**: *Rename* in Settings, as often as you like. Levels, items and quests stay as they are.
- **More than one character**: *Characters* in Settings lists everybody you have played, and starts new ones.
- **Graphics**: Auto, Low, Medium or High, in Settings. Auto is what the game did so far. Medium is sharper, sees further and draws 60 frames a second; High goes as far as the screen does and empties the battery faster.

It installs over older versions and keeps your world.

## Install

1. Download **TSPS-0.1.63.apk** under Assets below and open it on the device. Android asks once whether your browser or file manager may install apps.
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
- A newer version installs over an older one and keeps your world. Uninstalling the app deletes it, so save a backup first.
- The APK is the very one that [run 63](https://github.com/Russianranger/tsps/actions/runs/52439000452) built and tested. Install it only from this page.
- The source is on the [`main` branch](https://github.com/Russianranger/tsps/tree/main/android) of this repository.
- The world itself is the work of [RSPSApp/tsps](https://github.com/RSPSApp/tsps). This app packs it for Android and adds the launcher, the controller support and the hunters.
- This is a fan project and has no connection with Jagex.
