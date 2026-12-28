/** What the sheet and the play bar show about a character, prepared once for both. */
import * as R from "./rules.mjs";
import * as D from "./data.mjs";
import { heldBy, isWound, lookup } from "./engine.mjs";
import { CONDITIONS, labelOf } from "./presets.mjs";
import { typesOf } from "./spells.mjs";
import { cures, healing } from "./trauma.mjs";

export const { signed } = R;
const escape = text => foundry.utils.escapeHTML(String(text));

/** The number of a roll with where it comes from, and whether anything raises or lowers it now. */
const rolled = ({ value, edge, parts = [] }) => {
  const by = parts.reduce((n, p) => n + (p.kind === "plus" ? p.value : 0), 0);
  return { bonus: signed(value), up: edge > 0, down: edge < 0, shift: by > 0 ? "raised" : by < 0 ? "lowered" : "", why: R.partsText(parts) };
};
/** The three stats, with the skills under each unless they are not going to be shown. */
export function statBlocks(actor, whole = true) {
  const { system } = actor;
  const skills = !whole ? [] : Object.entries(system.skills).map(([id, s]) => {
    return { id, ...s, path: `system.skills.${id}.marked`, ...rolled(system.bonus(s.name, s.stat)) };
  }).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  return Object.entries(R.STATS).map(([id, label]) => {
    const save = { id: "save", save: true, name: R.SAVES[id], stat: id, points: system._source.saves[id], path: `system.marks.${id}`, marked: system.marks[id], ...rolled(system.save(id)) };
    return { id, label, value: system._source.stats[id], ...rolled(R.isExtra(system) ? system.statRoll(id) : system.bonus("", id)), skills: [save, ...skills.filter(s => s.stat === id)] };
  });
}

/** The three things whoever attacks them must reach, whatever they are rolled with. */
export const guards = ({ system }) => Object.keys(R.SAVES).map(id => {
  const { dc, vs, edge, parts } = system.defence(id), by = parts.reduce((n, p) => n + (p.kind === "plus" ? p.value : 0), 0);
  return { id, dc, label: vs, down: edge < 0 || (!edge && by < 0), up: edge > 0 || (!edge && by > 0), tip: `من يهاجم ${vs} يحتاج ${dc} أو أكثر: ${R.BASE}، ${R.partsText(parts.filter(p => p.kind !== "edge"))}${edge ? `، ويرمي ${edge > 0 ? "بعقوبة" : "بأفضلية"}` : ""}` };
});

/** Set or clear the tick a button stands for. */
export function toggleMark(actor, el) {
  const { path } = el.dataset, doc = path === "system.marked" ? actor.items.get(el.closest("[data-id]").dataset.id) : actor;
  return doc.update({ [path]: !foundry.utils.getProperty(doc, path) });
}

/** Raise or lower the level of an effect someone wears. Below the first it is gone. */
export function climb(effect, by) {
  const { count, stack } = effect.system, next = Math.min(stack, count + by);
  return next < 1 ? effect.delete() : next === count ? null : effect.update({ "system.count": next });
}

/** The skill a button stands for: one the character learned, or the save under a stat. */
export const skillOf = (actor, { id, stat }) => id === "save" ? { name: R.SAVES[stat], stat } : actor.system.skills[id];

export const states = actor => [...actor.allApplicableEffects()].filter(e => e.type === "state" && !e.isSuppressed).map(e => ({
  id: e.id, name: labelOf(e.name, e.system.count), img: e.img, off: e.disabled, own: e.parent === actor,
  left: e.system.rounds ? e.system.left : null, count: e.system.count > 1 ? e.system.count : null, levels: e.system.stack > 1, top: e.system.count >= e.system.stack, from: e.system.originName || (e.parent === actor ? "" : e.parent.name),
  tip: () => effectTip(e, e.system.left), kind: e.system.trauma.kind === "fumble" ? "" : e.system.trauma.kind, heals: healing(e.system.trauma), cures: e.parent === actor ? cures(e.system.trauma, isWound(e, "bleeding") ? "bleeding" : "") : []
}));

