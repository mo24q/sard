/**
 * Ability execution. Everything that changes the world runs here, on the active
 * GM's client, one job at a time. Players only send requests.
 *
 * A usage is stored inside its chat message, so what is still open on it survives a reload
 * or a change of GM, and undo knows exactly what the usage changed.
 */
import { tumble, throwingAs, throwerId } from "./dice.mjs";
import * as R from "./rules.mjs";
import * as T from "./trauma.mjs";
import { STEPS, ZoneData } from "./data.mjs";
import { known, labelOf } from "./presets.mjs";
import { currentTurn } from "./documents.mjs";
import { openStage, strike } from "./stage.mjs";
import { counterEdge, roleOf, suits } from "./spells.mjs";
import { castWith, knownTo, wouldAnswer } from "./arcana.mjs";
import { armSpent, armTrouble, drillWith, wouldDrill } from "./dojo.mjs";
import { barsOf } from "./vitals.mjs";
import { nameOf } from "./cards.mjs";

const QUERY = "sard.request";
const MAX_CHAIN = 5;

let queue = Promise.resolve();
/** Run jobs strictly one after the other. */
function enqueue(job) {
  const result = queue.then(job);
  queue = result.catch(() => {});
  return result;
}

/* ---------------------------------------- */
/*  Requests                                */
/* ---------------------------------------- */

const handlers = { use, roll: rollWaiting, luck, dodge, push, react, counter, undo, reload, rest, gain, treat, release, wound: decideWound, strain: strainByRequest, death: rollDeath, apply: applyByRequest };

export function registerQueries() {
  CONFIG.queries[QUERY] = async (data, { user }) => {
    if (!game.user.isActiveGM) return { error: "هذا الراوي ليس المسؤول عن التنفيذ الآن" };
    try {
      await enqueue(() => throwingAs(user, () => carded(() => handlers[data.action](data, user))));
      return {};
    } catch (error) {
      console.error("سرد |", error);
      return { error: error.message };
    }
  };
}

/** Send a request to the active GM and show any refusal in Arabic. */
export async function request(action, data = {}) {
  const gm = game.users.activeGM;
  let answer;
  if (!gm) answer = { error: "يلزم وجود راوٍ متصل لتنفيذ القدرات" };
  else {
    const payload = { action, ...data };
    try {
      answer = gm.isSelf
        ? await CONFIG.queries[QUERY](payload, { user: game.user })
        : await gm.query(QUERY, payload, { timeout: 60000 });
    } catch (error) {
      console.error("سرد |", error);
      answer = { error: "لم يصل رد من جهاز الراوي" };
    }
  }
  if (answer?.error) ui.notifications.warn(answer.error);
  return !answer?.error;
}

function assertOwner(actor, user) {
  if (!actor) throw new Error("لم أجد الشخصية");
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) throw new Error("هذه الشخصية ليست لك");
}

/* ---------------------------------------- */
/*  Using an ability                        */
/* ---------------------------------------- */

async function use({ actor: uuid, item: id, recipe = null, ...plan }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  const item = actor.items.get(id);
  if (item?.type !== "ability") throw new Error("لم أجد القدرة");
  // Only the engine itself may say that one ability called another, and how well.
  await runAbility(actor, recipe ? await madeWith(actor, item, recipe) : item, { ...plan, against: null, chain: [], grade: null, best: false });
}

/** What a recipe makes, in whichever of the two windows it was put together. */
const madeWith = (actor, item, recipe) => item.system.weave.mode === "drill" ? drillWith(actor, item, recipe) : castWith(actor, item, recipe);

/**
 * @param {object} plan
 * @param {string[]} plan.targets   Token or actor uuids
 * @param {string} [plan.token]     The user's token
 * @param {string} [plan.option]    Name of the option chosen at use
 * @param {object} [plan.area]      Placed area, in scene pixels and radians
 * @param {object} [plan.shares]    Shots per target uuid
 * @param {object} [plan.adjust]    What the user added in the roll window
 * @param {boolean} [plan.open]    Nobody could be aimed at: roll everything and let the table decide
 * @param {string} [plan.against]   The card of the spell this one answers
 * @param {string[]} [plan.chain]   Abilities already running, to stop loops
 * @param {number} [plan.grade]     How well the roll that called this one went, for an ability that rolls nothing itself
 */
async function runAbility(actor, item, { token = null, targets = [], option = "", area = null, scene = null, shares = {}, adjust = null, open = false, against = null, chain = [], grade = null, best = false }) {
  const map = scene ? await fromUuid(scene) : null;
  const length = area?.points && map ? R.lengthOf(area.points) / map.grid.size * map.grid.distance : 0;
  const ability = R.chosen(item.system.toObject(), option, length, actor.system.mods);
  const reason = R.blocker(actor.system, ability, item.id) ?? armTrouble(actor, ability.weave) ?? bledDry(actor, ability);
  if (reason) throw new Error(`${item.name}: ${reason}`);
  const { split } = ability.target;
  if (split && Object.values(shares).reduce((n, s) => n + s, 0) > split) throw new Error(`الحصص أكثر من ${split}`);

  const usage = {
    kind: "ability", name: item.name, img: item.img, item: item.id, ability, area, scene,
    ...ability.upkeep > 0 && { hold: { id: rid(), by: actor.uuid, cost: ability.upkeep, name: item.name, img: item.img } },
    actor: actor.uuid, actorName: nameOf(actor), token, open, against, adjust: adjust && R.adjustment(adjust),
    grade, best, chain: [...chain, item.uuid], targets: [], lines: [], rolls: {}, log: [], undone: false, notes: option ? [option] : []
  };
  await pay(actor, item, usage);
  if (!chain.length) await spendTurn(usage.log, actor, ability.action);

  // A linked actor may have several tokens in the area, but is affected once.
  const seen = new Set();
  for (const uuid of targets) {
    const doc = await fromUuid(uuid);
    const target = doc?.actor ?? (doc?.documentName === "Actor" ? doc : null);
    if (!target || seen.has(target.uuid)) continue;
    seen.add(target.uuid);
    const times = ability.check.kind === "attack" ? ability.check.times : 1;
    for (let attempt = 1; attempt <= times; attempt++) usage.targets.push({
      attempt: times > 1 ? attempt : 0, share: shares[uuid] ?? 0, wait: null, reactions: null,
      actor: target.uuid, token: doc.documentName === "Token" ? doc.uuid : null,
      name: doc.documentName === "Actor" ? nameOf(doc) : doc.name, img: doc.texture?.src ?? target.img,
      roll: null, success: null, done: false, dealt: 0, lines: []
    });
  }

  const { check } = ability;
  if (open) {
    const times = check.kind === "attack" ? check.times : 1;
    for (let attempt = 1; attempt <= times; attempt++) usage.targets.push({
      open: true, attempt: times > 1 ? attempt : 0, share: split, actor: null, name: "", roll: null, success: null, done: true, dealt: 0, lines: []
    });
  }
  if (check.kind === "test") {
    const held = [];
    usage.test = await d20(ownBonus(ability, actor), usage.adjust, held);
    await tumble(held, { actor });
    usage.test.by = throwerId();
    usage.success = R.judge(usage.test, check.dc).success;
  } else if (check.kind === "none") await credit(usage.log, actor, "", item.id);

  await publish(usage, actor, () => perform(usage, actor));
}

/** Everything that follows from the roll: what happens once, then what happens to each target. */
async function perform(usage, source) {
  if (!alone(usage.ability.check)) presume(usage);
  const { ability: { check, steps }, test, item, targets } = usage;
  await throwFor(usage, source, targets, true);
  await openStage(usage);
  await noting(usage, "all", async () => {
    if (test?.success) await credit(usage.log, source, check.skill, item);
    if (usage.gain) usage.lines.push({ text: `المكسب: ${GAINS[usage.gain].label}`, tone: "good", detail: GAINS[usage.gain].tip });
    for (const [i, step] of steps.entries()) {
      if (!R.runsOnce(step, check.kind, !!usage.area)) continue;
      if (usage.open && PLACED[step.kind]) usage.lines.push(PLACED[step.kind](step));
      else await runStep(usage, i, { source, success: usage.success ?? null });
    }
  });
  if (check.kind === "test") await noting(usage, "all", () => fumble(usage, test, usage.lines, source));
  for (const target of targets) await settle(usage, target, source);
  offer(usage, gainsOf(usage));
  usage.counters = await answersTo(usage, source);
}

/** Whether it was woven or forged, and so rolls with what its parts make of it. */
const made = weave => ["spell", "form"].includes(weave?.mode);
/** What the user of an ability adds to its roll. */
export function ownBonus({ check, tags, weave }, actor) {
  const words = R.tagsOf(tags), label = made(weave) ? "المتغيرات" : "القدرة نفسها";
  return R.joined(actor.system.bonus(check.skill, check.stat, check.kind === "attack" ? [R.ATTACK, ...words] : words), [{ kind: "plus", label, value: check.aim ?? 0 }, { kind: "edge", label, value: check.edge ?? 0 }]);
}

/** Resolve one target, remembering what it changed so luck can take it back. */
const settle = (usage, target, source) => noting(usage, usage.targets.indexOf(target), () => target.open ? imagine(usage, target, source) : resolveTarget(usage, target));

/** Mark whatever this work adds to the card with who it was for. */
async function noting(usage, part, work) {
  const { log, lines } = usage, [from, line] = [log.length, lines.length];
  try { return await work(); } finally { for (const row of [...log.slice(from), ...lines.slice(line)]) row.part ??= part; }
}

const inCombat = actor => !!game.combat?.started && game.combat.combatants.some(c => c.actor?.uuid === actor.uuid);

/** Remember which part of the turn is gone. It informs the table and never blocks. */
async function spendTurn(log, actor, kind) {
  if (actor.system.turn[kind] === false && inCombat(actor)) await change(log, actor, { [`system.turn.${kind}`]: true });
}

/** Nobody buys a technique with their last drop of blood. */
const bledDry = (actor, { weave, costs }) => weave.mode === "form" && costs.some(c => c.resource === "health" && c.amount >= actor.system.resources.health.value) ? "دمه لا يكفي هذا الثمن" : null;

async function pay(actor, item, usage) {
  const { costs, uses, cooldown, weave } = usage.ability, paid = [];
  // A technique done with a weapon that counts its shots takes one of them.
  const arm = armSpent(actor, weave);
  if (arm) {
    await change(usage.log, arm, { "system.uses.value": arm.system.uses.value - 1 });
    usage.notes.push(`${arm.name}: بقي ${arm.system.uses.value} من ${arm.system.uses.max}`);
  }
  for (const { resource, amount } of costs) {
    if (!amount) continue;
    const path = `system.resources.${resource}.value`, before = foundry.utils.getProperty(actor, path);
    await change(usage.log, actor, { [path]: before - amount });
    usage.notes.push(R.priced({ amount, resource }));
    paid.push([resource, before]);
  }
  const update = {};
  if (uses.max > 0) {
    update["system.uses.value"] = uses.value - 1;
    usage.notes.push(`بقي ${uses.value - 1} من ${uses.max}`);
  }
  if (cooldown.rounds > 0) update["system.cooldown.left"] = cooldown.rounds;
  // Abilities drawn from a table belong to nobody, so they have no charges to spend.
  if (item.actor && Object.keys(update).length) await change(usage.log, item, update);
  // Pouring out half of what one has at once hurts as much as losing it.
  if (paidHurts()) for (const [resource, before] of paid) await strain(usage.log, actor, resource, before, usage.lines);
}

/** A player owns this actor, so its rolls of death wait for a click. */
const isPlayers = actor => game.users.some(u => !u.isGM && actor?.testUserPermission(u, "OWNER"));

/** A roll as whoever makes it wants it: without what they left out, and with what they added. */
const weighed = (bonus, adjust) => {
  const roll = R.joined(R.without(bonus, adjust?.off), [{ kind: "edge", label: adjust?.why || "في النافذة", value: adjust?.edge ?? 0 }]);
  return { ...roll, edge: R.clampEdge(roll.edge) };
};

async function d20(bonus, adjust = null, held = null) {
  const { label, value, edge, slip = 1, parts } = weighed(bonus, adjust);
  const roll = await new Roll(R.d20Formula(value, edge, adjust?.extra)).evaluate();
  if (held) held.push(roll); else tumble([roll], { wait: false });
  return diceOf(roll, { label, bonus: value, edge, slip, parts });
}

/** What a card shows about a d20 roll: every die thrown, and which one counted. The unlucky slip on more than the 1. */
export function diceOf(roll, { label, bonus, edge, slip = 1, parts = [] }) {
  const [thrown] = roll.dice, die = thrown.total;
  return shown(thrown.results.map(r => r.result), die, { label, bonus, edge, slip, parts, extra: roll.total - die - bonus });
}
function shown(faces, die, { label, bonus, edge, slip, extra, parts = [] }) {
  let counted = false;
  const dice = faces.map(n => ({ n, kept: n === die && !counted && (counted = true) }));
  // The number says all of it on its tooltip, and the card itself only what is not theirs by nature.
  const why = R.partsText(parts), told = parts.filter(p => p.kind !== "base").map(p => ({ kind: p.kind, text: R.partText(p), tone: p.value < 0 ? "bad" : "good" }));
  if (extra) told.push({ kind: "plus", text: `${R.apart(R.signed(extra))} للموقف`, tone: extra < 0 ? "bad" : "good" });
  return { label, bonus, edge, die, dice, extra, why, told, best: die === 20, worst: die <= slip, total: die + bonus + extra };
}

/**
 * One throw against everyone an area covers. Whoever is easier or harder to hit than the others
 * counts more of the same dice, so nobody's luck differs from their neighbour's.
 */
async function sharedD20(pool, bonus, adjust, held) {
  const { label, value, edge: kept, slip = 1, parts } = weighed(bonus, adjust), count = 1 + Math.abs(kept), short = count - pool.faces.length;
  const throwOne = async text => { const roll = await new Roll(text).evaluate(); if (held) held.push(roll); else tumble([roll], { wait: false }); return roll; };
  if (short > 0) pool.faces.push(...(await throwOne(`${short}d20`)).dice[0].results.map(r => r.result));
  if (adjust?.extra) pool.extra ??= (await throwOne(adjust.extra)).total;
  const faces = pool.faces.slice(0, count);
  return shown(faces, Math[kept < 0 ? "min" : "max"](...faces), { label, bonus: value, edge: kept, slip, parts, extra: pool.extra ?? 0 });
}

/** What the marker of a target enjoys against it, in numbers or in dice. */
const markedBy = (target, source, kind) => target.system.states
  .filter(e => e.system.origin === source.uuid)
  .flatMap(e => R.atLevel(e.system, e.system.count).mods.map(m => ({ ...m, from: e.name }))).filter(m => m.kind === kind);

