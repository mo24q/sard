/**
 * The warrior's craft. An art, a technique, whatever knacks were picked up on the road and an amount of mana are forged
 * here into an ordinary ability, which the engine then runs like any other. The weapon in hand gives its own dice, reach,
 * kind of damage and whatever else it does, so a better weapon makes every technique better.
 * Nothing in this file touches Foundry, and nothing in it names a certain art: what each part does is written on the part.
 */
import { EITHER, MAGIC, STATS, chosen, isPersonal, joinTags, key, same, tagsOf } from "./rules.mjs";
import { known } from "./presets.mjs";
import { gather, priceOf, raised, typesOf, upkeepOf, worn } from "./spells.mjs";

const AREAS = ["circle", "burst", "cone", "line", "dash", "path"];
/** Weapons that reach further than this are for shooting and throwing. */
const NEAR = 10;
/** What an assassin looks for: anyone who cannot look after themselves right now. */
export const PREY = ["طايح", "مكشوف", "مشتت", "مترنح", "مقيّد", "ممسوك", "مصعوق", "أعمى", "خائف", "بطيء"];
/** The share of health at which someone is close to falling. */
const WEAK = 50;
/** The words of ability tags that say how a weapon is held, and nothing about the technique. */
const HELD = ["سلاح", "قريب", "بعيد"];

/* ---------------------------------------- */
/*  Weapons                                 */
/* ---------------------------------------- */

const CARRIED = ["damage", "effect", "push", "pull", "lose", "heal"];

/** Everything on a sheet that can serve as a weapon: a plain blow at one target that costs nothing. Each way of holding it counts as one. */
export function weaponsOf(items) {
  return [...items].filter(i => i.type === "ability").flatMap(item => {
    const s = item.system.toObject?.() ?? item.system;
    if (s.weave?.mode && s.weave.mode !== "none" || !["action", "bonus"].includes(s.action) || (s.toggle && !s.equipped)) return [];
    if (s.check.kind !== "attack" || s.target.kind !== "single" || tagsOf(s.tags).some(t => same(t, MAGIC))) return [];
    const ways = s.options.filter(o => key(o.name)).map(o => o.name);
    return (ways.length ? ways : [""]).flatMap(grip => {
      const { steps, costs, target, shows } = chosen(s, grip), main = steps.find(x => x.kind === "damage" && x.to !== "self" && ["success", "always", "graze"].includes(x.when) && !x.conditions?.length);
      if (!main || isPersonal(main.amount) || costs.some(c => c.amount)) return [];
      return [{
        id: item.id, name: item.name, grip, img: item.img, tags: tagsOf(s.tags), dice: main.amount, type: main.type, resource: main.resource ?? "health", skilled: main.skilled ?? "none", pierce: main.pierce ?? 0,
        range: target.range, skill: s.check.skill, stat: s.check.stat, against: s.check.against ?? EITHER, edge: s.check.edge ?? 0, aim: s.check.aim ?? 0, land: s.land ?? 0,
        extras: steps.filter(x => x !== main && CARRIED.includes(x.kind)).map(x => ({ ...structuredClone(x), option: "" })), shows: shows.map(({ option: _, ...r }) => ({ ...r }))
      }];
    });
  });
}

const words = text => key(text).split(" ").map(w => w.replace(/^ال(?=..)/, ""));
/** The weapons an art fights with. Whoever has none it names may use what is swung with the same skill. */
export function weaponsFor(art, weapons) {
  const names = tagsOf(art.system.weapons).flatMap(words), named = weapons.filter(w => [...w.tags, w.name].flatMap(words).some(t => names.includes(t)));
  return named.length ? named : weapons.filter(w => key(w.skill) && same(w.skill, art.system.skill));
}
/** An art with no weapon to it still has dice of its own. */
const bare = ({ name, img, system: a }) => ({ id: "", name: "", grip: "", img, tags: [], dice: a.dice, type: a.type, resource: "health", skilled: "none", pierce: 0, range: a.range, skill: a.skill, stat: a.stat, against: a.against, edge: 0, aim: 0, land: 0, extras: [], shows: [], art: name });

