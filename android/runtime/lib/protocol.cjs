"use strict";

// The line protocol between the app and the world process (host.cjs says what the lines are).

const readline = require("node:readline");

const PREFIX = "@tsps ";

/** One event for the app, on a line of its own among the server's log lines. */
function emit(event) {
  process.stdout.write(`${PREFIX}${JSON.stringify({ at: Date.now(), ...event })}\n`);
}

/** The event a line of output holds, or null for an ordinary log line. */
function parseEvent(line) {
  if (!line.startsWith(PREFIX)) return null;
  try {
    return JSON.parse(line.slice(PREFIX.length));
  } catch {
    return null;
  }
}

/** Calls `onCommand` with each JSON line of `input`, and `onClosed` once when it ends. */
function readCommands(input, onCommand, onClosed) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  lines.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let command;
    try {
      command = JSON.parse(text);
    } catch {
      emit({ type: "command-failed", cmd: null, message: "A command must be one line of JSON" });
      return;
    }
    if (command && typeof command === "object") onCommand(command);
  });
  lines.on("close", () => onClosed?.());
  return lines;
}

module.exports = { PREFIX, emit, parseEvent, readCommands };
