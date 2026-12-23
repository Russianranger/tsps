/** The largest pieces of the game data by how they are packed. node android/lab/groups.mjs <cache folder> */
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
const data = fs.openSync(path.join(dir, "main_file_cache.dat2"));
const header = Buffer.alloc(32);
const largest = { 0: [], 1: [], 2: [] };
let count = 0;
for (const name of fs.readdirSync(dir)) {
    const index = Number(/^main_file_cache\.idx(\d+)$/.exec(name)?.[1] ?? NaN);
    if (!Number.isFinite(index)) continue;
    const entries = fs.readFileSync(path.join(dir, name));
    for (let archive = 0; archive * 6 < entries.length; archive++) {
        const size = entries.readUIntBE(archive * 6, 3);
        const sector = entries.readUIntBE(archive * 6 + 3, 3);
        if (!size || !sector) continue;
        fs.readSync(data, header, 0, 32, sector * 520);
        const at = archive > 0xffff ? 10 : 8;
        const packing = header[at];
        const unpacked = packing ? header.readUInt32BE(at + 5) : header.readUInt32BE(at + 1);
        count++;
        if (!largest[packing] || unpacked > 2 ** 28) continue; // encrypted lengths are nonsense
        largest[packing].push({ index, archive, size, unpacked });
    }
}
console.log(`${count} pieces`);
for (const [packing, name] of Object.entries({ 0: "not packed", 1: "bzip2", 2: "gzip" })) {
    const top = largest[packing].sort((a, b) => b.unpacked - a.unpacked);
    console.log(`${name}: ${top.length}; largest ${top.slice(0, 6).map((each) => `${each.index}/${each.archive} ${(each.size / 1048576).toFixed(2)} -> ${(each.unpacked / 1048576).toFixed(2)} MB`).join(", ")}`);
}