/** The weapon a recipe asks for, or the first that suits the art. */
export function weaponIn(art, weapons, { arm = "", grip = "" } = {}) {
  const fit = weaponsFor(art, weapons);
  return fit.find(w => same(w.name, arm) && same(w.grip, grip)) ?? fit.find(w => same(w.name, arm)) ?? fit[0] ?? bare(art);
}
export const isFar = weapon => weapon.range > NEAR || weapon.range === 0;

/* ---------------------------------------- */
/*  Dice                                    */
/* ---------------------------------------- */

const SIZES = [4, 6, 8, 10, 12];
const smaller = faces => SIZES.filter(n => n < faces).at(-1) ?? faces;
/** The die a weapon is known by. One that rolls nothing borrows that of the art. */
const dieOf = (weapon, art) => Number(/d(\d+)/.exec(weapon.dice)?.[1] ?? /d(\d+)/.exec(art.system.dice)?.[1] ?? 6);
/** Only the dice of an amount, each a size smaller. */
const light = (text, art) => [...text.matchAll(/(\d*)d(\d+)/g)].map(([, n, faces]) => `${n || 1}d${smaller(Number(faces))}`).join(" + ") || `1d${smaller(dieOf({ dice: "" }, art))}`;

/* ---------------------------------------- */
/*  What fits what                          */
/* ---------------------------------------- */

const changesOf = part => part.system.changes ?? [];
const has = (part, kind) => changesOf(part).some(c => c.kind === kind);

/** How the parts stand together, before anything is built from them. What an art always does counts as well. */
function stand({ art, technique, knacks = [] }) {
  const t = technique.system, twist = { reach: 100, far: 0, count: 0, aim: 0, edge: 0, rounds: 0, push: 0, pull: 0, coat: 0, pierce: 0, gift: 0, project: 0, poise: 0, prey: 0, hamper: 0, finish: 0 }, on = new Set();
  for (const { kind, value } of [...changesOf(art), ...knacks.flatMap(changesOf)]) {
    on.add(kind);
    if (kind in twist) twist[kind] += kind === "reach" ? value - 100 : value;
  }
  return { twist, on, strike: t.form === "strike", tactic: t.form === "tactic", rolls: t.form === "strike" || (t.form === "tactic" && t.check !== "none"), many: t.times > 1 };
}

const FITS = {
  quicker: ({ t }) => t.action === "action",
  reaction: ({ t, s }) => s.strike && t.target.kind === "single" && t.action !== "reaction",
  project: ({ t, s, w }) => s.strike && !isFar(w) && !t.move,
  coat: ({ s }) => s.strike && !s.many, finish: ({ s }) => s.strike && !s.many,
  rounds: ({ t, s }) => t.rounds > 0 || t.form === "guard" || ((s.strike || s.tactic) && key(t.mark.name) && t.mark.rounds > 1),
  reach: ({ t, s }) => s.strike || t.form === "step" || (s.tactic && t.target.kind !== "self"),
  push: ({ s }) => s.strike, pull: ({ s }) => s.strike, edge: ({ s }) => s.rolls, aim: ({ s }) => s.rolls, pierce: ({ s }) => s.strike, hamper: ({ s }) => s.strike, prey: ({ s }) => s.strike, quiet: ({ s }) => s.rolls,
  count: ({ t, s }) => (s.strike || s.tactic) && !t.move && ["single", "multi"].includes(t.target.kind),
  infuse: ({ t }) => ["strike", "stance"].includes(t.form),
  feint: ({ t, s, w }) => s.strike && (t.against || w.against) === EITHER,
  gift: ({ t }) => t.form === "guard",
  far: () => true, poise: () => true, steady: () => true, bare: () => true, blood: () => true
};
const CLASH = [["quicker", "reaction"], ["push", "pull"], ["count", "reaction"]];
export const clash = (a, b) => CLASH.some(([x, y]) => (has(a, x) && has(b, y)) || (has(a, y) && has(b, x)));

