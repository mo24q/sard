/** Join the modules into the few small files that players download: npm i esbuild, then node tools/bundle.mjs. Run it after every change in sard.mjs, module or styles. */
import fs from "node:fs/promises";
import path from "node:path";

const { build } = await import(process.env.ESBUILD ?? "esbuild");
const root = path.resolve(import.meta.dirname, ".."), out = path.join(root, "dist");
await fs.rm(out, { recursive: true, force: true });
// Foundry remembers a sheet by the name of its class, so names are kept.
await build({
  absWorkingDir: root, entryPoints: { sard: "sard.mjs" }, outdir: out, outExtension: { ".js": ".mjs" }, chunkNames: "[name]-[hash]",
  bundle: true, splitting: true, format: "esm", target: "es2023", charset: "utf8", minifyWhitespace: true, minifySyntax: true, keepNames: true, legalComments: "none"
});
await build({ absWorkingDir: root, entryPoints: ["styles/sard.css"], outdir: out, external: ["*.woff2"], bundle: true, minify: true, charset: "utf8" });

// The same names every time, so an update replaces the old files instead of leaving them behind.
const files = (await fs.readdir(out)).filter(f => f.endsWith(".mjs")), names = new Map();
for (const f of files.sort()) names.set(f, f === "sard.mjs" ? f : f.startsWith("chunk-") ? `shared-${[...names.values()].filter(n => n.startsWith("shared")).length + 1}.mjs` : f.replace(/-[A-Z0-9]{8}\.mjs$/, ".mjs"));
for (const [from, to] of names) {
  let text = await fs.readFile(path.join(out, from), "utf8");
  for (const [a, b] of names) text = text.replaceAll(`./${a}`, `./${b}`);
  await fs.rm(path.join(out, from));
  await fs.writeFile(path.join(out, to), text);
}
