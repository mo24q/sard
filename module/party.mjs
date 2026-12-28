/** Groups of characters, and what they are worth together: how much they take, and how much they deal. */
import * as R from "./rules.mjs";
import { lookup } from "./engine.mjs";
import { nameOf } from "./cards.mjs";
import { compose, hasDark, mostPower as mostSpell, priceOf } from "./spells.mjs";
import { dues, forge, mostPower as mostForm, unsuited, weaponIn, weaponsFor } from "./arms.mjs";
import { armTrouble, armsOf, drillOf } from "./dojo.mjs";

export const groups = () => [...game.actors].filter(a => a.type === "group");
/** Whoever is still in the world, with how many there are of each. */
export const membersOf = group => group.system.members.map(m => ({ actor: game.actors.get(m.id), count: m.count })).filter(m => m.actor);

const mean = list => list.length ? list.reduce((n, v) => n + v, 0) / list.length : 0;
const round = n => Math.round(n * 10) / 10;

/** Average result of a roll of the d20 against this foe, worked out over its twenty faces by the rules of play themselves. */
function overFaces(bonus, dc, worth) {
  return mean(Array.from({ length: 20 }, (_, i) => {
    const die = i + 1, roll = R.judge({ best: die === 20, worst: die === 1, total: die + bonus, versus: true }, dc);
    return worth(roll, roll.success);
  }));
}

const against = (foe, id) => id === R.EITHER ? Math.max(foe.body, foe.mind) : foe[id];

/** What one ability deals to one foe: the average of a blow that lands, and what to expect once its roll is counted. */
function damageOf(actor, item, foe) {
  const { system } = actor, whole = item.system, { target } = whole;
  return (whole.options.length ? whole.options.map(o => o.name) : [""]).map(option => {
    const ability = R.chosen({ ...whole }, option), { check, steps, costs } = ability, blows = check.kind === "attack" ? check.times : 1;
    let raw = 0, due = 0, area = !["single", "multi", "self"].includes(target.kind);
    for (const step of steps) {
      if (step.kind === "zone" && target.side !== "allies") {
        // Whoever stands in it is worn down every turn, with no roll to escape.
        const worth = step.effect.ticks.filter(t => t.on === "turn" && t.kind === "damage" && (t.resource ?? "health") === "health").reduce((n, t) => n + mean(R.span(R.formula(t.amount, lookup(actor)))), 0);
        raw += worth; due += worth; area = true;
      }
      if (step.kind !== "damage" || step.to === "self" || (step.resource ?? "health") !== "health" || step.conditions.length || R.usesDealt(step.amount)) continue;
      const shots = R.isPersonal(step.amount) ? target.split || 1 : 1, tags = R.tagsOf(whole.tags);
      const ends = R.span(R.formula(R.amountOf(step, check, system, steps), lookup(actor, { share: shots }))).map(n => R.mitigate(n, step.type, { sourceMods: system.mods, tags }).due), worth = blows * mean(ends);
      // Twice the damage on a 20 and the best dice on any other critical success, as long as nobody turns them into something else.
      const swell = worth ? blows * ends[1] / worth : 1, part = (roll, success) => R.portion(step, check.kind, roll, success) * (roll.grade !== 2 ? 1 : roll.best ? 2 : swell);
      if (step.when !== "critical" && step.when !== "failure") raw += worth;
      if (check.kind === "none") due += worth * part({}, null);
      else due += worth * overFaces(system.bonus(check.skill, check.stat, [R.ATTACK, ...tags]).value, check.fixed || check.kind === "test" ? check.dc : against(foe, check.against), part);
    }
    return { name: item.name, action: whole.action, area, raw, due, free: !costs.some(c => c.amount) && !whole.uses.max && !whole.cooldown.rounds };
  }).reduce((a, b) => b.due > a.due ? b : a);
}

const best = (list, by) => list.reduce((a, b) => !a || b[by] > a[by] ? b : a, null);

/** Steps as the engine reads them, for something that was only thought of and never became an item. */
const STEP = { when: "always", to: "target", amount: "", skilled: "none", type: "", resource: "health", option: "", pierce: 0, conditions: [] };
const thought = ({ name, system }) => ({ name, system: {
  options: [], uses: { max: 0 }, cooldown: { rounds: 0 }, ...system,
  check: { times: 1, fixed: false, dc: 12, edge: 0, aim: 0, skill: "", stat: "body", ...system.check }, steps: system.steps.map(s => ({ ...STEP, ...s }))
} });

