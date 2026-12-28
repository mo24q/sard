/**
 * Pure game rules. Nothing in this file touches Foundry, so every rule can be
 * tested with plain Node.
 */

export const STATS = { body: "الجسد", soul: "الروح", mind: "العقل" };
export const RESOURCES = { health: "الصحة", sanity: "الرشد", mana: "المانا", luck: "الحظ" };
export const BURDENS = { health: "الجروح", sanity: "الجنون", mana: "الشروخ", luck: "النحس" };

/** Name used inside a formula for the damage actually dealt so far. */
export const DEALT = "الضرر";
/** Name used inside a formula for the shots given to this target. */
export const SHARE = "الحصة";

export const EVADE = "المراوغة";
/** What everyone defends with, one for each stat. Whoever attacks rolls against 10 and one of them, and each still rolls its own to shake an effect off. */
export const SAVES = { body: "التحمل", mind: "الاستجابة", soul: "العزيمة" };
/** Skills that used to be rolled as saves before 1.6. */
const FORMER = { body: ["الصمود"], mind: [EVADE], soul: ["الإرادة"] };
/** Words a modifier may name instead of a skill, to reach every roll of that sort. */
export const ATTACK = "الهجوم";
export const SAVE = "الإنقاذ";
/* What the Gamemaster took out of this world. Set once while it loads, before anyone is prepared. */
let gone = new Set(), purseCap = 4;
/** Take resources out of the whole system. `cap` is the most a spell or a technique may be worth where there is no mana to pay for it. */
export function takeOut(ids, cap = 4) { gone = new Set(ids.filter(id => id !== "health")); purseCap = Math.max(1, cap); }
/** Whether this world counts this resource. */
export const uses = id => !gone.has(id);
/** The resources this world counts, by their names. */
export const inUse = () => Object.fromEntries(Object.entries(RESOURCES).filter(([id]) => uses(id)));
/** What someone may weave and forge with: their mana, or where nobody has any, the same for everyone every time. */
export const purse = system => uses("mana") ? system.resources.mana.value : purseCap;

/** What rows of an effect or steps of an ability still mean here: what wore down something nobody has hurts the body, and what gave or took it does nothing. */
const LEFT = row => ["gain", "lose", "temp"].includes(row.kind) && !uses(row.resource ?? "health") ? [] : row.kind === "damage" && !uses(row.resource ?? "health") ? [{ ...row, resource: "health" }] : [row];
export const ticksHere = ticks => gone.size ? ticks.flatMap(LEFT) : ticks;
/** An ability as this world knows it. `price` is what its mana would have been. */
export function fitted(ability) {
  if (!gone.size) return ability;
  return {
    ...ability, price: ability.price ?? manaIn(ability.costs), costs: ability.costs.filter(c => uses(c.resource)), upkeep: uses("mana") ? ability.upkeep : 0,
    steps: ability.steps.flatMap(LEFT).map(s => s.effect?.ticks?.length ? { ...s, effect: { ...s.effect, ticks: ticksHere(s.effect.ticks) } } : s)
  };
}
const manaIn = costs => costs.reduce((n, c) => n + (c.resource === "mana" ? c.amount : 0), 0);
/** Whether an effect has nothing left to do here, as one that only drains mana where there is none. */
export function pointless({ mods = [], ticks = [] }) {
  const idle = m => m.kind === "max" && Object.entries(RESOURCES).some(([id, name]) => same(name, m.key) && !uses(id)) || m.kind === "cost" && !uses("mana");
  return mods.length + ticks.length > 0 && mods.every(idle) && !ticksHere(ticks).length;
}

/** The tag of everything that a silence stops and a counterspell can break. */
export const MAGIC = "سحر";

/** What every new character can do from the start, still without points. */
export const SKILLS = Object.entries({
  body: ["الجسامة", "التخفي", "الرماية", "اختلاس", "الاشتباك", "السيافة"],
  soul: ["الإقناع", "الخداع", "الترهيب", "الحدس"],
  mind: ["السحر", "الإدراك", "المعرفة"]
}).flatMap(([stat, names]) => names.map(name => ({ name, stat })));

export const ACTIONS = { action: "فعل", bonus: "نفل", reaction: "ردة", free: "حر", passive: "خاصية" };

