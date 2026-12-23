/** Starts a packaged world (build-payload.mjs) as the Android service does, for the CI tests. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const { parseEvent } = createRequire(import.meta.url)("../runtime/lib/protocol.cjs");

export const option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
};

/**
 * { events, waitFor(test, limitMs), send(command), stop(), exit }. `log` gets every line of the server's own output.
 */
export function startWorld({ engine, data, heapMb = 1536, config = {}, log = () => {}, node = process.execPath }) {
    fs.mkdirSync(data, { recursive: true });
    const file = path.join(data, "host.json");
    fs.writeFileSync(file, JSON.stringify({ dataDir: path.resolve(data), session: "ci", ...config }));
    const child = spawn(node, [`--max-old-space-size=${heapMb}`, "--max-semi-space-size=16", path.join(engine, "runtime", "host.cjs"), "--config", file], {
        stdio: ["pipe", "pipe", "pipe"],
    });
    const events = [];
    const waiting = new Set();
    let ended = null;
    const settle = () => {
        for (const wait of [...waiting]) wait();
    };
    for (const stream of [child.stdout, child.stderr]) {
        readline.createInterface({ input: stream }).on("line", (line) => {
            const event = parseEvent(line);
            if (!event) return log(line);
            events.push(event);
            settle();
        });
    }
    const exit = new Promise((resolve) => child.on("exit", (code, signal) => {
        ended = { code, signal };
        settle();
        resolve(ended);
    }));
    /** The first event `test` accepts, now or later. Fails when the world ends or time runs out first. */
    const waitFor = (test, limitMs = 60_000, from = 0) => new Promise((resolve, reject) => {
        let seen = from;
        const finish = (act, value) => {
            clearTimeout(timer);
            waiting.delete(check);
            act(value);
        };
        const check = () => {
            for (; seen < events.length; seen++) if (test(events[seen])) return finish(resolve, events[seen]);
            const fatal = events.find((event) => event.type === "fatal");
            if (fatal) return finish(reject, new Error(`The world failed: ${fatal.message}`));
            if (ended) finish(reject, new Error(`The world ended (${ended.code ?? ended.signal}) first`));
        };
        const timer = setTimeout(() => finish(reject, new Error(`Nothing after ${limitMs / 1000} s; last events: ${events.slice(-3).map((event) => event.type).join(", ")}`)), limitMs);
        waiting.add(check);
        check();
    });
    const send = (command) => child.stdin.write(`${JSON.stringify(command)}\n`);
    return {
        events, waitFor, send, exit, pid: child.pid,
        async stop() {
            send({ cmd: "stop" });
            const stopped = await waitFor((event) => event.type === "stopped" || event.type === "stop-failed", 60_000);
            return { stopped, ...(await exit) };
        },
        closeInput: () => child.stdin.end(),
        kill: () => child.kill("SIGKILL"),
    };
}
