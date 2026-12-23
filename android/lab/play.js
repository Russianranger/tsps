// Counts the map squares the client builds, by kind, once it is there. For the page only.
(() => {
    const client = window.osrsClient;
    if (!client || window.__builds) return;
    const builds = window.__builds = { full: 0, locOnly: 0, doorOnly: 0, far: 0, failed: 0, bytes: 0, squares: {} };
    window.__place = () => {
        const maps = client.renderer?.mapManager;
        const me = client.playerEcs;
        const index = me?.getIndexForServerId?.(client.controlledPlayerServerId);
        return { squares: maps?.mapSquares.size, shown: maps?.visibleMapCount, loading: maps?.loadingMapIds.size, textures: client.renderer?.loadedTextureIds?.size, at: index === undefined ? null : [me.getX(index) >> 7, me.getY(index) >> 7], state: client.gameState };
    };
    const queueLoad = client.workerPool.queueLoad.bind(client.workerPool);
    client.workerPool.queueLoad = (loader, input, signal) => {
        const kind = input.doorOnly ? "doorOnly" : input.locOnly ? "locOnly" : input.farOnly ? "far" : "full";
        builds[kind]++;
        const square = `${input.mapX},${input.mapY} ${kind}`;
        builds.squares[square] = (builds.squares[square] ?? 0) + 1;
        const task = queueLoad(loader, input, signal);
        task.then((data) => {
            const buffers = new Set();
            const walk = (value, depth) => {
                if (!value || typeof value !== "object" || depth > 4) return;
                if (ArrayBuffer.isView(value)) return void buffers.add(value.buffer);
                for (const each of value instanceof Map ? value.values() : Array.isArray(value) ? value.slice(0, 50) : Object.values(value)) walk(each, depth + 1);
            };
            walk(data, 0);
            for (const buffer of buffers) builds.bytes += buffer.byteLength;
        }, () => builds.failed++);
        return task;
    };
})();