const HURTS = { health: "الجروح", sanity: "الجنون", mana: "الشروخ" };
const hurtsHere = () => Object.entries(HURTS).filter(([id]) => R.uses(id));
/** The same effects in order: what is urgent, injuries by their table, what passes, and what gear and abilities lend. */
export function arranged(actor) {
  const all = states(actor), { resources } = actor.system, lent = new Map();
  // Two rings that lend the same thing are one line.
  for (const e of all.filter(e => !e.own)) {
    const key = `${R.key(e.name)} ${e.off}`, before = lent.get(key);
    if (before) before.from = `${before.from}، ${e.from}`; else lent.set(key, { ...e });
  }
  const own = all.filter(e => e.own);
  return [
    { id: "death", label: "بين الحياة والموت", list: own.filter(e => e.kind === "death") },
    ...hurtsHere().map(([id, label]) => ({ id, label, marks: resources[id].burden, list: own.filter(e => e.kind === id) })),
    { id: "passing", label: "مؤقتة", list: own.filter(e => !e.kind && e.left !== null) },
    { id: "lasting", label: "تبقى حتى تُزال", list: own.filter(e => !e.kind && e.left === null) },
    { id: "lent", label: "من القدرات والمعدات", list: [...lent.values()] }
  ].filter(g => g.list.length);
}

/** For small places: every table of injuries is one mark with a number, and its card names them all. */
export function brief(actor) {
  const all = states(actor).filter(e => e.own || e.left);
  const hurts = hurtsHere().flatMap(([id, label]) => {
    const mine = all.filter(e => e.kind === id);
    return mine.length ? [{ id: `hurt-${id}`, hurt: true, own: true, off: false, left: null, name: label, img: mine[0].img, count: mine.length > 1 ? `×${mine.length}` : null, from: "", cures: [], tip: tip(`<header><img src="${escape(mine[0].img)}" alt=""><div><h3>${label}</h3></div></header>${list(mine.map(e => fact(e.name, e.heals)))}`) }] : [];
  });
  return [...hurts, ...all.filter(e => !(e.kind in HURTS))];
}

/** What this character keeps going with mana, each with the button that ends it. */
export const held = actor => heldBy(actor).map(({ id, name, img, cost, left, on }) => ({
  id, name, img, cost, tip: tip(`<header><img src="${escape(img)}" alt=""><div><h3>${escape(name)}</h3><p>قائم بماناه</p></div></header>${list([fact("يأخذ أول كل دور", `<span class="cost mana">${R.priced({ amount: cost, resource: "mana" })}</span>`), ...left ? [fact("بقي", R.inRounds(left))] : [], ...on.length ? [fact("على", escape(on.join("، ")))] : []])}<footer>انقر لتطفئه</footer>`)
}));

/** The card of an effect: one being worn, with the rounds it has left, or one that is ready to be. */
export const effectTip = ({ name, img, system }, left = null, level = system.count ?? system.level ?? 1) => tip(`<header><img src="${escape(img)}" alt=""><div><h3>${escape(labelOf(name, level))}</h3>${system.rounds ? `<p>${left === null ? "يدوم" : "بقي"} ${R.inRounds(left ?? system.rounds)}</p>` : ""}</div></header>
    ${system.description ? `<p>${escape(system.description)}</p>` : ""}${list(changeFacts({ ...system, ...R.atLevel(system, level) }))}${level < (system.stack ?? 1) ? `<p>الدرجة ${level + 1}</p>${list(changeFacts({ ...R.atLevel(system, level + 1), gate: system.gate }))}` : ""}`);

