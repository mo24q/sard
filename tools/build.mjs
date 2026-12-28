/** Write the compendiums from content/*.json with Foundry's own CLI: npm install, then npm run packs */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const root = path.resolve(import.meta.dirname, "..");
const id = text => createHash("sha256").update(text).digest("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);
const manifest = JSON.parse(await fs.readFile(path.join(root, "system.json"), "utf8"));
const _stats = { coreVersion: manifest.compatibility.verified, systemId: manifest.id, systemVersion: manifest.version };

/** Give a document and its embedded documents stable ids and database keys. */
function key(doc, collection, parents = [], sort = 0) {
  const { effects, items, parentIds = [], ...rest } = doc, trail = [...parents, collection];
  const ids = [...parentIds, id([...trail, ...parentIds, doc.name ?? sort].join("/"))];
  const out = { _id: ids.at(-1), ...rest, sort, _stats, _key: `!${trail.join(".")}!${ids.join(".")}` };
  const inside = (list, name) => list.map((d, i) => key({ ...d, parentIds: ids }, name, trail, (i + 1) * 1000));
  out.effects = inside(effects ?? [], "effects");
  if (items) out.items = inside(items, "items");
  if (collection === "effects") delete out.effects;
  return out;
}

for (const pack of manifest.packs) {
  const collection = pack.type === "Actor" ? "actors" : "items", docs = [];
  for (const { name, color, items } of JSON.parse(await fs.readFile(path.join(root, "content", `${pack.name}.json`), "utf8"))) {
    const folder = id(`folder/${pack.type}/${name}`);
    docs.push({ _id: folder, name, type: pack.type, color, sorting: "m", sort: 0, folder: null, _key: `!folders!${folder}` });
    docs.push(...items.map((d, i) => ({ ...key(d, collection, [], (i + 1) * 1000), folder })));
  }
  const source = await fs.mkdtemp(path.join(os.tmpdir(), "sard-")), target = path.join(root, pack.path);
  for (const doc of docs) await fs.writeFile(path.join(source, `${doc._id}.json`), JSON.stringify(doc));
  await fs.rm(target, { recursive: true, force: true });
  await compilePack(source, target);
  await fs.rm(source, { recursive: true });
  console.log(pack.name, docs.length);
}
