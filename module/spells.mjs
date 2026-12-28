/**
 * Spellcraft. A rune, a gesture, an inflection and an amount of mana are woven
 * here into an ordinary ability, which the engine then runs like any other.
 * Nothing in this file touches Foundry, and nothing in it names a certain rune:
 * what each part does is written on the part itself.
 */
import { ATTACK, STATS, same, key, tagsOf, joinTags } from "./rules.mjs";
import { known } from "./presets.mjs";

/** Gestures that fill an area. */
const AREAS = ["circle", "burst", "cone", "line", "dash", "path"];
/** Areas that start from the caster, so reaching further makes them larger. */
const OWN = ["burst", "cone", "line", "dash"];
/** What a caster who left themselves open wears until their next turn. */
const BARE = () => { const { name, img, system } = known("target"); return { name, img, ...system, rounds: 1, timing: "start" }; };
/** What a healing roll must reach to restore all of it. */
const HEALING = 10;

/** Forms that do something other than wear people down. Going without an advantage costs them little, so they save less. */
const SUBTLE = ["control", "wall", "blink", "tactic"];

/** Every die and number of an amount, this many times. */
const scale = (text, n) => n > 0 && key(text) ? text.replace(/(\d*)d(\d+)|\d+/g, (all, count, faces) => faces ? `${(Number(count) || 1) * n}d${faces}` : `${Number(all) * n}`) : "";

/** Add amounts together, the same dice in one handful: 1d6 and 3d6 make 4d6. */
export function gather(...amounts) {
  const dice = new Map(), rest = [];
  let flat = 0;
  for (const term of amounts.filter(a => key(a)).flatMap(a => String(a).split("+")).map(t => t.trim())) {
    const [, n, faces] = /^(\d*)d(\d+)$/.exec(term) ?? [];
    if (faces) dice.set(faces, (dice.get(faces) ?? 0) + (Number(n) || 1));
    else if (/^\d+$/.test(term)) flat += Number(term);
    else rest.push(term);
  }
  return [...[...dice].map(([faces, n]) => `${n}d${faces}`), ...rest, ...flat ? [`${flat}`] : []].join(" + ") || "0";
}

const isHealer = rune => rune.system.way === "heal";
/** Kinds of damage the caster may choose from. */
export const typesOf = (rune, dark = false) => tagsOf(dark ? rune.system.dark : rune.system.types);
/** A healing rune can be turned on people once it is mastered. */
export const hasDark = rune => isHealer(rune) && !!key(rune.system.dark) && !!rune.system.mastered;

/** How the parts of one spell stand together, before anything is built from them. */
function stand({ rune, gesture, inflections = [] }, { dark = false } = {}) {
  const twist = { reach: 100, count: 0, aim: 0, edge: 0, flat: 0, dice: 0, rounds: 0, push: 0, pull: 0, guard: 0, gift: 0 }, on = new Set();
  for (const { kind, value } of inflections.flatMap(i => i.system.changes)) {
    on.add(kind);
    if (kind in twist) twist[kind] += kind === "reach" ? value - 100 : value;
  }
  const inverted = on.has("invert"), turned = isHealer(rune) && (inverted || (dark && hasDark(rune)));
  const { form } = gesture.system, reversed = inverted && !isHealer(rune);
  return { twist, on, inverted, turned, heals: isHealer(rune) && !turned, quench: reversed && form === "now", curse: inverted && form === "aspect", shelter: reversed && form === "aura" };
}

/** Steps that leave something behind. */
const LASTING = ["effect", "zone", "wall", "summon"];
/** Forms that settle on the caster, and so can be lent to a friend. */
const WORN = ["aspect", "ward", "weapon"];
/** Whether the spell reaches for someone, instead of settling on its caster. */
const reaches = ({ g, s }) => g.target.kind !== "self" || (WORN.includes(g.form) && (s.on.has("gift") || s.curse));

