# TSPS for Android

One app that holds the whole game: the server, its bots and the web client, on the device, without internet after
the first start. It is built to answer one question first: how many bots does a handheld carry?

Everything lives in `android/`. Outside it the app adds [`android.yml`](../.github/workflows/android.yml) and its bots'
plans and scripts in [`server/plugins/bots`](../server/plugins/bots) with their tests. Of the server it changes a few lines
only, so merging upstream stays easy: two tables that kept every bot who left in memory (`SkillingTimer.js`,
`Wilderness.plugin.js`), and the name a client gets at login, which is now the one the character goes by (`NetworkBuilder.ts`).
The world is that of [RSPSApp/tsps](https://github.com/RSPSApp/tsps) as of 2026-12-28 (`44797fcd`).

## Get the app

Download the APK from the [latest release](https://github.com/Russianranger/tsps/releases/latest) and open it on the device
(64-bit ARM, Android 10 or later). The first start downloads the game data (215 MB) from
[OpenRS2](https://archive.openrs2.org) to the device; the APK does not contain it.

Every push to `android-test-app` builds and tests the next version: open the latest **Android test app** run under Actions,
download `TSPS-android-arm64` and unzip it. When a job was repeated, the page shows only the files of that second attempt; the
others are on the page of the first.

Releases come from `main`, which holds what is published. To publish a version that has passed, bring `main` up to it, put its
number and what is in it into [`release.md`](release.md) and push that to `main`, before the code changes again.
[`android-release.yml`](../.github/workflows/android-release.yml) takes the APK of that version's run as it is and makes the
release; a later change of the text only changes the release's notes. Pushed to `android-test-app` first, the same text makes a
draft of the release: the APK to try, for the eyes of those who may write to this repository only.

Every version is signed with the app's own key, so a new one installs over the last and keeps its world. The key is the
repository secret `TSPS_SIGNING_KEY` and its certificate is `signing/certificate.pem`; neither may ever change, or Android
refuses the update. Versions up to 0.1.35 had the public key in `signing/test.keystore`.
[`scripts/sign.mjs`](scripts/sign.mjs) adds the proof that the new key follows it, so they update too; Android 10 to 12 keep
going by the old one. Without the secret, as in a fork, a build has the test key only and cannot be published from here.

## How it fits together

```
launcher (ui/, a web page)  ──┐ asks and is told              the game (client/, as upstream has it)
LauncherActivity              │                               GameActivity, a web view
                              ▼                                     │ http :43580, ws :43594
WorldService, a foreground service in its own process               │ on 127.0.0.1 only
        │ one JSON line at a time, over stdin and stdout            ▼
        └────────────►  Node.js running runtime/host.cjs  ─  the game server and the client's file server
```

| Folder | What it is |
| --- | --- |
| `app/` | The Android side, in Kotlin: starting, stopping and watching the world, and the three screens |
| `ui/` | The launcher's interface: a component kit, a pixel town and the screens built from them |
| `runtime/` | What runs in Node.js around the unchanged server: control lines, saves, the download, the bot trial |
| `scripts/` | Building the payload and Node.js for the phone, and the tests CI runs |
| `art/` | The icon as text, one character a pixel, and the script that turns it into images |

The engine (server, client and data) is unpacked once for each build into `files/engine/<id>`. The world (characters,
game data, logs) lives in `files/world`, which no update touches.

The launcher, the game and the world each have a process of their own, so that none can stall another or take it down.
Android ends any app with a web view when Google Play services restarts, for one; the world goes on, and the launcher
finds it again when it is opened. When only the game's page crashes, the game opens again by itself and signs in as
before; if that was in the middle of a fight, the world keeps the character for up to a minute first, and the game asks
until it is let in. Swiping the app away saves the world and stops it.

Tutorial Island is off until it is switched on in Settings. Characters then start in Lumbridge, and
`AndroidStarterKit.plugin.js` gives each of them, once, the equipment that players leave the island with.

*Owner powers* make the character a developer of the server, who may use every `::` command and goes wherever he clicks
on the world map. The server also spares a developer: hits show on him and take no health, and he loses nothing when he
dies. `AndroidOwner.plugin.js` has him hurt and die like anyone, until he types `::mortal` or logs in again, and takes
the rank back once the switch is off.

## Names and characters

A character is known to the server by the name it was made with, and shows another once it has been given one: the server's
own [display names](../docs/display-names.md), in `saves/display-names.json`. *Rename* in Settings gives it one, and nothing
else changes. A running world does that itself (`rename` in `runtime/host.cjs`), and everybody sees it at once. With the world
stopped, `Characters.kt` writes the file by the same rules. OSRS lets a name change once in 28 days and keeps the old one from
others for 35; here both are 0 (`runtime/lib/prepare.cjs`), for `::displayname` in the game too, unless the world panel says
otherwise.

*Characters* lists everybody who has been saved, from a copy of the server's database, and starts new ones. All of them have
the same password, a random one that the launcher keeps. `AndroidNameWindow.plugin.js` moves the game's own window to change a
name to where a small screen shows all of it.

## Backups

*Save a backup* in Settings makes one zip file, about 100 KB to begin with, and hands it to Android's file picker. In it are the
world's `saves` and `config` and, first of all, `backup.json`: the launcher's settings with the characters' password, and what
the launcher shows of a backup before it restores one. The game's data (215 MB) is not in it, and neither is what the client
keeps for itself, such as its plugins' settings.

- **A running world** makes the copy itself (`runtime/lib/copy.cjs`): it saves everybody, then copies the files, the database
  with SQLite's `VACUUM INTO`. Copied as a file it would be nearly empty, for the server leaves what it writes in the journal
  beside it.
- **A restore** puts the whole of it in the place of the world, which has to be stopped. On another model of device the
  settings for memory and graphics stay as they are there.
- **By itself** the app keeps a copy of the world before another version of the app first starts it, and before a restore: the
  last five, in `files/backups`. *Restore* lists them. They go with the app when it is uninstalled.

`Backups.kt` does all of it but the asking, which is in `LauncherActivity.kt`.

The server has a history of its own for each character: every save of the last day, one an hour for a week and one a day for a
month. With Owner powers `::rollback Wayfarer 2h` goes back to one ([player saves](../docs/player-saves.md)).

## The interface

`npm ci --prefix android`, then `npm run ui --prefix android` opens the launcher at http://localhost:5180 with a
pretend device, so it can be worked on in a browser. `?world=running&bots=50`, `?world=first`, `?world=failed` and
`&screen=trial&trial=done` jump straight to a state (`ui/src/native/mock.ts`).

- **A new screen** is a component in `ui/src/screens/` and one line in `screens/index.ts`.
- **The kit** (`ui/src/kit`): `Button`, `Panel`, `Choice`, `Toggle`, `Pick`, `Meter`, `Table`, `RawText`, `Dialog`, `Ask` for
  a line of text, and `say`/`complain` for short notes. Surfaces, colours and the pixel size are variables at the top of `kit.css`.
  Every control can be reached with a D-pad, and the shoulder buttons turn the tabs.
- **Colour means something**: green is the way forward (one button a screen), gold is where you are, red warns.
- **Something new from Android** is a case in `LauncherActivity.answer`, or in `answerSlowly` when it reads or writes files,
  and a line in `Requests` (`native/types.ts`); a screen then calls `request("name", ...)`.
- **The town** (`ui/src/pixel/town.ts`) is the world's status: mist until the game data is there, night while stopped,
  dawn while starting, day with one figure a bot, dusk while saving, a storm after a failure. The windmill labours when
  ticks get long.
- **Icons** are drawn as text in `pixel/icons.ts`, the app's mark in `art/scimitar.txt` and the mouse pointer in
  `art/pointer.txt` (`python3 android/art/make-art.py`).

## Controllers

To the game a controller is a mouse and a keyboard. The right stick moves the mouse, R2 is its left button and L2 its
right one, and the left stick turns the camera. The other buttons press keys: the launcher's *Controls* screen shows
which, and changes them.

[`controls.json`](app/src/main/assets/controls.json) lists everything a button can do and what each does to begin with,
for the app and for that screen, so **a new action** for a key is one line there. `key` is Android's code for it and
`scan` Linux's number for its place on a keyboard; a web page asks for both. In the client's mobile layout no key opens
a panel or the world map, so `game` calls a function of `pad.js` for those instead.

- `Pad.kt` and `PadLayout.kt` find out what a controller is doing, whichever way its maker built it; `Controller.kt` does
  what its buttons are set to.
- `Mouse.kt` and `Keyboard.kt` send the web view the events a real mouse and keyboard would, so the client is unchanged
  and anything it learns to do with a mouse works here too.
- Keys turn the camera at one speed only, so `pad.js` shows the page a gamepad: the client turns the camera with the
  right stick of one, the faster the further it is pushed. `Camera.kt` falls back to the arrow keys without that.
- `pad.js` is the only place that knows the client's insides. After an update from upstream the emulator test says
  whether they are still the same.

If a stick or a trigger does nothing, look in *Log* for the line `Controller:`, or share a problem report: both say what
the controller is, which axes it has, and which of them the app took for the right stick. When you leave the game, the log
also says how often the controller has clicked and how many clicks the game's page has heard.

## The second screen

On a handheld with two screens, such as the AYN Thor, the other one shows the game's side panels for the fingers: the
inventory always, beside it the panel chosen with the stones below, the gauges for health, prayer, run and special attack
above them, and a list of the bots, where they are and what they do. A long touch opens the menu that a right click opens.
The first screen keeps the world, the chat and the map, and all that was there before. *Second screen* in Settings switches it
off; a device with one screen has neither the switch nor any of what follows.

- [`SecondScreen.kt`](app/src/main/java/io/github/russianranger/tsps/SecondScreen.kt) finds a screen made for fingers: one that
  is built in, or else small. A television is left alone.
- Android gives the focus, and with it the controller, to the screen that was touched last; on a Thor its *Focus Mode* can also
  lock it to one of them. So the window on the second screen takes the controller when it comes there, and hands everything on
  to the game: one that refused it would leave it to the home screen behind. The keyboard on the screen always belongs to the
  first one, for the chat.
- [`Focus.kt`](app/src/main/java/io/github/russianranger/tsps/Focus.kt) has the game take the focus back once the finger is gone,
  and when it is there without one, because Android gives the app in use more of the processor, on many devices more cores as
  well. A device that insists is left alone after three tries. When you leave the game, the log says for how long it was the app in
  use, which cores it had meanwhile, and how many frames a second it drew.
- What it shows is a window that the game's own page opens (`pad.js`), so both screens are one client with one connection.
- [`client/game/secondScreen`](../client/game/secondScreen) is that window: `SecondScreenPage.tsx` the page, `SecondScreen.ts`
  the panels in it. These are the game's own panels, drawn by its own widget renderer on a second canvas, and only when
  something in them has changed. Touches go through the client's own handling of clicks, with a pointer of their own. One line
  in `client/index.tsx` brings it in; the client has no other change.
- `SecondScreen.ts` reaches into the client's widget classes, so an update from upstream can break it.
  `scripts/client-test.mjs` says so: it wields, switches, drags and opens menus there and looks at what became of it.

To try it on one screen, sign in with a desktop browser and run `openSecondScreen(window.open("", "", "popup"))` in its console.

## Room for the game's page

Plenty of 64-bit devices run web pages in a 32-bit process, because *Android System WebView* asks for one: the version
of Android 13 did unless it was built otherwise. Such a page has 4 GB of addresses to live in, however much memory the
device has, and Android's own runtime is in there too. A problem report says which kind a device has
(`WebView 109.0.5414.123 (32-bit)`).

A WebAssembly module names the most memory it may ever use, and a 32-bit page sets that aside at once, up to 1 GB each.
The client's bzip2 names 2 GB and runs twice, which left the game too little: it crashed after half a minute.
`scripts/wasm-memory.mjs` lowers that to 64 MB in `client/node_modules` before the client is built, and
`build-payload.mjs` refuses a client with a module that names more. `scripts/client-32bit-test.mjs` plays in such a page.

## Graphics

The client has four presets, in its Performance plugin (the wrench in the game): Auto, Low, Medium and High. On a handheld Auto
means 30 frames a second, a scene at half the screen's resolution and a view of 12 tiles; Medium 60 frames, nearly the whole
resolution and 20 tiles; High as many frames as the screen shows and 25 tiles. *Graphics* in Settings passes the choice on in
the game's address, and `pad.js` puts it where the client keeps its own, before the client starts or while it runs. Auto leaves
whatever has been chosen in the game.

### WebGL and WebGPU

The client can draw the game either way, and left to itself it takes WebGPU wherever a web view has it: from version 121 on,
with [Android 12 and a Qualcomm or ARM graphics chip](https://developer.chrome.com/blog/new-in-webgpu-121). That is the newer
way, and not every chip's driver is up to it: on the Adreno 830, which the AYN Odin 3 has, others have found wrong pictures and
crashes with it. The app has only ever run with WebGL on a real device.

So the app names the way in the game's address (`&renderer=webgl`), and that settles it, whatever the web view has and
whatever the client's own GPU plugin is set to. Settings has a switch for WebGPU, greyed out where the web view has none. An
open game is opened anew when it changes. The log says which way the game is drawn: `[client] [renderer] using webgl`.

## Bots

There are four kinds, and the launcher's *Bots* screen sets how many of each. Every kind is a plan in
`server/plugins/bots/plans`; the app runs copies of it, 25 bots each, through `bots:control`, as `::bots` runs plans.

- **Townsfolk** (`offline-towns`) walk about, chop, mine and fish in the towns.
- **Hunters** (`offline-hunters`) kill monsters, from the cows of Lumbridge to the green dragons of the Wilderness: they
  eat when hurt, bury the bones, fight back when a player attacks them, and log out after half an hour or when their food
  is gone. Another then takes the place. Their script is `bot-scripts/HuntMonsters.script.js`.
- **PKers** (`offline-pkers`) fight each other, the hunters and you, in the Wilderness only. They play the server's own PvP
  script and kits, and leave when their food is gone (`bot-scripts/PkTrip.script.js`). A PKer can only attack players near
  his own combat level, so wherever a player goes in the Wilderness ten more turn up on top of the 25, from beginners in
  iron to level 126.
- **Boss teams** (`offline-bosses`) take on bosses with the server's own scripts for them, trip after trip: four go to
  General Graardor, five to the Corporeal Beast, four each to Zalcano, the Wintertodt and Tempoross, two to the Barrows and
  one each to the Giant Mole and Scurrius. The launcher has a switch for all 25 of them, which is off to start
  with: there is one of each boss, so there are never two copies.

To change who they are, where they go and what they wear, edit those files; no code decides it.

The bot trial (`runtime/lib/trial.cjs`) runs the world with 0, 25, 75 and 150 bots, a copy of each plan but the boss
teams' in turn. For each
step it waits until they have settled, then measures a minute of ticks. *Comfortable* means 95 of 100 ticks within 200 ms
and none past 600; *playable* within 400 ms with at most 1 in 100 late; anything else is *struggling*. The report the app
shares has the device's free memory, temperature and the game's frame rate for each step.

The world's JavaScript heap starts at about 770 MB, and each bot adds 5 to 6 MB with the monsters it wakes. Its limit
(Settings, *Memory for the world*) is 2 GB on devices with 8 GB or more and 1.5 GB on others; 1.5 GB holds about 100 bots.
The process takes a few hundred MB more than its heap.

## Build it yourself

Needs Node.js 22.16 or later, JDK 17 and the Android SDK with an NDK (`ANDROID_HOME`).

```bash
npm run setup && (cd server && yarn build)
node android/scripts/wasm-memory.mjs client/node_modules/@foxglove/wasm-bz2/wasm  # room in a 32-bit web view, see above
(set -a; . android/client.env; cd client && yarn build)              # the client, set up for a world on this device
node android/scripts/build-payload.mjs --zip android/build/assets/payload.zip
node android/scripts/build-native.mjs                                # Node.js for Android, pinned in node-runtime.json
npm ci --prefix android && npm run ui:build --prefix android
(cd android && ./gradlew :app:assembleDebug)                         # app/build/outputs/apk/debug
```

Node.js comes from [Digital Democracy's builds of nodejs-mobile](https://github.com/digidem/nodejs-mobile), because the
original project stopped at version 18 and the server needs 22.16 or later (`node:sqlite`). `node-runtime.json` pins the
file by its checksum.

## What CI checks

1. Unit tests of the runtime, the app and the interface, and pictures of every launcher screen (`launcher-shots`).
2. The server's own rules for bot scripts and plans, and the full world on a PC: boot, 0 to 150 bots, whether hunters and
   PKers find their fights, saving, a second start (`world-results`).
3. The real client signing in with every other host out of reach, a new name while it plays, a fight to the death, a PKer
   attacking in the Wilderness, the second screen's panels in a second window, the world drawn with WebGL and with WebGPU in a
   browser that has both, and a start of that world's backup in another place, without Owner powers (`client-shots`); then a
   round of ten towns in a 32-bit Chromium 109 with as much of its room taken as Android takes (`client-shots-32bit`).
4. The APK on Android 13 and 15 emulators: update from the test key, start, play by touch and with virtual controllers of
   three makes, on two screens, a crash of the page, a new name, the switches for graphics, a backup through Android's file
   picker, trial, stop, swipe away. Then the app is uninstalled and installed again, and the backup brings the world back
   (`emulator-shots-13` and `-15`).

## Not there yet

- The full Quest Helper, which is a Java program.
- 32-bit devices.