/** One line per thing an effect does: "السرعة +10", "مقاومة نار +3", "ضرر حمض كل دور 1d4". */
export function changes({ mods = [], ticks = [], gate, stack = 1, shake, status, look }) {
  const when = gate?.percent ? ` إذا بلغ ${R.RESOURCES[gate.resource]} ${gate.percent}٪` : "";
  const said = [];
  const say = (name, value, tone) => said.push({ name, value: String(value), tone });
  for (const { kind, key, value, per } of mods) {
    if (!D.MODS[kind] || R.pointless({ mods: [{ kind, key }] })) continue;
    const scope = D.KEYS[kind] ? key.trim() : "", each = per && per !== "none" ? ` ${D.PER[per]}` : "";
    const percent = ["taken", "dealt", "pace"].includes(kind);
    const name = kind === "ban" ? scope ? `قدرات «${scope}»` : "كل القدرات"
      : kind === "immune" ? `تأثير «${scope}»`
      : kind === "max" ? `أقصى ${scope || "كل الموارد"}`
      : kind === "edge" ? `${value < 0 ? "عقوبة" : "أفضلية"} ${scope || "كل الرميات"}`
      : kind === "resist" && !scope ? "مقاومة كل ضرر عدا المعنوي"
      : kind === "cost" ? `تكلفة ${scope || "القدرات"}`
      : kind === "stat" && scope ? scope : kind === "roll" ? scope || "كل الرميات" : kind in ON ? ON[kind] : [D.MODS[kind].replace(" ٪", ""), scope].filter(Boolean).join(" ");
    const shown = kind === "ban" ? "ممنوعة" : kind === "immune" ? "لا يصيبه" : percent ? `${value}٪` : ltr(signed(value));
    say(`${name}${each}${when}`, shown, MEANS[kind]?.(value) ?? (value < 0 ? "bad" : "good"));
  }
  for (const t of R.ticksHere(ticks)) {
    const what = {
      damage: harm(t), heal: "شفاء", temp: `${R.RESOURCES[t.resource]} مؤقتة`,
      gain: `زيادة ${R.RESOURCES[t.resource]}`, lose: `نقص ${R.RESOURCES[t.resource]}`,
      effect: `يطبّق «${t.name}»`, remove: t.name ? `يزيل «${t.name}»` : "يزول", ability: `يستخدم «${t.name}»`
    }[t.kind];
    const other = t.who === "other", kind = ["heal", "gain", "temp", "ability"].includes(t.kind) ? "good" : ["damage", "lose"].includes(t.kind) ? "bad" : "";
    say(`${what} ${WHEN[t.on]}${other ? " لخصمه" : ""}${when}`, D.WORDED.includes(t.kind) ? "" : ltr(escape(t.amount.replace(/[[\]]/g, ""))), other && kind ? kind === "bad" ? "good" : "bad" : kind);
  }
  if (stack > 1) say("أعلى درجة", stack, "");
  if (shake?.on) say(`يتخلص منه برمية ${escape(shake.skill || R.SAVES[shake.stat])}`, shake.dc ? `ضد ${shake.dc}` : "كل دور", "");
  if (status && !CONDITIONS.some(c => c.id === status)) say("حالته", D.STATUSES[status] ?? escape(status), "");
  if (look?.img) say("يغيّر صورة الرمز", "", "");
  if (look && look.scale !== 1) say("حجم الرمز", ltr(`×${look.scale}`), "");
  if (look?.sense) say("يحس بمن حوله حتى", look.sense, "good");
  if (look?.light) say("يضيء حوله", look.light, "");
  return said;
}
/** Damage that wears down the mind instead of the body says so. */
const harm = ({ type, resource }) => ["ضرر", type, resource && resource !== "health" ? `في ${R.RESOURCES[resource]}` : ""].filter(Boolean).join(" ");
export const ltr = text => `<span dir="ltr">${text}</span>`;
const WHEN = { turn: "كل دور", apply: "حين يبدأ", end: "حين ينتهي", hurt: "إذا تضرر", hit: "إذا ضرب", down: "إذا نفدت صحته" };
const ON = { aimed: "كل من يهاجمه", hunted: "من وسمه حين يهاجمه", exposed: "أفضلية كل من يهاجمه", marked: "أفضلية من وسمه عليه" };
/** Where a bigger number is not simply better. */
const worse = v => v > 0 ? "bad" : "good";
const MEANS = { taken: v => v > 100 ? "bad" : "good", dealt: v => v < 100 ? "bad" : "good", pace: v => v < 100 ? "bad" : "good", marked: worse, hunted: worse, exposed: worse, aimed: worse, cost: worse, ban: () => "bad", immune: () => "good" };
const changeFacts = effect => changes(effect).map(c => fact(c.name, `<b class="${c.tone}">${c.value}</b>`));