/** Whether a change finds anything to change in this spell. */
const FITS = {
  quicker: ({ g }) => g.action === "action",
  reaction: ({ g, s }) => (["now", "ward", "aspect"].includes(g.form) || (g.form === "control" && !s.heals)) && g.action !== "reaction",
  gift: ({ g, s }) => WORN.includes(g.form) && !s.curse,
  reach: ({ g, s }) => g.form === "sense" || (AREAS.includes(g.target.kind) ? true : reaches({ g, s }) && (g.target.kind === "self" || !!g.target.range)),
  count: ({ g, s }) => g.target.kind === "self" ? reaches({ g, s }) : ["now", "control"].includes(g.form) && ["single", "multi"].includes(g.target.kind),
  edge: ({ g, s }) => s.curse || (g.form === "control" && !s.heals) || (g.form === "now" && !s.quench && (s.heals || g.check !== "none")),
  flat: ({ g, s }) => !["sense", "control", "blink"].includes(g.form) && !s.shelter,
  dice: ({ g, s }) => ["now", "aura", "wall", "weapon", "summon"].includes(g.form) && !s.shelter,
  rounds: ({ g }) => g.rounds > 0 || g.form === "control",
  push: ({ g, s }) => g.form === "now" && !s.heals && !s.quench && g.target.kind !== "self",
  picky: ({ g, s }) => g.form === "now" && !s.heals && AREAS.includes(g.target.kind),
  quiet: ({ g, s }) => ["now", "control"].includes(g.form) && !s.heals,
  safe: () => true, guard: () => true, bare: () => true,
  invert: ({ g, r }) => r.way === "heal" ? !!key(r.dark) && (["now", "aspect", "aura"].includes(g.form) || (g.form === "control" && !!key(r.darkMark?.name)))
    : ["now", "aspect"].includes(g.form) || (g.form === "aura" && !!key(r.boon?.name))
};
FITS.pull = FITS.push;
FITS.aim = FITS.edge;
/** Changes that cannot both be true of one spell. */
const CLASH = [["quicker", "reaction"], ["push", "pull"], ["gift", "invert"]];
const kindsOf = inflection => inflection.system.changes.map(c => c.kind);
export const has = (inflection, kind) => kindsOf(inflection).includes(kind);
/** Whether these two pull one spell in opposite ways. */
export const clash = (a, b) => CLASH.some(([x, y]) => (has(a, x) && has(b, y)) || (has(a, y) && has(b, x)));

/** Why this inflection has nothing to do in this spell, or an empty text. The others in the spell may be what gives it something to do. */
export function misfit(inflection, { rune, gesture, inflections = [] }, how = {}) {
  const others = inflections.filter(i => i !== inflection), rival = others.find(o => clash(o, inflection));
  if (rival) return `«${inflection.name}» لا يجتمع مع «${rival.name}»`;
  const s = stand({ rune, gesture, inflections: [...others, inflection] }, how), idle = inflection.system.changes.some(({ kind }) => !FITS[kind]?.({ g: gesture.system, r: rune.system, s }));
  return idle || !inflection.system.changes.length ? `«${inflection.name}» لا يغيّر شيئًا في ${gesture.name} مع ${rune.name}` : "";
}

/** How much of the price all the penalties together may save, and how much of a spell that deals no blow. */
const SAVED = 0.6, SPARED = 0.3;
/** What a gesture takes at this intensity: twice as much with every degree. */
export const surge = (gesture, power = 1) => gesture.system.cost * 2 ** (power - 1);
/**
 * Mana a spell takes. An inflection adds its price, or a share of what the intensity takes when that is more, so it
 * weighs as much on a great spell as on a small one. Penalties give back a share of the whole.
 */
export function priceOf({ gesture, inflections = [] }, power = 1) {
  const plain = surge(gesture, power), adds = inflections.filter(i => i.system.cost >= 0 && i.system.share >= 0), gives = inflections.filter(i => !adds.includes(i));
  const full = plain + adds.reduce((n, { system: { cost, share } }) => n + Math.max(cost, Math.ceil(plain * share / 100)), 0);
  const least = gives.reduce((n, i) => n - Math.min(0, i.system.cost), 0), share = gives.reduce((n, i) => n - Math.min(0, i.system.share), 0);
  return full - Math.min(Math.max(least, Math.floor(full * share / 100)), Math.floor(full * (SUBTLE.includes(gesture.system.form) ? SPARED : SAVED)));
}
/**
 * Mana it takes every turn it lasts: a share of what its intensity took, and the same again for everyone else it holds.
 * What ends within a round is never kept up, and no penalty makes this cheaper.
 */