/** Fold spelling variants so that "أحمد" and "احمد" name the same thing. */
export function key(text) {
  return String(text ?? "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .trim().replace(/\s+/g, " ").toLowerCase();
}
export const same = (a, b) => key(a) === key(b);

export const digits = text => String(text ?? "")
  .replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660)
  .replace(/[۰-۹]/g, c => c.charCodeAt(0) - 0x6F0);

/** Tags are free text: "سلاح، نار". */
export function tagsOf(text) {
  const seen = new Set();
  return String(text ?? "").split(/[،,]/).map(t => t.trim().replace(/\s+/g, " ")).filter(t => key(t) && !seen.has(key(t)) && seen.add(key(t)));
}
export const joinTags = list => tagsOf(list.join("،")).join("، ");

/** A length of time as people say it. */
export const inRounds = n => n === 1 ? "جولة" : n === 2 ? "جولتان" : n <= 10 ? `${n} جولات` : `${n} جولة`;
/** What a skill or a save gets out of its stat. A weakness stays whole. */
export const half = n => n > 0 ? Math.floor(n / 2) : n;

const statOfSave = name => Object.keys(SAVES).find(k => same(SAVES[k], name));
/** Which of the three saves an older skill and stat became. */
export const saveOf = (skill, stat) => !key(skill) ? stat
  : statOfSave(skill) ?? Object.keys(FORMER).find(k => FORMER[k].some(n => same(n, skill))) ?? stat;
/** Words that reach a save besides its name, so effects written for the old skills still count. */
export const saveWords = stat => [SAVE, ...FORMER[stat]];

/* ---------------------------------------- */
/*  Modifiers from active effects           */
/* ---------------------------------------- */

const PERCENT = ["taken", "dealt", "pace"];

/** Every roll of a skill of this stat, and of the stat itself. */
export const testsOf = stat => `اختبارات ${STATS[stat]}`;

/** Names that effects had before 3.4. What still speaks of them means the one that replaced them. */
const RENAMED = Object.entries({
  "نزيف": ["ينزف", "نزيف حاد", "جرح مفتوح"], "مغمى عليه": ["إغماء"], "خائف": ["رعب دفين"], "غاضب": ["هياج"], "صامت": ["انسداد"], "منهار": ["انهيار"], "مترنح": ["ترنح", "غشاوة"],
  "مشتت": ["إرباك"], "ضعيف": ["وهن"], "مجفل": ["فزع"], "مسموم": ["تسمم", "سم متراكم"], "مكشوف": ["درع متآكل"], "بطيء": ["تباطؤ"], "احتراق": ["جمر عالق"]
}).flatMap(([now, olds]) => olds.map(old => [old, now]));
export const renamedTo = name => RENAMED.find(([old]) => same(old, name))?.[1] ?? name;
/** Does this word, written on an ability or an effect, mean the effect of this name? */
export const speaksOf = (word, name) => same(word, name) || same(renamedTo(word), name);

/** How many times a row counts at a level: none before it joins, once if it never grows. */
export const timesAt = ({ at = 1, flat = false }, level = 1) => level < at ? 0 : flat ? 1 : level - at + 1;
/** What an effect does at a level, written out plainly. */
export const atLevel = ({ mods = [], ticks = [] }, level = 1) => ({
  mods: mods.filter(m => timesAt(m, level)).map(m => ({ ...m, value: multiplied(m, timesAt(m, level)) })),
  ticks: ticks.filter(t => timesAt(t, level)).map(t => ({ ...t, ...t.amount && { amount: grown(t.amount, timesAt(t, level)) || `(${t.amount}) × ${timesAt(t, level)}` } }))
});
const multiplied = ({ kind, value = 1 }, n) => PERCENT.includes(kind) ? Math.max(0, 100 + (value - 100) * n) : value * n;

/** Modifiers of every effect whose gate is open, multiplied by its level and by what it counts. */
export function collectMods(effects, resources) {
  return effects.filter(e => gateOpen(e.gate, resources)).flatMap(e => e.mods.filter(m => timesAt(m, e.count)).map(m => {
    return { ...m, value: multiplied(m, timesAt(m, e.count) * counted(m.per, resources)), from: e.parent?.name ? e.count > 1 ? `${e.parent.name} ${e.count}` : e.parent.name : "" };
  }));
}

