/** What both experiments share: reading the probes, a line of figures every ten seconds, and the sums at the end. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const probe = fs.readFileSync(path.join(here, "probe.js"), "utf8");
export const play = fs.readFileSync(path.join(here, "play.js"), "utf8");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes) => Math.round((bytes ?? 0) / 1048576);

/**
 * `threads()` gives [{ name, run(expression), collect() }] for the page and its workers, `memory()` the process's own
 * figures in kB as a line of text, `act(second)` plays.
 */
export async function watch({ threads, memory, act = async () => {}, seconds }) {
    const page = (await threads())[0];
    const from = Date.now();
    let before = null;
    for (let at = 0; at < seconds; at = Math.round((Date.now() - from) / 1000)) {
        const until = Date.now() + 10_000;
        await act(at).catch((error) => console.log(`  (could not act: ${error.message})`));
        await sleep(Math.max(0, until - Date.now()));
        const parts = [];
        for (const thread of await threads()) {
            const now = await thread.run("globalThis.__probe ? JSON.stringify(__probe.read()) : null").then(JSON.parse).catch(() => null);
            if (!now) { parts.push(`${thread.name}: ?`); continue; }
            const last = before?.[thread.name];
            const rate = (key) => (last ? (now[key] - last[key]) / 10 : 0);
            const heap = await thread.heap().catch(() => ({}));
            parts.push(`${thread.name}: heap ${mb(heap.usedSize)}/${mb(heap.totalSize)}${now.heap ? `/${mb(now.heap.limit)}` : ""} buffers ${heap.backingStorageSize === undefined ? "?" : mb(heap.backingStorageSize)} big alive ${mb(now.live)} allocates ${mb(rate("bytes"))} MB/s copies ${mb(rate("copied"))} MB/s hands over ${mb(rate("handed"))} MB/s${now.puts ? ` stored ${mb(now.stored)} MB in ${now.puts}` : ""}${thread.name === "page" ? ` uploads ${mb(rate("uploads"))} MB/s ${rate("frames").toFixed(0)} fps` : ""}`);
            before = { ...before, [thread.name]: now };
        }
        const place = await page.run("JSON.stringify(window.__place?.() ?? null)").catch(() => "?");
        const builds = await page.run("JSON.stringify(window.__builds ? { ...window.__builds, squares: undefined, bytes: Math.round(window.__builds.bytes / 1048576) } : null)").catch(() => "?");
        console.log(`[${String(Math.round((Date.now() - from) / 1000)).padStart(4)} s] ${await memory()} | ${parts.join(" | ")} | builds ${builds} | ${place}`);
    }
    const report = async (title, by) => {
        console.log(`\n=== ${title}`);
        for (const thread of await threads()) {
            const top = await thread.run(`JSON.stringify(globalThis.__probe?.top(${JSON.stringify(by)}, 14) ?? [])`).then(JSON.parse).catch(() => []);
            for (const site of top) if (site[by] > 1048576) console.log(`${thread.name}: ${mb(site.bytes)} MB in ${site.count}, alive ${mb(site.live)} MB in ${site.liveCount}, largest ${(site.max / 1048576).toFixed(1)} MB\n      ${site.stack.slice(0, 700)}`);
        }
    };
    console.log(`\nSquares built: ${await page.run("JSON.stringify(window.__builds?.squares)").catch(() => "?")}`);
    await report("allocated most", "bytes");
    await report("alive", "live");
    for (const thread of await threads()) await thread.collect().catch((error) => console.log(`no collection in ${thread.name}: ${error.message}`));
    await sleep(3000);
    for (const thread of await threads()) await thread.collect().catch(() => {});
    await sleep(3000);
    console.log(`\nAfter collecting the garbage: ${await memory()}`);
    await report("alive after collecting the garbage", "live");
}
