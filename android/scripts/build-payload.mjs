#!/usr/bin/env node
/**
 * Collects everything the phone runs into one folder, and zips it for the APK's assets:
 *
 *   manifest.json                     id (hash of the contents), commit, cache target
 *   runtime/                          android/runtime: the world process the app starts
 *   server/                           the compiled server, its plugins, its data and only the packages it needs
 *   client/build, client/scripts      the web client's production build and its file server
 *
 * Needs `npm run setup`, a server build (server/dist) and a client build (client/build) first; see android/README.md.
 * The game cache is not included: the app downloads it on first launch, as the server does on a PC.
 *
 *   node android/scripts/build-payload.mjs [--out android/build/payload] [--zip android/build/payload.zip]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { memoryLimit, modulesIn, MOST_MB } from "./wasm-memory.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : path.resolve(process.argv[at + 1]);
};
const OUT = option("out", path.join(REPO, "android", "build", "payload"));
const ZIP = option("zip", null);

/** Packages the server names but the phone replaces or never loads. */
const REPLACED_PACKAGES = new Map([["node-datachannel", path.join(REPO, "android", "runtime", "stubs", "node-datachannel")]]);
/** Named in server/package.json, required by nothing in the server or its plugins (a test checks it stays so). */
const UNUSED_PACKAGES = new Set(["@anthropic-ai/sdk"]);

const PACKAGE_JUNK = /(\.d\.[cm]?ts|\.map|\.md|\.markdown|\.flow|\.tsbuildinfo)$|(^|\/)(\.github|__tests__|docs?|examples?)\//i;
const SERVER_JUNK = /(\.map|\.tsbuildinfo|\.d\.ts|\.md)$/i;
/** One developer's own world, never part of a build. */
const LOCAL_FILES = /(^|\/)(world\.local\.json|world-admin\.token)$/;

function requireBuilt(file, hint) {
    if (!fs.existsSync(path.join(REPO, file))) {
        console.error(`[payload] ${file} is missing. ${hint}`);
        process.exit(1);
    }
}

function copyTree(from, to, keep = () => true) {
    let count = 0;
    const walk = (relative) => {
        for (const entry of fs.readdirSync(path.join(from, relative), { withFileTypes: true })) {
            const child = relative ? `${relative}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(child);
            else if (entry.isFile() && keep(child)) {
                const target = path.join(to, child);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.copyFileSync(path.join(from, child), target);
                count++;
            }
        }
    };
    if (fs.existsSync(from)) walk("");
    return count;
}

/** The installed folder `name` resolves to from `fromDir`, looking up through node_modules as Node does. */
function findPackage(name, fromDir, root) {
    for (let dir = fromDir; ; dir = path.dirname(dir)) {
        if (path.basename(dir) !== "node_modules") {
            const found = path.join(dir, "node_modules", name);
            if (fs.existsSync(path.join(found, "package.json"))) return found;
        }
        if (dir === root) return null;
    }
}

/** Every installed package the server's own dependencies reach. */
function runtimePackages(serverDir) {
    const found = new Set();
    const visit = (names, fromDir, optional) => {
        for (const name of names) {
            if (REPLACED_PACKAGES.has(name) || UNUSED_PACKAGES.has(name)) continue;
            const dir = findPackage(name, fromDir, serverDir);
            if (!dir) {
                if (!optional) throw new Error(`${name} (needed by ${path.relative(serverDir, fromDir) || "server"}) is not installed; run npm run setup`);
                continue;
            }
            if (found.has(dir)) continue;
            found.add(dir);
            const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
            visit(Object.keys(manifest.dependencies ?? {}), dir, false);
            visit(Object.keys(manifest.optionalDependencies ?? {}), dir, true);
        }
    };
    const manifest = JSON.parse(fs.readFileSync(path.join(serverDir, "package.json"), "utf8"));
    // Type packages are listed as dependencies but hold no code.
    visit(Object.keys(manifest.dependencies ?? {}).filter((name) => !name.startsWith("@types/")), serverDir, false);
    return [...found].sort();
}

function hashTree(dir) {
    const hash = createHash("sha256");
    let bytes = 0;
    let files = 0;
    const walk = (relative) => {
        const entries = fs.readdirSync(path.join(dir, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
        for (const entry of entries) {
            const child = relative ? `${relative}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(child);
            else {
                const data = fs.readFileSync(path.join(dir, child));
                hash.update(child).update("\0").update(createHash("sha256").update(data).digest()).update("\n");
                bytes += data.length;
                files++;
            }
        }
    };
    walk("");
    return { id: hash.digest("hex").slice(0, 16), bytes, files };
}