/** "One per wound" and the like: the number a modifier is multiplied by. */
function counted(per, resources) {
  if (!per || per === "none") return 1;
  if (per === "missing") return Math.floor(Math.max(0, 100 - percentOf(resources.health)) / 10);
  return resources[per].burden;
}

/** An effect may only work while a resource is at or below a percentage. */
export function gateOpen(gate, resources) {
  if (!gate?.percent) return true;
  if (!uses(gate.resource)) return false;
  return percentOf(resources[gate.resource]) <= gate.percent;
}
export const percentOf = r => r.max > 0 ? r.value / r.max * 100 : 0;

/** Modifiers of a kind that name one of these words, or name nothing and so reach everything. */
const matching = (mods, kind, ...names) =>
  mods.filter(m => m.kind === kind && (!key(m.key) || names.some(n => same(m.key, n))));
const sum = mods => mods.reduce((n, m) => n + m.value, 0);
const product = mods => mods.reduce((n, m) => n * m.value / 100, 1);

export function statValue(system, stat, mods = []) {
  return system.stats[stat] + sum(mods.filter(m => m.kind === "stat" && same(m.key, STATS[stat])));
}

/** Everyone but the heroes rolls the stat itself, unless its GM turned that around. */
export const isExtra = system => system.role === "npc" || system.role === "mob";
export const isPlain = system => isExtra(system) && system.rolls !== "half";
/** What a roll against someone's defence must reach, before what they defend with. */
export const BASE = 10;

/**
 * Bonus for a roll. A stat by itself counts in full, and so does the stat under a save. A skill gets
 * half of its stat, and both add the points put into them, so whoever lacks a skill lacks only the points.
 */
export function bonus(system, skillName, stat, mods = [], also = []) {
  const named = key(skillName), direct = !named || Object.values(STATS).some(s => same(s, skillName));
  const own = direct ? null : Object.values(system.skills).find(s => same(s.name, skillName));
  // An ability written for one of the old save skills finds the save that replaced it.
  const save = direct ? null : statOfSave(skillName) ?? (own ? null : saveOf(skillName, null));
  const skill = save ? { name: SAVES[save], stat: save, points: system.saves?.[save] ?? 0 } : own;
  const used = skill?.stat ?? (direct && named ? Object.keys(STATS).find(k => same(STATS[k], skillName)) : stat);
  const plain = isPlain(system), turned = isExtra(system) && system.rolls === "half";
  const full = statValue(system, used, mods), label = skill?.name ?? STATS[used], whole = plain || save || direct && !turned;
  // What changes the stat itself is halved with it, so it is told beside its name.
  const by = [...new Set(mods.filter(m => m.kind === "stat" && same(m.key, STATS[used]) && m.from).map(m => m.from))], stem = by.length ? `${STATS[used]} (مع ${by.join(" و")})` : STATS[used];
  const parts = [{ kind: "base", label: whole ? stem : `نصف ${stem}`, value: whole ? full : half(full) }];
  if (!plain && !(save && isExtra(system)) && skill?.points) parts.push({ kind: "base", label: `نقاط ${label}`, value: skill.points });
  parts.push(...rowsOf(matching(mods, "roll", label, ...also), "plus"));
  return { label, stat: used, trained: !!skill || direct, value: sum(parts), parts };
}

/* ---------------------------------------- */
/*  Where a number comes from               */
/* ---------------------------------------- */

/**
 * Every roll carries the list of what made it: `base` is what they are, `plus` a number something adds or takes, and
 * `edge` a die in their favour or against them. Two rows of one effect are one part.
 */
