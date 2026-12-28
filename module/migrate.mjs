import { total, same, missingSkills, SKILLS } from "./rules.mjs";
import { dress } from "./library.mjs";
import { whenReady } from "./common.mjs";
import { tokenOf } from "./documents.mjs";
import { unifyWorld, weighWorld } from "./unify.mjs";
import { respellWorld } from "./respell.mjs";
import { enrichWorld } from "./enrich.mjs";
import { flattenWorld } from "./flatworld.mjs";

/** Rewrite documents saved by older versions, once per world, so their old fields are gone for good. */
const VERSION = 19;
/** The server must have read the system of this version too, or the compendiums it offers are the old ones. */
const SYSTEM = "3.16.0";

/** The models already read the old shapes; saving a document whole drops what it no longer has. */
const whole = doc => ({ _id: doc.id, system: _replace(doc.system.toObject()) });
const abilities = items => items.filter(i => i.type === "ability").map(whole);
/** A new one for every save: Foundry writes the parent into it, and the next save would look for its documents there. */
const quiet = () => ({ diff: false, render: false });

async function rewriteAbilities() {
  await Item.implementation.updateDocuments(abilities(game.items), quiet());
  for (const actor of game.actors) await actor.updateEmbeddedDocuments("Item", abilities(actor.items), quiet());
  for (const token of ownTokens()) {
    // Only items this token changed for itself; the rest follow the actor above.
    const own = new Set(token.delta._source.items.map(i => i._id));
    await token.actor.updateEmbeddedDocuments("Item", abilities(token.actor.items.filter(i => own.has(i.id))), quiet());
  }
}

export const STEPS = [
  /** 1.3: equipment became abilities with tags. */
  rewriteAbilities,
  /** 1.4: the page of notes became the first draft. */
  () => Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character").map(whole), quiet()),
  /** 1.5: initiative became a typed number. What worn things used to add goes in once, so nobody loses it. */
  () => Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character").map(a => {
    const doc = whole(a), { system } = a, now = system.toObject();
    doc.system = _replace({ ...now, init: now.init + total(system.mods, "init") });
    return doc;
  }), quiet()),
  /**
   * 1.6: a stat is written as the bonus it gives, and saves are three. Numbers people typed stay as they typed them.
   */
  () => Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character").map(a => {
    const doc = whole(a);
    doc.system = _replace(a.system.toObject());
    return doc;
  }), quiet()),
  /** 1.8 balanced characters that no longer come with the system. */
  () => {},
  /** 1.9: abilities are seen and heard. Only the ones that share a name with the library's get its show; their numbers stay. */
  () => dress([
    { items: game.items.contents, save: list => Item.implementation.updateDocuments(list, { render: false }) },
    ...game.actors.map(a => ({ owner: a.name, items: a.items.contents, save: list => a.updateEmbeddedDocuments("Item", list, { render: false }) })),
    ...ownTokens().map(({ actor, delta }) => {
      const own = new Set(delta._source.items.map(i => i._id));
      return { owner: actor.name, items: actor.items.filter(i => own.has(i.id)), save: list => actor.updateEmbeddedDocuments("Item", list, { render: false }) };
    })
  ]),
  /** 1.9.2: the basic skills belong to everyone. The players and their friends get the ones they lack, without points. */
  () => Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character" && (a.hasPlayerOwner || a.prototypeToken.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY)).flatMap(a => {
    const added = missingSkills(a.system.skills, SKILLS);
    return added.length ? [{ _id: a.id, ...Object.fromEntries(added.map(s => [`system.skills.${foundry.utils.randomID()}`, s])) }] : [];
  }), { render: false }),
  /** 2.0: every character is a hero, a figure of the story or one of many, and abilities speak of the basic skills only. */
  async () => {
    await Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character").map(a => {
      const role = a.hasPlayerOwner ? "hero" : a.prototypeToken.actorLink ? "npc" : "mob";
      return { _id: a.id, "system.role": role, ...(role === "hero" ? { prototypeToken: { sight: tokenOf(role).sight } } : {}) };
    }), { render: false });
    const loose = game.items.filter(i => ["ability", "effect"].includes(i.type));
    await Item.implementation.updateDocuments(renewed(loose, {}), { render: false });
    for (const item of loose) await renewEffects(item, {}, "السيافة");
    for (const actor of game.actors) await renewActor(actor, actor.items.contents);
    for (const { actor, delta } of ownTokens()) {
      const own = new Set(delta._source.items.map(i => i._id));
      await renewActor(actor, actor.items.filter(i => own.has(i.id)));
    }
  },
  /** 2.1: damage may wear down the mind instead of the body. What was written before always meant the body, whatever it said. */
  async () => {
    await Item.implementation.updateDocuments(mended(game.items), { render: false });
    for (const item of game.items) if (mended(item.effects).length) await item.updateEmbeddedDocuments("ActiveEffect", mended(item.effects), { render: false });
    for (const actor of game.actors.filter(a => a.type === "character")) await mendParent(actor, [...actor.items]);
    for (const { actor, delta } of ownTokens()) {
      const own = new Set(delta._source.items.map(i => i._id));
      await mendParent(actor, actor.items.filter(i => own.has(i.id)));
    }
  },
  /** 2.2 gave a gesture another name, and 2.2.1 took it back. Worlds that never saw it have nothing to do. */
  () => {},
  /** 2.2.1: the gesture has its first name again. Kept spells follow it, by their recipe and by the name they were given. */
  async () => {
    await Item.implementation.updateDocuments(game.items.map(i => renamed(i, "غور", "نفث")).filter(Boolean), quiet());
    const own = ({ actor, delta }) => [actor, actor.items.filter(i => delta._source.items.some(o => o._id === i.id))];
    for (const [actor, items] of [...game.actors.filter(a => a.type === "character").map(a => [a, [...a.items]]), ...ownTokens().map(own)]) {
      const updates = items.map(i => renamed(i, "غور", "نفث")).filter(Boolean);
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
    }
  },
  /** 2.5 guessed who the heroes are. Whoever makes a character says so now. */
  () => {},
  /** 3.0: groups are actors, with a sheet like everyone's. */
  async () => {
    const list = game.settings.get("sard", "groups");
    if (list.length) await Actor.implementation.createDocuments(list.map(({ name, members }) => ({ name, type: "group", system: { members } })));
    await game.settings.set("sard", "groups", []);
  },
  /** 3.3: only whoever attacks rolls, against one of three defences. Armour, saves against abilities and what they were written with are gone. */
  async () => {
    await rewriteAbilities();
    await Actor.implementation.updateDocuments(game.actors.filter(a => a.type === "character").map(whole), quiet());
  },
  /** 3.4: one list of effects with levels, for the tables, the abilities and the panel alike. */
  () => unifyWorld(ownTokens()),
  /** 3.10: a few parts of magic weighed anew, wherever they are still as the library gave them. */
  () => weighWorld(ownTokens()),
  /** 3.12: the price of a spell doubles with its intensity. Parts follow the library, and kept spells are woven again. */
  () => respellWorld(ownTokens()),
  /** 3.14: runes give as well as harm, and what lasts costs mana every turn instead of more at first. */
  () => enrichWorld(ownTokens()),
  /** 3.15: most effects are plain numbers, and magic and arts are reached through an ability instead of a page of the sheet. */
  () => flattenWorld(ownTokens())
];