/**
 * Everything they could weave or forge this moment with what they know, whether they ever kept it or not. A fight gives them
 * about two rounds to spend in, so no more than half of the mana goes into one of them.
 */
function wouldMake(actor) {
  const mana = R.purse(actor.system), items = [...actor.items], known = type => items.filter(i => i.type === type), made = [], budget = R.uses("mana") ? Math.ceil(mana / 2) : mana;
  if (!budget) return made;
  const add = (form, price) => made.push({ item: thought(form), price });
  if (items.some(i => i.type === "ability" && i.system.weave.mode === "open")) for (const rune of known("rune")) for (const gesture of known("gesture")) {
    const { form } = gesture.system, dark = hasDark(rune), parts = { rune, gesture, inflections: [] };
    if (!["now", "aura"].includes(form)) continue;
    for (const face of rune.system.way === "heal" && dark ? [false, true] : [false]) for (let power = 1, most = mostSpell(parts, budget); power <= most; power++) {
      const price = priceOf(parts, power);
      if (price <= budget) add(compose(parts, { power, dark: face }), price);
    }
  }
  if (drillOf(actor)) {
    const { art: arts, technique: techniques, weapons } = armsOf(actor);
    for (const art of arts) for (const technique of techniques.filter(t => ["strike", "tactic"].includes(t.system.form))) {
      const fit = weaponsFor(art, weapons);
      for (const weapon of fit.length ? fit : [weaponIn(art, [])]) {
        const parts = { art, technique, weapon, knacks: [] };
        if (unsuited(technique, art, weapon) || armTrouble(actor, { mode: "form", arm: weapon.name })) continue;
        for (let power = 1, most = mostForm(parts, budget); power <= most; power++) { const price = dues(parts, power).mana; if (price <= budget) add(forge(parts, { power }), price); }
      }
    }
  }
  return made;
}

/** What an ordinary foe defends with. */
export const USUAL = { body: 14, mind: 14, soul: 14 };

/** Everything worth knowing about one of them. */
export function portrait(actor, count = 1, foe = USUAL) {
  const { system } = actor, hits = [];
  for (const item of [...actor.items].filter(i => i.type === "ability" && ["action", "bonus"].includes(i.system.action))) {
    try { const hit = damageOf(actor, item, foe); if (hit.raw > 0) hits.push(hit); } catch { /* A formula that cannot be read counts for nothing. */ }
  }
  const made = wouldMake(actor), crafted = [];
  for (const { item, price } of made) if (["action", "bonus"].includes(item.system.action)) try { const hit = damageOf(actor, item, foe); if (hit.raw > 0) crafted.push({ ...hit, price }); } catch { /* The same. */ }
  // One action and one bonus action a round, and the second only spends what mana the first left.
  const turn = list => {
    let left = R.uses("mana") ? Math.ceil(system.resources.mana.value / 2) : Infinity;
    return ["action", "bonus"].flatMap(kind => { const pick = best(list.filter(h => h.action === kind && !(h.price > left)), "due"); if (pick?.price) left -= pick.price; return pick ? [pick] : []; });
  }, add = (list, by) => round(list.reduce((n, h) => n + h[by], 0));
  const free = turn(hits.filter(h => h.free)), all = turn([...hits, ...crafted]);
  const guards = Object.keys(R.SAVES).map(id => { const { dc, vs } = system.defence(id); return { id, label: vs, dc }; });
  return {
    actor, count, role: system.role, health: system.resources.health, speed: system.pace ?? system.speed, init: system.init, guards,
    stats: Object.entries(R.STATS).map(([id, label]) => ({ id, label, value: system.stats[id] })),
    free: { raw: add(free, "raw"), due: add(free, "due"), from: free.map(h => h.name) }, burst: { raw: add(all, "raw"), due: add(all, "due"), from: all.map(h => h.name) },
    types: [...new Set([...[...actor.items].filter(i => i.type === "ability"), ...made.map(m => m.item)].flatMap(i => i.system.steps.filter(s => s.kind === "damage" && s.type).flatMap(s => s.type)))],
    heals: [...[...actor.items].filter(i => i.type === "ability"), ...made.map(m => m.item)].some(i => i.system.steps.some(s => ["heal", "temp"].includes(s.kind)))
  };
}

