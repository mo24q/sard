/** Who knows which arts, techniques and knacks, what they carry to fight with, and turning a recipe into something that can be done. */
import { blocker, breaks, purse, same } from "./rules.mjs";
import { asItem, repriced } from "./arcana.mjs";
import { forge, gatherArms, readyArms, weaponsOf } from "./arms.mjs";

export const ARMS = { art: "الفنون", technique: "التقنيات", knack: "المتغيرات" };
export const isArm = item => item?.type in ARMS;
const sorted = list => list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "ar"));
const find = (list, name) => list.find(i => same(i.name, name));

/** Everything that exists: the world's own first, then the compendiums. Read once, and again when one changes. */
let shelf = null;
export function armory() {
  return shelf ??= (async () => {
    const found = { art: [], technique: [], knack: [] };
    const add = item => { if (isArm(item) && !find(found[item.type], item.name)) found[item.type].push(item); };
    for (const item of sorted(game.items.filter(isArm))) add(item);
    for (const pack of game.packs.filter(p => p.documentName === "Item")) {
      if (![...pack.index].some(e => e.type in ARMS)) continue;
      for (const item of sorted((await pack.getDocuments({ type__in: Object.keys(ARMS) })).filter(isArm))) add(item);
    }
    return found;
  })().catch(error => { shelf = null; throw error; });
}

/** What this character knows, and the weapons on the sheet. Runes count too, for whoever drives one through a weapon. */
export const armsOf = actor => ({
  ...Object.fromEntries([...Object.keys(ARMS), "rune"].map(type => [type, sorted(actor.items.filter(i => i.type === type))])),
  weapons: weaponsOf(sorted(actor.items.filter(i => i.type === "ability")))
});
export const isFighter = actor => actor.items.some(i => i.type === "art");
export const drillOf = actor => actor.items.find(i => i.type === "ability" && i.system.weave?.mode === "drill") ?? null;

/** The weapon behind a technique, if it is still there. */
const armBehind = (actor, { mode, arm }) => mode === "form" && arm ? actor.items.find(i => i.type === "ability" && same(i.name, arm)) ?? null : null;
/** Why the weapon behind it cannot be used right now, or null. A technique spends a shot of it, and pays nothing else for it. */
export function armTrouble(actor, weave) {
  const item = armBehind(actor, weave), { uses } = item?.system ?? {};
  if (!item) return null;
  const broken = breaks(actor.system.states ?? [], item.id);
  if (broken) return `«${item.name}» يعطله «${broken.name}»`;
  return uses.max > 0 && uses.value < 1 ? `نفد رصيد «${item.name}» ويحتاج إلى تجديد` : null;
}
export const armSpent = (actor, weave) => { const item = armBehind(actor, weave); return item?.system.uses.max > 0 ? item : null; };

/** Forge what a recipe asks for out of what this character knows and carries. */
export function drillWith(actor, item, recipe) {
  if (item.system.weave.mode !== "drill") throw new Error(`${item.name} لا تفتح نافذة الفنون`);
  return asItem(actor, item.id, forge(gatherArms(recipe, armsOf(actor)), recipe));
}

/** The entry that opens the window of arts in answer to a blow, for whoever could answer it in time. */
export function wouldDrill(actor, friend = false) {
  const item = drillOf(actor);
  if (!item || !isFighter(actor) || blocker(actor.system, { ...item.system.toObject(), action: "reaction" }, item.id)) return [];
  const ready = readyArms(armsOf(actor), purse(actor.system), friend).some(r => !armTrouble(actor, { mode: "form", arm: r.arm }));
  return ready ? [{ id: item.id, name: "رد بفنك", img: item.img, open: true }] : [];
}

/** The technique a recipe makes, ready to be kept on the sheet. */
export const savedForm = (actor, recipe) => ({ type: "ability", ...forge(gatherArms(recipe, armsOf(actor)), recipe) });

const rehone = (actor, changed) => rehoneAll(actor, item => {
  const { weave } = item.system, uses = { art: [weave.art], technique: [weave.technique], knack: weave.inflections, rune: [weave.rune], ability: [weave.arm] }[changed.type] ?? [];
  return item !== changed && uses.some(n => n && same(n, changed.name));
});
/** Forge the kept techniques again, all of them or some, after a part of them or the weapon in them changed. Names and ticks stay. Says whose price is another now. */
export async function rehoneAll(actor, which = () => true, options = {}) {
  const updates = [], told = [], known = armsOf(actor);
  for (const item of actor.items.filter(i => i.type === "ability" && i.system.weave.mode === "form" && which(i))) {
    const { weave } = item.system;
    try {
      const { img, system } = forge(gatherArms(weave, known), weave), { uses: left, cooldown, marked } = item.system.toObject();
      updates.push({ _id: item.id, img, system: _replace({ ...system, uses: left, cooldown, marked }) });
      told.push(...repriced(item, system));
    } catch { /* A part it needs is gone or no longer fits, so it stays as it was. */ }
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, options);
  return told;
}

const DRILL = "فنون القتال";
export async function drillAbility() {
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const entry = [...pack.index].find(e => e.type === "ability" && same(e.name, DRILL));
    if (entry) return (await pack.getDocument(entry._id)).toObject();
  }
  return { name: DRILL, type: "ability", img: "icons/skills/melee/weapons-crossed-swords-yellow.webp", system: { tags: "فن", weave: { mode: "drill" } } };
}

const copyOf = part => { const { _id, folder, ownership, ...data } = part.toObject(); return data; };
/** Give a character what it lacks of these. A first art brings the window, and the techniques everyone with an art knows. */
export async function train(actor, parts) {
  const list = parts.filter(p => !actor.items.some(i => i.type === p.type && same(i.name, p.name))).map(copyOf);
  if (!list.length) return;
  const has = [...actor.items, ...list];
  if (list.some(i => i.type === "art") || isFighter(actor)) {
    const { technique } = await armory();
    // Only the first art brings them, so what was taken away later stays away.
    if (!isFighter(actor)) list.push(...technique.filter(t => t.system.basic && !has.some(i => i.type === "technique" && same(i.name, t.name))).map(copyOf));
    if (!drillOf(actor)) list.push(await drillAbility());
  }
  await actor.createEmbeddedDocuments("Item", list);
}

export function registerDojo() {
  const forget = () => { shelf = null; };
  for (const did of ["createItem", "deleteItem"]) Hooks.on(did, item => { if (isArm(item) && !item.actor) forget(); });
  Hooks.on("updateItem", (item, update, options, by) => {
    if (!item.actor) return void (isArm(item) && forget());
    if (by !== game.user.id || item.actor.pack || options.sardWoven || !(isArm(item) || ["rune", "ability"].includes(item.type))) return;
    // A shot fired or a tick set says nothing about how a weapon strikes.
    if (item.type === "ability" && !["check", "steps", "target", "tags", "options", "costs", "shows", "action"].some(k => update.system && k in update.system)) return;
    rehone(item.actor, item).catch(error => console.error("سرد |", error));
  });
}