export function rowsOf(mods, kind, name = m => m.from || "تأثير") {
  const parts = [];
  for (const m of mods) {
    const label = name(m), same = parts.find(p => p.label === label);
    if (same) same.value += m.value; else parts.push({ kind, label, value: m.value });
  }
  return parts.filter(p => p.value);
}
/** The name a part is left out by, when whoever rolls says that it does not count this time. */
export const partId = ({ kind, label }) => `${kind}|${key(label)}`;
export const clampEdge = n => Math.max(-4, Math.min(4, n));
/** A roll with a few more parts to it. */
export function joined(roll, parts) {
  const more = parts.filter(p => p.value), of = kind => sum(more.filter(p => p.kind === kind));
  return { ...roll, value: roll.value + of("plus"), edge: (roll.edge ?? 0) + of("edge"), parts: [...roll.parts ?? [], ...more] };
}
/** The same without what was left out. What someone is can never be. */
export function without(roll, off = []) {
  const out = (roll.parts ?? []).filter(p => p.kind !== "base" && off.includes(partId(p))), of = kind => sum(out.filter(p => p.kind === kind));
  return out.length ? { ...roll, value: roll.value - of("plus"), edge: (roll.edge ?? 0) - of("edge"), parts: roll.parts.filter(p => !out.includes(p)) } : roll;
}
/** Half of what they are, with all that is added to it. */
export function halved(roll) {
  const parts = roll.parts.map(p => p.kind === "base" ? { ...p, label: `نصف ${p.label}`, value: half(p.value) } : p);
  return { ...roll, value: sum(parts.filter(p => p.kind !== "edge")), parts };
}
/** A number that keeps its sign on its left wherever it is written. */
export const apart = text => `\u2066${text}\u2069`;
/** One part as people say it: "−1 خائف", or "أعمى: عقوبة". */
export const signed = n => n < 0 ? `−${-n}` : `+${n}`;
const EDGES = { "-1": ["عقوبة", "عقوبتان", "عقوبات"], 1: ["أفضلية", "أفضليتان", "أفضليات"] };
export const edgeWord = n => { const w = EDGES[Math.sign(n)], c = Math.abs(n); return !n ? "" : c < 3 ? w[c - 1] : `${c} ${w[2]}`; };
export const partText = ({ kind, label, value }) => kind === "edge" ? `${label}: ${edgeWord(value)}` : `${apart(signed(value))} ${label}`;
/** All of it in one line, for a tooltip. */
export const partsText = (parts = []) => parts.map(partText).join("، ");

/** Where a character keeps the tick of this skill or save. Bare stats, and skills it lacks, have none. */
export function markPath(system, name) {
  if (!key(name) || Object.values(STATS).some(s => same(s, name))) return null;
  const own = Object.keys(system.skills).find(id => same(system.skills[id].name, name));
  const save = statOfSave(name) ?? (own ? null : saveOf(name, null));
  return save ? `system.marks.${save}` : own ? `system.skills.${own}.marked` : null;
}

/** This far above the difficulty is a critical success. A blow that falls short by as much is one for whoever defends: nothing of it reaches them. */
const MARGIN = 10;

/**
 * Write on a d20 roll how it went: grade 2 is a critical success, 1 a success,
 * 0 a failure and −1 a critical failure. 20 on the die is always the best and 1
 * the worst, as are the faces next to it for the unlucky, a tie succeeds, and a pushed roll that fails fails critically.
 */
export function judge(roll, dc) {
  const { best, worst, pushed, total } = roll;
  const grade = worst ? -1 : best || (dc && total >= dc + MARGIN) ? 2 : dc && total >= dc ? 1 : pushed ? -1 : 0;
  return Object.assign(roll, { dc, judged: true, grade, success: grade > 0, evaded: !!roll.versus && grade === 0 && dc > 0 && total <= dc - MARGIN });
}

/** The better results luck can still buy, and what each costs. A 1 on the die, a pushed roll and one its target paid to escape stand as they fell. */
export function bargains(roll) {
  if (!roll?.judged || !roll.dc || roll.worst || roll.pushed || roll.dodge) return [];
  return [{ grade: 1, cost: roll.dc - roll.total }, { grade: 2, cost: roll.dc + MARGIN - roll.total }].filter(b => b.grade > roll.grade);
}

/** What luck can still buy whoever was attacked: 1 is a plain hit instead of a critical one, 0 a miss, and −1 a critical success of their own. Nobody escapes a 20. */
export function escapes(roll) {
  if (!roll?.judged || !roll.dc || roll.best || roll.dodge || roll.evaded) return [];
  const over = roll.total - roll.dc;
  return [{ grade: 1, cost: over - MARGIN + 1 }, { grade: 0, cost: over + 1 }, { grade: -1, cost: over + MARGIN }].filter(b => b.grade < roll.grade);
}
/** Raise what the roll had to reach, and judge it again. */
export const dodged = (roll, cost) => judge(Object.assign(roll, { dodge: cost }), roll.dc + cost);