export function upkeepOf(gesture, power, rounds, also = 0) {
  const { upkeep = 0 } = gesture.system;
  return upkeep && rounds !== 1 ? Math.max(1, Math.round(surge(gesture, power) * (1 + also) * upkeep / 100)) : 0;
}
/** What a rune or a stance gives, at this intensity, with rows of its own that a level never multiplies. */
export function worn(base, power, { mods = [], ticks = [], look = {} } = {}) {
  const plain = list => list.map(r => ({ ...r, flat: true }));
  if (!key(base?.name)) return { mods, ticks, look };
  const { description = "", stack = 1, status = "", gate, hits = 0 } = base, own = structuredClone(base), { color, ...seen } = own.look ?? {};
  return {
    description, stack, level: Math.min(stack, power), status, hits, ...gate && { gate: { ...gate } },
    look: { ...look, ...seen, ...key(color) && { color } }, mods: [...plain(mods), ...own.mods ?? []], ticks: [...plain(ticks), ...own.ticks ?? []]
  };
}
/** A mark laid on purpose. Each degree raises its level while it can climb, and whatever is left over reaches further. It is as hard to shake off as its owner is skilled. */
export function raised(mark, more, rounds = 0) {
  const effect = structuredClone(mark), { level = 1, stack = 1 } = effect, climbs = Math.min(more, Math.max(0, stack - level));
  effect.level = level + climbs;
  if (effect.rounds) effect.rounds += rounds;
  if (effect.shake?.on) Object.assign(effect.shake, { dc: 0, more: 2 * more });
  return { effect, spare: more - climbs };
}
/** The highest intensity this much mana reaches. */
export function mostPower(parts, mana) {
  const most = parts.gesture.system.most || (parts.gesture.system.cost ? 20 : 1);
  let power = 1;
  while (power < most && priceOf(parts, power + 1) <= mana) power++;
  return power;
}

/** Which rows of a rune's show belong to this spell. */
function showsFor(rune, target, turned) {
  const { kind } = target, shape = kind === "multi" ? "single" : ["circle", "burst"].includes(kind) ? "round" : kind === "dash" || kind === "path" ? "line" : kind === "point" ? "self" : kind;
  const places = ["cast", "hit", ...shape === "single" ? ["miss", target.range > 10 ? "shot" : "swing"] : AREAS.includes(kind) ? ["area"] : []];
  const rows = rune.system.shows.filter(r => places.includes(r.at) && ["any", shape].includes(r.shape) && r.face !== (turned ? "main" : "dark"));
  // A row made for this very shape takes the place of the general ones.
  return rows.filter(r => r.shape === shape || !rows.some(o => o.at === r.at && o.shape === shape)).map(({ shape: _, face, ...row }) => row);
}

/**
 * Weave a spell.
 * @param {{rune: object, gesture: object, inflections?: object[]}} parts   Items, or plain copies of them
 * @param {{power?: number, type?: string, dark?: boolean}} [how]
 * @returns {{name: string, img: string, system: object}}  An ability like any other
 */