requireBuilt("server/dist/Server.js", "Build the server first.");
requireBuilt("client/build/index.html", "Build the client first.");
requireBuilt("server/node_modules/ws/package.json", "Run npm run setup first.");
for (const file of modulesIn(path.join(REPO, "client", "build"))) {
    if ((memoryLimit(fs.readFileSync(file))?.mb ?? 0) <= MOST_MB) continue;
    console.error(`[payload] ${path.relative(REPO, file)} may grow so far that it does not fit a 32-bit web view. Cap it with android/scripts/wasm-memory.mjs before building the client.`);
    process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const server = path.join(REPO, "server");
const to = (...parts) => path.join(OUT, ...parts);
copyTree(path.join(server, "dist"), to("server", "dist"), (file) => !SERVER_JUNK.test(file));
copyTree(path.join(server, "plugins"), to("server", "plugins"), (file) => !SERVER_JUNK.test(file) && !file.startsWith("imported/"));
for (const folder of ["definitions", "models", "sprites", "regions"]) {
    copyTree(path.join(server, "data", folder), to("server", "data", folder), (file) => !LOCAL_FILES.test(file));
}
for (const seed of ["Bans.txt", "IPBans.txt", "IPMutes.txt", "Mutes.txt"]) {
    fs.mkdirSync(to("server", "data", "saves"), { recursive: true });
    fs.writeFileSync(to("server", "data", "saves", seed), "");
}
for (const file of ["package.json", "target.txt"]) fs.copyFileSync(path.join(server, file), to("server", file));
const packages = runtimePackages(server);
for (const dir of packages) {
    // A package's nested packages are listed on their own when something needs them.
    copyTree(dir, to("server", path.relative(server, dir)), (file) => !PACKAGE_JUNK.test(file) && !file.startsWith("node_modules/"));
}
for (const [name, stub] of REPLACED_PACKAGES) copyTree(stub, to("server", "node_modules", name));

copyTree(path.join(REPO, "client", "build"), to("client", "build"), (file) => !/\.(map|gz|br)$/.test(file) && !file.startsWith("caches/") && !file.startsWith("."));
fs.mkdirSync(to("client", "scripts"), { recursive: true });
fs.copyFileSync(path.join(REPO, "client", "scripts", "serve-build.mjs"), to("client", "scripts", "serve-build.mjs"));

const runtime = path.join(REPO, "android", "runtime");
copyTree(path.join(runtime, "lib"), to("runtime", "lib"));
fs.copyFileSync(path.join(runtime, "host.cjs"), to("runtime", "host.cjs"));
copyTree(path.join(runtime, "plugin"), to("server", "plugins", "tools"));
fs.copyFileSync(path.join(REPO, "LICENSE"), to("LICENSE"));

const { id, bytes, files } = hashTree(OUT);
let commit = process.env.GITHUB_SHA ?? "";
try {
    commit ||= execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
} catch { /* a source archive has no commit */ }
const manifest = { format: 1, id, commit, cacheTarget: fs.readFileSync(path.join(server, "target.txt"), "utf8").trim(), files: files + 1, bytes };
fs.writeFileSync(to("manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`[payload] ${id}: ${files} files, ${(bytes / 1048576).toFixed(1)} MB, ${packages.length} packages`);

if (ZIP) {
    fs.mkdirSync(path.dirname(ZIP), { recursive: true });
    fs.rmSync(ZIP, { force: true });
    execFileSync("zip", ["-q", "-X", "-9", "-r", ZIP, "."], { cwd: OUT, stdio: "inherit" });
    fs.copyFileSync(to("manifest.json"), path.join(path.dirname(ZIP), "payload.json"));
    console.log(`[payload] ${path.relative(REPO, ZIP)}: ${(fs.statSync(ZIP).size / 1048576).toFixed(1)} MB`);
}