/** Who rolls with what against what, when this ability meets this target. */
export function contest(ability, source, target) {
  const { check } = ability;
  // What would help or hinder them in resisting does the opposite to whoever attacks them.
  const { dc, vs, stat = "", parts = [] } = check.fixed ? { dc: check.dc, vs: "" } : target.system.defence(check.against), { mods } = target.system, on = m => m.from ? `خصمك ${m.from}` : "خصمك";
  const bonus = R.joined(ownBonus(ability, source), [
    ...R.rowsOf([...mods.filter(m => m.kind === "aimed"), ...markedBy(target, source, "hunted")], "plus", on), ...R.rowsOf([...mods.filter(m => m.kind === "exposed"), ...markedBy(target, source, "marked")], "edge", on),
    ...parts.filter(p => p.kind === "edge").map(p => ({ ...p, label: `خصمك ${p.label}`, value: -p.value }))
  ]);
  // What already raised or lowered their defence is in the difficulty, and told beside it.
  return { bonus, dc, vs, stat, shifts: parts.filter(p => p.kind === "plus") };
}

/** Reactions this actor could answer a blow with. */
const reactionsOf = (actor, trigger = "hurt", fits = () => true) => actor.items
  .filter(i => i.type === "ability" && i.system.action === "reaction" && i.system.trigger === trigger && !R.blocker(actor.system, i.system, i.id) && fits(i))
  .map(i => ({ id: i.id, name: i.name, img: i.img }));

/** Feet between the middles of two tokens. */
const feetBetween = (one, other) => { const a = center(one), b = center(other), { grid } = one.parent; return Math.hypot(a.x - b.x, a.y - b.y) / grid.size * grid.distance; };
/** Whether an ability aimed at someone reaches from one token to the other. Without two tokens on one map nobody can measure. */
const within = ({ target: { range } }, from, to) => !range || !from?.parent || from.parent !== to?.parent || feetBetween(from, to) <= range + from.parent.grid.distance;

/** What someone who was hurt could answer with: an ability kept for it, or a spell woven on the spot. */
const answersOf = async actor => [...reactionsOf(actor), ...reactionsOf(actor, "ally"), ...await wouldAnswer(actor), ...wouldDrill(actor)];

/** Friends near whoever was hurt who could step in for them. */
async function helpersOf(target, source) {
  const hurt = target.token ? await fromUuid(target.token) : null, found = [], seen = new Set([target.actor, source.uuid]);
  if (!hurt?.parent?.tokens) return found;
  for (const token of hurt.parent.tokens) {
    const { actor } = token;
    if (!actor?.system.resources || token.hidden || seen.has(actor.uuid) || token.disposition !== hurt.disposition || actor.system.resources.health.value <= 0) continue;
    seen.add(actor.uuid);
    const reactions = [...reactionsOf(actor, "ally", i => within(i.system, token, hurt)), ...await wouldAnswer(actor, true), ...wouldDrill(actor, true)];
    if (reactions.length) found.push({ actor: actor.uuid, token: token.uuid, name: token.name, img: token.texture?.src ?? actor.img, reactions });
  }
  return found;
}

/** Foes who saw this spell and could still break it, or strike whoever cast it beside them. */
async function answersTo({ ability, token: uuid, against, chain, undone }, source) {
  const from = uuid && !against && !undone && chain.length === 1 && R.tagsOf(ability.tags).some(t => R.same(t, R.MAGIC)) ? await fromUuid(uuid) : null;
  if (!from) return [];
  const seen = new Set([source.uuid]), found = [];
  for (const token of from.parent.tokens) {
    const { actor } = token;
    if (!actor?.system.resources || token.hidden || seen.has(actor.uuid) || token.disposition === from.disposition || actor.system.resources.health.value <= 0) continue;
    // A careful caster gives nobody an opening, though the spell itself can still be broken.
    const reactions = reactionsOf(actor, "cast", ({ system }) => within(system, token, from) && (!ability.safe || system.steps.some(s => s.kind === "dispel")));
    seen.add(actor.uuid);
    if (reactions.length) found.push({ actor: actor.uuid, token: token.uuid, name: token.name, img: token.texture?.src ?? actor.img, reactions, answered: false, until: nextRound() });
  }
  return found;
}

/** The d20 between this target and the user, once. */
async function rollTarget(usage, target, source, actor, held = null) {
  const { check } = usage.ability;
  if (check.kind === "test") target.success = usage.success;
  if (target.roll || !alone(check)) return;
  if (target.open) {
    target.roll = Object.assign(await d20(ownBonus(usage.ability, source), usage.adjust, held), { versus: true });
    if (check.fixed) Object.assign(target.roll, { dc: check.dc, vs: "" });
    else target.roll.vs = R.AGAINST[check.against];
    // Only a 20 or a 1 is known without an opponent.
    if (!check.fixed && !target.roll.best && !target.roll.worst) return;
  } else {
    const { bonus, dc, vs, stat, shifts } = contest(usage.ability, source, actor);
    const pool = usage.area ? (usage.pool ??= {})[target.attempt ?? 0] ??= { faces: [], extra: null } : null;
    target.roll = Object.assign(await (pool ? sharedD20(pool, bonus, usage.adjust, held) : d20(bonus, usage.adjust, held)), { dc, vs, stat, versus: true, ...shifts.length && { shifts: R.partsText(shifts) } });
  }
  target.roll.by = throwerId();
  target.success = R.judge(target.roll, target.roll.dc).success;
}

/** Tick what succeeded: a skill or save by name, and an ability by id. */
async function credit(log, actor, name, item = null) {
  const path = R.markPath(actor.system, name), ability = item ? actor.items.get(item) : null;
  if (path && !foundry.utils.getProperty(actor, path)) await change(log, actor, { [path]: true });
  if (ability?.system.marked === false) await change(log, ability, { "system.marked": true });
}

/** An attack that hits is its user's success. One that misses is a success of what the target defended with. */
async function creditTarget({ log, item, ability: { check } }, target, source, actor) {
  if (check.kind === "attack" && target.success) await credit(log, source, check.skill, item);
  else if (alone(check) && target.success === false && target.roll.stat && actor && !R.isExtra(actor.system)) await credit(log, actor, R.SAVES[target.roll.stat]);
}

/** How much of a step this target gets, counting a critical failure. */
const partOf = ({ ability: { check }, test, grade }, step, target, success) => R.portion(step, check.kind, target?.roll ?? test ?? { grade }, success);

/** Steps whose amount is rolled. */
const ROLLED = ["damage", "heal", "gain", "lose", "temp", "push", "pull"];

/**
 * Throw every die these targets need before anything happens to them, so the
 * table watches the dice first and the wounds after. Whatever cannot be known
 * yet, such as an amount that follows from the damage dealt, is rolled later.
 * @param {boolean} [first]  Also what happens once, whoever is hit
 */
async function throwFor(usage, source, targets, first = false) {
  const { check, steps } = usage.ability, held = [];
  const throwNow = async () => { await tumble(held.splice(0), { actor: source }); };
  try {
    const known = [];
    for (const target of targets) {
      const actor = target.open ? null : await fromUuid(target.actor);
      if (!target.open && !actor) continue;
      await rollTarget(usage, target, source, actor, held);
      known.push({ target, actor });
    }
    // A blow is only followed by its damage once it lands, so its dice go first.
    if (alone(check)) await throwNow();
    if (first) known.unshift({ target: null, actor: null });
    for (const { target, actor } of known) for (const [index, step] of steps.entries()) {
      if (!ROLLED.includes(step.kind) || R.isPersonal(step.amount) || !target !== R.runsOnce(step, check.kind, !!usage.area)) continue;
      const part = partOf(usage, step, target, (target ? target.success : usage.success) ?? null);
      const who = { self: subject(source), target: actor ? subject(actor) : null };
      if (part && (target?.open || R.conditionsMet(step, who))) await amount({ usage, step, index, part, source, target, held });
    }
  } catch (error) {
    // A step that cannot be rolled says so on the card when its turn comes.
    console.warn("سرد |", error);
  }
  await throwNow();
}

/** Roll what this target needs and apply every step to it. If it was hurt, offer what it could answer with. */
async function resolveTarget(usage, target) {
  if (target.done) return;
  const source = await fromUuid(usage.actor);
  const actor = await fromUuid(target.actor);
  if (!source || !actor) {
    target.done = true;
    target.lines.push({ text: "لم تعد الشخصية موجودة", tone: "warn" });
    return;
  }
  const { check, steps } = usage.ability;
  await rollTarget(usage, target, source, actor);
  if (alone(check)) presume(usage, target);
  await creditTarget(usage, target, source, actor);

  // Someone held in place or already down does not step aside.
  if (!target.answered) await strike(usage, target, actor.system.pace === 0 || actor.system.resources.health.value <= 0);
  for (const [i, step] of steps.entries()) if (!R.runsOnce(step, check.kind, !!usage.area)) await runStep(usage, i, { source, target, actor, success: target.success });
  target.done = true;
  if (alone(check)) await fumble(usage, target.roll, target.lines, source, target);
  await reap(usage, target, source, actor);
  const open = target.dealt && !target.answered && !usage.ability.quiet && actor.uuid !== source.uuid;
  target.reactions = open ? await answersOf(actor) : [];
  target.helpers = open ? await helpersOf(target, source) : [];
  target.until = nextRound();
}

/** What a critical success does. The strongest blow is taken for granted, and its owner may turn it into something else. */
const GAINS = {
  double: { label: "ضعف الضرر", icon: "fa-xmarks-lines", tip: "لا يتاح إلا مع 20 على النرد: كل ما في الضربة مضاعف" },
  max: { label: "أقصى النرد", icon: "fa-dice-six", tip: "كل نرد في الضرر يُحسب بأعلى وجه" },
  prone: { label: "أطحه أرضًا", icon: "fa-person-falling", tip: "نصف سرعته وعقوبة على هجومه ومن يهاجمه له أفضلية، حتى يقوم" },
  push: { label: "ادفعه 10", icon: "fa-angles-left", tip: "يبتعد عنك عشر أقدام، أو حتى أول جدار" },
  expose: { label: "اكشفه", icon: "fa-bullseye", tip: "كل من يهاجمه له أفضلية حتى نهاية دوره القادم" },
  daze: { label: "شتّته", icon: "fa-star-half-stroke", tip: "لا ردة له، ويهاجم بعقوبة، حتى نهاية دوره القادم" }
};
const HARDER = ["double", "max"];
const MARKS = {
  prone: () => known("prone"),
  expose: () => known("target", 1, { rounds: 1 }),
  daze: () => known("daze", 2)
};
/** Whether the best dice would show in this step. */
const grows = (step, kind) => (step.kind === "damage" ? step.to !== "self" || kind !== "attack" : ["test", "none"].includes(kind) && ["heal", "temp", "gain"].includes(step.kind)) && !R.usesDealt(step.amount);
const swells = (step, kind) => grows(step, kind) && /[dد]\s*\d/.test(R.digits(step.amount));

/** An attack is decided for each target, and anything else once for the whole card. */
const alone = check => check.kind === "attack";

/** What this roll may be turned into, if it is as good for the user as a roll can be. */
function gainsOf(usage, target = null, roll = target?.roll ?? usage.test ?? { grade: usage.grade, best: usage.best }) {
  const { check, steps } = usage.ability;
  if (alone(check) !== !!target || roll.grade !== 2) return [];
  const works = steps.filter(s => R.portion(s, check.kind, roll, true));
  // An ability that only calls another leaves the choice to the one it calls.
  if (works.some(s => ["chain", "table"].includes(s.kind)) && !works.some(s => s.kind === "damage")) return [];
  const against = alone(check) || works.some(s => ["damage", "lose"].includes(s.kind)), foes = (target ? [target] : usage.targets).filter(t => t.open || t.actor !== usage.actor);
  return [
    roll.best && works.some(s => grows(s, check.kind)) && "double", works.some(s => swells(s, check.kind)) && "max", ...against && foes.length ? ["prone", (usage.token || usage.open) && "push", "expose", "daze"] : []
  ].filter(Boolean);
}

/** What a critical success does until its owner says otherwise. */
function presume(usage, target = null) {
  const place = target ?? usage;
  if (!place.chosen) place.gain = HARDER.find(id => gainsOf(usage, target).includes(id)) ?? "";
}

/** Lay the choices on the card, the one that happened among them. */
function offer(place, ids) {
  place.gains = ids.map(id => ({ id, ...GAINS[id], on: id === place.gain }));
  if (ids.length) place.gainUntil = nextRound();
}

/** Carry out what the critical success on this target is turned into, and lay out the choice. */
async function reap(usage, target, source, actor = null) {
  const id = target.gain || usage.gain, lines = target.lines, felled = actor && actor.system.resources.health.value <= 0 && actor.system.resources.health.max > 0;
  offer(target, gainsOf(usage, target).filter(g => !felled || HARDER.includes(g) || g === id));
  if (target.gain) lines.push({ text: `حاسم: ${GAINS[id].label}`, tone: "good", detail: GAINS[id].tip });
  if (!id || !actor || actor === source) return;
  if (MARKS[id]) await applyState(usage.log, actor, MARKS[id](), source, lines);
  if (id !== "push" || target.pushed) return;
  target.pushed = true;
  try { await shove({ usage, step: { kind: "push", to: "target", amount: "10", skilled: "none" }, index: "gain", part: 1, source, target, lines }, 1); }
  catch (error) { lines.push({ text: error.message, tone: "warn" }); }
}

/** The owner of a critical success makes something else of it. It all happens again with the same dice. */
async function gain({ message: id, index = null, item: chosen }, user) {
  const message = game.messages.get(id), usage = foundry.utils.deepClone(message?.system.state ?? {}), target = index === null ? null : usage.targets?.[index], place = target ?? usage;
  if (!usage.targets || usage.undone || usage.broken || !place.gains?.some(g => g.id === chosen && !g.on)) throw new Error("لم يعد هذا الاختيار متاحًا");
  const source = await fromUuid(usage.actor);
  assertOwner(source, user);
  Object.assign(place, { gain: chosen, chosen: true, gains: [] });
  await again(message, usage, target);
}

/** A blow can be answered until the same moment of the next round. */
const nextRound = () => game.combat?.started ? { combat: game.combat.id, round: game.combat.round + 1, turn: game.combat.turn } : null;
const inTime = until => !until || until.combat !== game.combat?.id || game.combat.round < until.round || (game.combat.round === until.round && game.combat.turn < until.turn);
export const canReact = ({ until, reactions, answered }) => !!reactions?.length && !answered && inTime(until);
/** Whether this friend can still step in for whoever this blow landed on. */
export const canHelp = (target, helper) => canReact({ ...target, reactions: helper?.reactions });

