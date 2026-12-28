/** Abilities speak of skills, effects and other abilities by name. When one is renamed, what speaks of it follows. */
import { key, same } from "./rules.mjs";
import { DAMAGE_TYPES } from "./data.mjs";

/** What each skill or document was called before, and is called now. A name someone else still bears is left alone. */
export function renames(before, after) {
  const still = Object.values(after);
  return Object.entries(before).filter(([id, old]) => key(old) && key(after[id]) && !same(old, after[id]) && !still.some(n => same(n, old)))
    .map(([id, old]) => [old, after[id].trim()]);
}

/** A function that gives the new name of anything renamed, and remembers whether it was ever needed. */
function follower(pairs) {
  const now = name => {
    const found = key(name) ? pairs.find(([old]) => same(old, name)) : null;
    if (found) now.used = true;
    return found ? found[1] : name;
  };
  now.used = false;
  return now;
}

/** The skills of whoever carries this. What lands on others names their skills, not the bearer's, so it stays. */
export function followSkills(data, pairs) {
  const now = follower(pairs), inside = text => text?.replace(/\[([^\]]+)\]/g, (all, name) => `[${now(name)}]`);
  const ticks = e => { for (const t of e?.ticks ?? []) t.amount = inside(t.amount); };
  const mods = e => { for (const m of e?.mods ?? []) if (["roll", "edge"].includes(m.kind)) m.key = now(m.key); };
  if (data.check) data.check.skill = now(data.check.skill);
  for (const step of data.steps ?? []) {
    step.amount = inside(step.amount);
    ticks(step.effect);
    if (step.kind === "effect" && step.to === "self") mods(step.effect);
  }
  ticks(data); mods(data);
  if (typeof data.skill === "string") data.skill = now(data.skill);
  return now.used;
}

/** Abilities started by name: from another ability, or from an effect on the same character. */
export function followAbilities(data, pairs) {
  const now = follower(pairs), ticks = e => { for (const t of e?.ticks ?? []) if (t.kind === "ability") t.name = now(t.name); };
  for (const step of data.steps ?? []) {
    if (step.kind === "chain") step.name = now(step.name);
    if (step.to === "self") ticks(step.effect);
  }
  ticks(data);
  return now.used;
}

/** Effects, wherever they are applied, looked for, removed or warded off. */
export function followEffects(data, pairs) {
  const now = follower(pairs), wide = name => DAMAGE_TYPES.some(t => same(t, name));
  const inner = e => {
    for (const t of e?.ticks ?? []) if (t.kind === "effect" || t.kind === "remove") t.name = now(t.name);
    for (const m of e?.mods ?? []) if (m.kind === "immune") m.key = now(m.key);
  };
  for (const step of data.steps ?? []) {
    if (["effect", "zone"].includes(step.kind)) step.effect.name = now(step.effect.name);
    // Removing «نار» also puts out whatever burns, so that word is more than a name.
    if (step.kind === "remove" && !wide(step.name)) step.name = now(step.name);
    for (const c of step.conditions ?? []) if (["has", "lacks"].includes(c.test)) c.name = now(c.name);
    inner(step.effect);
  }
  inner(data);
  return now.used;
}

/* ---------------------------------------- */
/*  In the world                            */
/* ---------------------------------------- */

/** What to save on each of these documents. */
const updates = (docs, follow, pairs) => [...docs].filter(d => d.system?.toObject).flatMap(doc => {
  const system = doc.system.toObject();
  return follow(system, pairs) ? [{ _id: doc.id, system }] : [];
});

/** Everything an actor carries. With `only`, just those of its items. Says how many documents changed. */
async function followIn(actor, follow, pairs, only = null) {
  const items = [...actor.items].filter(i => !only || only.has(i.id)), save = { render: false };
  const own = updates(items, follow, pairs);
  let count = own.length;
  if (own.length) await actor.updateEmbeddedDocuments("Item", own);
  for (const parent of only ? items : [actor, ...items]) {
    const effects = updates(parent.effects, follow, pairs);
    if (effects.length) await parent.updateEmbeddedDocuments("ActiveEffect", effects, save);
    count += effects.length;
  }
  return count;
}

/** Tokens that keep changes of their own, each with the items it changed. */
const looseTokens = (scenes, id = null) => [...scenes].flatMap(s => [...s.tokens]).filter(t => !t.actorLink && t.actor && (!id || t.actorId === id))
  .map(t => ({ actor: t.actor, only: new Set((t.delta?._source?.items ?? []).map(i => i._id)) }));

/** The same, on a character and on the tokens that came from it. */
export async function followFrom(actor, follow, pairs) {
  let count = await followIn(actor, follow, pairs);
  if (!actor.isToken && !actor.pack && game.user.isGM) for (const t of looseTokens(game.scenes, actor.id)) {
    if (t.only.size) count += await followIn(t.actor, follow, pairs, t.only);
  }
  return count;
}

/** A new name for an effect of the world, everywhere in the world. Compendiums are left as they are. */
export async function followWorld(pairs) {
  const loose = updates(game.items, followEffects, pairs);
  if (loose.length) await Item.implementation.updateDocuments(loose);
  let count = loose.length;
  const named = async parent => {
    const list = [...parent.effects].filter(e => e.type === "state" && pairs.some(([old]) => same(old, e.name))).map(e => ({ _id: e.id, name: pairs.find(([old]) => same(old, e.name))[1] }));
    if (list.length) await parent.updateEmbeddedDocuments("ActiveEffect", list);
    count += list.length;
  };
  for (const item of game.items) {
    const effects = updates(item.effects, followEffects, pairs);
    if (effects.length) await item.updateEmbeddedDocuments("ActiveEffect", effects);
    count += effects.length;
  }
  for (const actor of game.actors) { count += await followIn(actor, followEffects, pairs); await named(actor); }
  for (const t of looseTokens(game.scenes)) {
    count += await followIn(t.actor, followEffects, pairs, t.only);
    // Its states are its own, whichever character it came from.
    const states = updates(t.actor.effects, followEffects, pairs);
    if (states.length) await t.actor.updateEmbeddedDocuments("ActiveEffect", states);
    await named(t.actor);
  }
  return count;
}

/** How many documents of the world speak of these names. */
export function mentions(pairs) {
  const count = docs => updates(docs, followEffects, pairs).length;
  return count(game.items) + [...game.actors].reduce((n, a) => n + count(a.items) + count(a.effects) + [...a.items].reduce((m, i) => m + count(i.effects), 0), 0);
}