/** Abilities that only open a window, where what they do is decided each time. */
const OPENS = ["open", "drill"];
/** Every ability, in the order the player arranged. */
export function abilities(actor) {
  const { system } = actor;
  return actor.items.filter(i => i.type === "ability").sort((a, b) => a.sort - b.sort).map(item => {
    const s = item.system;
    const opens = OPENS.includes(s.weave.mode) && s.weave.mode;
    const blocked = R.blocker(system, s.options.length ? R.chosen(s, s.options[0].name) : s, item.id);
    return {
      id: item.id, name: item.name, img: item.img, path: "system.marked", marked: s.marked, action: s.action, actionLabel: D.ACTIONS[s.action], tags: R.tagsOf(s.tags),
      costs: R.fitted(s).costs.filter(c => c.amount && !c.option && !c.per), uses: s.uses.max ? s.uses : null, wait: s.cooldown.left,
      canReload: s.cooldown.left > 0 || s.uses.value < s.uses.max, reloadLabel: D.ACTIONS[s.uses.reload],
      opens, passive: s.action === "passive" || (!s.steps.length && !opens), blocked, spent: !!system.turn[s.action],
      switchable: s.toggle, off: s.toggle && !s.equipped,
      gist: gist(actor, item), tip: () => abilityTip(actor, item, blocked)
    };
  });
}

/* ---------------------------------------- */
/*  Hover cards                             */
/* ---------------------------------------- */

const tip = html => `<div class="sard sard-tip" dir="rtl">${html}</div>`;
const list = facts => facts.length ? `<dl>${facts.join("")}</dl>` : "";
const fact = (name, value) => `<div><dt>${escape(name)}</dt><dd>${value}</dd></div>`;

/**
 * "15–36" for a damaging or healing step: all of it, however many blows or shots
 * it takes, with what the character's effects add to each. `each` says what one does.
 */
function amount(actor, step, { check, target, tags, steps }) {
  if (R.usesDealt(step.amount)) return { all: escape(step.amount.replace(/[[\]]/g, "")), each: "" };
  const shots = R.isPersonal(step.amount) ? target.split || 1 : 0, blows = check.kind === "attack" && step.to !== "self" ? check.times : 1;
  const worth = (n, extra = true) => step.kind === "damage" ? R.mitigate(n, step.type, { sourceMods: actor.system.mods.filter(m => extra || m.kind !== "extra"), tags: R.tagsOf(tags) }).due : n;
  const range = (share, times = 1, extra = true) => {
    const [low, high] = R.span(R.formula(R.amountOf(step, check, actor.system, steps), lookup(actor, { share }))).map(n => worth(n, extra) * times);
    return low === high ? `${low}` : `<span dir="ltr">${low}–${high}</span>`;
  };
  try {
    if (shots > 1) return { all: range(shots), each: `${shots} × ${range(1, 1, false)}` };
    return { all: range(1, blows), each: blows > 1 ? `${blows} × ${range(1)}` : "" };
  } catch { return { all: escape(step.amount), each: "" }; }
}
const whole = ({ all, each }) => each ? `${all} <small>(${each})</small>` : all;

/** The one number that matters most, for a compact row. */
function gist(actor, { system, effects }) {
  const { steps } = R.fitted(system);
  const step = steps.find(s => s.kind === "damage") ?? steps.find(s => ["heal", "temp"].includes(s.kind)) ?? steps.find(s => s.kind === "gain");
  if (!step) {
    const [change] = [...steps.filter(s => s.kind === "effect").map(s => s.effect), ...[...effects].map(e => e.system)].flatMap(changes);
    return change ? { kind: change.tone, text: ltr(change.value), type: change.name } : null;
  }
  return { kind: step.kind, text: amount(actor, step, system).all, type: step.kind === "damage" ? step.type : step.kind === "heal" ? "شفاء" : step.kind === "gain" ? R.RESOURCES[step.resource] : "مؤقت" };
}

export function reach(t) {
  const range = t.range ? `ضمن ${t.range}` : "بلا حد للمدى";
  return {
    single: `هدف واحد ${range}`, multi: `حتى ${t.count} أهداف ${range}`, self: "المستخدم نفسه",
    circle: `دائرة نصف قطرها ${t.size} ${range}`, burst: `دائرة نصف قطرها ${t.size} حول المستخدم`,
    cone: `مخروط طوله ${t.size}`, line: `خط طوله ${t.size}`,
    dash: `كل من في طريق اندفاع حتى ${t.size}`, path: "كل من يمر به المسار المرسوم", point: `موضع ${range}`
  }[t.kind];
}