/** Add luck to a roll and judge it again. */
export const lucky = (roll, cost) => judge(Object.assign(roll, { luck: (roll.luck ?? 0) + cost, total: roll.total + cost }), roll.dc);

/**
 * What a roll as bad as can be does to a step, as a multiplier: what would only
 * have been halved is gone. The best rolls earn a gain; see gainsOf.
 */
export function swing(step, kind, roll) {
  if ((roll?.grade !== -1 && !roll?.evaded) || usesDealt(step.amount) || (kind !== "test" && step.to === "self")) return 1;
  return step.kind === "damage" && step.when === "graze" ? 0 : 1;
}

/** What a blow may be made against: one defence, or whichever is higher of enduring it and avoiding it. */
export const EITHER = "either";
export const AGAINST = { [EITHER]: "الأعلى من التحمل والاستجابة", ...SAVES };
/** Which of them suits a blow nobody chose one for. Most can be endured or avoided, a surprise can only be avoided, and what reaches the mind is withstood. */
export function usualDefence({ check, tags, steps }) {
  if (tagsOf(tags).some(t => /اغتيال|مباغت|غدر|خداع/.test(t))) return "mind";
  const mental = Array.isArray(steps) && steps.some(s => s?.kind === "damage" && same(s.type, "نفسي"));
  return mental || ["الترهيب", "الإقناع"].some(n => same(n, check?.skill)) ? "soul" : EITHER;
}

/** Chance (0 to 1) that a d20 roll reaches a difficulty. */
export function chance(bonus, dc, edge = 0) {
  const once = Math.max(0.05, Math.min(0.95, (21 - dc + bonus) / 20));
  const dice = 1 + Math.abs(edge);
  return edge < 0 ? once ** dice : 1 - (1 - once) ** dice;
}

/* ---------------------------------------- */
/*  Resources and damage                    */
/* ---------------------------------------- */

/** Advantage (positive) or disadvantage, as extra dice of which one is kept. */
export const edges = (mods, label, also = []) => rowsOf(matching(mods, "edge", label, ...also), "edge");
export const d20Formula = (bonus, edge, extra = "") => [
  edge ? `${1 + Math.abs(edge)}d20${edge > 0 ? "kh" : "kl"}` : "1d20",
  bonus < 0 ? `- ${-bonus}` : `+ ${bonus}`, !extra ? "" : extra[0] === "-" ? `- ${extra.slice(1)}` : `+ ${extra}`
].filter(Boolean).join(" ");

/** What the roller typed in the roll window, made safe: dice to add, and a plain formula. */
export function adjustment({ edge = 0, extra = "", off = [], why = "" } = {}) {
  const more = digits(extra).replace("−", "-").replace(/^\s*\+/, "").trim();
  return { edge: clampEdge(Math.trunc(Number(edge)) || 0), extra: more && more !== "0" ? formula(more) : "", ...off?.length && { off: off.map(String).slice(0, 40) }, ...why && { why: String(why) } };
}

/** Flat speed changes apply first, then percentages. */
export function pace(speed, mods) {
  const flat = Math.max(0, speed + sum(mods.filter(m => m.kind === "speed")));
  return Math.floor(flat * product(mods.filter(m => m.kind === "pace")));
}

/** What reaches the mind or the spirit and not the flesh. Only a resistance that names it holds it back. */
export const INWARD = ["نفسي", "روحي"];
const inward = (type, resource) => resource === "sanity" || INWARD.some(t => same(t, type));
/** Resistances that meet damage of this type. One that names no type meets every type but what is aimed at the spirit. */
const resisting = (mods, type, resource) => matching(mods, "resist", type).filter(m => key(m.key) || !inward(type, resource));

