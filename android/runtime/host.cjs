"use strict";

// The whole offline world in one Node process: the game server, the web client's files and a
// control channel for the app. The Android service starts it as a child process
// (`node host.cjs --config <file>`); CI starts it the same way on a PC. They talk in lines:
//
//   stdin   one JSON command a line: {"cmd":"stop"} {"cmd":"population","townsfolk":50,"hunters":25,"pkers":0,"bosses":25}
//           {"cmd":"trial","steps":[0,25,75,150],"settleSeconds":20,"measureSeconds":60}
//           {"cmd":"trial-cancel"} {"cmd":"bots"} {"cmd":"rename","login":"Wayfarer","name":"Sir Pixel"} {"cmd":"copy"}
//   stdout  the server's own log, and lines starting with "@tsps " that hold one JSON event each
//           (hello, phase, progress, ready, metrics, population, trial, bots, renamed, copied, stopping, stopped, fatal)
//
// When stdin closes the app is gone, so the world saves and stops as if it had been told to.

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { emit, readCommands } = require("./lib/protocol.cjs");
const { prepareWorld, writeCacheManifest, keepWorldSettings } = require("./lib/prepare.cjs");
const { ensureCache } = require("./lib/cache.cjs");
const { runTrial } = require("./lib/trial.cjs");
const { copyWorld } = require("./lib/copy.cjs");
const { inWords } = require("./lib/whereabouts.cjs");

const HOST = Symbol.for("tsps.android.host");
const METRICS_EVERY_MS = 5_000;
const startedAt = performance.now();
const sinceStart = () => Math.round(performance.now() - startedAt);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** How far this process got: `told` once the app knows why it ended. */
const life = { ready: false, stopping: false, told: false };

function fail(where, message) {
  if (life.told) return;
  life.told = true;
  emit({ type: "fatal", where, message });
}

function readConfig(argv) {
  const at = argv.indexOf("--config");
  if (at < 0 || !argv[at + 1]) throw new Error("Usage: node host.cjs --config <file.json>");
  const given = JSON.parse(fs.readFileSync(argv[at + 1], "utf8"));
  if (!given.dataDir) throw new Error("The config needs a dataDir");
  return {
    session: "", worldName: "Offline world", owner: "", ownerPowers: true, townsfolk: 0, hunters: 0, pkers: 0, bosses: 0, xpRate: null,
    gamePort: 43594, clientPort: 43580, panelPort: 43581, panelToken: "", tutorial: true, ...given,
    engineDir: given.engineDir ?? path.resolve(__dirname, ".."),
  };
}

/** The server ends the process itself when it cannot start; the app still gets told why. */
function reportEarlyExit() {
  let lastError = "";
  const write = process.stderr.write;
  process.stderr.write = function rememberError(chunk, ...rest) {
    const line = String(chunk).trim().split("\n")[0];
    if (line) lastError = line.slice(0, 300);
    return write.call(this, chunk, ...rest);
  };
  process.on("exit", (code) => {
    if (code !== 0 && !life.ready && !life.stopping) fail("server", lastError || `The server stopped with code ${code}`);
  });
}

/** What `yarn start:prod` turns off, and what a phone has no use for. An app setting can still override each. */
function serverEnvironment(config) {
  return {
    NODE_ENV: "production",
    BOT_RUNTIME_EVENT_LOGGING: "0", BOT_RUNTIME_TELEMETRY_ENABLED: "0", BOT_TASK_PROFILER_ENABLED: "0",
    TASK_SLOW_WARN_ENABLED: "0", PROJECTILE_DEBUG: "0", MAGIC_CAST_DEBUG: "0",
    QUEST_HELPER_AUTOSTART: "0", // the full Quest Helper is a Java program
    WEBSOCKET_PORT: String(config.gamePort), WEBSOCKET_BIND_HOST: "127.0.0.1",
    WORLD_ADMIN_PORT: String(config.panelPort), WORLD_ADMIN_BIND: "127.0.0.1",
    ...(config.panelToken ? { WORLD_ADMIN_TOKEN: config.panelToken } : {}),
    ...(config.ownerPowers && config.owner ? { DEV_USERNAME: config.owner } : {}),
    ...(config.env ?? {}),
  };
}

/** The client's file server on a thread of its own, so loading the client never waits for a game tick. */
function startFileServer(config, cachesDir) {
  const script = path.join(config.engineDir, "client", "scripts", "serve-build.mjs");
  const worker = new Worker(script, {
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(config.clientPort), CACHE_DIR: cachesDir },
  });
  worker.on("error", (error) => fail("client files", error.message));
  worker.unref();
  return worker;
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => { socket.destroy(); resolve(true); });
    socket.setTimeout(1_000, () => { socket.destroy(); resolve(false); });
    socket.on("error", () => resolve(false));
  });
}