/** Why this technique cannot be done with this art and this weapon, or an empty text. */
export function unsuited({ system: t, name }, art, weapon) {
  if (t.form !== "strike") return t.form === "guard" && t.distance === "near" && isFar(weapon) ? `${name} لا تصلح بسلاح بعيد` : "";
  if (t.distance !== "any" && isFar(weapon) !== (t.distance === "far")) return t.distance === "far" ? `${name} تحتاج سلاحًا بعيدًا` : `${name} تحتاج سلاحًا قريبًا`;
  const needs = tagsOf(t.needs), given = [...tagsOf(art.system.tags), weapon.type];
  return needs.length && !needs.some(n => given.some(g => same(g, n))) ? `${name} تحتاج: ${needs.join(" أو ")}` : "";
}

/** Why this knack has nothing to do here, or an empty text. */
export function misfit(knack, { art, weapon, technique, knacks = [], rune = null }) {
  const others = knacks.filter(k => k !== knack), rival = others.find(o => clash(o, knack));
  if (rival) return `«${knack.name}» لا يجتمع مع «${rival.name}»`;
  const s = stand({ art, technique, knacks: [...others, knack] }), changes = changesOf(knack);
  if (has(knack, "infuse") && !rune) return `«${knack.name}» يحتاج غائرة ضرر يعرفها`;
  // An art that already shields others has no use for being taught to.
  if (has(knack, "gift") && has(art, "gift") && changesOf(knack).every(c => c.kind === "gift" && c.value <= changesOf(art).find(a => a.kind === "gift").value)) return `«${art.name}» يفعل هذا وحده`;
  return !changes.length || changes.some(({ kind }) => !FITS[kind]?.({ t: technique.system, s, w: weapon })) ? `«${knack.name}» لا يغيّر شيئًا في ${technique.name}` : "";
}

/* ---------------------------------------- */
/*  Price                                   */
/* ---------------------------------------- */

/** The price follows the rule of spells: twice as much with every degree, and knacks by share. */
export const costOf = ({ technique, knacks = [] }, power = 1) => priceOf({ gesture: technique, inflections: knacks }, power);
/** What of it is paid in mana and what in blood: whoever bleeds for it gives two of health for each mana, for half of it. */
export function dues(parts, power = 1) {
  const price = costOf(parts, power), spared = (parts.knacks ?? []).some(k => has(k, "blood")) ? Math.floor(price / 2) : 0;
  return { price, mana: price - spared, health: spared * 2 };
}
/** The highest degree this much mana reaches. */
export function mostPower(parts, mana) {
  const { most } = parts.technique.system;
  let power = 1;
  while (power < (most || 20) && dues(parts, power + 1).mana <= mana) power++;
  return power;
}

/* ---------------------------------------- */
/*  Forging                                 */
/* ---------------------------------------- */

const damaging = rune => rune && rune.system.way === "harm" && typesOf(rune).length > 0;
/** Runes whose matter can be driven through a weapon. */
export const infusers = runes => runes.filter(damaging);
export const infuses = knacks => knacks.some(k => has(k, "infuse"));

/**
 * @param {{art: object, weapon: object, technique: object, knacks?: object[], rune?: object}} parts
 * @param {{power?: number, type?: string}} [how]
 * @returns {{name: string, img: string, system: object}}  An ability like any other
 */