/** What to save on a gesture, or on a spell woven with it, when its name changes. */
export function renamed({ id, type, name, system }, from, to) {
  if (type === "gesture" && same(name, from)) return { _id: id, name: to, ...same(system.word, from) && { "system.word": to } };
  if (type !== "ability" || !same(system.weave?.gesture ?? "", from)) return null;
  return { _id: id, "system.weave.gesture": to, ...name.startsWith(`${from} `) && { name: to + name.slice(from.length) } };
}
/** Damage used to ignore the resource written on it, and now it obeys. Says whether anything changed. */
export function bodily(data) {
  let changed = false;
  const fix = row => { if (row.kind === "damage" && (row.resource ?? "health") !== "health") { row.resource = "health"; changed = true; } };
  for (const step of data.steps ?? []) { fix(step); (step.effect?.ticks ?? []).forEach(fix); }
  (data.ticks ?? []).forEach(fix);
  return changed;
}
const mended = docs => docs.filter(d => d.system?.steps || d.system?.ticks).flatMap(doc => {
  const system = doc.system.toObject();
  return bodily(system) ? [{ _id: doc.id, system }] : [];
});
async function mendParent(parent, items) {
  const own = mended(items), save = (type, list) => list.length && parent.updateEmbeddedDocuments(type, list, { render: false });
  await save("Item", own);
  for (const doc of [parent, ...items]) {
    const effects = mended(doc.effects);
    if (effects.length) await doc.updateEmbeddedDocuments("ActiveEffect", effects, { render: false });
  }
}

/* ---------------------------------------- */
/*  From the old skills to the basic ones   */
/* ---------------------------------------- */