/** Who rolls what against what. */
function rollText({ check }) {
  if (check.kind === "none") return "";
  const versus = check.fixed || check.kind === "test" ? check.dc : R.AGAINST[check.against], n = Math.abs(check.edge), word = check.edge > 0 ? ["بأفضلية", "بأفضليتين", "أفضليات"] : ["بعقوبة", "بعقوبتين", "عقوبات"], edge = n ? `، ${n < 3 ? word[n - 1] : `بـ ${n} ${word[2]}`}` : "";
  return `ترمي ${check.skill || R.STATS[check.stat]}${check.aim ? ` ${signed(check.aim)}` : ""} ضد ${versus}${edge}`;
}

/** Who an extra row is for, when it is not for everyone. */
function conditionText({ conditions = [], any }) {
  if (!conditions.length) return "";
  const [first] = conditions, names = conditions.map(c => c.name);
  if (conditions.length === 1 && first.test === "below" && first.who === "target") return `، على من ${R.RESOURCES[first.resource]} عنده ${first.percent}٪ أو أقل`;
  if ((any || names.length === 1) && conditions.every(c => c.who === "target" && c.test === "has")) return `، على من هو ${escape(names.slice(0, 3).join(" أو "))}${names.length > 3 ? " وما يشبهها" : ""}`;
  return "، بشرط";
}