export function forge(parts, { power = 1, type = "" } = {}) {
  const { art, weapon, technique, knacks = [] } = parts, a = art.system, t = technique.system, state = stand(parts), { twist, on, strike } = state, more = power - 1;
  const rune = on.has("infuse") ? parts.rune : null, kinds = rune ? typesOf(rune) : [], kind = kinds.find(k => same(k, type)) ?? kinds[0] ?? weapon.type;
  const title = `${t.word || technique.name} ${a.phrase}`.trim(), name = [title, ...new Set(knacks.map(k => k.system.phrase))].filter(x => key(x)).join(" ");
  const look = more => ({ light: 0, color: rune?.system.color ?? a.color, ...more }), lasting = more => ({ name: title, img: technique.img, look: look(), ...more });
  const target = { ...t.target }, area = () => AREAS.includes(target.kind);
  const laid = state.tactic && key(t.mark.name) ? raised(t.mark, more, twist.rounds) : null, spare = laid?.spare ?? 0;
  const steps = [], times = strike ? t.times + (t.grows === "blow" ? more : 0) : 1;

  if (strike) {
    // Reach comes from the weapon unless the technique has its own.
    if (!target.range && ["single", "multi", "circle"].includes(target.kind)) target.range = weapon.range;
    if (["cone", "line", "burst"].includes(target.kind)) target.size += twist.far; else if (!isFar(weapon) && target.range) target.range += twist.far;
    if (twist.project) {
      if (target.kind === "burst") Object.assign(target, { kind: "circle", range: twist.project });
      else if (area()) target.size += twist.project / 2;
      else target.range = Math.max(target.range, twist.project);
    }
    if (twist.count) Object.assign(target, { count: (target.kind === "multi" ? target.count : 1) + twist.count, kind: "multi", split: 0 });
  } else if (t.form === "step") target.range += t.step * more;
  else if (state.tactic) {
    const others = twist.count + (t.gives === "none" ? spare : 0);
    if (area()) target.size += 5 * others;
    else if (others && target.kind !== "self") Object.assign(target, { count: (target.kind === "multi" ? target.count : 1) + others, kind: "multi", split: 0 });
  }
  if (twist.reach !== 100) {
    const at = ["cone", "line", "burst", "dash"].includes(target.kind) ? "size" : "range", grown = at === "size" ? 100 + (twist.reach - 100) / 2 : twist.reach;
    target[at] = Math.round(target[at] * grown / 100);
  }

  const landed = "success", main = t.check === "graze" ? "graze" : landed;
  const check = strike ? { kind: "attack", times, skill: weapon.skill || a.skill, stat: weapon.stat, edge: Math.max(-4, Math.min(4, twist.edge + weapon.edge)), aim: twist.aim + weapon.aim, against: on.has("feint") ? "mind" : t.against || weapon.against || a.against }
    // A maneuver is the skill of the art alone, whatever is in hand.
    : state.rolls ? { kind: "attack", skill: a.skill, stat: a.stat, edge: Math.max(-4, Math.min(4, twist.edge)), aim: twist.aim, against: t.against || a.against } : { kind: "none" };

  if (strike) {
    const small = (t.lighter || state.many) && !on.has("steady"), whole = small ? light(weapon.dice, art) : state.many ? [...weapon.dice.matchAll(/\d*d\d+/g)].join(" + ") || weapon.dice : weapon.dice;
    const faces = small ? smaller(dieOf(weapon, art)) : dieOf(weapon, art), dice = t.first + (t.grows === "die" ? more : 0), pierce = weapon.pierce + t.pierce + twist.pierce;
    const amount = gather(whole, dice ? `${dice}d${faces}` : "", twist.coat ? `1d${twist.coat}` : ""), also = (amount, conditions, any = false) => ({ kind: "damage", when: main, amount, type: kind, resource: weapon.resource, pierce, any, conditions });
    if (t.move) steps.push({ kind: "travel", to: "self" });
    steps.push({ kind: "damage", when: main, amount, type: kind, resource: weapon.resource, skilled: weapon.skilled, pierce });
    if (twist.prey) steps.push(also(state.many ? "1" : `1d${twist.prey}`, PREY.map(name => ({ who: "target", test: "has", name })), true));
    if (twist.finish) steps.push(also(`${twist.finish}d${faces}`, [{ who: "target", test: "below", resource: "health", percent: WEAK }]));
    // Whatever else the weapon does comes along.
    steps.push(...structuredClone(weapon.extras));
    if (key(t.mark.name)) steps.push({ kind: "effect", when: landed, effect: { ...structuredClone(t.mark), rounds: t.mark.rounds ? t.mark.rounds + twist.rounds : 0 } });
    steps.push(...["push", "pull"].filter(k => twist[k] > 0).map(k => ({ kind: k, when: landed, amount: `${twist[k]}` })));
    if (twist.hamper) steps.push({ kind: "effect", when: landed, effect: { name: "محاصر", img: art.img, description: "لا يجد طريقًا مفتوحًا، فخطوته أقصر.", rounds: 1, timing: "end", mods: [{ kind: "speed", value: -twist.hamper }] } });
    if (a.mastered && key(a.mark.name)) steps.push({ kind: "effect", when: "critical", effect: structuredClone(a.mark) });
    if (rune?.system.mastered && key(rune.system.mark.name)) steps.push({ kind: "effect", when: "critical", effect: structuredClone(rune.system.mark) });
    if (twist.poise) steps.push({ kind: "effect", to: "self", effect: { name: "انسياب", img: art.img, description: "الضربة تنتهي في وضع الدفاع.", rounds: 1, timing: "start", mods: [{ kind: "roll", key: "الإنقاذ", value: twist.poise }] } });
  } else if (t.form === "guard") {
    const lent = twist.gift > 0;
    Object.assign(target, lent ? { kind: "single", range: twist.gift } : { kind: "self" });
    steps.push({ kind: "effect", effect: lasting({ rounds: 1 + twist.rounds, timing: "start", hits: twist.rounds ? twist.rounds : 1, mods: [{ kind: "resist", key: "", value: t.value + t.step * more }] }) });
  } else if (t.form === "stance") {
    target.kind = "self";
    // Whatever is written on it is worn as it is, beside what it adds to the weapon.
    const value = t.value + t.step * more, rows = { look: look(rune ? { light: 10 } : {}), mods: value ? [{ kind: "extra", key: weapon.type, value }] : [], ticks: rune ? [{ on: "hit", who: "other", kind: "damage", amount: "1d4", type: kind, resource: rune.system.resource }] : [] };
    steps.push({ kind: "effect", effect: lasting({ rounds: t.rounds + twist.rounds, ...worn(t.mark, power, rows) }) });
  } else if (state.tactic) {
    const when = state.rolls ? landed : "always";
    if (t.gives !== "none") steps.push({ kind: t.gives, resource: "health", when, amount: `${t.value + t.step * more} + [${STATS[a.stat]}]` });
    if (laid) steps.push({ kind: "effect", when, effect: laid.effect });
  } else steps.push({ kind: "travel", to: "self" });
  if (on.has("bare")) { const { name, img, system } = known("target"); steps.push({ kind: "effect", to: "self", effect: { name, img, ...system, rounds: 1, timing: "start" } }); }

  const action = on.has("reaction") ? "reaction" : on.has("quicker") && t.action === "action" ? "bonus" : t.action, due = dues(parts, power);
  const stays = t.form === "stance" ? t.rounds + twist.rounds : laid?.effect.rounds ?? 1, upkeep = t.form === "stance" || laid ? upkeepOf(technique, power, stays, twist.count) : 0;
  const own = t.shows.map(r => ({ ...r })), spots = ["cast", "hit", "miss", ...area() ? ["area"] : strike ? [isFar({ range: target.range }) ? "shot" : "swing"] : []];
  const shows = [...own, ...(weapon.shows.length ? weapon.shows : a.shows).filter(r => strike && !own.some(o => o.at === r.at))].filter(r => spots.includes(r.at) || own.includes(r));
  return {
    name, img: technique.img,
    system: {
      description: [t.description, ...new Set(knacks.map(k => k.system.description))].filter(x => key(x)).join(" "),
      tags: joinTags(["فن", art.name, ...weapon.tags.filter(x => !HELD.some(h => same(h, x)))]), action, quiet: on.has("quiet"),
      trigger: action !== "reaction" ? "none" : strike ? "hurt" : t.form === "guard" ? target.kind === "self" ? "hurt" : "ally" : "none",
      costs: ["mana", "health"].filter(r => due[r]).map(resource => ({ resource, amount: due[resource] })), upkeep, target, check, steps, shows, land: strike ? weapon.land : 0,
      weave: { mode: "form", art: art.name, technique: technique.name, arm: weapon.name, grip: weapon.grip, rune: rune?.name ?? "", inflections: knacks.map(k => k.name), power, type: kinds.length > 1 ? kind : "" }
    }
  };
}