/** All of them as one. */
export function together(rows) {
  const n = rows.reduce((t, r) => t + r.count, 0), sum = of => round(rows.reduce((t, r) => t + of(r) * r.count, 0)), weighed = of => n ? round(sum(of) / n) : 0;
  const guards = Object.keys(R.SAVES).map((id, i) => ({ id, label: R.SAVES[id], dc: Math.round(weighed(r => r.guards[i].dc)), low: n ? Math.min(...rows.map(r => r.guards[i].dc)) : 0, high: n ? Math.max(...rows.map(r => r.guards[i].dc)) : 0 }));
  const value = sum(r => r.health.value + r.health.temp), max = sum(r => r.health.max);
  return {
    n, value, max, percent: max ? Math.min(100, value / max * 100) : 0,
    free: { raw: sum(r => r.free.raw), due: sum(r => r.free.due) }, burst: { raw: sum(r => r.burst.raw), due: sum(r => r.burst.due) },
    guards, weak: guards.reduce((a, b) => b.dc < a.dc ? b : a), slow: n ? Math.min(...rows.map(r => r.speed)) : 0,
    types: [...new Set(rows.flatMap(r => r.types))], healers: rows.filter(r => r.heals).map(r => nameOf(r.actor))
  };
}
export const asFoe = whole => whole.n ? Object.fromEntries(whole.guards.map(g => [g.id, g.dc])) : USUAL;

/** What they deal in a round of a real fight: neither with everything they have in every round, nor sparing all of it. */
export const steady = whole => round((whole.free.due + whole.burst.due) / 2);

/** Who falls first when two groups meet, everyone standing until the end. */
export function clash(ours, theirs) {
  const rounds = (health, damage) => damage > 0 ? Math.max(1, health / damage) : Infinity;
  const win = rounds(theirs.value, steady(ours)), lose = rounds(ours.value, steady(theirs)), ratio = lose / win;
  const word = win === Infinity && lose === Infinity ? "لا أحد يؤذي الآخر" : ratio >= 3 ? "سهلة" : ratio >= 1.6 ? "متوازنة" : ratio >= 1 ? "صعبة" : "خاسرة غالبًا";
  return { win: round(win), lose: round(lose), word };
}

/** A lone boss that lasts this many rounds, and would need half as long again to bring them all down. */
export function bossFor(rows, rounds = 4) {
  const dc = Math.round(mean(rows.map(r => hitting(r.actor)))) + 11, foe = { body: dc, mind: dc, soul: dc };
  const met = together(rows.map(r => portrait(r.actor, r.count, foe)));
  return { rounds, dc, health: Math.max(1, Math.round(steady(met) * rounds)), damage: Math.max(1, Math.round(met.value / (rounds * 1.5))) };
}
/** Its best bonus to hit, with what it could weave or forge as well. */
export const hitting = actor => Math.max(0, ...[...[...actor.items].filter(i => i.type === "ability"), ...wouldMake(actor).map(m => m.item)].filter(i => i.system.check.kind === "attack").map(i => actor.system.bonus(i.system.check.skill, i.system.check.stat, [R.ATTACK]).value));

/** Who is best at each skill the heroes among them have. */
export function talents(rows) {
  const found = new Map();
  for (const { actor } of rows.filter(r => r.role === "hero")) for (const s of Object.values(actor.system.skills)) {
    const { value } = actor.system.bonus(s.name, s.stat), was = found.get(R.key(s.name));
    if (!was || value > was.value) found.set(R.key(s.name), { name: s.name, stat: s.stat, value, who: nameOf(actor) });
  }
  return [...found.values()].sort((a, b) => b.value - a.value);
}

/** The same for an assistant, in as few words as will do. */
export function groupText(group) {
  const members = membersOf(group), rows = members.map(m => portrait(m.actor, m.count)), all = together(rows);
  if (!rows.length) return `${group.name}: فارغة`;
  const boss = bossFor(rows), walls = r => r.guards.map(g => `${g.id} ${g.dc}`).join(", ");
  return [
    `${group.name}: ${all.n} members, health ${all.value}/${all.max}, average defences ${walls(all)}`,
    `damage a round vs defences of 14: free ${all.free.due} (if all hit ${all.free.raw}), spending resources ${all.burst.due}`,
    ...rows.map(r => `- ${nameOf(r.actor)}${r.count > 1 ? ` ×${r.count}` : ""} ${r.role} health ${r.health.value}/${r.health.max} hit +${hitting(r.actor)} defences ${walls(r)} free ${r.free.due} burst ${r.burst.due}`),
    `a lone boss for ${boss.rounds} rounds: health ${boss.health}, defences about ${boss.dc}, damage about ${boss.damage} a round over all its targets`
  ].join("\n");
}