/** Everything on these cards that still waits for this user, oldest first. The GM sees the players' too. */
export function openAsks(messages, user) {
  return messages.filter(m => m.type === "usage" && !m.system.state.undone && m.visible !== false).flatMap(message => {
    const { state } = message.system;
    const counters = (state.counters ?? []).flatMap((target, index) => canReact(target) && !state.broken && fromUuidSync(target.actor)?.testUserPermission(user, "OWNER")
      ? [{ message, index, target, state, reply: true, counter: true, theirs: user.isGM && fromUuidSync(target.actor).hasPlayerOwner }] : []);
    const source = state.kind === "ability" ? fromUuidSync(state.actor) : null, picks = source?.testUserPermission(user, "OWNER") && !state.broken
      ? [[null, state], ...state.targets.entries()].filter(([, p]) => p.gains?.length && !p.gain && inTime(p.gainUntil)).map(([index, place]) => ({ message, index, target: place, state, gain: true, theirs: user.isGM && source.hasPlayerOwner })) : [];
    const helps = state.targets.flatMap((target, index) => (target.helpers ?? []).flatMap((helper, h) => canHelp(target, helper) && !state.broken && fromUuidSync(helper.actor)?.testUserPermission(user, "OWNER")
      ? [{ message, index, target, state, reply: true, helper: h, reactions: helper.reactions, theirs: user.isGM && fromUuidSync(helper.actor).hasPlayerOwner }] : []));
    return state.targets.flatMap((target, index) => {
      const actor = target.actor ? fromUuidSync(target.actor) : null, dying = state.kind === "death" && target.wait === "roll";
      if (!actor?.testUserPermission(user, "OWNER")) return [];
      // The GM does not count the luck of the players for them; their cards still offer it.
      const theirs = user.isGM && actor.hasPlayerOwner, luck = actor.system.resources.luck.value;
      const dodges = theirs ? [] : escapesOf(state, target, actor).filter(o => o.cost <= luck), reply = canReact(target);
      return dying || reply || dodges.length ? [{ message, index, target, state, reply: !dying, reactions: reply ? target.reactions : [], dodges, theirs }] : [];
    }).concat(helps, counters, picks);
  });
}

/* ---------------------------------------- */
/*  Without a map                           */
/* ---------------------------------------- */

/** What needs a place is only said. */
const PLACED = {
  zone: s => ({ text: `منطقة: ${s.effect.name}`, tone: "state", value: rounds(s.effect.rounds) }),
  wall: s => ({ text: "جدار", tone: "state", value: rounds(s.effect.rounds) }),
  summon: s => ({ text: `يستدعي ${s.effect.name || s.name}`, tone: "state", value: rounds(s.effect.rounds) }),
  travel: () => ({ text: "ينتقل من مكانه", tone: "state" })
};
const rounds = n => n ? R.inRounds(n) : null;
const OPEN = {
  damage: s => [`ضرر ${s.type}`.trim(), "bad"], heal: () => ["شفاء", "good"], temp: s => [`${R.RESOURCES[s.resource]} مؤقتة`, "good"],
  gain: s => [`زيادة ${R.RESOURCES[s.resource]}`, "good"], lose: s => [`نقص ${R.RESOURCES[s.resource]}`, "bad"], push: () => ["يدفعه", ""], pull: () => ["يسحبه", ""]
};

/**
 * Nobody is on a map to be aimed at, so roll all there is to roll and show it.
 * What happens to the user still happens; the rest is for the table to apply.
 */
async function imagine(usage, target, source) {
  const { check, steps, tags } = usage.ability;
  await rollTarget(usage, target, source, null);
  if (alone(check)) presume(usage, target);
  await creditTarget(usage, target, source, null);
  await strike(usage, target);

  const known = target.success !== null || check.kind === "none";
  for (const [index, step] of steps.entries()) {
    if (R.runsOnce(step, check.kind)) continue;
    const part = partOf(usage, step, target, target.success), own = step.conditions.filter(c => c.who === "self");
    if (!part || (own.length && !(step.any && own.length < step.conditions.length) && !R.conditionsMet({ ...step, conditions: own }, { self: subject(source) }))) continue;
    const maybe = own.length < step.conditions.length;
    if (step.to === "self" && !maybe && (known || step.when === "always") && step.kind !== "travel") {
      await runStep(usage, index, { source, target, success: target.success });
      continue;
    }
    const when = [
      step.to === "self" && "لنفسه", !known && step.when === "failure" && "إن أخطأ", maybe && "بشرط"
    ].filter(Boolean).join("، ");
    const say = ({ text, ...more }) => target.lines.push({ text: when ? `${text} (${when})` : text, ...more });
    try {
      const c = { usage, step, index, part, source, target, recipient: source, lines: target.lines };
      if (PLACED[step.kind]) say(PLACED[step.kind](step));
      else if (step.kind === "effect") say({ text: `يطبّق ${step.effect.name}`, tone: "state", value: rounds(step.effect.rounds) });
      else if (step.kind === "remove") say({ text: `يزيل ${step.name}`, tone: "good" });
      else if (OPEN[step.kind]) {
        const roll = await amount(c), [text, tone] = OPEN[step.kind](step);
        const { extra, due } = step.kind === "damage" ? R.mitigate(roll.total, step.type, { sourceMods: source.system.mods, tags: R.tagsOf(tags), crit: roll.times }) : { due: roll.total };
        if (step.kind === "damage" && step.to === "target") target.dealt += due;
        say({ text, tone, value: due, detail: [detail(roll), extra && `إضافي ${extra}`].filter(Boolean).join(" · ") });
        if (!known && step.when === "graze") say({ text: "ونصفه إن أخطأ", tone, value: Math.floor(due / 2) });
      } else await STEP[step.kind](c);
    } catch (error) {
      console.error("سرد |", error);
      target.lines.push({ text: `${STEPS[step.kind]}: ${error.message}`, tone: "warn" });
    }
  }
  if (alone(check)) await fumble(usage, target.roll, target.lines, source, target);
  await reap(usage, target, source);
}

/** A card, a target on it, and whoever made it. */
async function blowOf({ message: id, index }, list = "targets") {
  const message = game.messages.get(id), usage = foundry.utils.deepClone(message?.system.state ?? {}), target = usage[list]?.[index];
  return !target || usage.undone ? {} : { message, usage, target, source: await fromUuid(usage.actor) };
}

/** The card a player answers, and the target on it that is theirs. */
async function answering(data, user, list = "targets") {
  const found = await blowOf(data, list);
  if (!found.target) return {};
  const actor = await fromUuid(found.target.actor);
  assertOwner(actor, user);
  return { ...found, actor };
}

/** A player rolls for the life of whoever the card waits for. */
async function rollWaiting(data, user) {
  const { message, usage, target, actor } = await answering(data, user);
  if (usage?.kind !== "death" || target.wait !== "roll") return;
  try { await throwDeath(usage, target, actor); } finally { await save(message, usage); }
}

/* ---------------------------------------- */
/*  Luck and second tries                   */
/* ---------------------------------------- */

/** Whether a better result would change anything on this card. */
function matters(usage, target, grade) {
  const { kind, ability, test, ended } = usage;
  if (kind === "tick") return grade === 1 && !ended;
  const { check, steps } = ability, roll = target?.roll ?? test;
  const worth = (step, { grade: g }) => R.portion(step, check.kind, { grade: g }, g > 0);
  // A critical success has to be better than a plain one to be worth its price.
  if (grade > 1 && gainsOf(usage, alone(check) ? target : null, { grade }).length) return true;
  const now = grade > 1 ? { grade: 1 } : grade < 0 ? { grade: 0 } : roll;
  return (!steps.length && grade >= 0) || steps.some(step => worth(step, now) !== worth(step, { grade }));
}

/**
 * Every roll on a card that luck may still improve, for the chat to offer.
 * @returns {{index: number|null, payer: string, roll: object, push: boolean, offers: {grade: number, cost: number}[]}[]}
 */
export function chances(usage) {
  if (usage.undone || usage.broken || !["ability", "tick"].includes(usage.kind)) return [];
  const row = (index, payer, target = null) => {
    const roll = target?.roll ?? usage.test;
    return {
      index, payer, roll, offers: R.bargains(roll).filter(o => matters(usage, target, o.grade)),
      push: !target && usage.kind === "ability" && roll?.grade === 0 && !roll.luck && !roll.pushed
    };
  };
  return [
    ...usage.test ? [row(null, usage.actor)] : [],
    ...usage.targets.flatMap((t, i) => t.roll?.judged ? [row(i, usage.actor, t)] : [])
  ];
}

/** What luck may still buy whoever this blow landed on, until the same moment of the next round. */
function escapesOf(usage, target, actor) {
  if (usage.kind !== "ability" || usage.undone || usage.broken || !target.done || target.actor === usage.actor || !alone(usage.ability.check) || !inTime(target.until)) return [];
  if (!actor || R.isExtra(actor.system) && !barsOf(actor).includes("luck")) return [];
  return R.escapes(target.roll).filter(o => o.grade > 0 ? gainsOf(usage, target).length || matters(usage, target, 2) : matters(usage, target, o.grade));
}
/** Every blow on a card that whoever took it may still pay to escape, for the chat to offer. */
export const dodges = usage => usage.targets.flatMap((t, index) => {
  const actor = t.actor && t.roll?.judged ? fromUuidSync(t.actor) : null, offers = actor ? escapesOf(usage, t, actor) : [];
  return offers.length ? [{ index, payer: t.actor, offers }] : [];
});

/** Someone who was attacked pays luck for exactly what lets them slip away. It is the last word on this roll. */
async function dodge({ grade, ...data }, user) {
  const { message, usage, target, actor } = await answering(data, user), found = target && escapesOf(usage, target, actor).find(o => o.grade === grade);
  if (!found) throw new Error("فات وقت الإفلات من هذه الضربة");
  await payLuck(usage, actor, found.cost);
  R.dodged(target.roll, found.cost);
  Object.assign(target, { chosen: false, gain: "" });
  await again(message, usage, target);
}

async function payLuck(usage, payer, cost) {
  const { value } = payer.system.resources.luck;
  if (value < cost) throw new Error(`حظ ${payer.name} ${value}، والمطلوب ${cost}`);
  await change(usage.log, payer, { "system.resources.luck.value": value - cost });
  if (paidHurts()) await strain(usage.log, payer, "luck", value, usage.lines);
}

/** Find the roll on a card that this player asks to improve. */
async function improve({ message: id, index = null }, user) {
  const message = game.messages.get(id);
  const usage = foundry.utils.deepClone(message?.system.state ?? {});
  const found = usage.targets && chances(usage).find(c => c.index === index);
  if (!found) throw new Error("لم تعد هذه الرمية قابلة للتغيير");
  const payer = await fromUuid(found.payer);
  assertOwner(payer, user);
  return { ...found, message, usage, payer, target: index === null ? null : usage.targets[index] };
}

/** Pay luck for exactly what is missing, then let the ability happen again with the better result. */
async function luck({ grade, ...data }, user) {
  const { message, usage, payer, target, roll, offers } = await improve(data, user);
  const offer = offers.find(o => o.grade === grade);
  if (!offer) throw new Error("لم تعد هذه الرمية قابلة للتغيير");
  await payLuck(usage, payer, offer.cost);
  R.lucky(roll, offer.cost);
  await again(message, usage, target);
}

/** Throw a failed test once more. Failing it again is a critical failure. */
async function push(data, user) {
  const { message, usage, payer, roll, push: may } = await improve(data, user);
  if (!may) throw new Error("لم تعد هذه الرمية قابلة للتغيير");
  const { check } = usage.ability, held = [];
  usage.test = Object.assign(await d20(ownBonus(usage.ability, payer), usage.adjust, held), { by: roll.by, pushed: true, first: roll.total });
  R.judge(usage.test, check.dc);
  await tumble(held, { actor: payer });
  await again(message, usage, null);
}

/** Take back what a roll led to, for one target or for all, and run it with the roll as it is now. */
async function again(message, usage, target) {
  const source = await fromUuid(usage.actor);
  try {
    if (usage.kind === "tick") return void await shaken(usage, source, await fromUuid(usage.effect));
    if (!source) throw new Error("لم أجد الشخصية");
    if (target) await replay(usage, source, target);
    else {
      await takeBack(usage, usage.targets, row => row.part !== undefined);
      if (usage.test) usage.success = usage.test.success;
      await perform(usage, source);
    }
  } finally {
    await save(message, usage);
  }
}

/** Undo what these targets went through, leaving them ready to go through it again. */
async function takeBack(usage, targets, mine) {
  const taken = usage.log.filter(mine);
  usage.log = usage.log.filter(row => !mine(row));
  await reverse(taken);
  // What another card did stays done, so its line stays too.
  usage.lines = usage.lines.filter(l => l.kept || !mine(l));
  for (const t of targets) {
    if (!t.answered) t.pushed = false;
    Object.assign(t, { done: !!t.open, dealt: 0, reactions: null, helpers: null, gains: [], lines: t.lines.filter(l => l.kept || (t.answered && l.moved)) });
    if (t.roll) t.success = t.roll.success;
  }
}

/** Run one target again, and the later blows on the same body, since each began from what the one before it left. */
async function replay(usage, source, target, between = null) {
  const from = usage.targets.indexOf(target), all = usage.targets.map((t, i) => [t, i]).filter(([t, i]) => i === from || (i > from && t.actor && t.actor === target.actor));
  const parts = all.map(([, i]) => i);
  // Where an answered blow threw them stands, so only the rest of it goes back.
  await takeBack(usage, all.map(([t]) => t), row => parts.includes(row.part) && !(row.op === "move" && usage.targets[row.part].answered));
  await between?.();
  await throwFor(usage, source, all.map(([t]) => t));
  for (const [t] of all) await settle(usage, t, source);
}

/**
 * Answer a blow that has already landed, by whoever took it or by a friend. What it did is taken back and worked out
 * again, with the same dice and the answer in place.
 * @param {number} [data.helper]   Which of the friends steps in
 * @param {object} [data.recipe]   What the casting window wove for this very moment
 */
