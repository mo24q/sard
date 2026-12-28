/** Who knows which runes, gestures and inflections, and turning a recipe into something that can be cast. */
import { blocker, purse, same } from "./rules.mjs";
import { compose, gatherParts, readyAnswers } from "./spells.mjs";

export const PARTS = { rune: "الغوائر", gesture: "الإيماءات", inflection: "المتغيرات" };
export const isPart = item => item?.type in PARTS;
const sorted = list => list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "ar"));

/** Everything that exists: the world's own parts first, then those of the compendiums. Read once, and again when one changes. */
let shelf = null;
export function library() {
  return shelf ??= (async () => {
    const found = { rune: [], gesture: [], inflection: [] };
    const add = item => { if (isPart(item) && !found[item.type].some(i => same(i.name, item.name))) found[item.type].push(item); };
    for (const item of sorted(game.items.filter(isPart))) add(item);
    for (const pack of game.packs.filter(p => p.documentName === "Item")) {
      if (![...pack.index].some(e => e.type in PARTS)) continue;
      for (const item of sorted((await pack.getDocuments({ type__in: Object.keys(PARTS) })).filter(isPart))) add(item);
    }
    return found;
  })().catch(error => { shelf = null; throw error; });
}
const forget = () => { shelf = null; };

/** Whether everyone knows everything, or only what is on their sheet. */
export const isOpen = () => game.settings.get("sard", "arcana") === "all";

const ownParts = actor => Object.fromEntries(Object.keys(PARTS).map(type => [type, sorted(actor.items.filter(i => i.type === type))]));
export const isCaster = actor => actor.items.some(i => i.type === "rune") || isOpen();

/** The parts this character can weave with. What is on the sheet is used as it is there, however it was changed. */
export async function knownTo(actor) {
  const own = ownParts(actor);
  if (!isOpen()) return own;
  const all = await library();
  return Object.fromEntries(Object.keys(PARTS).map(type => [type, [...own[type], ...all[type].filter(i => !own[type].some(o => same(o.name, i.name)))]]));
}

/** A spell that lives only while it is cast, in the place of the ability that cast it. */
export const asItem = (actor, id, { name, img, system }) => new Item.implementation({ _id: id, type: "ability", name, img, system }, { parent: actor });

/** Weave what a recipe asks for out of what this character knows. */
export async function castWith(actor, item, recipe) {
  if (item.system.weave.mode !== "open") throw new Error(`${item.name} لا تفتح نافذة الإلقاء`);
  return asItem(actor, item.id, compose(gatherParts(recipe, await knownTo(actor)), recipe));
}

/** The entry that opens the casting window in answer to a blow, for whoever could weave something in time. */
export async function wouldAnswer(actor, friend = false) {
  const item = actor.items.find(i => i.type === "ability" && i.system.weave.mode === "open"), mana = purse(actor.system);
  if (!item || mana < 1 || blocker(actor.system, { ...item.system.toObject(), action: "reaction" }, item.id)) return [];
  return readyAnswers(await knownTo(actor), mana, friend).length ? [{ id: item.id, name: "انسج سحرًا", img: item.img, open: true }] : [];
}

/** The spell a recipe makes, ready to be kept on the sheet. */
export async function saved(actor, recipe, name = "") {
  const spell = compose(gatherParts(recipe, await knownTo(actor)), recipe);
  return { type: "ability", ...spell, name: name.trim() || spell.name };
}