/** Damage order: flat extra, percentages, round down, flat resistance, never below zero. What pierces ignores that much of the resistance, and never helps against a weakness. */
export function mitigate(amount, type, { targetMods = [], sourceMods = [], resistances = {}, tags = [], crit = 1, pierce = 0, resource = "health" } = {}) {
  const factor = product(matching(sourceMods, "dealt", type, ...tags)) * product(matching(targetMods, "taken", type, ...tags.filter(t => same(t, MAGIC))));
  const extra = amount > 0 ? sum(matching(sourceMods, "extra", type, ...tags)) * crit : 0;
  const scaled = Math.floor((amount + extra) * factor + 1e-9);
  const parts = rowsOf([...Object.values(resistances).filter(r => key(r.name) && same(r.name, type)).map(r => ({ from: `مقاومة ${r.name}`, value: r.value })), ...resisting(targetMods, type, resource)], "resist");
  const wall = sum(parts), resist = wall > 0 ? Math.max(0, wall - pierce) : wall;
  return { extra, factor, resist, parts, due: scaled > 0 ? Math.max(0, scaled - resist) : 0 };
}

/** Temporary points are spent before the real ones. */
export function drain({ value, temp }, amount) {
  const fromTemp = Math.min(temp, amount);
  const fromValue = Math.min(value, amount - fromTemp);
  return { value: value - fromValue, temp: temp - fromTemp, lost: fromTemp + fromValue };
}
export function refill({ value, max }, amount) {
  const next = Math.max(value, Math.min(max, value + amount));
  return { value: next, gained: next - value };
}

/** Does this effect take part in a hit? Used to spend effects that last a number of hits. */
export const worksOnHit = (mods, kinds, type, resource) => kinds.some(k => (k === "resist" ? resisting(mods, type, resource) : matching(mods, k, type)).length > 0);

/** Total an effect adds to the most of a resource, to initiative, and so on. */
export const total = (mods, kind, name = "") => sum(matching(mods, kind, name));

/** The first effect that makes someone immune to an effect of this name. */
export const immunity = (mods, name) => mods.find(m => m.kind === "immune" && key(m.key) && speaksOf(m.key, name));

/** Keep only what belongs to the option chosen at use, and price it by distance and by effects. */
export function chosen(whole, option = "", length = 0, mods = []) {
  const ability = fitted(whole);
  const change = sum(matching(mods, "cost", ...tagsOf(ability.tags)));
  const kept = row => !key(row.option) || same(row.option, option);
  const range = ability.options.find(o => same(o.name, option))?.range;
  return {
    ...ability,
    target: range ? { ...ability.target, range } : ability.target,
    steps: ability.steps.filter(kept),
    shows: (ability.shows ?? []).filter(kept),
    costs: ability.costs.filter(kept).map(c => ({ ...c, amount: price(c.per > 0 ? c.amount * Math.ceil(length / c.per - 1e-6) : c.amount, change) }))
  };
}

const price = (amount, change) => amount ? Math.max(0, amount + change) : 0;

/** "3 مانا", as people say it. */
export const priced = ({ amount, resource }) => `${amount} ${RESOURCES[resource].replace(/^ال/, "")}`;

/** The injury that keeps someone from using this thing of theirs, if there is one. Worn gear still works until its third mark. */
export const breaks = (states, item) => item && states.find(({ system: { trauma, count } }) => trauma?.item === item && (trauma.id !== "worn" || count >= 3)) || null;

/** Why an ability cannot be used right now, or null. */
export function blocker(system, ability, id = null) {
  const broken = breaks(system.states ?? [], id);
  if (broken) return `يمنعها «${broken.name}»`;
  const ban = ability.action === "passive" ? null : matching(system.mods ?? [], "ban", ACTIONS[ability.action], ...ability.target?.kind === "dash" ? ["اندفاع"] : [], ...tagsOf(ability.tags))[0];
  if (ban) return ban.from ? `يمنعها «${ban.from}»` : "ممنوعة الآن";
  if (ability.cooldown.left > 0) return `القدرة في الانتظار، والمتبقي ${ability.cooldown.left}`;
  if (ability.uses.max > 0 && ability.uses.value < 1) return "نفد رصيد القدرة وتحتاج إلى تجديد";
  const { costs, price = 0 } = fitted(ability), totals = {};
  // Without mana to run out of, only its worth holds a spell back.
  if (!uses("mana") && ["spell", "form"].includes(ability.weave?.mode) && price > purseCap) return `ثمنها ${price}، والسقف في هذا العالم ${purseCap}`;
  for (const c of costs) totals[c.resource] = (totals[c.resource] ?? 0) + c.amount;
  for (const [r, amount] of Object.entries(totals)) {
    if (system.resources[r].value < amount) return `لا يكفي ${RESOURCES[r]}، والمطلوب ${amount}`;
  }
  return null;
}