async function react({ item: id, helper: h = null, recipe = null, ...data }, user) {
  const { message, usage, target, source } = await blowOf(data), helper = h === null ? null : target?.helpers?.[h];
  if (!target?.done || !source || usage.broken || (h !== null && !helper)) return;
  const me = helper ?? target, actor = await fromUuid(me.actor);
  assertOwner(actor, user);
  const kept = actor.items.get(id), row = me.reactions?.find(r => r.id === id);
  if (!kept || !row || !!recipe !== !!row.open) return;
  if (!canReact({ ...target, reactions: me.reactions })) throw new Error("فات وقت الردة");
  const item = recipe ? await madeWith(actor, kept, recipe) : kept, { system } = item, role = roleOf(system);
  if (recipe && !suits(system, !!helper)) throw new Error(helper ? `${item.name} لا تحمي حليفًا من ضربة` : `${item.name} لا تصلح ردة على ضربة`);
  const reason = R.blocker(actor.system, system, item.id);
  if (reason) throw new Error(`${item.name}: ${reason}`);
  // What an ability is kept for says whom it reaches: whoever was hurt, or whoever struck.
  const own = system.target.kind === "self", onHurt = own || system.trigger === "ally", reached = onHurt ? target.token ?? target.actor : usage.token ?? usage.actor;
  const from = me.token ? await fromUuid(me.token) : null, to = await fromUuid(reached);
  if (!own && (onHurt || ["spell", "form"].includes(system.weave.mode)) && !within(system, from, to)) throw new Error(`${item.name}: ${onHurt ? target.name : source.name} أبعد من مداها`);
  const answer = () => runAbility(actor, item, { token: me.token, scene: usage.scene, targets: [reached] });
  try {
    target.answered = true;
    target.lines.unshift({ text: helper ? `حماه ${helper.name} بـ ${item.name}` : `رد بـ ${item.name}`, tone: "state", kept: true });
    // Only what settles on whoever was hurt can change what the blow did. Healing comes after it.
    if (own || (onHurt && role === "shield")) await replay(usage, source, target, answer);
    else await answer();
  } finally {
    await save(message, usage);
  }
}

/** Answer a spell that has just been cast. The answer is an ability of its own, and what it does to the spell is its own step. */
async function counter({ item: id, ...data }, user) {
  const { message, usage, target, actor } = await answering(data, user, "counters"), item = actor?.items.get(id);
  if (!target || !item || usage.broken || !target.reactions.some(r => r.id === id)) return;
  if (!canReact(target)) throw new Error("فات وقت الردة");
  const reason = R.blocker(actor.system, item.system, item.id);
  if (reason) throw new Error(`${item.name}: ${reason}`);
  target.answered = true;
  await save(message, usage);
  const { edge, why } = usage.ability.weave ? counterEdge(usage.ability, await knownTo(actor)) : { edge: 0, why: "" };
  await runAbility(actor, item, { token: target.token, scene: usage.scene, targets: [usage.token ?? usage.actor], against: message.id, adjust: { edge, extra: "", why } });
}

/* ---------------------------------------- */
/*  Steps                                   */
/* ---------------------------------------- */

const subject = actor => ({ effects: actor.system.states.map(e => e.name), resources: actor.system.resources });

/** Steps that leave someone standing elsewhere. */
const MOVES = ["push", "pull", "travel"];

async function runStep(usage, index, { source, target = null, actor = null, success }) {
  const step = usage.ability.steps[index];
  // A reaction changes how much it hurt, not where it threw them.
  if (target?.answered && MOVES.includes(step.kind)) return;
  const part = partOf(usage, step, target, success);
  if (!part) {
    if (R.share(step.when, success) && target) target.lines.push({ text: "لم يصبه أي ضرر", tone: "good" });
    return;
  }
  const who = { self: subject(source), target: actor ? subject(actor) : null };
  if (!R.conditionsMet(step, who)) return;

  // Steps that run once, such as zones and walls, have no target of their own.
  const own = step.to === "self" || !actor;
  const recipient = own ? source : actor;
  const lines = own ? usage.lines : target.lines;
  if (ONCE.includes(step.kind)) return callOnce({ usage, step, index, part, source, target, recipient, lines });
  try {
    await STEP[step.kind]({ usage, step, index, part, source, target, recipient, lines });
  } catch (error) {
    // One broken step must not lose the undo log of the others.
    console.error("سرد |", error);
    lines.push({ text: `${STEPS[step.kind]}: ${error.message}`, tone: "warn" });
  }
}

/** Steps that run a whole other ability have a card of their own, so a second try never repeats them. */
const ONCE = ["chain", "table", "dispel"];
async function callOnce(c) {
  const once = `${c.index} ${c.target?.actor ?? ""} ${c.target?.attempt ?? 0}`, ran = c.usage.ran ??= [], from = c.lines.length;
  if (ran.includes(once)) return;
  ran.push(once);
  try {
    await STEP[c.step.kind](c);
  } catch (error) {
    console.error("سرد |", error);
    c.lines.push({ text: `${STEPS[c.step.kind]}: ${error.message}`, tone: "warn" });
  }
  for (const line of c.lines.slice(from)) line.kept = true;
}

/** Dice are rolled once per step and shared by all targets. */
async function amount({ usage, step, index, part, source, target, held = null }) {
  const own = R.isPersonal(step.amount), slot = `${index}-${target?.attempt ?? 0}`;
  // An amount of its own is remembered with the target, unless it follows from the damage, which may have changed.
  const store = !own ? usage.rolls : target && !R.usesDealt(step.amount) ? target.rolls ??= {} : {};
  const roll = store[slot] ??= await evaluate(R.formula(R.amountOf(step, usage.ability.check, source.system, usage.ability.steps), lookup(source, target)), held);
  const gain = target?.gain || usage.gain, { kind } = usage.ability.check, best = gain === "max" && swells(step, kind) ? R.span(roll.formula)[1] : null, times = gain === "double" && grows(step, kind) ? 2 : 1;
  return { ...roll, ...best !== null && { dice: [], formula: `أقصى ${roll.formula}` }, times, total: Math.floor((best ?? roll.total) * part) * times };
}

async function evaluate(text, held = null) {
  const roll = await new Roll(text).evaluate();
  if (held) held.push(roll); else tumble([roll], { wait: false });
  return {
    formula: text, total: Math.max(0, Math.floor(roll.total)),
    dice: roll.dice.flatMap(d => d.results.map(r => r.result))
  };
}

export const lookup = (source, target = null) => name => {
  if (R.same(name, R.DEALT)) return target?.dealt ?? 0;
  if (R.same(name, R.SHARE)) return target?.share ?? 0;
  const stat = Object.keys(R.STATS).find(s => R.same(R.STATS[s], name));
  if (stat) return R.statValue(source.system, stat, source.system.mods);
  const skill = Object.values(source.system.skills).find(s => R.same(s.name, name));
  const save = Object.keys(R.SAVES).find(s => R.same(R.SAVES[s], name));
  if (save) return source.system.save(save).value;
  if (!skill) throw new Error(`لا توجد مهارة أو سمة باسم «${name}»`);
  return source.system.bonus(skill.name, skill.stat).value;
};

const detail = roll => told(roll) + (roll.times > 1 ? ` × ${roll.times}` : "");
const told = roll => roll.dice.length ? `${roll.formula} ← ${roll.dice.join("، ")}` : roll.formula?.startsWith("أقصى") ? roll.formula : "";

/** One step on one target, so that the injury it leaves is the same when it all happens again. */
const slotOf = ({ index, target, recipient }) => `${index} ${target?.attempt ?? 0} ${recipient.uuid}`;

const STEP = {
  async damage(c) {
    const roll = await amount(c);
    const lost = await hurt(c.usage.log, c.recipient, roll, c.step.type, c.source, c.lines, { tags: R.tagsOf(c.usage.ability.tags), crit: !!favour(c), resource: c.step.resource, pierce: c.step.pierce, memory: c.usage, slot: slotOf(c) });
    if (c.target && c.step.to === "target") c.target.dealt += lost;
  },
  async heal(c) {
    await restore(c.usage.log, c.recipient, "health", await amount(c), c.lines);
  },
  async gain(c) {
    await restore(c.usage.log, c.recipient, c.step.resource, await amount(c), c.lines);
  },
  async lose(c) {
    await lose(c.usage.log, c.recipient, c.step.resource, await amount(c), c.lines, 0, { memory: c.usage, slot: slotOf(c) });
  },
  async temp(c) {
    await shield(c.usage.log, c.recipient, c.step.resource, await amount(c), c.lines);
  },
  async effect(c) {
    await applyState(c.usage.log, c.recipient, settled(c), c.source, c.lines);
  },
  async remove(c) {
    // An effect by its name, or everything that burns with this kind of damage.
    const found = R.key(c.step.name) ? ownStates(c.recipient).filter(e => R.speaksOf(c.step.name, e.name) || e.system.ticks.some(t => t.kind === "damage" && R.same(t.type, c.step.name))) : [];
    for (const effect of found) {
      await removeState(c.usage.log, effect);
      c.lines.push({ text: `زال ${effect.name}`, tone: "good" });
    }
  },
  push: c => shove(c, 1),
  pull: c => shove(c, -1),
  async chain(c) {
    const item = c.source.items.find(i => i.type === "ability" && R.same(i.name, c.step.name));
    if (!item) throw new Error(`لا يملك ${c.source.name} قدرة باسم «${c.step.name}»`);
    await follow(c, item);
  },
  /** Draw from a Foundry roll table. A result linked to an ability runs it. */
  async table(c) {
    const table = await findTable(c.step.name);
    const { roll, results } = await table.roll();
    for (const result of results) {
      c.lines.push({ text: result.name || result.description, value: roll.total, tone: "state", detail: table.name });
      const item = result.documentUuid ? await fromUuid(result.documentUuid) : null;
      if (item?.type === "ability") await follow(c, item);
    }
  },
  /** With a placed point the user goes there, otherwise next to the target. */
  async travel(c) {
    const token = c.usage.token ? await fromUuid(c.usage.token) : null;
    if (!token) throw new Error("يحتاج المستخدم رمزًا على الخريطة");
    const a = center(token);
    let to = c.usage.area?.points?.at(-1) ?? c.usage.area;
    if (!to) {
      const other = c.target?.token ? await fromUuid(c.target.token) : null;
      if (!other) throw new Error("لا يوجد موضع ينتقل إليه");
      const b = center(other), length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const gap = Math.min(length, (token.width + other.width) / 2 * token.parent.grid.size);
      to = { x: b.x + (a.x - b.x) / length * gap, y: b.y + (a.y - b.y) / length * gap };
    }
    if (c.usage.area?.kind === "dash" && blocked(token, a, to)) throw new Error("جدار يعترض طريقه");
    await moveCenter(c.usage.log, token, to);
    c.lines.push({ text: "انتقل المستخدم", moved: true });
  },
  /** A Foundry region that carries the effect for as long as it lasts. */
  async zone(c) {
    const { area, scene: uuid, token } = c.usage;
    const scene = uuid ? await fromUuid(uuid) : null;
    if (!area || !scene) throw new Error("المنطقة المستمرة تحتاج استهدافًا يوضع على الخريطة");
    const { name, img, system } = settled(c);
    const from = token ? await fromUuid(token) : null;
    const [region] = await scene.createEmbeddedDocuments("Region", [{
      name, color: game.user.color?.css ?? "#e6d5b8", shapes: regionShapes(area, scene),
      visibility: CONST.REGION_VISIBILITY.ALWAYS, highlightMode: "coverage",
      levels: from?.level ? [from.level] : [], attachment: { token: c.step.follow && area.kind === "burst" ? from?.id ?? null : null }, flags: { sard: { life: { origin: c.source.uuid, left: system.rounds, ...heldFor(c.usage, system.rounds) } } },
      behaviors: [{ name, type: "zone", system: {
        origin: c.source.uuid, originName: c.source.name, side: c.usage.ability.target.side,
        disposition: from?.disposition ?? c.source.prototypeToken?.disposition ?? 0,
        effect: { ...unheld(system), rounds: 0, name, img }
      } }]
    }]);
    c.usage.log.push({ op: "add", uuid: region.uuid });
    c.lines.push({ text: `منطقة: ${name}`, tone: "state", detail: system.rounds ? R.inRounds(system.rounds) : "حتى تُحذف" });
    const zone = region.behaviors.find(b => b.type === "zone").system;
    for (const inside of scene.tokens.filter(t => t.actor && t.testInsideRegion(region))) await enterZone(zone, region, inside);
  },
  async wall(c) {
    const { area, scene: uuid } = c.usage;
    const scene = uuid ? await fromUuid(uuid) : null;
    const lines = area ? R.outline(area) : [];
    if (!scene || !lines.length) throw new Error("الجدار يحتاج مسارًا أو خطًا أو دائرة على الخريطة");
    const life = { origin: c.source.uuid, left: c.step.effect.rounds, ...heldFor(c.usage, c.step.effect.rounds) };
    const walls = await scene.createEmbeddedDocuments("Wall", lines.map(([a, b]) => ({
      c: [a.x, a.y, b.x, b.y].map(Math.round), flags: { sard: { life } }
    })));
    for (const wall of walls) c.usage.log.push({ op: "add", uuid: wall.uuid });
    c.lines.push({ text: "ارتفع جدار", detail: life.left ? R.inRounds(life.left) : "حتى يُحذف" });
  },
  /** A creature of its own beside the user, or where the user pointed. It leaves when its time is over. */
  async summon(c) {
    const { usage, step, source, recipient } = c, own = usage.token ? await fromUuid(usage.token) : null, scene = own?.parent ?? (usage.scene ? await fromUuid(usage.scene) : null);
    if (!own || !scene) throw new Error("يحتاج المستخدم رمزًا على الخريطة");
    const health = R.key(step.amount) ? (await amount(c)).total : 0, { size } = scene.grid, from = center(own), base = await findCreature(step.name);
    const spot = usage.area?.points?.at(-1) ?? usage.area ?? { x: from.x + size * (own.width + 1) / 2, y: from.y };
    const { name, img, rounds, ...effect } = step.effect, title = name || base.name;
    const data = (await base.getTokenDocument({ name: title, actorLink: false, disposition: own.disposition, ...img && { texture: { src: img } } }, { parent: scene })).toObject();
    Object.assign(data, scene.grid.isGridless ? { x: spot.x - size / 2, y: spot.y - size / 2 } : scene.grid.getSnappedPoint({ x: spot.x - size / 2, y: spot.y - size / 2 }, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER }));
    Object.assign(data, { elevation: own.elevation, ...own.level && { level: own.level }, flags: { ...data.flags, sard: { life: { origin: recipient.uuid, left: rounds, ...heldFor(usage, rounds) } } }, delta: { ownership: source.ownership } });
    delete data._id;
    const [token] = await scene.createEmbeddedDocuments("Token", [data]), { actor } = token;
    usage.log.push({ op: "add", uuid: token.uuid });
    await actor.update({ name: title, ...img && { img }, ...health && { "system.resources.health.value": health, "system.resources.health.max": health } });
    if (step.type) {
      const dyed = actor.items.filter(i => i.type === "ability" && i.system.steps.some(s => s.kind === "damage")).map(i => ({ _id: i.id, "system.steps": i.system.toObject().steps.map(s => s.kind === "damage" ? { ...s, type: step.type } : s) }));
      if (dyed.length) await actor.updateEmbeddedDocuments("Item", dyed);
    }
    if (effect.mods.length || effect.ticks.length) await applyState([], actor, { name: `قوة ${title}`, img: img || usage.img, system: { ...effect, rounds: 0 } }, source, []);
    const mine = game.combat?.started ? game.combat.combatants.find(f => f.actor?.uuid === source.uuid) : null;
    if (mine && game.combat.scene?.id === scene.id) {
      // It acts right after whoever called it.
      const [fighter] = await game.combat.createEmbeddedDocuments("Combatant", [{ tokenId: token.id, sceneId: scene.id, actorId: base.id, initiative: (mine.initiative ?? 0) - 0.01 }]);
      usage.log.push({ op: "add", uuid: fighter.uuid });
    }
    c.lines.push({ text: `ظهر ${title}`, tone: "state", detail: rounds ? R.inRounds(rounds) : "حتى يُحذف" });
  },
  /** The spell this one answers never happened, except for the mana it took. */
  async dispel(c) {
    const message = c.usage.against ? game.messages.get(c.usage.against) : null, spell = foundry.utils.deepClone(message?.system.state ?? {});
    if (!spell.targets) throw new Error("لا يوجد سحر يُبطل. تُستخدم ردًا على سحر خصم");
    if (spell.undone || spell.broken) return void c.lines.push({ text: "زال السحر من قبل" });
    await takeBack(spell, spell.targets, row => row.part !== undefined);
    // Later cards may have built on it, so only what is said there changes, not what they did.
    Object.assign(spell, { broken: c.source.name, held: false, targets: spell.targets.map(t => ({ ...t, done: true, wait: null, reactions: null, helpers: null })) });
    await save(message, spell);
    c.lines.push({ text: `أُبطلت ${spell.name}`, tone: "good" });
  },
  async note(c) {
    if (c.step.name.trim()) c.lines.push({ text: c.step.name });
  }
};