export function compose(parts, { power = 1, type = "", dark = false } = {}) {
  const { rune, gesture, inflections = [] } = parts, r = rune.system, g = gesture.system, state = stand(parts, { dark }), { twist, on, turned, heals, quench, curse, shelter } = state;
  const more = power - 1, kinds = typesOf(rune, turned), kind = kinds.find(t => same(t, type)) ?? kinds[0] ?? "";
  const rolled = gather(g.dice, scale(g.per, more), scale(g.dice, twist.dice), twist.flat > 0 ? `${twist.flat}` : ""), amount = g.bonus ? `${rolled} + [${STATS[r.stat]}] / 2` : rolled;
  const value = g.value + g.step * more + twist.flat, rounds = g.rounds ? g.rounds + twist.rounds : 0;
  const title = `${(curse && g.bane) || g.word || gesture.name} ${rune.name}`, name = [title, ...new Set(inflections.map(i => i.system.phrase))].filter(t => key(t)).join(" ");

  const mark = turned ? r.darkMark : r.mark;
  // A rune nobody wrote a mark for still leaves people open to what it is made of.
  const plain = { name: title, img: rune.img, rounds: 2, stack: 4, mods: kinds.map(k => ({ kind: "resist", key: k, value: heals ? 2 : -2 })) };
  const laid = g.form === "control" ? raised(key(mark.name) ? mark : plain, more, twist.rounds) : null;
  const target = { ...g.target }, lent = twist.gift > 0 && WORN.includes(g.form) && !curse;
  if (lent) Object.assign(target, { kind: "single", range: twist.gift });
  if (g.form === "wall") target.size = g.value + g.step * more;
  if (g.form === "blink") target.range = g.value + g.step * more;
  const others = twist.count + (laid?.spare ?? 0);
  if (others && laid && AREAS.includes(target.kind)) target.size += 5 * others;
  else if (others) Object.assign(target, { kind: "multi", count: (target.kind === "multi" ? target.count : 1) + others, split: 0 });
  if (twist.reach !== 100) {
    const at = OWN.includes(target.kind) ? "size" : "range", grown = at === "size" ? 100 + (twist.reach - 100) / 2 : twist.reach;
    target[at] = Math.round(target[at] * grown / 100);
  }
  if (curse) Object.assign(target, { kind: twist.count ? "multi" : "single", count: 1 + twist.count, range: Math.round(5 * twist.reach / 100) });
  const area = AREAS.includes(target.kind);
  if (heals) Object.assign(target, area ? { side: "allies", spareSelf: false } : {});
  else if (area && (on.has("picky") || ["aura", "wall"].includes(g.form))) target.side = quench || shelter ? "allies" : "foes";
  if (shelter) target.spareSelf = false;

  const roller = { skill: r.skill, stat: r.stat, edge: Math.max(-4, Math.min(4, twist.edge)), aim: twist.aim };
  const attack = { kind: "attack", ...roller, against: g.against || r.against };
  const check = curse || (laid && !heals) ? attack : g.form !== "now" || quench ? { kind: "none" }
    : heals ? { kind: "test", ...roller, dc: HEALING }
    : g.check === "none" ? { kind: "none" } : attack;
  const landed = check.kind === "attack" ? "success" : "always";

  /** What the rune does with an amount, as a step or as something an effect does by itself. */
  const does = amount => heals ? r.resource === "health" ? { kind: "heal", amount } : { kind: "gain", resource: r.resource, amount } : { kind: "damage", amount, type: kind, resource: r.resource };
  const lasting = more => ({ name: title, img: rune.img, rounds, look: { light: 0, color: r.color }, ...more }), regular = { on: "turn", ...does(rolled) };
  const dressed = (base, rows) => lasting(worn(base, power, { look: { light: 0, color: r.color }, ...rows }));
  const marks = r.mastered && key(mark.name) ? [{ kind: "effect", when: "critical", effect: structuredClone(mark) }] : [];
  const self = steps => { if (!lent) Object.assign(target, { kind: "self" }); return steps; };

  const FORM = {
    now: () => [
      ...g.move ? [{ kind: "travel", to: "self" }] : [],
      ...quench ? [{ kind: "remove", name: kind }, { kind: "effect", effect: lasting({ name: `سكون ${rune.name}`, rounds: 1, timing: "end", mods: kinds.map(k => ({ kind: "resist", key: k, value: 2 * power + twist.flat })) }) }]
        : [{ ...does(amount), when: heals || (check.kind === "attack" && g.check === "graze") ? "graze" : landed }, ...marks],
      ...heals || quench ? [] : ["push", "pull"].filter(k => twist[k] > 0).map(k => ({ kind: k, when: landed, amount: `${twist[k]}` }))
    ],
    control: () => [{ kind: "effect", when: landed, effect: laid.effect }, ...marks.filter(() => mark.stack > 1)],
    aspect: () => curse
      ? [{ kind: "effect", when: landed, effect: lasting(turned ? { ticks: [regular] } : { mods: kinds.map(k => ({ kind: "resist", key: k, value: -value })) }) }]
      : self([{ kind: "effect", effect: heals ? dressed(r.boon, { ticks: [regular] })
        // A rune that says what it gives gives that, and only shields from its own kind besides.
        : dressed(r.boon, { mods: kinds.flatMap(k => [{ kind: "resist", key: k, value }, ...key(r.boon?.name) ? [] : [{ kind: "extra", key: k, value }]]) }) }]),
    ward: () => self([heals ? { kind: "temp", resource: r.resource, amount } : { kind: "effect", effect: lasting({ mods: ["", ...kinds].map(k => ({ kind: "resist", key: k, value })) }) }]),
    // Foes breathe what is in the air of it, and friends what the rune gives.
    aura: () => [{ kind: "zone", follow: target.kind === "burst", effect: dressed(heals || shelter ? r.boon : turned ? null : r.haze, shelter ? {} : { ticks: [regular] }) }],
    // Whoever stands against it is touched by what it is made of.
    wall: () => [{ kind: "wall", effect: { name: title, img: rune.img, rounds } }, ...key(g.dice) ? [{ kind: "zone", effect: lasting({ ticks: [regular] }) }] : []],
    blink: () => [{ kind: "travel", to: "self" }],
    weapon: () => self([{ kind: "effect", effect: lasting({ hits: 1, timing: "end", look: { light: 10, color: r.color }, ticks: [{ on: "hit", who: heals ? "self" : "other", ...does(amount) }] }) }]),
    sense: () => self([{ kind: "effect", effect: lasting({ look: { sense: Math.round((g.value + g.step * more) * twist.reach / 100) } }) }]),
    summon: () => {
      // The more is poured in, the harder it strikes and the surer, until something greater answers the call.
      const extra = (g.step || 1) * more + twist.flat, mods = [...extra ? [{ kind: "extra", key: "", value: extra }] : [], ...more ? [{ kind: "roll", key: ATTACK, value: more }] : []];
      return [{ kind: "summon", name: key(g.elder) && power >= g.elderAt ? g.elder : g.creature, amount: rolled, type: kind, effect: { name: r.spirit.name || `زائر ${rune.name}`, img: r.spirit.img || rune.img, rounds, mods } }];
    }
  };
  const steps = FORM[g.form]();
  if (on.has("bare")) steps.push({ kind: "effect", to: "self", effect: BARE() });
  const stays = laid ? laid.effect.rounds ?? 0 : rounds, upkeep = steps.some(s => LASTING.includes(s.kind) && s.to !== "self") ? upkeepOf(gesture, power, stays, twist.count) : 0;
  const action = on.has("reaction") ? "reaction" : on.has("quicker") && g.action === "action" ? "bonus" : g.action;
  return {
    name, img: rune.img,
    system: {
      description: [g.description, ...new Set(inflections.map(i => i.system.description))].filter(t => key(t)).join(" "),
      tags: joinTags(["سحر", ...heals ? ["شفاء"] : [], ...kind && !heals ? [kind] : []]),
      action, trigger: action === "reaction" ? answers(target, check, steps) : "none", quiet: on.has("quiet"), safe: on.has("safe"), guard: Math.max(0, twist.guard),
      costs: [{ resource: "mana", amount: priceOf(parts, power) }].filter(c => c.amount), upkeep, target, check, steps, shows: showsFor(rune, target, turned),
      weave: { mode: "spell", rune: rune.name, gesture: gesture.name, inflections: inflections.map(i => i.name), power, type: kinds.length > 1 ? kind : "", dark: dark && hasDark(rune) }
    }
  };
}