/* ---------------------------------------- */
/*  Formulas                                */
/* ---------------------------------------- */

const TERM = String.raw`(?:\d{0,3}d\d{1,4}|\d{1,6}(?:\.\d{1,2})?)`;
const FORMULA = new RegExp(`^-?${TERM}(?:[+\\-*/]${TERM})*$`);
const NAMES = /\[([^\]]*)\]/g;

const mentions = (text, name) => [...String(text).matchAll(NAMES)].some(m => same(m[1], name));
export const usesDealt = text => mentions(text, DEALT);
/** Such an amount differs per target, so its dice cannot be shared. */
export const isPersonal = text => usesDealt(text) || mentions(text, SHARE);

/** Turn "2د6 + [الجسد]" into a plain dice formula, refusing anything else. */
export function formula(text, lookup = () => 0) {
  const plain = digits(text).toLowerCase()
    .replace(NAMES, (_, name) => String(lookup(name.trim())))
    .replace(/د/g, "d").replace(/×/g, "*").replace(/÷/g, "/")
    .replace(/\s/g, "").replace(/\+-/g, "-").replace(/--/g, "+");
  if (!FORMULA.test(plain) || /d0+(?!\d)/.test(plain) || /\/0+(?![\d.])/.test(plain)) {
    throw new Error(`الصيغة «${text}» غير مفهومة. مثال صحيح: 2d6 + [الجسد]`);
  }
  return plain;
}

/** An amount of dice and plain numbers so many times over: 1d6 + 2 is 3d6 + 6 at three. Empty for one that multiplies or divides, which has to be rolled first. */
export function grown(text, n) {
  if (n === 1) return String(text);
  if (/[*/×÷]/.test(digits(text).replace(NAMES, ""))) return "";
  return digits(text).replace(/\[[^\]]*\]|(\d*)\s*([dد])\s*(\d+)|\d+(?:\.\d+)?/g, (all, count, d, faces) => all[0] === "[" ? `${all} * ${n}` : d ? `${Number(count || 1) * n}d${faces}` : String(Number(all) * n));
}

/** Write someone's bonuses into an amount now, leaving the damage of a later hit to be filled in then. */
export const settle = (text, lookup) => String(text).replace(NAMES, (all, name) => same(name, DEALT) ? all : String(lookup(name.trim())));

/** Everyone but the heroes adds half a stat to each blow, unless its amount already names what it gets from them. */
function strikes(step, steps, system) {
  if (!isExtra(system) || step.kind !== "damage" || step.to === "self") return false;
  if ([...String(step.amount).matchAll(NAMES)].some(([, name]) => !same(name, SHARE))) return false;
  // A blow of two kinds of damage is still one blow.
  const at = steps.indexOf(step), told = steps.slice(0, Math.max(at, 0));
  return !told.some(s => s.kind === "damage" && s.to !== "self" && (!s.option || s.option === step.option) && (s.when === step.when || s.when === "always"));
}

/** What a step rolls: its own amount, and as much as it asks for of the skill its user rolled. */
export function amountOf(step, check, system, steps = []) {
  const { amount } = step, skilled = (step.skilled ?? "none") === "none" && strikes(step, steps, system) ? "half" : step.skilled ?? "none";
  if (skilled === "none") return amount;
  const { value } = system.power(check.skill, check.stat);
  return `${key(amount) || "0"} + ${skilled === "half" ? half(value) : value}`;
}

/** Lowest and highest result of a plain dice formula, for previews. */
export function span(plain) {
  const total = pick => plain.replace(/(\d*)d(\d+)/g, (_, n, faces) => Number(n || 1) * (pick ? Number(faces) : 1))
    .match(/[+-]?[^+-]+/g).reduce((sum, term) => sum + term.replace(/^[+-]/, "").split(/(?=[*/])/).reduce(
      (n, part) => part[0] === "*" ? n * part.slice(1) : part[0] === "/" ? n / part.slice(1) : Number(part), 0
    ) * (term[0] === "-" ? -1 : 1), 0);
  return [total(false), total(true)].map(n => Math.max(0, Math.floor(n)));
}