/** The card shown on hover, and beside the ability while it is being edited. */
export function abilityTip(actor, item, blocked = null, footer = true) {
  const s = R.fitted(item.system);
  const facts = [];
  const costs = s.costs.filter(c => c.amount).map(c => `<span class="cost ${c.resource}">${R.priced(c)}${c.per ? ` لكل ${c.per}` : ""}${c.option ? ` (${escape(c.option)})` : ""}</span>`);
  const opens = OPENS.includes(s.weave.mode);
  if (costs.length || opens) facts.push(fact("التكلفة", opens ? s.weave.mode === "drill" ? "حسب التقنية وشدتها" : "حسب التعويذة وشدتها" : costs.join("، ")));
  if (s.uses.max) facts.push(fact("الرصيد", `${s.uses.value} من ${s.uses.max}`));
  if (s.action !== "passive" && !opens) facts.push(fact("الاستهداف", escape(reach(s.target))));
  const ranged = s.options.filter(o => o.range);
  if (ranged.length) facts.push(fact("المدى", escape(ranged.map(o => `${o.name} ${o.range}`).join("، "))));
  const roll = rollText(s, actor);
  if (roll) facts.push(fact("الرمية", escape(roll)));
  for (const step of s.steps) {
    const option = step.option ? ` (${escape(step.option)})` : "";
    if (step.kind === "damage") facts.push(fact(`ضرر${option}`, `<b class="bad">${whole(amount(actor, step, s))}</b> ${escape(step.type)}${step.resource === "health" ? "" : ` في ${R.RESOURCES[step.resource]}`}${step.when === "graze" ? "، ونصفه إن أخطأت" : ""}${step.pierce ? `، ويتجاهل ${step.pierce} من المقاومة` : ""}${conditionText(step)}`));
    else if (step.kind === "heal") facts.push(fact(`شفاء${option}`, `<b class="good">${whole(amount(actor, step, s))}</b>${step.when === "graze" ? "، ونصفه عند الفشل" : ""}`));
    else if (["gain", "lose"].includes(step.kind)) facts.push(fact(`${step.kind === "gain" ? "زيادة" : "نقص"} ${R.RESOURCES[step.resource]}${option}`, `<b class="${step.kind === "gain" ? "good" : "bad"}">${whole(amount(actor, step, s))}</b>${step.when === "graze" ? "، ونصفه عند الفشل" : ""}`));
    else if (["push", "pull"].includes(step.kind)) facts.push(fact(step.kind === "push" ? "يدفعه" : "يسحبه", `${whole(amount(actor, step, s))} أقدام`));
    else if (step.kind === "remove" && step.name) facts.push(fact("يزيل", escape(step.name)));
    else if (step.kind === "summon") facts.push(fact("يستدعي", `${escape(step.effect.name || step.name)}${step.effect.rounds ? `، ${R.inRounds(step.effect.rounds)}` : ""}`), ...R.key(step.amount) ? [fact("صحته", whole(amount(actor, step, s)))] : [], ...step.type ? [fact("ضرره", escape(step.type))] : [], ...changeFacts(step.effect));
    else if (step.kind === "dispel") facts.push(fact("يبطل", "السحر الذي يرد عليه"));
    else if (step.kind === "temp") facts.push(fact(`${R.RESOURCES[step.resource]} مؤقتة${option}`, whole(amount(actor, step, s))));
    else if (["table", "chain"].includes(step.kind)) facts.push(fact(`${step.kind === "table" ? "عشوائي من" : "تستدعي"}${option}`, escape(step.name)));
    else if (["effect", "zone"].includes(step.kind)) facts.push(fact(step.when === "critical" ? "عند الحسم" : D.STEPS[step.kind], `${escape(labelOf(step.effect.name, step.effect.level))}${step.effect.rounds ? `، ${R.inRounds(step.effect.rounds)}` : ""}`), ...changeFacts({ ...step.effect, ...R.atLevel(step.effect, step.effect.level) }));
  }
  if (s.steps.some(x => x.kind === "wall")) facts.push(fact("جدار", `حتى ${s.target.size}${(n => n ? `، ${R.inRounds(n)}` : "")(s.steps.find(x => x.kind === "wall").effect.rounds)}`));
  if (s.steps.some(x => x.kind === "travel")) facts.push(fact("ينتقل", "إلى حيث يشير"));
  if (s.upkeep) facts.push(fact("استمرارها", `<span class="cost mana">${R.priced({ amount: s.upkeep, resource: "mana" })}</span> أول كل دور لك، حتى تطفئها`));
  if (s.quiet) facts.push(fact("الرد عليها", "لا يُرد عليها"));
  if (s.safe) facts.push(fact("المتربصون", "لا يضربون ملقيها"));
  if (s.guard) facts.push(fact("إبطالها", `بعقوبة ${s.guard}`));
  const lasting = [...item.effects].flatMap(e => changeFacts(e.system));
  const passive = s.action === "passive" || (!s.steps.length && !opens);
  return tip(`<header><img src="${escape(item.img)}" alt=""><div><h3>${escape(item.name)}</h3><p>${[D.ACTIONS[s.action], ...R.tagsOf(s.tags)].map(escape).join(" · ")}</p></div></header>
    ${s.description ? `<p>${escape(s.description)}</p>` : ""}${list(facts)}
    ${lasting.length ? `<h4>${s.toggle ? s.equipped ? "أثره الدائم" : "أثره حين يُفعَّل" : "أثره الدائم"}</h4>${list(lasting)}` : ""}
    ${blocked ? `<p class="blocked">${escape(blocked)}</p>` : ""}${footer ? `<footer>${passive ? "" : "انقر للاستخدام، "}باليمين للتعديل</footer>` : ""}`);
}

