/** The built launcher in Chrome, with the pretend device of ui/src/native/mock.ts, for ui-shots.mjs and ui-test.mjs. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const pages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "assets", "ui");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain" };

/** { base, browser, close }: `base` takes the pretend device's query, such as `?world=running`. */
export async function openLauncher() {
    if (!fs.existsSync(path.join(pages, "app.js"))) throw new Error("Build the interface first: npm run ui:build --prefix android");
    const server = http.createServer((request, response) => {
        const file = path.join(pages, path.normalize(new URL(request.url, "http://x").pathname).replace(/\/$/, "/index.html"));
        if (!file.startsWith(pages) || !fs.existsSync(file)) return response.writeHead(404).end();
        response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
    return {
        base: `http://127.0.0.1:${server.address().port}/`, browser,
        async close() { await browser.close(); server.close(); },
    };
}