const reweave = (actor, part) => reweaveAll(actor, ({ system: { weave } }) => [weave.rune, weave.gesture, ...weave.inflections].some(n => same(n, part.name)));
/** Weave the kept spells of a character again, all of them or some, after what they are made of changed. Names and ticks stay. Says whose price is another now. */
export async function reweaveAll(actor, which = () => true, options = {}) {
  const updates = [], told = [], spells = actor.items.filter(i => i.type === "ability" && i.system.weave.mode === "spell" && which(i));
  if (!spells.length) return told;
  const known = await knownTo(actor);
  for (const item of spells) {
    const { weave } = item.system;
    try {
      const { img, system } = compose(gatherParts(weave, known), weave), { uses, cooldown, marked } = item.system.toObject();
      updates.push({ _id: item.id, img, system: _replace({ ...system, uses, cooldown, marked }) });
      told.push(...repriced(item, system));
    } catch { /* A part it needs is gone, so it stays as it was last woven. */ }
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, options);
  return told;
}
const manaOf = ({ costs }) => costs.filter(c => c.resource === "mana").reduce((n, c) => n + c.amount, 0);
/** A line about something kept, if it costs otherwise than it did. */
export function repriced({ name, system: was }, now) {
  const price = manaOf(now);
  return price === manaOf(was) && (now.upkeep ?? 0) === (was.upkeep ?? 0) ? [] : [`${name}: ${price} مانا${now.upkeep ? `، ثم ${now.upkeep} كل دور` : ""}`];
}

const CAST = "إلقاء";
const byName = (list, name) => list.find(i => same(i.name, name));

/** The basic ability everyone who has a rune can use. */
export async function castAbility() {
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const entry = [...pack.index].find(e => e.type === "ability" && same(e.name, CAST));
    if (entry) return (await pack.getDocument(entry._id)).toObject();
  }
  return { name: CAST, type: "ability", img: "icons/magic/symbols/runes-star-pentagon-blue.webp", system: { tags: "سحر", weave: { mode: "open" } } };
}

/** Give a character parts it lacks, with whatever a first rune brings along. */
export async function teach(actor, parts) {
  const lacks = part => !actor.items.some(i => i.type === part.type && same(i.name, part.name)), copy = part => { const { _id, folder, ownership, ...data } = part.toObject(); return data; };
  const list = parts.filter(lacks).map(copy);
  if (!list.length) return;
  if ([...actor.items, ...list].some(i => i.type === "rune")) list.push(...await essentials(actor, list));
  await actor.createEmbeddedDocuments("Item", list, { sardTaught: true });
}

/** What someone with a rune should have and does not: the ability to cast, and the gestures everyone knows. */
async function essentials(actor, coming = []) {
  const { gesture } = await library(), has = [...actor.items, ...coming];
  const basic = gesture.filter(g => g.system.basic && !has.some(i => i.type === "gesture" && same(i.name, g.name))).map(g => { const { _id, folder, ownership, ...data } = g.toObject(); return data; });
  return [...basic, ...has.some(i => i.type === "ability" && i.system.weave?.mode === "open") ? [] : [await castAbility()]];
}

export const forgetPart = (actor, type, name) => byName(actor.items.filter(i => i.type === type), name)?.delete();

export function registerArcana() {
  game.settings.register("sard", "arcana", {
    name: "من يعرف الغوائر؟", hint: "الغوائر والإيماءات والمتغيرات التي يستطيع كل شخصية أن تلقي بها.", scope: "world", config: true, type: String, default: "own",
    choices: { own: "كل شخصية تعرف ما أعطاها الراوي فقط", all: "كل شخصية تعرف كل ما في المكتبة" }, onChange: refreshAll
  });
  const changed = (item, by, options = {}) => {
    if (!isPart(item)) return;
    const { actor } = item;
    if (!actor) return void forget();
    if (by === game.user.id && !actor.pack && !options.sardWoven) reweave(actor, item).catch(error => console.error("سرد |", error));
  };
  Hooks.on("updateItem", (item, update, options, by) => changed(item, by, options));
  Hooks.on("deleteItem", item => { if (isPart(item) && !item.actor) forget(); });
  Hooks.on("createItem", (item, options, by) => {
    changed(item, null);
    // Dragged onto a sheet, a first rune brings what it needs as well, and the ability to cast brings the gestures everyone knows.
    if (by !== game.user.id || !item.actor || item.actor.pack || options.sardTaught || !(item.type === "rune" || item.system.weave?.mode === "open")) return;
    essentials(item.actor).then(list => list.length && item.actor.createEmbeddedDocuments("Item", list)).catch(error => console.error("سرد |", error));
  });
}

const refreshAll = () => { for (const app of foundry.applications.instances.values()) if (app.element?.classList.contains("sard")) app.render(); };