const PART_NAMES = { rune: "غائرة", gesture: "إيماءة", inflection: "متغير", art: "فن", technique: "تقنية", knack: "متغير" };
const keeps = ({ upkeep }) => `${upkeep}٪ من ثمن الشدة أول كل دور، وأقله مانا واحدة`;
const knackText = ({ kind, value }) => D.SIMPLE[kind] ? D.KNACKS[kind] : `${D.KNACKS[kind]}: ${value}`;
/** A rune, a gesture or an inflection, as a tile with a card. `reason` says why it cannot join the spell. */
export function part(item, reason = "") {
  const { id, name, img, type, system: s } = item, facts = [], say = (n, v) => v && facts.push(fact(n, escape(v)));
  let gist = "";
  if (type === "rune") {
    const heals = s.way === "heal", dark = typesOf(item, true).join("، ");
    gist = heals ? `تشفي ${R.RESOURCES[s.resource]}` : typesOf(item).join("، ") + (s.resource === "health" ? "" : ` في ${R.RESOURCES[s.resource]}`);
    say(heals ? "تشفي" : "ضررها", heals ? R.RESOURCES[s.resource] : gist);
    if (heals && dark) say("وإن قُلبت", `ضرر ${dark}`);
    say("ترميها بـ", s.skill || R.STATS[s.stat]);
    if (!heals || dark) say("يصدها", `${R.AGAINST[s.against]}، إلا إن قالت الإيماءة غيره`);
    say("ضدها", s.opposed);
    for (const [label, m] of [["نعمتها لمن يلبسها", s.boon], ["في هالتها", heals ? null : s.haze]]) if (R.key(m?.name)) facts.push(fact(label, escape(m.name)), ...changeFacts(m));
    for (const [label, m] of [["أثرها عند الحسم، أو بالقبضة", s.mark], ["وهي مقلوبة", s.darkMark]]) if (R.key(m.name) && (m === s.mark || heals)) facts.push(fact(label, `${escape(m.name)}${s.mastered ? "" : " <small>(الحسم يحتاج الإتقان)</small>"}`), ...changeFacts(m));
  } else if (type === "gesture") {
    gist = s.form === "now" ? reach(s.target) : D.FORMS[s.form];
    say("تكلفتها", `${s.cost} مانا، وتتضاعف مع كل درجة شدة${s.most ? ` حتى ${s.most}` : ""}`);
    say("الفعل", D.ACTIONS[s.action]);
    if (s.form !== "now") say("شكلها", D.FORMS[s.form]);
    if (s.target.kind !== "self") say("الاستهداف", reach(s.target));
    if (["wall", "blink"].includes(s.form)) say(s.form === "wall" ? "طول الجدار" : "المدى", `${s.value}، و${s.step} لكل درجة`);
    if (s.form !== "sense" && R.key(s.dice)) facts.push(fact(s.form === "summon" ? "صحة الكائن" : s.form === "wall" ? "لمن يقف عنده" : "المقدار", `${ltr(escape(s.dice))}${R.key(s.per) ? ` <small>ثم ${ltr(`+${escape(s.per)}`)} لكل درجة</small>` : ""}`));
    if (s.form === "now") say("إن آذت", D.CONTESTS[s.check]);
    if (s.against) say("يصدها", R.AGAINST[s.against]);
    if (s.form === "summon" && R.key(s.elder)) say("كائن أعظم", `من الشدة ${s.elderAt}`);
    if (s.rounds) say("تبقى", R.inRounds(s.rounds));
    if (s.upkeep && R.uses("mana")) say("استمرارها", keeps(s));
  } else if (type === "art") {
    gist = [s.trait, s.weapons].filter(R.key).join(" · ");
    say("أسلحته", s.weapons);
    say("يُرمى بـ", `${s.skill || R.STATS[s.stat]}، أو ما يُرمى به السلاح`);
    say(s.trait ? `«${s.trait}» دائمًا` : "دائمًا", s.changes.map(knackText).join("، "));
    if (R.key(s.mark.name)) facts.push(fact("عند الحسم", `${escape(s.mark.name)}${s.mastered ? "" : " <small>(يحتاج الإتقان)</small>"}`), ...changeFacts(s.mark));
    say("بلا سلاح مسجل", `${s.dice} ${s.type}`);
  } else if (type === "technique") {
    gist = s.description;
    say("تكلفتها", `${s.cost} مانا، وتتضاعف مع كل درجة شدة${s.most ? ` حتى ${s.most}` : ""}`);
    say("الفعل", D.ACTIONS[s.action]);
    if (s.distance !== "any") say("تحتاج", D.DISTANCES[s.distance]);
    if (R.key(s.needs)) say("تصلح لـ", R.tagsOf(s.needs).join(" أو "));
    if (s.form === "strike") {
      say("الاستهداف", s.target.range || !["single", "multi", "circle"].includes(s.target.kind) ? reach(s.target) : s.target.kind === "multi" ? `حتى ${s.target.count} أهداف في مدى السلاح` : s.target.kind === "circle" ? `دائرة نصف قطرها ${s.target.size} في مدى السلاح` : "هدف واحد في مدى السلاح");
      say("الضرر", `${s.times > 1 ? `${s.times} ضربات بنرد سلاحك وحده` : "ضرر سلاحك"}${s.first ? ` + ${s.first} نرد` : ""}${s.lighter || s.times > 1 ? "، والنرد أصغر درجة" : ""}`);
      say("كل درجة شدة", `+ ${D.GROWTHS[s.grows]}`);
      if (s.check === "graze") say("من أفلت", "ناله النصف");
      if (s.against) say("يصدها", R.AGAINST[s.against]);
      if (R.key(s.mark.name)) facts.push(fact("إن أصابت", escape(s.mark.name)), ...changeFacts(s.mark));
    } else {
      if (s.form === "tactic" || s.target.kind === "point") say("الاستهداف", reach(s.target));
      if (s.form === "tactic" && s.check !== "none") say("يصدها", s.against ? R.AGAINST[s.against] : "ما يقوله الفن");
      say({ guard: "يخفف من الضربة", stance: "يزيد كل ضربة من نوع سلاحك", step: "", tactic: s.gives === "none" ? "" : D.GIVES[s.gives] }[s.form], s.value ? `${s.value}، و${s.step} لكل درجة` : "");
      if (["stance", "tactic"].includes(s.form) && R.key(s.mark.name)) facts.push(fact(s.form === "stance" ? "يلبس" : "يترك", escape(s.mark.name)), ...changeFacts(s.mark));
      if (s.rounds) say("تبقى", R.inRounds(s.rounds));
      if (s.upkeep && R.uses("mana")) say("استمرارها", keeps(s));
    }
  } else {
    gist = s.description;
    const saves = s.cost < 0 || s.share < 0, least = Math.abs(s.cost), part = Math.abs(s.share);
    say("تكلفته", !least && !part ? "بلا زيادة" : `${saves ? "يوفر" : "يزيد"} ${[least && `${least} مانا`, part && `${part}٪ من ${saves ? "الثمن كله" : "ثمن الشدة"}`].filter(Boolean).join("، أو ")}${least && part ? " إن كان أكثر" : ""}`);
    if (s.stack > 1) say("يتكرر", `حتى ${s.stack} مرات`);
  }
  return {
    id, name, img, type, gist, mastered: !!s.mastered, color: s.color ?? "var(--gold)", cost: ["gesture", "technique"].includes(type) ? s.cost : ["inflection", "knack"].includes(type) && s.cost ? ltr(signed(s.cost)) : null,
    tip: tip(`<header><img src="${escape(img)}" alt=""><div><h3>${escape(name)}</h3><p>${PART_NAMES[type]}${s.mastered ? " · متقنة" : ""}${s.basic ? type === "technique" ? " · يعرفها كل محارب" : " · يعرفها كل ملقٍ" : ""}</p></div></header>
      ${s.description ? `<p>${escape(s.description)}</p>` : ""}${list(facts)}${s.source ? `<p class="where">أين يُتعلم: ${escape(s.source)}</p>` : ""}${reason ? `<p class="blocked">${escape(reason)}</p>` : ""}`)
  };
}