/** A critical success passes on to the ability it calls. */
const favour = ({ usage: { test }, target }) => (target?.roll ?? test)?.grade === 2 ? 2 : null;

/** Run another ability on whoever this step is for. */
async function follow(c, item) {
  if (c.usage.chain.includes(item.uuid)) throw new Error(`توقفت السلسلة لأن «${item.name}» استدعت نفسها`);
  if (c.usage.chain.length >= MAX_CHAIN) throw new Error("توقفت السلسلة لأنها أطول من خمس قدرات");
  const open = !!c.target?.open && c.step.to !== "self";
  const next = open ? null : c.step.to === "self" ? (c.usage.token ?? c.source.uuid) : (c.target.token ?? c.target.actor);
  await runAbility(c.source, item, { token: c.usage.token, scene: c.usage.scene, targets: next ? [next] : [], open, chain: c.usage.chain, grade: gainsOf(c.usage, alone(c.usage.ability.check) ? c.target : null).length ? null : favour(c), best: !!(c.target?.roll ?? c.usage.test)?.best });
  c.lines.push({ text: `شُغّلت ${item.name}` });
}

/** A creature by its name in the world, or brought in once from the compendiums. */
async function findCreature(name) {
  const own = game.actors.find(a => a.type === "character" && R.same(nameOf(a), name));
  if (own) return own;
  for (const pack of game.packs.filter(p => p.documentName === "Actor")) {
    const entry = [...pack.index].find(e => R.same(e.name, name));
    if (!entry) continue;
    const folder = game.folders.find(f => f.type === "Actor" && f.name === CALLED) ?? await Folder.implementation.create({ name: CALLED, type: "Actor" });
    return game.actors.importFromCompendium(pack, entry._id, { folder: folder.id });
  }
  throw new Error(`لا يوجد كائن باسم «${name}» في العالم ولا في المكتبات`);
}
const CALLED = "كائنات مستدعاة";

/** By link, then by name in the world, then by name in the compendiums. */
async function findTable(name) {
  const linked = /^(Compendium\.|RollTable\.)/.test(name.trim()) ? await fromUuid(name.trim()) : null;
  const table = linked ?? game.tables.find(t => R.same(t.name, name));
  if (table) return table;
  for (const pack of game.packs.filter(p => p.documentName === "RollTable")) {
    const entry = [...pack.index].find(e => R.same(e.name, name));
    if (entry) return pack.getDocument(entry._id);
  }
  throw new Error(`لا يوجد جدول باسم «${name}»`);
}

/** The effect of a step, with the user's bonuses already written into its amounts. */
function settled({ step, source, usage }) {
  const { name, img, ...system } = step.effect;
  if (!name.trim()) throw new Error("لم يُحدد اسم التأثير");
  const find = lookup(source), shake = { ...system.shake };
  if (shake.on && !shake.dc) shake.dc = ownDifficulty(usage.ability, source) + (shake.more ?? 0);
  return { name, img: img || usage.img, system: { ...system, ...heldFor(usage, system.rounds), shake, ticks: system.ticks.map(t => ({ ...t, amount: R.settle(t.amount, find) })) } };
}

/** How hard this ability is to resist, for effects that borrow its difficulty. */
function ownDifficulty({ check }, source) {
  if (check.kind === "test" || check.fixed) return check.dc;
  return R.BASE + source.system.power(check.skill, check.stat).value;
}

function regionShapes(area, scene) {
  const scale = scene.grid.size / scene.grid.distance;
  const degrees = angle => (angle * 180 / Math.PI + 360) % 360;
  const { x, y } = area;
  if (area.kind === "cone") return [{ type: "cone", x, y, radius: area.size, angle: area.angle, rotation: degrees(area.rotation) }];
  if (area.kind === "circle" || area.kind === "burst") return [{ type: "circle", x, y, radius: area.size }];
  const lines = area.kind === "path" ? R.segments(area.points) : [[{ x, y }, { x: x + area.size * Math.cos(area.rotation), y: y + area.size * Math.sin(area.rotation) }]];
  return lines.map(([a, b]) => ({
    type: "line", x: a.x, y: a.y, length: Math.hypot(b.x - a.x, b.y - a.y), width: area.width || scale * scene.grid.distance,
    rotation: degrees(Math.atan2(b.y - a.y, b.x - a.x))
  }));
}

/* ---------------------------------------- */
/*  Zones                                   */
/* ---------------------------------------- */

const tickedOnEntry = new Set();

async function enterZone(zone, region, token) {
  const actor = token.actor;
  const friend = token.disposition === zone.disposition;
  if (!actor || (zone.side === "allies" && !friend) || (zone.side === "foes" && friend)) return null;
  if (ownStates(actor).some(e => e.system.zone === region.uuid)) return null;
  const { name, img, ...system } = foundry.utils.deepClone(zone.effect);
  const source = { uuid: zone.origin, name: zone.originName };
  return applyState([], actor, { name, img, system: { ...system, zone: region.uuid } }, source, []);
}

/** Whoever walks out may carry the effect a little further. When the zone itself is gone, so is the effect. */
async function leaveZone(region, actor, walked = false) {
  for (const effect of actor ? ownStates(actor).filter(e => e.system.zone === region.uuid) : []) {
    const { linger } = effect.system;
    if (walked && linger) await effect.update({ "system.zone": "", "system.rounds": linger, "system.left": linger });
    else await effect.delete();
  }
}

/** Foundry raises region events on every client; only the active GM acts on them. */
export function registerZones() {
  ZoneData.handlers.enter = (zone, event) => {
    const { token } = event.data;
    if (!game.user.isActiveGM || !token?.actor) return;
    return enqueue(async () => {
      const effect = await enterZone(zone, event.region, token);
      const turn = currentTurn(), once = `${event.region.uuid} ${token.actor.uuid} ${turn}`;
      if (!effect || !turn || tickedOnEntry.has(once)) return;
      tickedOnEntry.add(once);
      await tick(token.actor, effect, "enter", turn);
    });
  };
  ZoneData.handlers.exit = (zone, event) => {
    if (!game.user.isActiveGM) return;
    return enqueue(() => leaveZone(event.region, event.data.token?.actor, true));
  };
  Hooks.on("deleteRegion", region => {
    if (!game.user.isActiveGM || !region.flags.sard) return;
    enqueue(async () => { for (const token of region.parent.tokens) await leaveZone(region, token.actor); });
  });
}

/* ---------------------------------------- */
/*  Keeping things up                       */
/* ---------------------------------------- */

/** What marks something as kept up by the casting that made it. Whatever ends within a round is paid for already. */
const heldFor = ({ hold }, rounds) => hold && rounds !== 1 ? { hold: { ...hold } } : {};
const unheld = ({ hold: _, ...system }) => system;

/** Everyone who may wear an effect: the characters of the world, and tokens with something of their own. */
function* bearers() {
  const seen = new Set();
  for (const actor of game.actors) if (actor.type === "character") { seen.add(actor); yield actor; }
  // A token that differs from its character in nothing has nothing of its own, and is not worth making an actor for.
  for (const scene of game.scenes) for (const token of scene.tokens) {
    const own = token.delta?._source?.effects;
    if (token.actorLink || own && !own.some(e => e.system?.hold?.id) || !token.actor || seen.has(token.actor)) continue;
    seen.add(token.actor); yield token.actor;
  }
}

/**
 * Everything this character keeps going with mana, one entry for each casting however many things it made.
 * @returns {{id: string, name: string, img: string, cost: number, left: number, on: string[], docs: {kind: string, doc: object}[]}[]}
 */
export function heldBy(actor) {
  const found = new Map(), { uuid } = actor;
  const add = ({ id, name, img, cost }, left, kind, doc, on = "") => {
    const row = found.get(id) ?? { id, name, img, cost, left: 0, on: [], docs: [] };
    row.left = Math.max(row.left, left); row.docs.push({ kind, doc });
    if (on && !row.on.includes(on)) row.on.push(on);
    found.set(id, row);
  };
  for (const scene of game.scenes) for (const [kind, docs] of [["Region", scene.regions], ["Wall", scene.walls], ["Token", scene.tokens]]) for (const doc of docs) {
    const { hold, left } = doc.flags?.sard?.life ?? {};
    if (hold?.id && hold.by === uuid) add(hold, left, kind, doc);
  }
  for (const bearer of bearers()) for (const effect of bearer.effects) {
    const { hold, left } = effect.type === "state" ? effect.system : {};
    if (hold?.id && hold.by === uuid && !effect.disabled) add(hold, left, "State", effect, bearer === actor ? "" : nameOf(bearer));
  }
  return [...found.values()];
}

/** Whether this will end by itself before it is of any use this turn, or is already spent, and so costs nothing more. */
const spentOut = (actor, { kind, doc }) => kind === "State" ? doc.parent === actor && doc.system.timing === "start" && doc.system.rounds > 0 && doc.system.left <= 1
  : kind === "Token" && (doc.actor?.system.resources?.health.value ?? 1) <= 0;

/** Take something off the map for good, remembering it so that it can be put back. */
async function vanish(log, kind, doc) {
  const fighter = kind === "Token" ? game.combat?.combatants.find(c => c.tokenId === doc.id) : null;
  if (fighter) await vanish(log, "Combatant", fighter);
  log.push({ op: "gone", kind, uuid: doc.uuid, parent: doc.parent.uuid, data: doc.toObject() });
  await doc.delete();
}
/** End all that one casting made, wherever it is. */
async function letGo(log, { docs }) {
  for (const { kind, doc } of docs) if (kind === "State") await removeState(log, doc); else await vanish(log, kind, doc);
}

/**
 * The start of a turn: whoever keeps things going pays for each, the cheapest first so that as many as can be stay,
 * and whatever is left without mana ends. It is a trickle and not a blow, so it never cracks anyone.
 */
async function keepUp(actor) {
  if (!R.uses("mana")) return;
  const held = heldBy(actor).filter(h => h.docs.some(d => !spentOut(actor, d))).sort((a, b) => a.cost - b.cost);
  if (!held.length) return;
  const usage = paper("upkeep", "ثمن الاستمرار", "icons/magic/time/hourglass-yellow-green.webp", actor), { log, lines } = usage, path = "system.resources.mana.value", before = actor.system.resources.mana.value;
  let left = before;
  for (const hold of held) {
    if (hold.cost <= left) {
      left -= hold.cost;
      lines.push({ text: `استمر ${hold.name}`, value: hold.cost, detail: "مانا" });
    } else {
      await letGo(log, hold);
      lines.push({ text: `انطفأ ${hold.name}`, tone: "warn", detail: `يحتاج ${hold.cost} ولم يبق إلا ${left}` });
    }
  }
  if (left !== before) await change(log, actor, { [path]: left });
  await publish(usage, actor);
}

/** Let go of something by hand, whenever its owner likes. */
async function release({ actor: uuid, hold: id }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  const hold = heldBy(actor).find(h => h.id === id);
  if (!hold) throw new Error("انتهى من قبل");
  const usage = paper("upkeep", hold.name, hold.img, actor);
  await letGo(usage.log, hold);
  usage.lines.push({ text: "أطفأه صاحبه", tone: "state" });
  await publish(usage, actor);
}

/** Whoever falls out of the fight, and is no hero to roll for their life, keeps nothing going any more. */
async function loseGrip(actor) {
  if (!R.isExtra(actor.system) || actor.system.resources.health.value > 0) return;
  const held = heldBy(actor);
  if (!held.length) return;
  const usage = paper("upkeep", "سقط من كان يبقيه", actor.img, actor);
  for (const hold of held) { await letGo(usage.log, hold); usage.lines.push({ text: `انطفأ ${hold.name}`, tone: "state" }); }
  await publish(usage, actor);
}

/** Count down regions and walls at the start of their maker's turn. */
async function ageMap(actor) {
  for (const scene of game.scenes) for (const doc of [...scene.regions, ...scene.walls, ...scene.tokens.filter(t => t.flags?.sard?.life)]) {
    const life = doc.flags.sard?.life;
    if (life?.origin !== actor.uuid || !life.left) continue;
    if (life.left <= 1) {
      const fighter = game.combat?.combatants.find(c => c.tokenId === doc.id);
      if (fighter) await fighter.delete();
      await doc.delete();
    }
    else await doc.update({ "flags.sard.life.left": life.left - 1 });
  }
}

/* ---------------------------------------- */
/*  Changes to actors                       */
/* ---------------------------------------- */

/** States on the actor itself, leaving out those lent by its abilities. */
const ownStates = actor => actor.system.states.filter(e => e.parent === actor);

