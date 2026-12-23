// Runs in the game's page and in its workers: counts what they allocate, where, and what of it is still alive.
// With globalThis.__nodraw the page skips the drawing itself, so that a machine without a GPU runs at full speed.
(() => {
    if (globalThis.__probe) return;
    Error.stackTraceLimit = 14;
    const BIG = 128 * 1024;
    const sites = new Map();
    const probe = globalThis.__probe = { made: 0, bytes: 0, uploads: 0, frames: 0, draws: 0, posts: 0, copied: 0, handed: 0, stored: 0, puts: 0, since: performance.now() };
    const gone = new FinalizationRegistry(({ site, bytes }) => { site.live -= bytes; site.liveCount--; });
    const note = (value, bytes, kind) => {
        probe.made++;
        probe.bytes += bytes;
        if (bytes < BIG) return;
        const stack = `${kind} ${(new Error().stack ?? "").split("\n").slice(3).map((line) => line.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\//, "")).filter((line) => !/probe|<anonymous>:|Object\.construct|Reflect/.test(line)).slice(0, 7).join(" < ")}`;
        let site = sites.get(stack);
        if (!site) sites.set(stack, site = { count: 0, bytes: 0, live: 0, liveCount: 0, max: 0 });
        site.count++;
        site.bytes += bytes;
        site.live += bytes;
        site.liveCount++;
        site.max = Math.max(site.max, bytes);
        gone.register(value, { site, bytes });
    };
    const TypedArray = Object.getPrototypeOf(Uint8Array);
    for (const name of ["Uint8Array", "Uint8ClampedArray", "Int8Array", "Uint16Array", "Int16Array", "Uint32Array", "Int32Array", "Float32Array", "Float64Array", "ArrayBuffer", "SharedArrayBuffer"]) {
        const Original = globalThis[name];
        if (!Original) continue;
        globalThis[name] = new Proxy(Original, {
            construct(target, args, newTarget) {
                const value = Reflect.construct(target, args, newTarget);
                const view = args[0] instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && args[0] instanceof SharedArrayBuffer);
                if (!view) note(value, value.byteLength, name);
                return value;
            },
        });
    }
    for (const holder of [TypedArray.prototype, ArrayBuffer.prototype]) {
        const slice = holder.slice;
        holder.slice = function (...args) {
            const value = slice.apply(this, args);
            if (value.byteLength >= BIG) note(value, value.byteLength, "slice");
            return value;
        };
    }
    const wrap = (holder, name, before) => {
        const original = holder?.[name];
        if (!original) return;
        holder[name] = function (...args) { before(args, this); return original.apply(this, args); };
    };
    const size = (value) => value?.byteLength ?? ((value?.width ?? 0) * (value?.height ?? 0) * 4 || 0);
    /** The bytes of every buffer inside a value, but for those handed over. */
    const weigh = (value, handed) => {
        const seen = new Set(handed);
        let bytes = 0;
        const walk = (each, depth) => {
            if (!each || typeof each !== "object" || depth > 6) return;
            const buffer = ArrayBuffer.isView(each) ? each.buffer : each;
            if (seen.has(buffer)) return;
            seen.add(buffer);
            if (buffer instanceof ArrayBuffer) return void (bytes += buffer.byteLength);
            if (typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer) return;
            if (each instanceof Map) { for (const [key, inner] of each) { walk(key, depth + 1); walk(inner, depth + 1); } return; }
            if (each instanceof Set) { for (const inner of each) walk(inner, depth + 1); return; }
            if (Array.isArray(each) && each.length > 2000) return;
            for (const inner of Object.values(each)) walk(inner, depth + 1);
        };
        walk(value, 0);
        return bytes;
    };
    const post = ([message, second]) => {
        const handed = Array.isArray(second) ? second : second?.transfer ?? [];
        const bytes = weigh(message, handed);
        probe.posts++;
        probe.copied += bytes;
        for (const each of handed) probe.handed += each.byteLength ?? 0;
        if (bytes > BIG) note({}, bytes, "copied by a message");
    };
    for (const holder of [globalThis.Worker?.prototype, globalThis.MessagePort?.prototype]) wrap(holder, "postMessage", post);
    if (globalThis.DedicatedWorkerGlobalScope) wrap(globalThis, "postMessage", post);
    wrap(globalThis.IDBObjectStore?.prototype, "put", ([value], store) => { const bytes = weigh(value, []); probe.stored += bytes; probe.puts++; if (bytes > BIG) note({}, bytes, `stored in ${store.name}`); });
    for (const Answer of [globalThis.Response, globalThis.Blob]) {
        const original = Answer?.prototype.arrayBuffer;
        if (original) Answer.prototype.arrayBuffer = async function () { const value = await original.call(this); note(value, value.byteLength, `${Answer.name}.arrayBuffer`); return value; };
    }
    for (const Context of [globalThis.CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D]) {
        for (const name of ["getImageData", "createImageData"]) {
            const original = Context?.prototype[name];
            if (original) Context.prototype[name] = function (...args) { const value = original.apply(this, args); note(value, value.data.byteLength, name); return value; };
        }
    }
    const GL = globalThis.WebGL2RenderingContext?.prototype;
    if (GL) {
        for (const name of ["bufferData", "bufferSubData", "texImage2D", "texSubImage2D", "texImage3D", "texSubImage3D"]) {
            wrap(GL, name, (args) => { for (const arg of args) if (typeof arg === "object" && arg) probe.uploads += size(arg); });
        }
        const skip = (name) => function () { probe.draws++; };
        if (globalThis.__nodraw) {
            for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) GL[name] = skip(name);
            const getExtension = GL.getExtension;
            GL.getExtension = function (name) {
                const extension = getExtension.call(this, name);
                if (!extension || !/draw/i.test(name)) return extension;
                return new Proxy(extension, { get: (target, key) => (/draw/i.test(String(key)) && typeof target[key] === "function" ? skip(key) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
            };
        }
    }
    if (globalThis.requestAnimationFrame && globalThis.document) {
        const frame = () => { probe.frames++; requestAnimationFrame(frame); };
        requestAnimationFrame(frame);
    }
    probe.read = () => ({
        frames: probe.frames, draws: probe.draws, made: probe.made, bytes: probe.bytes, uploads: probe.uploads, posts: probe.posts, copied: probe.copied, handed: probe.handed, stored: probe.stored, puts: probe.puts,
        live: [...sites.values()].reduce((sum, site) => sum + site.live, 0),
        heap: performance.memory && { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize, limit: performance.memory.jsHeapSizeLimit },
    });
    probe.top = (by, count) => [...sites].sort(([, a], [, b]) => b[by] - a[by]).slice(0, count).map(([stack, site]) => ({ stack, ...site }));
})();