/* ---------------------------------------- */
/*  Recipes                                 */
/* ---------------------------------------- */

/** Find what a recipe names among what someone knows and carries, or say what is missing. */
export function gatherArms(recipe, { art: arts, technique: techniques, knack, rune = [], weapons }) {
  const find = (list, name, what) => list.find(p => same(p.name, name)) ?? (() => { throw new Error(key(name) ? `لا يعرف ${what} «${name}»` : `اختر ${what}`); })();
  const art = find(arts, recipe.art, "الفن"), technique = find(techniques, recipe.technique, "التقنية"), knacks = (recipe.inflections ?? []).map(n => find(knack, n, "المتغير"));
  const weapon = weaponIn(art, weapons, recipe), parts = { art, technique, knacks, weapon, rune: infuses(knacks) ? find(infusers(rune), recipe.rune, "الغائرة") : null };
  if (key(recipe.arm) && !same(weapon.name, recipe.arm)) throw new Error(`لا يحمل «${recipe.arm}»`);
  for (const k of knacks) {
    const { stack } = k.system;
    if (knacks.filter(o => o === k).length > stack) throw new Error(stack > 1 ? `«${k.name}» لا يتكرر أكثر من ${stack}` : `«${k.name}» لا يتكرر في التقنية نفسها`);
  }
  const reason = unsuited(technique, art, weapon) || knacks.map(k => misfit(k, parts)).find(Boolean), { most } = technique.system;
  if (reason) throw new Error(reason);
  if (most && recipe.power > most) throw new Error(`أقصى شدة لهذه التقنية ${most}`);
  return parts;
}

