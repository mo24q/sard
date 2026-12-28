/** What comes with the system: npm test */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, ".."), read = async file => JSON.parse(await fs.readFile(path.join(root, file), "utf8"));
const manifest = await read("system.json");
const packs = Object.fromEntries(await Promise.all(manifest.packs.map(async p => [p.name, await read(`content/${p.name}.json`)])));
const each = (value, visit) => { if (value && typeof value === "object") { visit(value); Object.values(value).forEach(v => each(v, visit)); } };

test("every picture is one of Foundry's own", () => each(packs, o => {
  for (const src of [o.img, o.src]) if (src) assert.match(src, /^icons\//, `${o.name}: ${src}`);
}));

test("nothing refers to animation or sound files", () => assert.doesNotMatch(JSON.stringify(packs), /\.(webm|mp4|ogg|mp3|wav)"/));

test("no ready-made characters, only what the summoning gesture calls", () => {
  const called = packs.arcana.flatMap(f => f.items).flatMap(i => [i.system.creature, i.system.elder]).filter(Boolean);
  assert.deepEqual(packs.characters.flatMap(f => f.items).map(a => a.name).sort(), [...new Set(called)].sort());
});

test("names are unique inside a folder, and every type is known", () => {
  const types = Object.values(manifest.documentTypes).flatMap(t => Object.keys(t));
  for (const { name, items } of Object.values(packs).flat()) {
    assert.equal(new Set(items.map(i => i.name)).size, items.length, name);
    for (const i of items) assert.ok(types.includes(i.type), `${i.name}: ${i.type}`);
  }
});
