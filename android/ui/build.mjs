#!/usr/bin/env node
/**
 * Bundles the launcher's interface into android/build/assets/ui, where Gradle picks it up.
 *
 *   npm run ui:build --prefix android
 *   npm run ui --prefix android       serves it at http://localhost:5180 with a pretend device, rebuilding on change
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const UI = path.dirname(fileURLToPath(import.meta.url));
const serve = process.argv.includes("--serve");
const out = path.resolve(UI, "..", "build", serve ? "ui-dev" : "assets/ui");
const modules = path.resolve(UI, "..", "node_modules");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(UI, "index.html"), path.join(out, "index.html"));

/** The licences of what the app contains, read from where each part was installed. */
const licence = (name, file) => `${name}\n${"=".repeat(name.length)}\n\n${fs.readFileSync(file, "utf8").trim()}\n`;
fs.writeFileSync(path.join(out, "licences.txt"), [
    licence("TSPS", path.resolve(UI, "..", "..", "LICENSE")),
    licence("Jacquard 24 (typeface)", path.join(modules, "@fontsource/jacquard-24/LICENSE")),
    licence("Grenze (typeface)", path.join(modules, "@fontsource/grenze/LICENSE")),
    licence("React", path.join(modules, "react/LICENSE")),
    "Node.js\n=======\n\nBuilt for Android by Digital Democracy from nodejs-mobile. Licence: https://github.com/nodejs/node/blob/main/LICENSE\n",
].join("\n\n"));

const options = {
    entryPoints: { app: path.join(UI, "src", "main.tsx") },
    outdir: out,
    bundle: true,
    minify: !serve,
    sourcemap: serve,
    target: ["chrome100"],
    jsx: "automatic",
    loader: { ".woff2": "dataurl", ".woff": "empty" },
    define: { "process.env.NODE_ENV": JSON.stringify(serve ? "development" : "production") },
    logLevel: "info",
};

if (serve) {
    const context = await esbuild.context(options);
    await context.watch();
    const { port } = await context.serve({ servedir: out, port: 5180 });
    console.log(`[ui] http://localhost:${port}   try ?world=running&bots=50, ?world=starting, ?world=failed`);
} else {
    await esbuild.build(options);
}
