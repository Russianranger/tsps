#!/usr/bin/env node
/**
 * Caps how far the client's WebAssembly modules may grow. Every module names the most memory it can ever use, and a
 * 32-bit web view, which plenty of 64-bit devices have, sets that much of its four gigabytes aside at once, up to one
 * gigabyte for each. The client's bzip2 names two and runs in the page and in its worker: that leaves the game half.
 *
 *   node android/scripts/wasm-memory.mjs <file or folder>...     caps the modules in place, before the client is built
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The largest piece of game data that comes as bzip2 unpacks to 3 MB, and unpacking takes 4 MB more. */
export const MOST_MB = 64;
const PAGES_PER_MB = 16;
const MEMORY_SECTION = 5;

/** The number at `at` and where the next byte is. */
function readNumber(bytes, at) {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
        const byte = bytes[at++];
        value += (byte & 0x7f) * 2 ** shift;
        if (!(byte & 0x80)) return [value, at];
    }
}

/** The most memory a module may use and where it says so; null when it names no limit, which reserves nothing. */
export function memoryLimit(bytes) {
    if (bytes.length < 8 || bytes[0] !== 0 || String.fromCharCode(...bytes.subarray(1, 4)) !== "asm") throw new Error("This is not a WebAssembly module");
    for (let at = 8; at < bytes.length;) {
        const section = bytes[at++];
        let size;
        [size, at] = readNumber(bytes, at);
        if (section === MEMORY_SECTION) {
            const flags = bytes[at + 1]; // after the number of memories, which is one
            const [initial, from] = readNumber(bytes, at + 2);
            if (!(flags & 1)) return null;
            const [most, to] = readNumber(bytes, from);
            return { mb: most / PAGES_PER_MB, initialMb: initial / PAGES_PER_MB, from, to };
        }
        at += size;
    }
    return null;
}

/** Lowers the limit in place and says whether it had to. The number keeps its length, so nothing else moves. */
export function capMemory(bytes, mb = MOST_MB) {
    const limit = memoryLimit(bytes);
    if (!limit || limit.mb <= mb) return false;
    if (limit.initialMb > mb) throw new Error(`The module needs ${limit.initialMb} MB to begin with`);
    let pages = mb * PAGES_PER_MB;
    for (let at = limit.from; at < limit.to; at++) {
        bytes[at] = (pages & 0x7f) | (at < limit.to - 1 ? 0x80 : 0);
        pages >>>= 7;
    }
    return true;
}

export function modulesIn(place) {
    if (!fs.statSync(place).isDirectory()) return [place];
    return fs.readdirSync(place, { recursive: true }).filter((name) => name.endsWith(".wasm")).map((name) => path.join(place, name));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    for (const file of process.argv.slice(2).flatMap(modulesIn)) {
        const bytes = fs.readFileSync(file);
        const before = memoryLimit(bytes);
        const capped = capMemory(bytes);
        if (capped) fs.writeFileSync(file, bytes);
        console.log(`${file}: ${before ? `${before.mb} MB${capped ? `, now ${MOST_MB} MB` : ""}` : "no limit named"}`);
    }
}
