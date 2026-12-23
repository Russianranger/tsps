#!/usr/bin/env node
/**
 * Node.js for the phone: downloads the pinned build (node-runtime.json), checks it, and compiles the small program
 * that starts it (app/src/main/cpp/node_main.cpp) with the Android NDK. Gradle packs android/build/jniLibs.
 *
 *   node android/scripts/build-native.mjs [--abis arm64-v8a,x86_64] [--ndk <folder>]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ANDROID = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
};
const TRIPLES = { "arm64-v8a": "aarch64-linux-android", x86_64: "x86_64-linux-android" };
const API = 29; // app/build.gradle.kts minSdk
const run = (command, args) => execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1048576 });

function findNdk() {
    const named = option("ndk", process.env.ANDROID_NDK_LATEST_HOME ?? process.env.ANDROID_NDK_HOME);
    if (named) return named;
    const all = path.join(process.env.ANDROID_HOME ?? "", "ndk");
    const newest = fs.existsSync(all) ? fs.readdirSync(all).sort((a, b) => parseInt(b) - parseInt(a))[0] : null;
    if (!newest) throw new Error("No Android NDK found: set ANDROID_HOME, or pass --ndk <folder>");
    return path.join(all, newest);
}

async function download(runtime, file) {
    const check = () => fs.existsSync(file) && createHash("sha256").update(fs.readFileSync(file)).digest("hex") === runtime.sha256;
    if (check()) return;
    console.log(`[native] Node.js ${runtime.version} for Android from ${runtime.source}`);
    const response = await fetch(runtime.url);
    if (!response.ok) throw new Error(`${runtime.url} answered HTTP ${response.status}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    if (!check()) throw new Error(`${path.basename(file)} is not the file node-runtime.json names (its checksum differs)`);
}

const runtime = JSON.parse(fs.readFileSync(path.join(ANDROID, "node-runtime.json"), "utf8"));
const archive = path.join(ANDROID, "build", "download", path.basename(runtime.url));
await download(runtime, archive);
const inside = run("unzip", ["-Z1", archive]).split("\n");

const tools = path.join(findNdk(), "toolchains", "llvm", "prebuilt", process.platform === "darwin" ? "darwin-x86_64" : "linux-x86_64");
const out = path.join(ANDROID, "build", "jniLibs");
fs.rmSync(out, { recursive: true, force: true });
for (const abi of option("abis", "arm64-v8a,x86_64").split(",")) {
    const triple = TRIPLES[abi];
    const library = inside.find((name) => name.endsWith(`/${abi}/libnode.so`) || name === `${abi}/libnode.so`);
    if (!triple || !library) throw new Error(`The Node.js build has no ${abi}; it holds:\n${inside.filter((name) => name.endsWith(".so")).join("\n")}`);
    const folder = path.join(out, abi);
    fs.mkdirSync(folder, { recursive: true });
    run("unzip", ["-q", "-o", "-j", archive, library, "-d", folder]);
    run(path.join(tools, "bin", "clang++"), [
        `--target=${triple}${API}`, "-std=c++20", "-O2", "-Wall", "-fPIE", "-pie", path.join(ANDROID, "app", "src", "main", "cpp", "node_main.cpp"),
        "-L", folder, "-lnode", "-Wl,-z,max-page-size=16384", "-s", "-o", path.join(folder, "libtsps_node.so"),
    ]);
    const dynamic = run(path.join(tools, "bin", "llvm-readelf"), ["-d", path.join(folder, "libnode.so"), path.join(folder, "libtsps_node.so")]);
    const needed = [...new Set([...dynamic.matchAll(/\(NEEDED\).*\[(.+?)\]/g)].map((match) => match[1]))];
    if (needed.includes("libc++_shared.so")) {
        run(path.join(tools, "bin", "llvm-strip"), ["--strip-unneeded", "-o", path.join(folder, "libc++_shared.so"), path.join(tools, "sysroot", "usr", "lib", triple, "libc++_shared.so")]);
    }
    const sizes = fs.readdirSync(folder).map((name) => `${name} ${(fs.statSync(path.join(folder, name)).size / 1048576).toFixed(1)} MB`);
    console.log(`[native] ${abi}: ${sizes.join(", ")}; needs ${needed.join(" ")}`);
}