/** What a blow already spends an effect by. Any other effect with hits is spent by what it does. */
const SPENT = ["taken", "resist", "dealt", "extra"];
/** Some effects last a number of hits, not turns. */
async function spendHits(log, actor, kinds, type, resource) {
  for (const effect of ownStates(actor)) {
    const { hits, hitsLeft, gate, mods } = effect.system;
    if (!hits || !R.gateOpen(gate, actor.system.resources) || !R.worksOnHit(mods, kinds, type, resource)) continue;
    if (hitsLeft <= 1) await removeState(log, effect);
    else await change(log, effect, { "system.hitsLeft": hitsLeft - 1 });
  }
}

/**
 * Damage from an ability carries its user and tags, and wakes up effects that
 * wait for a blow. Damage from an effect carries neither, so effects cannot
 * set each other off without end.
 */
async function hurt(log, actor, roll, type, source, lines, { tags = [], depth = 0, crit = false, resource = "health", memory = null, slot = "", pierce = 0 } = {}) {
  const standing = actor.system.resources.health.value > 0, before = valuesOf(actor);
  const { extra, factor, resist, parts, due } = R.mitigate(roll.total, type, {
    sourceMods: source?.system.mods ?? [], targetMods: actor.system.mods, resistances: actor.system.resistances, tags, crit: roll.times ?? 1, pierce, resource
  });
  // What a mind cannot take, the body does.
  const mind = resource === "health" ? 0 : await spend(log, actor, resource, due, crit);
  const lost = mind + (due > mind ? await spend(log, actor, "health", due - mind, crit) : 0);
  const why = [detail(roll)];
  if (extra) why.push(`إضافي ${extra}`);
  if (factor !== 1) why.push(`${roll.total + extra} × ${Math.round(factor * 100)}٪`);
  if (resist) why.push(`مقاومة ${resist} (${parts.map(p => `${p.label} ${p.value}`).join("، ")})`);
  if (lost < due) why.push(`المستحق ${due}`);
  if (mind && lost > mind) why.push(`${mind} من ${R.RESOURCES[resource]} والباقي من الصحة`);
  lines.push({ text: `ضرر ${type}${resource === "health" ? "" : ` في ${R.RESOURCES[resource]}`}`.trim(), value: lost, tone: "bad", detail: why.filter(Boolean).join(" · ") });
  // Damage over time does not use up a guard raised against a blow.
  if (source && roll.total > 0) {
    await spendHits(log, actor, ["taken", "resist"], type, resource);
    await spendHits(log, source, ["dealt", "extra"], type);
    if (lost && actor !== source) {
      await wake(log, actor, "hurt", { other: source, dealt: lost, lines, depth });
      await wake(log, source, "hit", { other: actor, dealt: lost, lines, about: actor, depth });
    }
  }
  for (const part of new Set([resource, "health"])) await strain(log, actor, part, before[part], lines, { memory, slot, depth });
  if (standing) await fall(log, actor, source, lines, depth);
  else if (source && due > 0 && resource === "health") await finish(log, actor, crit ? 2 : 1, lines);
  return lost;
}

async function lose(log, actor, resource, roll, lines, depth = 0, more = {}) {
  const standing = actor.system.resources.health.value > 0, before = valuesOf(actor);
  const lost = await spend(log, actor, resource, roll.total);
  lines.push({ text: `نقص ${R.RESOURCES[resource]}`, value: lost, tone: "bad", detail: detail(roll) });
  await strain(log, actor, resource, before[resource], lines, { ...more, depth });
  if (standing) await fall(log, actor, null, lines, depth);
}

/** What happens when health has just run out. */
async function fall(log, actor, other, lines, depth) {
  if (actor.system.resources.health.value > 0) return;
  lines.push({ text: "نفدت صحته", tone: "warn" });
  await wake(log, actor, "down", { other, lines, depth });
}

/** Temporary points do not add up; the higher amount stands. */
async function shield(log, actor, resource, roll, lines) {
  if (roll.total > actor.system.resources[resource].temp) await change(log, actor, { [`system.resources.${resource}.temp`]: roll.total });
  lines.push({ text: `رصيد مؤقت من ${R.RESOURCES[resource]}`, value: roll.total, tone: "good", detail: detail(roll) });
}

/* ---------------------------------------- */
/*  What effects do by themselves           */
/* ---------------------------------------- */

/**
 * Run whatever effects on an actor were waiting for.
 * @param {string} on               One of the events in data.mjs
 * @param {object} o
 * @param {Actor} [o.other]         The other side: who struck, or who was struck
 * @param {number} [o.dealt]        Damage behind the event, for [الضرر]
 * @param {Actor} [o.about]         Whose lines these are on the card, if not the bearer's
 * @param {ActiveEffect} [o.only]   Look at this effect alone
 */
async function wake(log, actor, on, { other = null, dealt = 0, lines, about = actor, only = null, depth = 0 }) {
  if (depth >= MAX_CHAIN) return;
  for (const effect of only ? [only] : [...actor.system.states]) {
    const { ticks, gate, origin, count = 1 } = effect.system;
    if (!R.gateOpen(gate, actor.system.resources)) continue;
    const mine = ticks.filter(t => t.on === on && R.timesAt(t, count)), { hits, hitsLeft, mods } = effect.system;
    for (const row of mine) {
      if (!effect.parent.effects.has(effect.id)) break;
      const against = other ?? (origin ? await fromUuid(origin) : null), who = row.who === "self" ? actor : against;
      if (!who?.system?.resources) continue;
      const found = [];
      try {
        await HAPPEN[row.kind]({ log, row, effect, actor, who, against, dealt, count, lines: found, depth: depth + 1 });
      } catch (error) {
        console.error("سرد |", error);
        found.push({ text: error.message, tone: "warn" });
      }
      lines.push(...found.map(l => ({ ...l, text: [only && on === "turn" ? "" : `${effect.name}: `, l.text, who === about ? "" : ` على ${nameOf(who)}`].join("") })));
    }
    if (!mine.length || !hits || !["hit", "hurt"].includes(on) || mods.some(m => SPENT.includes(m.kind)) || !effect.parent.effects.has(effect.id)) continue;
    if (hitsLeft <= 1) await dismiss(log, effect); else await change(log, effect, { "system.hitsLeft": hitsLeft - 1 });
  }
}

/** Dice of an event at the level of its effect: 1d6 is 2d6 at the second. What cannot be written that way is multiplied after it is rolled. */
async function worth({ row, actor, dealt, count }) {
  const times = R.timesAt(row, count), text = R.grown(row.amount, times), roll = await evaluate(R.formula(text || row.amount, lookup(actor, { dealt })));
  return text ? roll : { ...roll, total: roll.total * times, formula: `${roll.formula} × ${times}` };
}

const HAPPEN = {
  damage: async e => hurt(e.log, e.who, await worth(e), e.row.type, null, e.lines, { depth: e.depth, resource: e.row.resource }),
  heal: async e => restore(e.log, e.who, "health", await worth(e), e.lines),
  gain: async e => restore(e.log, e.who, e.row.resource, await worth(e), e.lines),
  lose: async e => lose(e.log, e.who, e.row.resource, await worth(e), e.lines, e.depth),
  temp: async e => shield(e.log, e.who, e.row.resource, await worth(e), e.lines),
  async effect(e) {
    const found = await findEffect(e.row.name, e.actor);
    const { system } = settled({ step: { effect: found }, source: e.actor, usage: { ability: { check: { kind: "none", skill: "", stat: "soul" } } } });
    await applyState(e.log, e.who, { name: found.name, img: found.img, system }, e.actor, e.lines, e.depth);
  },
  /** With no name, the effect removes itself. */
  async remove(e) {
    const named = e.row.name.trim();
    const gone = named ? ownStates(e.who).filter(s => R.speaksOf(named, s.name)) : [e.effect];
    for (const effect of gone) await dismiss(e.log, effect);
    if (gone.length) e.lines.push({ text: named ? `زال ${gone[0].name}` : "زال", tone: "state" });
  },
  async ability(e) {
    const item = e.actor.items.find(i => i.type === "ability" && R.same(i.name, e.row.name));
    if (!item) throw new Error(`لا يملك ${e.actor.name} قدرة باسم «${e.row.name}»`);
    if (e.depth > 1) throw new Error(`لم تُشغَّل ${item.name} لأن قدرة أخرى شغّلتها`);
    const [own, other] = [e.actor, e.who].map(a => a.token?.uuid ?? a.getActiveTokens?.()[0]?.document.uuid ?? null);
    await runAbility(e.actor, item, { token: own, scene: fromTokenScene(own), targets: [other ?? e.who.uuid], chain: Array(MAX_CHAIN - 1).fill("effect") });
    e.lines.push({ text: `شُغّلت ${item.name}`, tone: "state" });
  }
};
const fromTokenScene = uuid => uuid?.startsWith("Scene.") ? uuid.split(".").slice(0, 2).join(".") : null;

/** An effect lent by an ability is switched off; any other is removed. */
async function dismiss(log, effect) {
  if (effect.parent.documentName === "Actor") await removeState(log, effect);
  else await change(log, effect, { disabled: true });
}

/** An effect by name: from the world, then from the compendiums. */
async function findEffect(called) {
  // A world may still have one of its own by the old name.
  const old = game.items.some(i => i.type === "effect" && R.same(i.name, called)), name = old ? called : R.renamedTo(called);
  const own = game.items.find(i => i.type === "effect" && R.same(i.name, name));
  if (own) return { name: own.name, img: own.img, ...own.system.toObject() };
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const entry = [...pack.index].find(e => e.type === "effect" && R.same(e.name, name));
    if (entry) { const doc = await pack.getDocument(entry._id); return { name: doc.name, img: doc.img, ...doc.system.toObject() }; }
  }
  throw new Error(`لا يوجد تأثير باسم «${name}» في العالم ولا في المكتبات`);
}

async function spend(log, actor, resource, total, crit = false) {
  const now = actor.system.resources[resource];
  const { value, temp, lost } = R.drain(now, total);
  const update = {};
  if (value !== now.value) update[`system.resources.${resource}.value`] = value;
  if (temp !== now.temp) update[`system.resources.${resource}.temp`] = temp;
  if (lost) await change(log, actor, update, { crit });
  return lost;
}

async function restore(log, actor, resource, roll, lines) {
  const { value, gained } = R.refill(actor.system.resources[resource], roll.total);
  if (gained) await change(log, actor, { [`system.resources.${resource}.value`]: value });
  const text = resource === "health" ? "شفاء" : `زاد ${R.RESOURCES[resource]}`;
  lines.push({ text, value: gained, tone: "good", detail: detail(roll) });
  for (const effect of gained ? ownStates(actor).filter(e => isWound(e, { health: "bleeding", mana: "leak" }[resource])) : []) {
    await removeState(log, effect);
    lines.push({ text: `توقف ${effect.name}`, tone: "good" });
  }
}

/** Is this the wound everyone knows by this id, and not an effect of someone's own that only looks like it? */
export const isWound = (effect, id) => !!id && effect.system.status === id && R.same(effect.name, known(id).name);

/**
 * What someone wears after an effect lands on what they already wear of it: its level climbs by the level that came.
 * It lasts as long as the longer of the two, and an injury among them stays an injury, so no roll shakes it off.
 */
function joined(olds, system) {
  const { level = 1, count: _, ...fresh } = system, worn = olds.map(e => e.system);
  const had = worn.reduce((n, s) => n + s.count, 0), top = worn.reduce((a, s) => (s.stack ?? 1) > (a?.stack ?? fresh.stack ?? 1) ? s : a, null);
  // The one that can climb higher is the one whose rules hold.
  const { mods, ticks, stack = 1 } = top ?? fresh, next = { ...fresh, ...top && { mods, ticks, stack } };
  // What a zone lends is as strong as the zone, however often someone walks in.
  next.count = Math.min(stack, fresh.zone ? Math.max(had, level) : had + level);
  if (!worn.length || fresh.zone) return next;
  const trauma = [fresh.trauma, ...worn.map(s => s.trauma)].find(t => t?.id && t.kind !== "fumble");
  // What someone already bore on its own does not leave with a spell that only made it worse.
  if (trauma || worn.some(s => !s.hold?.id && !s.zone)) delete next.hold;
  if (trauma) return Object.assign(next, { trauma, rounds: 0, shake: { ...next.shake, on: false } });
  if (worn.some(s => !s.rounds && !s.hits) && !fresh.hits) next.rounds = 0;
  else if (fresh.rounds) next.rounds = Math.max(fresh.rounds, ...worn.map(s => s.left));
  return next;
}

/** Applying a state again renews it, and raises its level if it can go higher. */
async function applyState(log, actor, { name, img, system: given }, source, lines, depth = 0) {
  const guard = R.immunity(actor.system.mods, name);
  if (guard) {
    lines.push({ text: `محصّن من ${name}`, tone: "warn", detail: guard.from });
    return null;
  }
  const olds = ownStates(actor).filter(e => R.same(e.name, name));
  const system = joined(olds, given), { count } = system;
  for (const old of olds) await removeState(log, old);
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [stateData({ name, img, system }, source)]);
  log.push({ op: "add", uuid: effect.uuid });
  const { trauma } = system, tools = T.cures(trauma, isWound(effect, "bleeding") ? "bleeding" : "");
  lines.push({
    text: labelOf(name, count), tone: "state", detail: trauma ? system.description : system.rounds ? R.inRounds(system.rounds) : "حتى يُزال",
    ...tools.length && { effect: effect.uuid, tools }
  });
  await wake(log, actor, "apply", { lines, only: effect, depth });
  return effect;
}

/** Injuries that show on a body, so they show on its token as well. The rest are on the sheet and the bar. */
const SEEN = ["bleeding", "unconscious", "fear", "collapse", "dead"];

export function stateData({ name, img, system }, source = null) {
  return {
    name, img: img || "icons/svg/aura.svg", type: "state",
    showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON[system.trauma?.id && system.trauma.kind !== "fumble" && !SEEN.includes(system.status) ? "NEVER" : "ALWAYS"],
    system: {
      ...system, count: system.count ?? system.level ?? 1, left: system.rounds ?? 0, hitsLeft: system.hits ?? 0, born: currentTurn(), last: "",
      origin: source?.uuid ?? "", originName: source?.name ?? ""
    }
  };
}

async function removeState(log, effect) {
  log.push({ op: "remove", uuid: effect.uuid, parent: effect.parent.uuid, data: effect.toObject() });
  await effect.delete();
}

/* ---------------------------------------- */
/*  Wounds, madness, cracks and bad luck    */
/* ---------------------------------------- */

export const paidHurts = () => game.settings.get("sard", "traumaPaid") ?? true;
const victims = () => game.settings.get("sard", "trauma") ?? "hero";
const rid = () => Math.random().toString(36).slice(2, 12);
const valuesOf = actor => Object.fromEntries(Object.entries(actor.system.resources).map(([id, r]) => [id, r.value]));

