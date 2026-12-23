/** A page's developer tools with its workers, each in a session of its own. Plain, because the browsers here are from 2023. */
import { probe, sleep } from "./watch.mjs";

export class Inspector {
    static async open(url) {
        const inspector = new Inspector();
        inspector.socket = new WebSocket(url);
        await new Promise((resolve, reject) => { inspector.socket.onopen = resolve; inspector.socket.onerror = () => reject(new Error("the developer tools refused")); });
        inspector.listen();
        await inspector.send("Inspector.enable");
        await inspector.send("Runtime.enable");
        await inspector.send("Page.enable");
        await inspector.send("Log.enable");
        await inspector.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
        return inspector;
    }

    waiting = new Map();
    workers = new Map();
    notes = new Map();
    next = 0;
    crashed = false;
    onCrash = () => {};

    listen() {
        this.socket.onmessage = ({ data }) => {
            const message = JSON.parse(data);
            if (message.id) { this.waiting.get(message.id)?.(message); this.waiting.delete(message.id); return; }
            const { method, params } = message;
            if (method === "Target.attachedToTarget") {
                this.workers.set(params.sessionId, `worker ${this.workers.size + 1}`);
                void this.send("Runtime.enable", {}, params.sessionId).catch(() => {});
                void this.send("Runtime.evaluate", { expression: probe }, params.sessionId).catch(() => {});
            }
            if (method === "Target.detachedFromTarget") this.workers.delete(params.sessionId);
            const heard = method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(params.type) ? params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ")
                : method === "Runtime.exceptionThrown" ? params.exceptionDetails.exception?.description ?? params.exceptionDetails.text
                    : method === "Log.entryAdded" && params.entry.level === "error" ? `${params.entry.text} ${params.entry.url ?? ""}` : null;
            if (heard) {
                const text = heard.slice(0, 260);
                if (!this.notes.has(text)) console.log(`  the page says: ${text}`);
                this.notes.set(text, (this.notes.get(text) ?? 0) + 1);
            }
            if (method === "Inspector.targetCrashed") this.crash("THE PAGE CRASHED");
        };
        this.socket.onclose = () => this.crash("the developer tools closed");
    }

    crash(what) {
        if (!this.crashed) { console.log(what); this.onCrash(); }
        this.crashed = true;
        for (const answer of this.waiting.values()) answer({ error: { message: "the page is gone" } });
        this.waiting.clear();
    }

    send(method, params = {}, sessionId) {
        if (this.crashed) return Promise.reject(new Error("the page is gone"));
        return new Promise((resolve, reject) => {
            const id = ++this.next;
            const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`${method}: no answer`)); }, 60_000);
            this.waiting.set(id, (reply) => { clearTimeout(timer); reply.error ? reject(new Error(reply.error.message)) : resolve(reply.result); });
            this.socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
    }

    async run(expression, sessionId) {
        const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    }

    async inTheGame() {
        for (let tries = 0; !(await this.run("(window.osrsClient?.gameState ?? 0) >= 30").catch(() => false)); tries++) {
            if (this.crashed) throw new Error("the page is gone before the login");
            if (tries > 300) throw new Error("no login");
            await sleep(1000);
        }
    }

    /** For watch(). */
    threads() {
        if (this.crashed) throw new Error("the page is gone");
        const thread = (name, session) => ({ name, run: (expression) => this.run(expression, session), heap: () => this.send("Runtime.getHeapUsage", {}, session), collect: () => this.send("HeapProfiler.collectGarbage", {}, session) });
        return [thread("page"), ...[...this.workers].map(([session, name]) => thread(name, session))];
    }

    summary() {
        return `Warnings and errors: ${[...this.notes].slice(0, 40).map(([text, count]) => `${count}x ${text}`).join("\n  ")}`;
    }
}