/* ---------------------------------------- */
/*  Answering a blow                        */
/* ---------------------------------------- */

/** What a reaction does about a blow: it harms whoever struck, mends whoever was struck, or lessens the blow itself. */
export function roleOf({ check, steps }) {
  const own = steps.filter(s => s.to !== "self");
  return check.kind === "attack" || own.some(s => s.kind === "damage") ? "strike" : own.some(s => ["heal", "gain"].includes(s.kind)) ? "mend" : "shield";
}
/** When it is offered. Whatever needs a place on the map is used by hand. */
function answers(target, check, steps) {
  if (target.kind === "self") return "hurt";
  if (!["single", "multi"].includes(target.kind)) return "none";
  return roleOf({ check, steps }) === "strike" ? "hurt" : "ally";
}
/** Whether a woven spell can answer a blow, on oneself or on a friend. */
export const suits = ({ action, trigger }, friend = false) => action === "reaction" && (friend ? trigger === "ally" : ["hurt", "ally"].includes(trigger));

/** The inflections an answer cannot do without. */
export const needed = (known, { gesture }, friend) => {
  const find = kind => known.inflection.find(i => has(i, kind));
  return [...gesture.system.action === "reaction" ? [] : [find("reaction")], ...friend && WORN.includes(gesture.system.form) ? [find("gift")] : []];
};
/** The plain spells someone could weave this very moment to answer a blow, cheapest first. */
export function readyAnswers(known, mana, friend = false) {
  return known.rune.flatMap(rune => known.gesture.flatMap(gesture => {
    const inflections = needed(known, { gesture }, friend), parts = { rune, gesture, inflections };
    if (inflections.some(i => !i) || inflections.some(i => misfit(i, parts))) return [];
    const price = priceOf(parts, 1);
    return price <= mana && suits(compose(parts).system, friend) ? [{ rune: rune.name, gesture: gesture.name, price }] : [];
  })).sort((a, b) => a.price - b.price);
}