const listed = names => names.map(key).sort().join("|");
export const sameArms = (a, b) => ["art", "technique", "arm", "grip", "rune", "type"].every(k => same(a[k], b[k])) && a.power === b.power && listed(a.inflections) === listed(b.inflections);

/* ---------------------------------------- */
/*  Answering a blow                        */
/* ---------------------------------------- */

/** The knacks an answer cannot do without. */
export const needed = (known, { art, technique }, friend) => {
  const find = kind => known.knack.find(k => has(k, kind));
  return [...technique.system.action === "reaction" ? [] : [find("reaction")], ...friend && !has(art, "gift") ? [find("gift")] : []];
};
/** What could be done this very moment about a blow, cheapest first. */
export function readyArms(known, mana, friend = false) {
  return known.art.flatMap(art => known.technique.flatMap(technique => {
    if (friend && technique.system.form !== "guard") return [];
    const knacks = needed(known, { art, technique }, friend), fit = weaponsFor(art, known.weapons), all = fit.length ? fit : [weaponIn(art, [])];
    const weapon = all.find(w => !unsuited(technique, art, w)), parts = { art, technique, knacks, weapon };
    if (!weapon || knacks.some(k => !k) || knacks.some(k => misfit(k, parts))) return [];
    const { mana: price } = dues(parts), { system } = forge(parts);
    return price <= mana && system.action === "reaction" && (friend ? system.trigger === "ally" : ["hurt", "ally"].includes(system.trigger)) ? [{ art: art.name, technique: technique.name, arm: weapon.name, grip: weapon.grip, price }] : [];
  })).sort((a, b) => a.price - b.price);
}

/** What a stat is called, for whoever writes an art without a skill. */
export const rolledWith = art => art.system.skill || STATS[art.system.stat];