/**
 * Half of a resource gone at once leaves its mark: one more of its burden, and a roll on its table.
 * What the table says waits on the card until the GM applies it, changes it or leaves it to the story.
 * @param {number} before        What there was
 * @param {object} [o.memory]    The usage that remembers what was rolled, so luck and gains do not roll it anew
 * @param {string} [o.slot]
 * @param {boolean} [o.forced]   Asked for by hand
 */
async function strain(log, actor, resource, before, lines, { memory = null, slot = "", depth = 0, forced = false } = {}) {
  const now = actor.system.resources[resource];
  if (!R.uses(resource) || depth >= MAX_CHAIN || !(forced || (T.suffers(actor.system, victims()) && T.isGrave(before, now)))) return;
  const burden = Math.min(T.MOST, now.burden + 1), formula = T.tableDice(before, now.max), at = `${slot} ${resource}`;
  if (burden !== now.burden) await change(log, actor, { [`system.resources.${resource}.burden`]: burden });
  lines.push({ text: forced ? R.BURDENS[resource] : `فقد نصف ${R.RESOURCES[resource]} دفعة واحدة. ${R.BURDENS[resource]}`, value: burden, tone: "warn", ...resource === "luck" && { detail: T.jinx(burden) } });
  if (!T.TABLES[resource]) return;
  let thrown = memory?.scars?.[at];
  if (thrown?.table !== formula) thrown = { ...await evaluate(formula), table: formula, place: Math.random(), luck: Math.random() };
  if (memory) (memory.scars ??= {})[at] = thrown;
  const row = T.rowOf(resource, thrown.total), part = T.partOf(row, thrown.place), safe = row.id === "safe";
  const line = { text: `${T.TITLES[resource]}: ${T.nameOf(row, part)}`, value: thrown.total, tone: safe ? "good" : "bad", detail: detail(thrown) };
  if (!safe) line.wound = { id: rid(), at, actor: actor.uuid, resource, pick: `${resource} ${row.id} ${part}`.trim(), text: row.text, luck: thrown.luck, state: "" };
  lines.push(line);
  // What the GM already decided about this very injury holds when the blow is worked out again.
  if (!safe && thrown.decision) lines.push(...await carryOut(log, actor, line, thrown.decision, depth));
}

/**
 * An attack or a test that failed critically. The blow is always rolled, though it lands on
 * nobody, and one result of the table waits for the GM. Once for a card, however many it aimed at.
 */
async function fumble(usage, roll, lines, source, target = null) {
  const { ability: { steps }, item } = usage, at = "fumble";
  if (roll?.grade !== -1 || [usage.lines, ...usage.targets.map(t => t.lines)].flat().some(l => l.wound?.at === at)) return;
  let harm = 0, type = "";
  for (const [index, step] of steps.entries()) {
    if (step.kind !== "damage" || step.to === "self" || step.when === "critical" || R.usesDealt(step.amount)) continue;
    const thrown = await amount({ usage, step, index, part: 1, source, target });
    harm += thrown.total; type ||= step.type;
    lines.push({ text: `ضرر ${step.type} لم يقع`.replace("  ", " "), value: thrown.total, detail: detail(thrown) });
  }
  const thrown = (usage.scars ??= {})[at] ??= await evaluate("1d20"), row = T.rowOf(at, thrown.total);
  const line = {
    text: `${T.TITLES[at]}: ${row.name}`, value: thrown.total, tone: "bad", detail: detail(thrown),
    wound: { id: rid(), at, fumble: true, actor: source.uuid, token: usage.token ?? "", item, harm, type, resource: at, pick: `${at} ${row.id}`, text: row.text, state: "" }
  };
  lines.push(line);
  if (thrown.decision) lines.push(...await carryOut(usage.log, source, line, thrown.decision));
}

/** What a fumble does, once the GM lets it. */
async function slip(log, actor, { token: uuid, item, harm, type }, row, lines, depth) {
  const token = uuid ? await fromUuid(uuid) : null, who = row.who === "ally" ? friendOf(token) : actor;
  if (!who) return void lines.push({ text: "لا حليف على الخريطة يصيبه هذا", tone: "warn" });
  if (who !== actor) lines.push({ text: `أصاب ${nameOf(who)}`, tone: "warn" });
  if (row.half) await hurt(log, who, { total: Math.floor(harm / 2), dice: [], formula: `نصف ${harm}` }, type, null, lines, { depth: depth + 1 });
  if (row.give) await applyState(log, who, T.slipState(row, actor.items.get(item)), null, lines, depth + 1);
  if (row.reveals) for (const e of ownStates(actor).filter(e => R.same(e.name, "مخفي"))) await removeState(log, e);
}

/** The nearest friend still standing on the map. */
function friendOf(token) {
  if (!token) return null;
  const from = center(token), far = t => Math.hypot(center(t).x - from.x, center(t).y - from.y);
  return [...token.parent.tokens].filter(t => t.id !== token.id && t.disposition === token.disposition && !t.hidden && t.actor?.system.resources?.health.value > 0)
    .sort((a, b) => far(a) - far(b))[0]?.actor ?? null;
}

const DECIDED = { apply: "طُبّق التأثير", story: "للقصة فقط، بلا تأثير", cancel: "أُلغيت النقطة" };
/** Do what the GM decided about an injury. Returns what there is to say about it. */
async function carryOut(log, actor, line, { how, pick }, depth = 0) {
  const { wound } = line, lines = [];
  wound.state = how; wound.said = DECIDED[how];
  if (how === "cancel") {
    const at = `system.resources.${wound.resource}.burden`, { burden } = actor.system.resources[wound.resource];
    if (burden) await change(log, actor, { [at]: burden - 1 });
  }
  if (how !== "apply") return lines;
  const { kind, row, part } = T.chosenRow(pick);
  if (pick !== wound.pick) Object.assign(line, { text: `بدلها الراوي: ${T.nameOf(row, part)}` });
  Object.assign(wound, { pick, text: row.text });
  if (wound.fumble) {
    await slip(log, actor, wound, row, lines, depth);
    return lines;
  }
  const found = T.injury(kind, row, part, actor, wound.luck);
  if (found) await applyState(log, actor, found, null, lines, depth + 1);
  else if (row.needs) lines.push({ text: "ليس معه ما يتأذى", tone: "good" });
  return lines;
}

async function decideWound({ message: id, wound: mine, how, pick }, user) {
  if (!user.isGM) throw new Error("قرار الإصابة للراوي");
  const message = game.messages.get(id), usage = foundry.utils.deepClone(message?.system.state ?? {});
  const lists = [usage.lines ?? [], ...(usage.targets ?? []).map(t => t.lines)], at = lists.findIndex(l => l.some(x => x.wound?.id === mine)), list = lists[at], line = list?.find(x => x.wound?.id === mine);
  if (!line || line.wound.state || usage.undone || !(how in DECIDED)) throw new Error("حُسم أمر هذه الإصابة من قبل");
  const actor = await fromUuid(line.wound.actor), from = usage.log.length, decision = { how, pick: pick || line.wound.pick };
  if (!actor) throw new Error("لم أجد الشخصية");
  if ((how === "apply" && (T.chosenRow(decision.pick).kind === "fumble") !== !!line.wound.fumble) || (how === "cancel" && line.wound.fumble)) throw new Error("لا ينفع هذا هنا");
  const part = at ? at - 1 : line.part;
  const said = await carryOut(usage.log, actor, line, decision);
  for (const row of usage.log.slice(from)) if (part !== undefined) row.part ??= part;
  list.splice(list.indexOf(line) + 1, 0, ...said.map(l => ({ ...l, ...!at && part !== undefined && { part } })));
  if (usage.scars?.[line.wound.at]) usage.scars[line.wound.at].decision = decision;
  await save(message, usage);
}

const paper = (kind, name, img, actor) => ({ kind, name, img, actor: actor.uuid, actorName: nameOf(actor), targets: [], lines: [], log: [], undone: false, notes: [] });
const BURDEN_IMG = { health: "skills/wounds/injury-triple-slash-bleed", sanity: "magic/control/hypnosis-mesmerism-eye", mana: "magic/lightning/bolt-forked-blue-yellow", luck: "magic/death/skull-horned-white-purple" };

/** A loss typed by hand, or a mark the table decided on. */
async function strainByRequest({ actor: uuid, resource, before = null }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  const now = actor.system.resources[resource], forced = before === null;
  if (!forced && !(T.suffers(actor.system, victims()) && T.isGrave(before, now))) return;
  const usage = paper("strain", R.BURDENS[resource], `icons/${BURDEN_IMG[resource]}.webp`, actor);
  await strain(usage.log, actor, resource, before ?? now.value, usage.lines, { forced });
  await publish(usage, actor);
}

/** Do something about an injury. */
async function treat({ effect: uuid, how }, user) {
  const effect = await fromUuid(uuid), actor = effect?.parent;
  if (!actor) throw new Error("زالت هذه الإصابة من قبل");
  assertOwner(actor, user);
  const { trauma } = effect.system, cure = T.cures(trauma, isWound(effect, "bleeding") ? "bleeding" : "").find(c => c.how === how);
  if (!cure) throw new Error("لا ينفع هذا الآن");
  const usage = paper("treat", cure.label, effect.img, actor), { log, lines } = usage;
  if (how === "splint") {
    await change(log, effect, { "system.trauma.treated": true });
    lines.push({ text: `ثُبّت ${effect.name}`, tone: "good", detail: T.healing({ ...trauma, treated: true }) });
  } else if (how === "other") {
    const next = T.moved(effect, actor);
    if (!next) throw new Error("ليس معه قطعة أخرى");
    await removeState(log, effect);
    await applyState(log, actor, next, null, lines);
  } else {
    if (how === "wake" && actor.system.resources.health.value <= 0) throw new Error("لا يفيق حتى تعود له صحة");
    await removeState(log, effect);
    lines.push({ text: `زال ${effect.name}`, tone: "good" });
    if (how === "wake") await applyState(log, actor, T.STAGGER(), null, lines);
  }
  await publish(usage, actor);
}

/** A long rest heals one injury: one mark of the first kind there is, and the oldest effect of that kind a rest can heal. */
async function mend(log, actor, lines) {
  const { resources } = actor.system, hurts = kind => ownStates(actor).filter(e => e.system.trauma?.kind === kind && T.mendsAtRest(e.system.trauma));
  // Bad luck is not slept off.
  const kind = T.MENDS.find(r => resources[r].burden) ?? T.MENDS.find(r => hurts(r).length);
  if (!kind) return;
  const { burden } = resources[kind], [effect] = hurts(kind);
  if (burden) {
    await change(log, actor, { [`system.resources.${kind}.burden`]: burden - 1 });
    lines.push({ text: `خفّ ${R.BURDENS[kind]}`, value: burden - 1, tone: "good" });
  }
  // One injury is as many levels as its table gave.
  const less = effect ? effect.system.count - T.sizeOf(effect.system.trauma) : 0;
  if (less > 0) {
    await change(log, effect, { "system.count": less });
    lines.push({ text: `خفّ إلى ${labelOf(effect.name, less)}`, tone: "good" });
  } else if (effect) {
    await removeState(log, effect);
    lines.push({ text: `شُفي من ${effect.name}`, tone: "good" });
  }
}

/* ---------------------------------------- */
/*  Between life and death                  */
/* ---------------------------------------- */

const fallenState = (actor, id = null) => ownStates(actor).find(e => T.isFallen(e) && (!id || e.system.trauma.id === id));

/** Keep whoever has nothing left on the ground, and lift them once they have something again, however either came about. */
export async function watchHealth(actor) {
  const { health } = actor.system.resources ?? {}, state = health && fallenState(actor);
  if (!health || (health.value > 0 ? !state : state || !health.max || victims() === "off" || !T.suffers(actor.system))) return;
  await actor.update({ "system.death.wins": 0, "system.death.fails": 0 });
  if (health.value > 0) for (const effect of ownStates(actor).filter(T.isFallen)) await effect.delete();
  else await applyState([], actor, T.breath(T.scarsOf(actor.system.resources)) ? T.DYING : T.DEAD, null, []);
}

export function registerDeath() {
  Hooks.on("updateActor", (actor, changes) => {
    if (game.user.isActiveGM && changes.system?.resources?.health?.value !== undefined) enqueue(async () => { await watchHealth(actor); await carded(() => loseGrip(actor)); }).catch(error => console.error("سرد |", error));
  });
}

const stillRolling = actor => fallenState(actor, "dying") && actor.system.death.wins < T.WINS;

/** At the start of a turn someone at zero health rolls for their life. The player throws the die. */
async function askDeath(actor) {
  if (!stillRolling(actor)) return;
  const asked = m => m.type === "usage" && m.system.state.kind === "death" && !m.system.state.undone && m.system.state.targets[0].wait && m.system.state.actor === actor.uuid;
  if ([...game.messages.values()].slice(-60).some(asked)) return;
  const usage = deathPaper(actor), [target] = usage.targets;
  if (isPlayers(actor)) target.wait = "roll"; else await throwDeath(usage, target, actor);
  await publish(usage, actor);
}
const deathPaper = actor => {
  const { wins, fails } = actor.system.death;
  return Object.assign(paper("death", "رمية الموت", T.DYING.img, actor), {
    notes: [`نجاح ${wins} من ${T.WINS}`, `بقي له ${T.breath(T.scarsOf(actor.system.resources)) - fails} قبل الموت`],
    targets: [{ actor: actor.uuid, name: nameOf(actor), img: actor.img, wait: null, roll: null, done: false, dealt: 0, lines: [] }]
  });
};

/** The button on the sheet and the play bar, for a table that is not in a fight. */
async function rollDeath({ actor: uuid }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  if (!stillRolling(actor)) throw new Error("لا يحتاج رمية موت");
  const usage = deathPaper(actor);
  await throwDeath(usage, usage.targets[0], actor);
  await publish(usage, actor);
}

async function throwDeath(usage, target, actor) {
  const { log } = usage, { lines } = target;
  Object.assign(target, { wait: null, done: true });
  if (!stillRolling(actor)) return void lines.push({ text: "لم يعد يحتاجها", tone: "good" });
  const held = [], { burden } = actor.system.resources.health, scars = T.scarsOf(actor.system.resources);
  target.roll = await d20({ label: "رمية الموت", value: 0, slip: 1 + actor.system.resources.luck.burden }, null, held);
  R.judge(target.roll, T.DEATH_DC);
  await tumble(held, { actor });
  const { wins, fails, outcome, scar } = T.deathStep(actor.system.death, scars, target.roll.grade);
  await change(log, actor, { "system.death.wins": wins, "system.death.fails": fails });
  if (scar) {
    await change(log, actor, { "system.resources.health.burden": Math.min(T.MOST, burden + 1) });
    lines.push({ text: "خرج منها بجرح", value: Math.min(T.MOST, burden + 1), tone: "warn" });
  }
  if (outcome === "up") {
    await change(log, actor, { "system.resources.health.value": 1 });
    lines.push({ text: "نهض بنقطة صحة", tone: "good" });
  } else if (outcome === "stable") lines.push({ text: "استقرت حاله، ويفيق حين يُعالج", tone: "good" });
  else if (outcome === "dead") await perish(log, actor, lines);
  else lines.push({ text: `نجاح ${wins} من ${T.WINS}، وبقي ${T.breath(scars) - fails} قبل الموت` });
}