async function waitForPort(port, what, limitMs) {
  const deadline = Date.now() + limitMs;
  while (!(await portOpen(port))) {
    if (Date.now() > deadline) throw new Error(`${what} did not open port ${port}`);
    await sleep(150);
  }
}

async function refuseBusyPorts(config) {
  for (const [port, what] of [[config.gamePort, "The game"], [config.clientPort, "The client"]]) {
    if (await portOpen(port)) throw new Error(`${what} port ${port} is in use by another app. Stop it and try again.`);
  }
}

async function main() {
  const config = readConfig(process.argv);
  const manifest = JSON.parse(fs.readFileSync(path.join(config.engineDir, "manifest.json"), "utf8"));
  emit({ type: "hello", session: config.session, pid: process.pid, node: process.version, platform: `${process.platform}-${process.arch}`, engine: manifest.id, commit: manifest.commit });

  emit({ type: "phase", phase: "preparing" });
  await refuseBusyPorts(config);
  const world = prepareWorld(config);
  try {
    // Compiled code from the last start: the 3,800 modules load noticeably faster the second time. Kept with the
    // engine, whose files it is made from, so that it goes when the engine does.
    require("node:module").enableCompileCache?.(path.join(config.engineDir, "compile-cache"));
  } catch { /* only a speed-up */ }
  Object.assign(process.env, serverEnvironment(config));

  let trial = null;
  let Server = null;
  reportEarlyExit();
  const host = () => globalThis[HOST];

  const stop = (reason) => {
    if (life.stopping) return;
    life.stopping = true;
    trial?.abort();
    emit({ type: "stopping", reason });
    if (!life.ready) {
      // Nobody has been in this world yet, so there is nothing to save.
      emit({ type: "stopped", saved: true, uptimeMs: sinceStart() });
      setImmediate(() => process.exit(0));
      return;
    }
    Server.shutdown(`app: ${reason}`, {
      afterPersist: () => { keepWorldSettings(world); emit({ type: "stopped", saved: true, uptimeMs: sinceStart() }); },
      onCancelled: (why) => { life.stopping = false; emit({ type: "stop-failed", message: why }); },
    });
  };

  const commands = {
    stop: () => stop("asked to stop"),
    population: async ({ cmd: _, ...counts }) => emit({ type: "population", ...(await host().setPopulation(counts)) }),
    bots: () => emit({ type: "bots", bots: host().bots().map(inWords) }),
    trial: async (options) => {
      if (trial) throw new Error("A bot trial is already running");
      trial = new AbortController();
      try {
        await runTrial({ ...options, host: host(), emit, signal: trial.signal, saveTo: path.join(world.logsDir, "bot-trials") });
      } finally {
        trial = null;
      }
    },
    "trial-cancel": () => trial?.abort(),
    rename: ({ login, name }) => emit({ type: "renamed", ...host().rename(login, name) }),
    copy: async () => {
      await host().save();
      keepWorldSettings(world);
      emit({ type: "copied", folder: copyWorld(world) });
    },
  };
  readCommands(process.stdin, async (command) => {
    const run = commands[command.cmd];
    try {
      if (!run) throw new Error(`Unknown command ${command.cmd}`);
      if (command.cmd !== "stop" && !host()) throw new Error("The world has not started yet");
      await run(command);
    } catch (error) {
      emit({ type: "command-failed", cmd: command.cmd, message: error.message });
    }
  }, () => stop("the app went away"));

  let step = "preparing";
  const enter = (phase) => { if (phase !== step) emit({ type: "phase", phase: (step = phase) }); };
  await ensureCache(world, { report: ({ phase, done, total }) => { enter(phase); emit({ type: "progress", phase, done, total }); } });

  enter("loading");
  writeCacheManifest(world);
  startFileServer(config, world.cachesDir);
  process.chdir(world.serverDir); // the server reads its settings from here as soon as it is loaded
  ({ Server } = require(path.join(world.serverDir, "dist", "Server.js")));
  await Server.main(["1"]);

  enter("opening");
  await Promise.all([waitForPort(config.gamePort, "The game server", 30_000), waitForPort(config.clientPort, "The client's file server", 30_000)]);
  life.ready = true;
  emit({ type: "ready", bootMs: sinceStart(), gamePort: config.gamePort, clientPort: config.clientPort, panelPort: config.panelPort, ownerPowers: config.ownerPowers });

  const { townsfolk, hunters, pkers, bosses } = config;
  await commands.population({ townsfolk, hunters, pkers, bosses }).catch((error) => emit({ type: "command-failed", cmd: "population", message: error.message }));
  let from = Date.now();
  setInterval(() => {
    const now = Date.now();
    emit({ type: "metrics", ...host().stats(from) });
    from = now;
  }, METRICS_EVERY_MS).unref();
}

main().catch((error) => {
  console.error(error);
  fail("start", error.message);
  setImmediate(() => process.exit(1));
});