const OLD_MELEE = "القتال القريب";
const RENAMED = {
  "القيادة": "الإقناع", "التفاوض": "الإقناع", "التأمل": "الحدس", "التركيز": "الحدس", "قراءة الوجوه": "الحدس", "اقتفاء الأثر": "الإدراك", "تقفي الأثر": "الإدراك", "قراءة الميدان": "الإدراك",
  "التكتيك": "المعرفة", "الكيمياء": "المعرفة", "الطب": "المعرفة", "هندسة البنى": "المعرفة", "سحر النار": "السحر", "تشكيل المادة": "السحر", "الشفاء": "السحر", "الفروسية": "الجسامة", "العدو": "الجسامة", "القفز": "الجسامة"
};
/** Reactions are offered after the blow now, so what said otherwise is told again. */
const RETOLD = {
  "تُعرض عليه قبل أن يتضرر، وتنصّف الضربة.": "تُعرض عليه بعد أن تصيبه ضربة، فتنصّفها.",
  "قشرة حجرية تُعرض عليه قبل أن يتضرر، فتنصّف الضربة ثم تتشقق.": "قشرة حجرية تُعرض عليه بعد أن تصيبه ضربة، فتنصّفها ثم تتشقق."
};
const points = (skills, name) => Object.values(skills).find(s => same(s.name, name))?.points ?? 0;

/** Whether someone fights with a weapon or with their hands: by what they trained, then by what their abilities already say, then by the wounds they leave. */
export function fighter(items, skills) {
  const blade = points(skills, "السيافة"), fist = points(skills, "الاشتباك");
  if (blade !== fist) return blade > fist ? "السيافة" : "الاشتباك";
  const checks = items.filter(i => i.type === "ability").map(i => i.system);
  for (const name of ["الاشتباك", "السيافة"]) if (checks.some(s => same(s.check?.skill, name))) return name;
  return checks.some(s => (s.steps ?? []).some(step => ["قاطع", "ثاقب"].includes(step.type))) ? "السيافة" : "الاشتباك";
}

/** Rewrite old skill names in plain data, except the ones this character still has. Says whether anything changed. */
export function modern(data, skills, melee) {
  let changed = false;
  const now = name => {
    if (!name?.trim() || Object.values(skills).some(s => same(s.name, name))) return name;
    const next = same(name, OLD_MELEE) ? melee : RENAMED[Object.keys(RENAMED).find(k => same(k, name))];
    if (next) changed = true;
    return next ?? name;
  };
  const inside = text => text?.replace(/\[([^\]]+)\]/g, (all, name) => `[${now(name)}]`);
  const effect = e => {
    for (const mod of e?.mods ?? []) if (["edge", "roll"].includes(mod.kind)) mod.key = now(mod.key);
    for (const tick of e?.ticks ?? []) tick.amount = inside(tick.amount);
  };
  if (data.check) data.check.skill = now(data.check.skill);
  for (const step of data.steps ?? []) { step.amount = inside(step.amount); effect(step.effect); }
  effect(data);
  const told = RETOLD[data.description];
  if (told) { data.description = told; changed = true; }
  return changed;
}

const renewed = (docs, skills, melee = null) => docs.filter(d => d.system.check || d.system.mods).flatMap(doc => {
  const system = doc.system.toObject();
  return modern(system, skills, melee ?? fighter([doc], {})) ? [{ _id: doc.id, system }] : [];
});
const renewEffects = (parent, skills, melee) => {
  const updates = renewed(parent.effects.filter(e => e.type === "state"), skills, melee);
  return updates.length ? parent.updateEmbeddedDocuments("ActiveEffect", updates, { render: false }) : null;
};
async function renewActor(actor, items) {
  if (actor.type !== "character") return;
  const { skills } = actor.system, melee = fighter(items, skills), updates = renewed(items, skills, melee);
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
  for (const parent of [actor, ...items]) await renewEffects(parent, skills, melee);
}

const ownTokens = () => game.scenes.contents.flatMap(s => s.tokens.contents).filter(t => !t.actorLink && t.actor);

export function registerMigration() {
  game.settings.register("sard", "schema", { scope: "world", config: false, type: Number, default: 0 });
  /** Where groups lived until 3.0. */
  game.settings.register("sard", "groups", { scope: "world", config: false, type: Array, default: [] });
  whenReady(async () => {
    const from = game.settings.get("sard", "schema");
    if (!game.user.isActiveGM) return;
    // New kinds of items and new compendiums wait for the server to read the system again.
    if (foundry.utils.isNewerVersion(SYSTEM, game.system.version)) {
      return void ui.notifications.warn("ثُبّتت نسخة أحدث من سرد. ارجع إلى شاشة العوالم وافتح العالم من جديد ليكتمل التحديث.", { permanent: true });
    }
    if (from >= VERSION) return;
    try {
      // Each step is remembered as soon as it is done, so one that fails is tried again alone.
      for (const [i, step] of STEPS.entries()) {
        if (i < from) continue;
        await step();
        await game.settings.set("sard", "schema", i + 1);
      }
    } catch (error) {
      console.error("سرد |", error);
      ui.notifications.error("لم يكتمل تحديث بيانات سرد القديمة. ستُعاد المحاولة عند الفتح القادم.");
    }
  });
}
