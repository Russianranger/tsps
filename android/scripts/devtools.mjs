/** A web page through its browser's own developer tools. Unlike puppeteer it is at home in the old ones devices have. */
export class DevTools {
    waiting = new Map();
    next = 0;
    gone = false;
    /** Called with the method and the parameters of whatever the browser reports by itself. */
    onEvent = () => {};

    static async open(address) {
        const page = new this();
        page.socket = new WebSocket(address);
        await new Promise((resolve, reject) => {
            const refused = () => reject(new Error("The page's developer tools refused"));
            Object.assign(page.socket, { onopen: resolve, onerror: refused });
            setTimeout(refused, 30_000).unref();
        });
        page.socket.onmessage = ({ data }) => {
            const reply = JSON.parse(data);
            if (!reply.id) return page.onEvent(reply.method, reply.params);
            page.waiting.get(reply.id)?.(reply);
            page.waiting.delete(reply.id);
        };
        page.socket.onclose = () => { page.gone = true; for (const answer of page.waiting.values()) answer({}); };
        return page;
    }

    async send(method, params = {}) {
        if (this.gone) throw new Error("The page is gone");
        const id = ++this.next;
        const reply = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`No answer to ${method} ${params.expression?.slice(0, 80) ?? ""}`)), 30_000);
            this.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
        if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
        if (!reply.result) throw new Error("The page is gone");
        return reply.result;
    }

    async run(expression) {
        const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result?.value;
    }

    close() { this.socket.close(); }
}