async function perish(log, actor, lines) {
  await removeState(log, fallenState(actor, "dying"));
  await applyState(log, actor, T.DEAD, null, []);
  lines.push({ text: `مات ${nameOf(actor)}`, tone: "bad" });
  const fighter = game.combat?.combatants.find(c => c.actor?.uuid === actor.uuid);
  if (fighter) await change(log, fighter, { defeated: true });
}

/** A blow on someone who is already dying costs them a failure, and a critical one costs two. */
async function finish(log, actor, count, lines) {
  if (!fallenState(actor, "dying")) return;
  const fails = actor.system.death.fails + count, left = T.breath(T.scarsOf(actor.system.resources)) - fails;
  // Whoever had settled is dying again.
  await change(log, actor, { "system.death.fails": fails, ...actor.system.death.wins >= T.WINS && { "system.death.wins": 0 } });
  lines.push({ text: "ضُرب وهو يحتضر. إخفاقات", value: count, tone: "warn" });
  if (left <= 0) await perish(log, actor, lines);
}

/** Put an effect on characters, from a drop on a sheet or from the panel of effects. */
async function applyByRequest({ actor: one, actors = [one], effect }, user) {
  for (const uuid of actors) {
    const actor = await fromUuid(uuid), lines = [];
    assertOwner(actor, user);
    if (!await applyState([], actor, effect, null, lines)) throw new Error(`${actor.name}: ${lines[0]?.text ?? "لم يُطبَّق"}`);
  }
}

/** Move a token straight away from (or toward) the user, stopping at walls. */
async function shove(c, direction) {
  const from = c.usage.token ? await fromUuid(c.usage.token) : null;
  const token = c.target?.token ? await fromUuid(c.target.token) : null;
  if (!from || !token || c.step.to === "self") throw new Error("تحتاج رمزًا للمستخدم ورمزًا للهدف على الخريطة");
  const grid = token.parent.grid;
  const a = center(from), b = center(token);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) return;
  const roll = await amount(c);
  let distance = roll.total / grid.distance * grid.size;
  if (direction < 0) distance = Math.min(distance, Math.max(0, length - grid.size));
  const unit = { x: (b.x - a.x) / length * direction, y: (b.y - a.y) / length * direction };

  const at = d => ({ x: b.x + unit.x * d, y: b.y + unit.y * d });
  while (distance > 0 && blocked(token, b, at(distance))) distance -= grid.size / 2;
  if (distance <= 0) return void c.lines.push({ text: "لم يتحرك لأن حاجزًا يمنعه", moved: true });
  await moveCenter(c.usage.log, token, at(distance));
  c.lines.push({ text: direction > 0 ? "دُفع" : "سُحب", value: roll.total, detail: token.parent.grid.units, moved: true });
}

const center = t => ({ x: t.x + t.width * t.parent.grid.size / 2, y: t.y + t.height * t.parent.grid.size / 2 });

/** Walls can only be tested on the scene the GM is looking at. */
const blocked = (token, a, b) => canvas.scene === token.parent && CONFIG.Canvas.polygonBackends.move.testCollision(
  { ...a, elevation: token.elevation }, { ...b, elevation: token.elevation }, { type: "move", mode: "any" });

/** Put a token's center at a point, inside the scene and on its grid. */
async function moveCenter(log, token, point) {
  const { grid, dimensions: { sceneRect: rect } } = token.parent;
  const w = token.width * grid.size, h = token.height * grid.size;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  let to = { x: clamp(point.x - w / 2, rect.x, rect.x + rect.width - w), y: clamp(point.y - h / 2, rect.y, rect.y + rect.height - h) };
  if (!grid.isGridless) to = grid.getSnappedPoint(to, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER });
  to = { x: Math.round(to.x), y: Math.round(to.y) };
  const before = { x: token.x, y: token.y };
  await displace(token, to);
  log.push({ op: "move", uuid: token.uuid, before, after: { x: token.x, y: token.y } });
}

const displace = (token, to) => token.move({ ...to, action: "displace" }, {
  showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true }
});

/** Net change per resource, sent along so every client can show it over the token. */
function resourceDeltas(before, update) {
  const net = {};
  for (const [path, value] of Object.entries(update)) {
    const id = path.match(/^system\.resources\.(\w+)\.(?:value|temp)$/)?.[1];
    if (id) net[id] = (net[id] ?? 0) + value - before[path];
  }
  return net;
}

/** Update a document and remember the values before and after. */
async function change(log, doc, update, how = {}) {
  const before = Object.fromEntries(Object.keys(update).map(p => [p, foundry.utils.getProperty(doc._source, p)]));
  await doc.update(update, { sard: { ...how, numbers: resourceDeltas(before, update) } });
  for (const path of Object.keys(update)) log.push({ op: "set", uuid: doc.uuid, path, before: before[path], after: update[path] });
}

/* ---------------------------------------- */
/*  Undo                                    */
/* ---------------------------------------- */

async function undo({ message: id }, user) {
  if (!user.isGM) throw new Error("التراجع للراوي فقط");
  const message = game.messages.get(id);
  const usage = foundry.utils.deepClone(message?.system.state ?? {});
  if (!usage.log || usage.undone) return;
  usage.conflicts = await reverse(usage.log);
  usage.undone = true;
  await save(message, usage);
}

/** Take back logged changes, newest first. Says what could not be put back as it was. */
async function reverse(log) {
  const conflicts = [];
  for (const entry of log.toReversed()) {
    const doc = await fromUuid(["remove", "gone"].includes(entry.op) ? entry.parent : entry.uuid);
    if (!doc) {
      if (entry.op !== "add") conflicts.push("شيء تغيّر ثم حُذف، فلم أسترجعه");
      continue;
    }
    if (entry.op === "add") await doc.delete();
    else if (entry.op === "gone") {
      const [back] = await doc.createEmbeddedDocuments(entry.kind, [entry.data], { keepId: true }), zone = entry.kind === "Region" ? back.behaviors.find(b => b.type === "zone")?.system : null;
      if (zone) for (const inside of doc.tokens.filter(t => t.actor && t.testInsideRegion(back))) await enterZone(zone, back, inside);
    }
    else if (entry.op === "remove") {
      if (!doc.effects.has(entry.data._id)) await doc.createEmbeddedDocuments("ActiveEffect", [entry.data], { keepId: true });
    } else if (entry.op === "move") {
      if (doc.x === entry.after.x && doc.y === entry.after.y) await displace(doc, entry.before);
      else conflicts.push(`تحرك ${doc.name} بعدها، فبقي في مكانه`);
    } else {
      // Reverse only this usage's share, so later edits are kept.
      const now = foundry.utils.getProperty(doc._source, entry.path);
      if (now !== entry.after && typeof now !== "number") continue;
      const back = now === entry.after ? entry.before : Math.max(0, now + entry.before - entry.after);
      if (now !== entry.after) conflicts.push(`تغيّرت أرقام ${doc.name} بعدها، فعكست أثر هذه البطاقة فقط`);
      await doc.update({ [entry.path]: back });
    }
  }
  return [...new Set(conflicts)];
}

/* ---------------------------------------- */
/*  Turns and reloading                     */
/* ---------------------------------------- */

export function processTurn(actor, phase, turn) {
  return enqueue(async () => {
    if (phase === "start") {
      if (Object.values(actor.system.turn).some(Boolean)) await actor.update({ "system.turn": { action: false, bonus: false, reaction: false } });
      const waiting = actor.items.filter(i => i.type === "ability" && i.system.cooldown.left > 0);
      if (waiting.length) await actor.updateEmbeddedDocuments("Item", waiting.map(i => ({
        _id: i.id, "system.cooldown.left": i.system.cooldown.left - 1
      })));
      await ageMap(actor);
      if (actor.system.resources) await keepUp(actor).catch(error => console.error("سرد |", error));
      if (actor.system.resources) await askDeath(actor);
    }
    for (const effect of actor.system.states.filter(e => e.system.timing === phase)) {
      try {
        await tick(actor, effect, phase, turn);
      } catch (error) {
        console.error("سرد |", error);
        ui.notifications.error(`${effect.name}: ${error.message}`);
      }
    }
  });
}

async function tick(actor, effect, phase, turn) {
  const { rounds, left, ticks, gate, shake, last, born, originName, count } = effect.system;
  // A state gained during this very turn starts counting from the next one.
  if (last === turn || (phase === "end" && born === turn)) return;
  // A body with nothing left has nothing left to bleed.
  if (isWound(effect, "bleeding") && actor.system.resources.health.value <= 0) return;
  const active = R.gateOpen(gate, actor.system.resources) && ticks.some(t => t.on === "turn" && R.timesAt(t, count));
  if (!rounds && !active && !shake.on) return;

  const usage = {
    kind: "tick", effect: effect.uuid, name: labelOf(effect.name, count), img: effect.img, actor: actor.uuid, actorName: nameOf(actor),
    originName, targets: [], lines: [], log: [], undone: false, notes: []
  };
  await wake(usage.log, actor, "turn", { lines: usage.lines, only: effect });
  let free = false;
  if (shake.on && phase !== "enter") {
    usage.test = await d20(actor.system.save(shake.stat));
    free = R.judge(usage.test, shake.dc).success;
    Object.assign(usage.test, { by: "", save: R.SAVES[shake.stat] });
  }
  // One of its own events may have removed it already.
  const worn = () => effect.parent?.effects.has(effect.id);
  if (free && worn()) await shaken(usage, actor, effect);
  if (!worn() || effect.disabled) {}
  else if (rounds && left <= 1) {
    await wake(usage.log, actor, "end", { lines: usage.lines, only: effect });
    if (effect.parent.effects.has(effect.id)) await dismiss(usage.log, effect);
    usage.lines.push({ text: `انتهى ${effect.name}` });
    usage.ended = true;
  } else {
    await change(usage.log, effect, { "system.last": turn });
    if (rounds) await change(usage.log, effect, { "system.left": left - 1 });
  }
  if (usage.lines.length || usage.test) await publish(usage, actor);
}

/** The save against an effect succeeded, by the dice or by luck. It drops a level, and at the first it is gone. */
async function shaken(usage, actor, effect) {
  if (actor) await credit(usage.log, actor, usage.test.save);
  const less = effect?.parent?.documentName === "Actor" ? effect.system.count - 1 : 0;
  if (less > 0) {
    await change(usage.log, effect, { "system.count": less });
    return void usage.lines.push({ text: `خفّ إلى ${labelOf(effect.name, less)}`, tone: "good" });
  }
  if (effect) await dismiss(usage.log, effect);
  usage.lines.push({ text: effect ? `تخلّص من ${usage.name}` : `زال ${usage.name} من قبل` });
}

/** A long rest refills everything; a short one only what is marked for it. */
async function rest({ actor: uuid, long }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  const usage = {
    kind: "rest", name: long ? "راحة طويلة" : "راحة قصيرة", img: "icons/svg/sleep.svg", actor: actor.uuid, actorName: nameOf(actor),
    targets: [], lines: [], log: [], undone: false, notes: []
  };
  if (long) {
    const full = {};
    for (const [id, r] of Object.entries(actor.system.resources)) {
      if (r.temp) full[`system.resources.${id}.temp`] = 0;
    }
    await mend(usage.log, actor, usage.lines);
    // Whatever kept the most of a resource down may just have healed.
    for (const [id, r] of Object.entries(actor.system.resources)) if (r.value < r.max) full[`system.resources.${id}.value`] = r.max;
    if (Object.keys(full).length) await change(usage.log, actor, full);
  }
  let count = 0;
  for (const item of actor.items.filter(i => i.type === "ability")) {
    const { uses, cooldown } = item.system, update = {};
    if (uses.value < uses.max && (uses.rest === "short" || (long && uses.rest === "long"))) update["system.uses.value"] = uses.max;
    if (cooldown.left) update["system.cooldown.left"] = 0;
    if (Object.keys(update).length) { await change(usage.log, item, update); count++; }
  }
  if (long) usage.lines.push({ text: "عادت الموارد إلى أقصاها", tone: "good" });
  usage.lines.push({ text: count ? `تجددت ${count} من القدرات` : "لا شيء يحتاج تجديدًا" });
  await publish(usage, actor);
}

async function reload({ actor: uuid, item: id }, user) {
  const actor = await fromUuid(uuid);
  assertOwner(actor, user);
  const item = actor.items.get(id);
  if (item?.type !== "ability") return;
  const usage = {
    kind: "reload", name: item.name, img: item.img, actor: actor.uuid, actorName: nameOf(actor),
    targets: [], lines: [{ text: "عاد رصيد القدرة", tone: "good" }], log: [], undone: false, notes: []
  };
  await change(usage.log, item, { "system.uses.value": item.system.uses.max, "system.cooldown.left": 0 });
  await publish(usage, actor);
}

/* ---------------------------------------- */
/*  Chat cards                              */
/* ---------------------------------------- */

const CARD = "systems/sard/templates/card.hbs";
const render = usage => foundry.applications.handlebars.renderTemplate(CARD, {
  ...usage,
  description: usage.ability?.description,
  waiting: usage.targets.filter(t => t.wait).map(t => t.name).join("، ")
});

/** Cards of the request being carried out, in the order things started. */
let cards = null;

/** Hold every card until the work is over, so a card never tells what the dice have not shown yet. */
async function carded(work) {
  if (cards) return work();
  const mine = cards = [];
  try { return await work(); } finally {
    cards = null;
    for (const { usage, actor } of mine) await post(usage, actor).catch(error => console.error("سرد |", error));
  }
}

/** Put a card in line. With work, the card shows how that ended, even if it broke halfway. */
async function publish(usage, actor, work = null) {
  if (!cards) return carded(() => publish(usage, actor, work));
  cards.push({ usage, actor });
  await work?.();
}

async function post(usage, actor) {
  return ChatMessage.implementation.create({
    type: "usage", system: { state: usage }, content: await render(usage),
    speaker: ChatMessage.implementation.getSpeaker({ actor, alias: actor.token?.name ?? nameOf(actor) }),
    sound: usage.kind === "ability" && !game.dice3d ? CONFIG.sounds.dice : null
  });
}

async function save(message, usage) {
  await message.update({ content: await render(usage), "system.state": usage });
}
