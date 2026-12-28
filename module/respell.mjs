/** 3.12 rebuilt the prices of magic. Parts still as the library gave them become the new ones, what was dropped goes, and kept spells are woven again. Whatever someone changed by hand stays theirs. */
import { compose, gatherParts, misfit, priceOf } from "./spells.mjs";
import { same, uses } from "./rules.mjs";
import { nameOf } from "./cards.mjs";

/** The numbers of 3.10, for whatever has others now, and the words its inflections ended a name with. */
const GESTURES = {
  "لمسة": { cost: 1, dice: "1d10", per: "1d10" }, "سهم": { cost: 1, dice: "1d8", per: "1d8" }, "همسة": { cost: 1, dice: "1d8", per: "1d8" },
  "هيئة": { cost: 2, dice: "1d4", per: "1d4", value: 2, step: 1, rounds: 5 }, "حمى": { cost: 1, dice: "1d8", per: "1d6", value: 5, step: 3, rounds: 1 },
  "زائر": { cost: 5, dice: "20", per: "6", rounds: 6 }
};
const INFLECTIONS = {
  "الدقة": [1, { edge: 1 }, "بدقة"], "الدمار": [1, { dice: 1, edge: -1 }, "بدمار"], "الاقتصاد": [-1, { edge: -1 }, "باقتصاد"], "العجلة": [2, { quicker: 1 }, "بعجلة"], "الترقب": [1, { reaction: 1 }, "عند الخطر"],
  "الامتداد": [1, { reach: 200 }, "عن بُعد"], "التوأم": [2, { count: 1 }, "لاثنين"], "الدفعة": [1, { push: 10 }, "بدفعة"], "الجذبة": [1, { pull: 10 }, "بجذبة"], "الانتقاء": [1, { picky: 1 }, "بانتقاء"],
  "الدوام": [1, { rounds: 3 }, "بدوام"], "المباغتة": [1, { quiet: 1 }, "بغتةً"], "الثبات": [1, { guard: 2 }, "بثبات"], "الانقلاب": [0, { invert: 1 }, "بانقلاب"], "القوة": [1, { flat: 4 }, "بقوة"]
};
/** What foes defend with against these, however else they were changed. */
const AGAINST = { "لمسة": "either", "سهم": "mind", "همسة": "body" };
/** Dropped for good, and what a spell woven with it becomes. */
const EYE = "عين", SHADE = "طيف", CALLER = "زائر", FORCE = "القوة";
const dropped = ({ type, name }) => (type === "gesture" && (same(name, EYE) || same(name, SHADE))) || (type === "inflection" && same(name, FORCE));

const row = (table, name) => table[Object.keys(table).find(k => same(k, name))];
/** Whether a part still has every number the library once gave it. */
export function untouched({ type, name, system }) {
  if (type === "gesture") { const was = row(GESTURES, name); return !!was && !system.against && Object.entries(was).every(([k, v]) => system[k] === v); }
  const was = type === "inflection" ? row(INFLECTIONS, name) : null;
  if (!was || system.cost !== was[0] || system.share || system.changes.length !== Object.keys(was[1]).length) return false;
  return system.changes.every(({ kind, value }) => was[1][kind] === value);
}

/**
 * What becomes of the magic among these items.
 * @param {object[]} items   Items of one owner, as plain data
 * @param {object[]} shipped The parts of the library, as plain data
 * @param {{mana?: number, all?: object[]}} [who]  The most mana the owner can have, and everything they own
 */
