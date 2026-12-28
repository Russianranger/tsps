"use strict";

// A copy of a running world, for a backup (app/src/main/java/.../Backups.kt). The files of a stopped one can be taken as
// they are; those of a database in use cannot, and most of what it holds is in the journal beside it.

const fs = require("node:fs");
const path = require("node:path");

/** The parts of a database other than itself, and what the server is still writing. */
const PASSING = /(-wal|-shm|\.tmp|\.pid)$/;

function copyDatabase(from, to) {
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(from, { readOnly: true });
  try {
    database.exec(`VACUUM INTO '${to.replaceAll("'", "''")}'`);
  } finally {
    database.close();
  }
}

function copyFolder(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) copyFolder(source, target);
    else if (!entry.isFile() || PASSING.test(entry.name)) continue;
    else if (entry.name.endsWith(".sqlite")) copyDatabase(source, target);
    else fs.copyFileSync(source, target);
  }
}

/** Copies the saves and the settings of a world (prepare.cjs) as they are on disk now, and returns the folder with them. */
function copyWorld(world) {
  fs.rmSync(world.copyDir, { recursive: true, force: true });
  copyFolder(world.savesDir, path.join(world.copyDir, "saves"));
  copyFolder(path.dirname(world.settingsFile), path.join(world.copyDir, "config"));
  return world.copyDir;
}

module.exports = { copyWorld };
