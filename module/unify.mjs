/** Effects saved before 3.4, turned into the ones of the single list. Only what still does exactly what an old version gave it is touched: whatever someone changed by hand stays theirs. */
import { ATTACK, same } from "./rules.mjs";
import { known } from "./presets.mjs";
import { renewed } from "./trauma.mjs";
import { LEGACY } from "./legacy.mjs";

/** What an effect does, as one line to compare by. */
export const signature = ({ mods = [], ticks = [] }) => [
  ...mods.map(({ kind, key = "", value = 1, per = "none" }) => ["ban", "immune"].includes(kind) ? `${kind}/${key}` : `${kind}/${key}/${value}/${per}`),
  ...ticks.map(({ on = "turn", who = "self", kind, amount = "1d4", type = "", resource = "health", name = "" }) => `${on}/${who}/${kind}/${kind === "remove" ? name : `${amount}/${type}/${resource}`}`)
].join("|");

/** The plain fields of an effect, as the list gives them now, or null when there is nothing to change. */
export function unified({ name, img, ...system }) {
  const sign = signature(system), found = LEGACY.find(([old, was]) => same(old, name) && was === sign);
  if (!found) return null;
  const now = known(found[2], found[3] ?? 1), { rounds, hits, linger, shake } = system;
  return { name: now.name, img: now.img, ...system, ...now.system, ...Object.fromEntries(Object.entries({ rounds, hits, linger, shake }).filter(([, v]) => v !== undefined)) };
}

/** Everything inside an ability, a rune or an effect that lays an effect on someone. Says whether anything changed. */
export function unifyInside(system) {
  let changed = false;
  const put = (at, key) => { const next = at[key]?.name && unified(at[key]); if (next) { at[key] = next; changed = true; } };
  for (const step of system.steps ?? []) if (step.kind !== "summon") put(step, "effect");
  put(system, "mark"); put(system, "darkMark");
  const told = TOLD[system.description];
  if (told) { system.description = told; changed = true; }
  return changed;
}
const TOLD = {
  "حمى خفيفة: نقطتا ضرر كل دور، لدورين.": "حمى خفيفة: سم 1d4 كل دور وعقوبة على هجومه، لدورين.",
  "صقيع على ساقيه ينقص سرعته عشر أقدام جولة.": "صقيع على ساقيه: نصف سرعته حتى نهاية دوره، ثم يؤلمه 1d4.",
  "تترنح الضحية بعدها.": "تتباطأ الضحية بعدها."
};

/** What to save on a document, or nothing. */
export function unifyItem(item) {
  const system = item.system.toObject();
  if (item.type === "effect") {
    const next = unified({ name: item.name, img: item.img, ...system });
    if (!next) return null;
    const { name, img, ...rest } = next;
    return { _id: item.id, name, img, system: rest };
  }
  return unifyInside(system) ? { _id: item.id, system } : null;
}

/** A state someone wears. Injuries follow their table, and keep how far they had gone. */
export function unifyState(effect) {
  if (effect.type !== "state") return null;
  const now = effect.system.toObject(), injury = now.trauma?.id ? renewed(now.trauma, now.count) : null;
  if (injury) {
    // Already done, if an earlier try stopped half way.
    if (signature(injury.system) === signature(now)) return null;
    const { level, ...system } = injury.system;
    return { _id: effect.id, name: injury.name, img: injury.img, system: { ...now, ...system, left: 0 } };
  }
  const next = !now.trauma?.id && unified({ name: effect.name, img: effect.img, ...now });
  if (!next) return null;
  const { name, img, level, ...system } = next;
  return { _id: effect.id, name, img, system: { ...system, level: 1 } };
}

/** What 3.10 weighed anew, as it was and as it is. */
const WEIGHED = {
  "gesture/لمسة": { was: { dice: "1d8", per: "1d8" }, now: { dice: "1d10", per: "1d10" } },
  "gesture/سهم": { was: { dice: "1d6", per: "1d6" }, now: { dice: "1d8", per: "1d8" } }
};
const FORCE = { name: "القوة", was: 3, now: 4, told: ["يزيد أثرها ثلاث نقاط.", "يزيد أثرها أربع نقاط."] }, BLINDING = ["الرماية", "السيافة", "الاشتباك"];

/** The same for something in the world that is still just as the library gave it, or nothing. */
export function weighed(item) {
  const system = item.system.toObject();
  const row = WEIGHED[`${item.type}/${item.name}`];
  if (row) return Object.entries(row.was).every(([k, v]) => system[k] === v) ? { _id: item.id, system: { ...row.now } } : null;
  if (item.type === "inflection" && same(item.name, FORCE.name)) {
    const { changes, description } = system;
    if (changes.length !== 1 || changes[0].kind !== "flat" || changes[0].value !== FORCE.was) return null;
    return { _id: item.id, system: { changes: [{ ...changes[0], value: FORCE.now }], ...description === FORCE.told[0] && { description: FORCE.told[1] } } };
  }
  if (item.type !== "ability") return null;
  // Smoke and mist trouble every blow from inside them, spells too.
  let changed = false;
  for (const { kind, effect } of system.steps) {
    const mods = effect?.mods ?? [];
    if (kind !== "zone" || mods.length !== 3 || !BLINDING.every(k => mods.some(m => m.kind === "edge" && m.value === -1 && same(m.key, k)))) continue;
    effect.mods = [{ ...mods[0], key: ATTACK }];
    changed = true;
  }
  return changed ? { _id: item.id, system: { steps: system.steps } } : null;
}

export async function weighWorld(tokens) {
  const loose = list(game.items, weighed);
  if (loose.length) await Item.implementation.updateDocuments(loose, { render: false });
  const own = ({ actor, delta }) => [actor, actor.items.filter(i => delta._source.items.some(o => o._id === i.id))];
  for (const [actor, items] of [...[...game.actors].map(a => [a, a.items]), ...tokens.map(own)]) {
    const updates = list(items, weighed);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  }
}

const list = (docs, turn) => [...docs].map(turn).filter(Boolean);
async function inside(parent, items) {
  // A new object for every save, since Foundry writes the parent into it.
  const own = list(items, unifyItem), quiet = () => ({ render: false });
  if (own.length) await parent.updateEmbeddedDocuments("Item", own, quiet());
  for (const doc of items) {
    const lent = list(doc.effects, unifyState);
    if (lent.length) await doc.updateEmbeddedDocuments("ActiveEffect", lent, quiet());
  }
  const worn = list(parent.effects, unifyState);
  if (worn.length) await parent.updateEmbeddedDocuments("ActiveEffect", worn, quiet());
}

/** The whole world: loose items, characters, and what tokens keep for themselves. */
export async function unifyWorld(tokens) {
  const loose = list(game.items, unifyItem);
  if (loose.length) await Item.implementation.updateDocuments(loose, { render: false });
  for (const item of game.items) {
    const lent = list(item.effects, unifyState);
    if (lent.length) await item.updateEmbeddedDocuments("ActiveEffect", lent, { render: false });
  }
  for (const actor of game.actors) await inside(actor, [...actor.items]);
  for (const { actor, delta } of tokens) {
    const own = new Set(delta._source.items.map(i => i._id));
    await inside(actor, actor.items.filter(i => own.has(i.id)));
  }
}