/** Find what a recipe names among the parts someone knows, or say what is missing. */
export function gatherParts(recipe, known) {
  const find = (list, name, what) => {
    const part = list.find(p => same(p.name, name));
    if (!part) throw new Error(key(name) ? `لا يعرف ${what} «${name}»` : `اختر ${what}`);
    return part;
  };
  const parts = { rune: find(known.rune, recipe.rune, "الغائرة"), gesture: find(known.gesture, recipe.gesture, "الإيماءة"), inflections: (recipe.inflections ?? []).map(n => find(known.inflection, n, "المتغير")) };
  for (const i of parts.inflections) {
    const { stack } = i.system;
    if (parts.inflections.filter(o => o === i).length > stack) throw new Error(stack > 1 ? `«${i.name}» لا يتكرر أكثر من ${stack}` : `«${i.name}» لا يتكرر في التعويذة نفسها`);
  }
  const reason = parts.inflections.map(i => misfit(i, parts, recipe)).find(Boolean), { most: cap } = parts.gesture.system;
  if (reason) throw new Error(reason);
  if (cap && recipe.power > cap) throw new Error(`أقصى شدة لهذه الإيماءة ${cap}`);
  return parts;
}

const listed = names => names.map(key).sort().join("|");
/** Whether two recipes are the same spell. */
export const sameRecipe = (a, b) => ["rune", "gesture", "type"].every(k => same(a[k], b[k])) && a.power === b.power && a.dark === b.dark && listed(a.inflections) === listed(b.inflections);

/** How well someone who knows these parts is placed to break a spell: the opposed rune and the same gesture each help. */
export function counterEdge({ weave, guard }, known) {
  const said = [known.rune.some(r => key(weave.rune) && same(r.system.opposed, weave.rune)) && [1, "الغائرة المضادة"], known.gesture.some(g => !g.system.basic && same(g.name, weave.gesture)) && [1, "الإيماءة نفسها"], guard && [-guard, "ثبات التعويذة"]].filter(Boolean);
  return { edge: said.reduce((n, [by]) => n + by, 0), why: said.map(([, why]) => why).join(" و") };
}