/* ---------------------------------------- */
/*  Ability steps                           */
/* ---------------------------------------- */

/** How much of a step applies: 1, 0.5 or 0. `success` is null without a roll. */
export function share(when, success) {
  if (when === "critical") return 0;
  if (when === "always" || success === null) return 1;
  if (when === "graze") return success ? 1 : 0.5;
  return (when === "success") === success ? 1 : 0;
}

/** The same, counting what a critical success or failure does to it. */
export function portion(step, kind, roll, success) {
  if (step.when === "critical") return roll?.grade === 2 ? 1 : 0;
  return share(step.when, success) * swing(step, kind, roll);
}

/** `who` maps "target" and "self" to {effects: string[], resources}. */
export function conditionsMet({ conditions, any }, who) {
  if (!conditions.length) return true;
  const test = c => {
    const subject = who[c.who];
    if (!subject) return false;
    if (c.test === "has") return subject.effects.some(n => speaksOf(c.name, n));
    if (c.test === "lacks") return !subject.effects.some(n => speaksOf(c.name, n));
    if (!uses(c.resource)) return c.test !== "below";
    const p = percentOf(subject.resources[c.resource]);
    return c.test === "below" ? p <= c.percent : p > c.percent;
  };
  return any ? conditions.some(test) : conditions.every(test);
}

/** A step on the user runs once, unless it depends on what happened to a target. */
export function runsOnce(step, checkKind, placed = false) {
  if (["zone", "wall", "summon"].includes(step.kind)) return true;
  if (step.kind === "travel") return placed;
  return step.to === "self"
    && (step.when === "always" || checkKind === "none" || checkKind === "test")
    && !isPersonal(step.amount)
    && !step.conditions.some(c => c.who === "target");
}

/* ---------------------------------------- */
/*  Skills                                  */
/* ---------------------------------------- */

/** Skills from a pack that the character does not already have. */
export function missingSkills(current, pack) {
  const known = new Set([...Object.values(current).map(s => s.name), ...Object.values(SAVES)].map(key));
  const added = [];
  for (const { name, stat } of pack) {
    if (!key(name) || known.has(key(name))) continue;
    known.add(key(name));
    added.push({ name: name.trim(), stat, points: 0 });
  }
  return added;
}

/* ---------------------------------------- */
/*  Geometry (map units, angles in radians) */
/* ---------------------------------------- */

export function inShape(point, origin, shape) {
  const dx = point.x - origin.x, dy = point.y - origin.y, e = 1e-6;
  const distance = Math.hypot(dx, dy);
  if (shape.kind === "point") return false;
  if (shape.kind === "path") return segments(shape.points).some(([a, b]) => fromSegment(point, a, b) <= shape.width / 2 + e);
  if (shape.kind === "circle" || shape.kind === "burst") return distance <= shape.size + e;
  const along = dx * Math.cos(shape.rotation) + dy * Math.sin(shape.rotation);
  const across = Math.abs(dy * Math.cos(shape.rotation) - dx * Math.sin(shape.rotation));
  if (shape.kind === "line" || shape.kind === "dash") return along >= -e && along <= shape.size + e && across <= shape.width / 2 + e;
  return distance <= shape.size + e && along + e >= distance * Math.cos(shape.angle * Math.PI / 360);
}

export const segments = points => points.slice(1).map((b, i) => [points[i], b]);
export const lengthOf = points => segments(points).reduce((n, [a, b]) => n + Math.hypot(b.x - a.x, b.y - a.y), 0);

function fromSegment(p, a, b) {
  const x = b.x - a.x, y = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)));
  return Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y);
}

/** Wall segments that enclose or follow a placed area. Coordinates stay in its units. */
export function outline(area) {
  const at = (r, angle) => ({ x: area.x + r * Math.cos(angle), y: area.y + r * Math.sin(angle) });
  if (area.kind === "path") return segments(area.points);
  if (area.kind === "line") return [[{ x: area.x, y: area.y }, at(area.size, area.rotation)]];
  if (area.kind === "circle" || area.kind === "burst") {
    const n = 12;
    return segments(Array.from({ length: n + 1 }, (_, i) => at(area.size, i * 2 * Math.PI / n)));
  }
  return [];
}