/** Someone in the turn order. Health and defences are given only to those who may know them. */
export const fighterTip = ({ name, img, look, health, guards: walls, states: on, turn }) => tip(`<header><img src="${escape(img)}" alt=""><div><h3>${escape(name)}</h3><p>${look}${turn ? " · دوره الآن" : ""}</p></div></header>
  ${list([health && fact("الصحة", ltr(`${health.value} / ${health.max}${health.temp ? ` +${health.temp}` : ""}`)), ...(walls ?? []).map(g => fact(g.label, g.dc)), ...on.map(e => fact(e.name, e.left ? `بقي ${e.left}` : ""))].filter(Boolean))}`);

/**
 * Foundry shows these cards itself; text is escaped where they are built. One given as a function is written only when it is
 * pointed at, since the bar is drawn again with every blow and few of its cards are ever read.
 */
export function bindTips(root, cards) {
  for (const el of root.querySelectorAll("[data-tip]")) {
    const card = cards[el.dataset.tip];
    if (!card) continue;
    const write = () => Object.assign(el.dataset, { tooltipHtml: typeof card === "function" ? card() : card, tooltipClass: "sard-tooltip" });
    if (typeof card !== "function") { write(); continue; }
    // Both come before the event that Foundry opens a tooltip for.
    for (const name of ["pointerover", "focusin"]) el.addEventListener(name, write, { once: true });
  }
}