export function respelled(items, shipped, { mana = Infinity, all = items } = {}) {
  const parts = items.filter(i => ["rune", "gesture", "inflection"].includes(i.type)), next = new Map(), updates = [], told = { gone: [], changed: [] };
  const from = part => shipped.find(s => s.type === part.type && same(s.name, part.name));
  for (const part of parts) {
    const now = from(part), foe = part.type === "gesture" && !part.system.against && row(AGAINST, part.name);
    if (dropped(part) || !(now && untouched(part)) && !foe) continue;
    const fresh = now && untouched(part) ? { ...part, img: now.img, system: now.system } : { ...part, system: { ...part.system, against: foe } };
    next.set(part, fresh); updates.push(fresh);
  }
  const spells = items.filter(i => i.type === "ability" && i.system.weave?.mode === "spell"), gone = parts.filter(dropped);
  const lacks = gone.some(p => same(p.name, SHADE)) && !all.some(i => i.type === "gesture" && same(i.name, CALLER)), create = lacks ? shipped.filter(s => s.type === "gesture" && same(s.name, CALLER)) : [];
  const now = all.filter(i => i.type in KNOWN && !dropped(i)).map(i => next.get(i) ?? i), known = type => [...now.filter(i => i.type === type), ...shipped.filter(s => s.type === type && !now.some(i => i.type === type && same(i.name, s.name)))];
  const shelves = { rune: known("rune"), gesture: known("gesture"), inflection: known("inflection") };
  for (const spell of spells) {
    const { weave } = spell.system, caller = all.find(i => i.type === "gesture" && same(i.name, CALLER));
    if (same(weave.gesture, EYE)) { gone.push(spell); told.gone.push(spell.name); continue; }
    const recipe = { ...weave, inflections: weave.inflections.filter(n => !same(n, FORCE)) };
    if (same(weave.gesture, SHADE)) recipe.gesture = CALLER;
    // The old visitor began where the third degree of the new one stands, or near it for half the price.
    else if (same(weave.gesture, CALLER) && caller && untouched(caller)) recipe.power = weave.power + 1;
    try {
      const bare = gatherParts({ ...recipe, inflections: [], power: 1 }, shelves), find = n => shelves.inflection.find(i => same(i.name, n)), { most } = bare.gesture.system;
      for (const name of recipe.inflections.slice()) {
        const set = recipe.inflections.map(find).filter(Boolean), part = find(name);
        if (!part || misfit(part, { ...bare, inflections: set }, recipe)) recipe.inflections = recipe.inflections.filter(n => n !== name);
      }
      if (most) recipe.power = Math.min(recipe.power, most);
      const woven = { ...bare, inflections: recipe.inflections.map(find) };
      while (recipe.power > 1 && priceOf(woven, recipe.power) > mana) recipe.power--;
      const { name, img, system } = compose(gatherParts(recipe, shelves), recipe), { uses, cooldown, marked } = spell.system, price = costOf(system);
      // A name someone gave it stays. The one it was woven with follows its parts.
      const title = isWoven(spell) ? name : spell.name;
      updates.push({ ...spell, name: title, img, system: { ...system, uses, cooldown, marked } });
      if (price !== costOf(spell.system) || title !== spell.name || system.weave.power !== weave.power) told.changed.push(`${title}: شدة ${system.weave.power}، ${price} مانا`);
    } catch { /* A part of it is not to be found, so it stays as it was last woven. */ }
  }
  return { updates, gone, create, told };
}
const KNOWN = { rune: true, gesture: true, inflection: true };
const costOf = ({ costs }) => costs.filter(c => c.resource === "mana").reduce((n, c) => n + c.amount, 0);
/** Whether nobody named this spell: it is still called by its parts and nothing else. */
const isWoven = ({ name, system: { weave } }) => [weave.gesture, "لعنة"].some(word => same(name, [`${word} ${weave.rune}`, ...weave.inflections.map(n => row(INFLECTIONS, n)?.[2] ?? "")].join(" ")));

/** The parts as this version of the system ships them, whatever the world keeps of its own. */
async function shipped() {
  const found = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item" && p.metadata.packageName === "sard")) {
    if ([...pack.index].some(e => e.type in KNOWN)) found.push(...(await pack.getDocuments({ type__in: Object.keys(KNOWN) })).map(plain));
  }
  if (!found.some(p => p.type === "gesture" && same(p.name, CALLER))) throw new Error("لم أجد غوائر المكتبة");
  return found;
}
const plain = item => { const { _id, folder, ownership, sort, _stats, ...data } = item.toObject(); return { _id: item.id, ...data }; };
/** The option tells the world not to weave anything again by itself meanwhile. A new one for every save. */
const quiet = () => ({ render: false, sardWoven: true });
const saved = updates => updates.map(({ _id, name, img, system }) => ({ _id, name, img, system: _replace(system) }));

export async function respellWorld(tokens) {
  const library = await shipped(), report = [];
  const loose = respelled(game.items.map(plain), library);
  if (loose.updates.length) await Item.implementation.updateDocuments(saved(loose.updates), quiet());
  if (loose.gone.length) await Item.implementation.deleteDocuments(loose.gone.map(i => i._id), quiet());
  const own = ({ actor, delta }) => [actor, i => delta._source.items.some(o => o._id === i.id)];
  for (const [actor, mine] of [...game.actors.filter(a => a.type === "character").map(a => [a, () => true]), ...tokens.map(own)]) {
    const all = actor.items.map(i => [i, plain(i)]), items = all.filter(([i]) => mine(i)).map(([, p]) => p);
    if (!items.length) continue;
    const { updates, gone, create, told } = respelled(items, library, { all: all.map(([, p]) => p), mana: uses("mana") ? actor.system.resources?.mana.max : Infinity });
    // Parts and the spells woven from them are saved in one go, so a second try never raises a spell twice.
    if (updates.length) await actor.updateEmbeddedDocuments("Item", saved(updates), quiet());
    if (create.length) await actor.createEmbeddedDocuments("Item", create.map(({ _id, ...data }) => data), { ...quiet(), sardTaught: true });
    if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone.map(i => i._id), quiet());
    if (told.gone.length || told.changed.length) report.push({ name: nameOf(actor), ...told });
  }
  if (report.length) await tell(report);
}

/** Say to the Gamemasters what became of the spells people had kept. */
async function tell(report) {
  const safe = foundry.utils.escapeHTML, list = report.map(({ name, gone, changed }) => `<p><b>${safe(name)}</b></p><ul>${[...changed.map(safe), ...gone.map(n => `${safe(n)}: حُذفت مع إيماءة العين`)].map(t => `<li>${t}</li>`).join("")}</ul>`);
  await ChatMessage.implementation.create({ whisper: game.users.filter(u => u.isGM).map(u => u.id), content: `<div dir="rtl"><h3>السحر المحفوظ بعد تحديث سرد 3.12</h3>${list.join("")}</div>` });
}
