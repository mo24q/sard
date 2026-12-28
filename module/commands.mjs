/** What an assistant may do to the characters of the open world: read them briefly, change them, make them, and take it back. */
import { RESOURCES, SAVES, STATS, half, isExtra, isPlain, key, same } from "./rules.mjs";
import { barsOf } from "./vitals.mjs";
import { groupText, groups, membersOf } from "./party.mjs";
import * as D from "./data.mjs";
import { tokenOf } from "./documents.mjs";
import { characters, sure } from "./common.mjs";
import { nameOf, tokenName } from "./cards.mjs";
import { backUp, original } from "./library.mjs";
import { basic, strays } from "./check.mjs";

const MODELS = { ability: D.AbilityData, rune: D.RuneData, gesture: D.GestureData, inflection: D.InflectionData, art: D.ArtData, technique: D.TechniqueData, knack: D.KnackData, effect: D.EffectData, skillPack: D.SkillPackData };
const fieldsOf = type => MODELS[type].defineSchema();
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
const fail = text => { throw new Error(text); };

/* ---------------------------------------- */
/*  Reading and writing by the schema       */
/* ---------------------------------------- */

const isList = field => !!field.element;
/** What a field holds when nobody has said otherwise. */
export function blank(field) {
  if (field.fields) return Object.fromEntries(Object.entries(field.fields).map(([k, f]) => [k, blank(f)]));
  if (isList(field)) return [];
  return typeof field.initial === "function" ? field.initial() : field.initial;
}

/** Everything wrong with a change, before any of it is saved. */
export function inspect(field, value, path, wrong = []) {
  if (field.fields) {
    if (!isObject(value)) wrong.push(`${path}: يلزم كائن`);
    else for (const [k, v] of Object.entries(value)) {
      if (field.fields[k]) inspect(field.fields[k], v, path ? `${path}.${k}` : k, wrong);
      else wrong.push(`${path ? `${path}.` : ""}${k}: حقل غير معروف. المتاح: ${Object.keys(field.fields).join(", ")}`);
    }
  } else if (isList(field)) {
    if (!Array.isArray(value) && !(isObject(value) && Object.keys(value).every(k => /^\d+$/.test(k)))) wrong.push(`${path}: يلزم قائمة، أو كائن مفاتيحه أرقام الصفوف`);
    else for (const [k, v] of Object.entries(value)) if (v !== null || Array.isArray(value)) inspect(field.element, v, `${path}.${k}`, wrong);
  } else if (field.choices) {
    if (!field.choices.includes(value)) wrong.push(`${path}: «${value}» ليست من: ${field.choices.join(", ")}`);
  } else {
    const kind = typeof blank(field);
    if (typeof value !== kind) wrong.push(`${path}: يلزم ${{ number: "رقم", string: "نص", boolean: "true أو false" }[kind]}`);
    else if (kind === "number" && (!Number.isFinite(value) || (field.integer && !Number.isInteger(value)) || value < (field.min ?? -Infinity))) wrong.push(`${path}: رقم غير مقبول${field.min !== undefined ? `، وأقله ${field.min}` : ""}`);
  }
  return wrong;
}

/** The value after a change. A list is replaced whole, or row by row when its rows are named by number; a row that is null goes. */
export function merge(field, now, change) {
  if (field.fields) return Object.fromEntries(Object.entries(field.fields).map(([k, f]) => [k, k in change ? merge(f, now?.[k] ?? blank(f), change[k]) : now?.[k] ?? blank(f)]));
  if (!isList(field)) return change;
  if (Array.isArray(change)) return change.map(row => merge(field.element, blank(field.element), row));
  const rows = [...now];
  for (const [i, row] of Object.entries(change).sort(([a], [b]) => a - b)) {
    if (row === null) rows[i] = null;
    else if (i > rows.length) fail(`الصف ${i} بعيد، والتالي ${rows.length}`);
    else rows[i] = merge(field.element, rows[i] ?? blank(field.element), row);
  }
  return rows.filter(r => r !== null);
}

/** Only what differs from a blank one. The kind of a row is always told. */
export function brief(field, value) {
  if (field.fields) {
    const out = Object.fromEntries(Object.entries(field.fields).map(([k, f]) => [k, k === "kind" ? value[k] : brief(f, value[k])]).filter(([, v]) => v !== undefined));
    const said = Object.keys(out);
    return said.length && !(said.length === 1 && said[0] === "kind" && field.fields.kind.initial === out.kind) ? out : undefined;
  }
  if (isList(field)) return value.length ? value.map(v => brief(field.element, v) ?? (field.element.fields?.kind ? { kind: v.kind } : v)) : undefined;
  return value === blank(field) ? undefined : value;
}

const shape = field => field.fields ? `{${Object.entries(field.fields).map(([k, f]) => `${k}:${shape(f)}`).join(",")}}`
  : isList(field) ? `[${shape(field.element)}]` : field.choices ? field.choices.join("|") : { number: "0", string: '""', boolean: "?" }[typeof blank(field)];

/** How everyone but the heroes works, told wherever an assistant could take them for heroes. */
const EXTRAS = () => `قواعد npc و mob (ليست قواعد الأبطال):
- لا مهارات ولا نقاط ولا دفاعات منفصلة. الاختبار والهجوم: d20 + السمة كاملة. ومن يهاجمه يرمي ضد 10 + جسده أو عقله أو روحه.
- كل ما يصيب خصمًا، سلاحًا أو سحرًا: check:{kind:"attack", stat: سمة صاحب القدرة, against}. against: either (الافتراضي) لأغلب الأسلحة والضربات، ويُحسب الأعلى من التحمل والاستجابة. body لما يُتحمل فقط، mind لما يُتجنب فقط مثل الاغتيال والمباغتة والانفجار، soul للنفسي والمستفز. صاحب القدرة وحده يرمي، ولا يرمي الهدف شيئًا. اترك skill و dc.
- step.when: "success" لما يقع إن أصاب، و"graze" لضرر كامل إن أصاب ونصفه إن أخطأ، ولا شيء إن نقصت الرمية عن الدفاع بعشرة.
- الضرر: ما تكتبه + نصف السمة، يُضاف وحده مرة لكل ضربة. اكتب النرد فقط، مثل "2d6"، بلا [الجسد] ولا skilled. وبلا رمية check.stat هي السمة المضافة.
- الموارد: الصحة وحدها. أضف mana أو sanity أو luck أو counters لمن يحتاجها.`;

/** How abilities are written, told only when asked for. */
function guide(type = "ability") {
  if (!MODELS[type]) fail(`النوع من: ${Object.keys(MODELS).join(", ")}`);
  const mean = (title, list) => `${title}: ${Object.entries(list).map(([k, v]) => `${k}=${v}`).join("; ")}`;
  const fields = { ...fieldsOf(type) }, lines = [];
  if (type === "ability") {
    delete fields.shows; delete fields.weave;
    lines.push(
      mean("step.kind", D.STEPS), mean("step.when", D.WHEN), mean("target.kind", D.TARGETS), mean("check.kind", D.CHECKS), mean("mods.kind", D.MODS), mean("ticks.on", D.EVENTS),
      'amount: "2d6 + [الجسد]", وبين القوسين اسم سمة أو دفاع أو مهارة عنده، أو [الضرر]. المسافات بالأقدام. التكلفة costs:[{resource,amount}].',
      "التأثيرات أرقام في الأغلب: mods kind=roll بقيمة −1 لكل الرميات أو −2 لرمية بعينها، و aimed لمن يهاجمه. edge و exposed و marked نرد، وهي لما هو قوي حقًا مثل العمى.",
      "check.skill و step.name و ticks.name أسماء عربية كما تُكتب في الورقة. اترك كل حقل لا يتغير عن الافتراضي."
    );
  }
  return [`${type}: ${shape({ fields })}`, ...lines, ...type === "ability" ? [EXTRAS()] : []].join("\n");
}

/* ---------------------------------------- */
/*  Finding and telling                     */
/* ---------------------------------------- */

function find(name) {
  const all = characters(), found = all.filter(a => a.id === name);
  if (!found.length) found.push(...all.filter(a => same(a.name, name) || same(nameOf(a), name)));
  if (!found.length) found.push(...all.filter(a => key(name) && key(a.name).includes(key(name))));
  if (found.length === 1) return found[0];
  return fail(found.length ? `أكثر من شخصية: ${found.map(a => `${a.name} [${a.id}]`).join("، ")}` : `لا توجد شخصية باسم «${name}»`);
}
/** The one document of this name or id, or none. */
function only(list, name, kind) {
  const found = [...list].filter(d => d.id === name || same(d.name, name));
  return found.length > 1 ? found.find(d => d.id === name) ?? fail(`أكثر من ${kind} باسم «${name}»: ${found.map(d => d.id).join("، ")}`) : found[0] ?? null;
}
const holds = r => `${r.value}/${r.max}${r.temp ? `+${r.temp}` : ""}`;
const raw = actor => actor.system.toObject();

function world() {
  const lines = characters().map(a => { const s = raw(a); return `${a.name} [${a.id}] ${s.role} health ${holds(s.resources.health)} defences ${wallsOf(a)}`; });
  return lines.length ? lines.join("\n") : "لا توجد شخصيات في العالم";
}

/** What a character may carry. Effects and packs of skills live in the world. */
const PARTS = ["ability", "rune", "gesture", "inflection", "art", "technique", "knack"];
/** What whoever attacks them must reach. */
const wallsOf = ({ system }) => Object.keys(SAVES).map(k => `${k} ${system.defence(k).dc}`).join(", ");

function summary(actor) {
  const s = raw(actor), all = [...actor.items].filter(i => PARTS.includes(i.type));
  const list = type => all.filter(i => i.type === type).map(i => i.name).join("، ");
  return [
    `${actor.name} [${actor.id}] ${s.role} defences ${wallsOf(actor)} init ${s.init} speed ${s.speed}`,
    barsOf(actor).map(k => `${k} ${holds(s.resources[k])}`).join(", "),
    ...isExtra(s) ? [`stats ${Object.keys(STATS).map(k => { const n = actor.system.statRoll(k).value; return `${k} ${s.stats[k]} (d20${n < 0 ? "" : "+"}${n}, damage+${half(actor.system.power("", k).value)})`; }).join(", ")}`] : [`stats ${Object.keys(STATS).map(k => `${k} ${s.stats[k]}`).join(", ")}; saves ${Object.keys(SAVES).map(k => `${k} ${s.saves[k]}`).join(", ")}`,
    `skills ${Object.values(s.skills).map(k => `${k.name} ${k.points}`).join("، ")}`],
    ...Object.keys(s.resistances).length ? [`resist ${Object.values(s.resistances).map(r => `${r.name} ${r.value}`).join("، ")}`] : [],
    ...isExtra(s) ? [`rolls ${isPlain(s) ? "full" : "half"}; card ${Object.keys(D.CARD).filter(k => s.card[k]).map(k => `${k} ${s.card[k]}`).join(", ") || "-"}`] : [],
    ...Object.keys(s.counters).length ? [`counters ${Object.values(s.counters).map(c => `${c.name} ${c.value}${c.max ? `/${c.max}` : ""}`).join("، ")}`] : [],
    ...Object.keys(s.drafts).length ? [`notes ${Object.values(s.drafts).map(d => d.title || "بلا عنوان").join("، ")}`] : [],
    ...PARTS.map(t => list(t) && `${t}: ${list(t)}`).filter(Boolean)
  ].join("\n");
}

const itemOf = (actor, name, type = null) => {
  const all = [...actor.items].filter(i => PARTS.includes(i.type) && (!type || i.type === type));
  return all.find(i => same(i.name, name)) ?? null;
};

const told = (item) => {
  const { shows, ...rest } = brief({ fields: fieldsOf(item.type) }, item.system.toObject()) ?? {};
  return `${item.name}${item.type === "ability" ? "" : ` (${item.type})`}: ${JSON.stringify(rest)}${shows ? ` +${shows.length} shows` : ""}`;
};
const folderName = doc => doc.folder ? ` /${doc.folder.name}` : "";
const LISTS = {
  actors: world,
  items: () => [...game.items].filter(i => MODELS[i.type]).map(i => `${i.name} (${i.type})${folderName(i)}`).join("\n") || "لا أغراض في العالم",
  journals: () => [...game.journal].map(j => `${j.name}${folderName(j)}: ${[...j.pages].map(p => p.name).join("، ")}`).join("\n") || "لا يوميات في العالم",
  groups: () => groups().map(g => `${g.name}: ${membersOf(g).map(m => m.actor.name).join("، ")}`).join("\n") || "لا مجموعات",
  library: () => [...game.packs].filter(p => p.metadata.packageName === "sard" && p.documentName !== "RollTable").map(p => `${p.metadata.label}: ${[...p.index].map(e => e.name).join("، ")}`).join("\n")
};

async function read({ list, actor: name, items = [], item: loose, journal, page, group, guide: about, ...odd }) {
  if (Object.keys(odd).length) fail(`«${Object.keys(odd).join("، ")}» غير معروف`);
  const out = [];
  if (list) out.push((LISTS[list] ?? fail(`list من: ${Object.keys(LISTS).join(", ")}`))());
  if (loose) out.push(told(only(game.items, loose, "غرض") ?? fail(`لا يوجد غرض باسم «${loose}»`)));
  if (journal) {
    const entry = only(game.journal, journal, "يومية") ?? fail(`لا توجد يومية باسم «${journal}»`), pages = [...entry.pages].sort((a, b) => a.sort - b.sort);
    if (page && !pages.some(p => same(p.name, page))) fail(`لا توجد صفحة باسم «${page}»`);
    for (const p of pages.filter(p => !page || same(p.name, page))) out.push(`## ${p.name} (${p.type})\n${p.type === "text" ? p.text.content ?? "" : p.src ?? ""}`);
  }
  if (group) out.push(await groupText(groups().find(g => g.id === group || same(g.name, group)) ?? fail(`لا توجد مجموعة باسم «${group}». الموجود: ${groups().map(g => g.name).join("، ") || "لا شيء"}`)));
  if (about) out.push(guide(about === true ? "ability" : about));
  if (name) {
    const actor = find(name);
    if (!items.length) out.push(summary(actor));
    for (const wanted of items) {
      out.push(told(itemOf(actor, wanted) ?? fail(`لا يملك ${actor.name} «${wanted}»`)));
    }
  }
  return out.length ? out.join("\n") : world();
}

/* ---------------------------------------- */
/*  Changing                                */
/* ---------------------------------------- */

const PLAIN = { init: "المبادرة", speed: "السرعة" };
const LABELS = { ...PLAIN, ...STATS, ...RESOURCES, name: "الاسم", role: "النوع", img: "الصورة", rolls: "الرمي", ...D.CARD_NAMES, ...Object.fromEntries(Object.entries(SAVES).map(([k, v]) => [`save_${k}`, v])) };
const wordOf = word => Object.keys(LABELS).find(k => k === word || same(LABELS[k], word));
const whole = (value, min, label) => Number.isInteger(value) && value >= min ? value : fail(`${label}: يلزم رقم صحيح${min > -99 ? ` من ${min}` : ""}`);

/** Turn the short words of a command into an update of the character, and into lines for people. */
function numbers(actor, set, told) {
  const update = {}, s = raw(actor);
  const say = (label, was, now) => { if (was !== now) told.push(`${label}: ${was} ← ${now}`); };
  for (const [word, value] of Object.entries(set)) {
    const k = wordOf(word) ?? fail(`«${word}» غير معروف. المتاح: ${Object.keys(LABELS).join(", ")}`), label = LABELS[k];
    if (k === "name" || k === "img") {
      if (typeof value !== "string" || !value.trim()) fail(`${label}: يلزم نص`);
      update[k] = value.trim();
      if (k === "name") Object.assign(update, actor.prototypeToken?.name === actor.name ? { "prototypeToken.name": update.name } : tokenName(actor, update.name));
      say(label, actor[k], update[k]);
    } else if (k === "role") {
      if (!D.ROLES[value]) fail(`النوع من: ${Object.keys(D.ROLES).join(", ")}`);
      update["system.role"] = value;
      for (const [at, v] of Object.entries(tokenOf(value))) update[`prototypeToken.${at}`] = v;
      say(label, D.ROLES[s.role] ?? "", D.ROLES[value]);
    } else if (k === "rolls") {
      if (!D.ROLLS[value]) fail(`rolls من: ${Object.keys(D.ROLLS).join(", ")}`);
      update["system.rolls"] = value;
      say(label, D.ROLLS[s.rolls], D.ROLLS[value]);
    } else if (k in D.CARD) {
      const list = D.CARD[k], next = value === null ? "" : String(value).trim();
      if (next && list && !list.includes(next)) fail(`${label} من: ${list.join(", ")}`);
      update[`system.card.${k}`] = next;
      say(label, s.card[k] || "-", next || "-");
    } else if (RESOURCES[k]) {
      const was = s.resources[k], given = isObject(value) ? value : { max: whole(value, 0, label) };
      for (const [part, n] of Object.entries(given)) { if (!(part in was)) fail(`${label}.${part}: المتاح value, max, temp, burden`); whole(n, 0, label); }
      const now = { ...was, ...given };
      // Whoever was whole stays whole with a new most, and nobody holds more than it.
      if (given.value === undefined && given.max !== undefined) now.value = was.value >= was.max ? now.max : Math.min(was.value, now.max);
      if (isExtra(s) && k !== "health" && !s.bars.includes(k)) update["system.bars"] = [...update["system.bars"] ?? s.bars, k];
      for (const part of Object.keys(was)) if (now[part] !== was[part]) update[`system.resources.${k}.${part}`] = now[part];
      say(label, holds(was), holds(now));
    } else {
      const save = k.startsWith("save_") && k.slice(5), path = save ? `saves.${save}` : STATS[k] ? `stats.${k}` : k;
      update[`system.${path}`] = whole(value, k === "speed" ? 0 : -99, label);
      say(label, save ? s.saves[save] : STATS[k] ? s.stats[k] : s[k], value);
    }
  }
  return update;
}

function skillChanges(actor, skills, told) {
  const update = {}, now = raw(actor).skills, gone = [];
  for (const [name, given] of Object.entries(skills)) {
    const id = Object.keys(now).find(i => same(now[i].name, name)), was = now[id];
    if (given === null) {
      if (!id) fail(`لا توجد مهارة باسم «${name}»`);
      update[`system.skills.${id}`] = _del; gone.push(name); told.push(`حُذفت مهارة «${was.name}»`);
      continue;
    }
    const { points, stat, name: next, ...other } = typeof given === "number" ? { points: given } : isObject(given) ? given : fail(`${name}: يلزم رقم أو {points,stat,name}`);
    if (!key(name) || Object.keys(other).length) fail(`${name}: المتاح points, stat, name`);
    if (points !== undefined) whole(points, -99, name);
    if (stat !== undefined && !STATS[stat]) fail(`${name}.stat من: ${Object.keys(STATS).join(", ")}`);
    if (next !== undefined && (typeof next !== "string" || !key(next) || Object.entries(now).some(([i, s]) => i !== id && same(s.name, next)))) fail(`${name}: الاسم الجديد فارغ أو مستعمل`);
    if (!id) {
      update[`system.skills.${foundry.utils.randomID()}`] = { name: (next ?? name).trim(), stat: stat ?? "body", points: points ?? 0, marked: false };
      told.push(`مهارة جديدة: ${next ?? name} ${points ?? 0}`);
      continue;
    }
    for (const [k, v] of Object.entries({ points, stat, name: next })) if (v !== undefined && v !== was[k]) update[`system.skills.${id}.${k}`] = v;
    if (points !== undefined && points !== was.points) told.push(`${was.name}: ${was.points} ← ${points}`);
    if (next !== undefined && next !== was.name) told.push(`${was.name} صار اسمها ${next}`);
    if (stat !== undefined && stat !== was.stat) told.push(`${was.name} تتبع ${STATS[stat]}`);
  }
  return { update, gone };
}

function resistChanges(actor, resist, told) {
  const update = {}, now = raw(actor).resistances;
  for (const [name, value] of Object.entries(resist)) {
    if (!key(name)) fail("اسم المقاومة فارغ");
    const id = Object.keys(now).find(i => same(now[i].name, name)), path = `system.resistances.${id ?? foundry.utils.randomID()}`;
    if (value === null) { if (id) update[path] = _del; } else update[path] = { name: now[id]?.name ?? name, value: whole(value, -9999, name) };
    told.push(`مقاومة ${name}: ${now[id]?.value ?? 0} ← ${value ?? 0}`);
  }
  return update;
}

/** Counters and pages of notes: both are tables of named rows. */
function tableChanges(actor, table, rows, told, row, label) {
  const update = {}, now = raw(actor)[table], nameOf = r => r.name ?? r.title;
  for (const [name, value] of Object.entries(rows)) {
    if (!key(name)) fail(`${label}: الاسم فارغ`);
    const id = Object.keys(now).find(i => same(nameOf(now[i]), name));
    if (value === null) { if (!id) fail(`لا يوجد ${label} باسم «${name}»`); update[`system.${table}.${id}`] = _del; told.push(`أزيل ${label} «${name}»`); continue; }
    const at = id ?? foundry.utils.randomID();
    for (const [k, v] of Object.entries(row(name, value, id))) update[`system.${table}.${at}.${k}`] = v;
    told.push(`${label} «${name}»${typeof value === "number" ? `: ${value}` : ""}`);
  }
  return update;
}
const counterRow = (name, value, id) => {
  const given = typeof value === "number" ? { value } : isObject(value) ? value : fail(`${name}: يلزم رقم أو {value,max}`);
  for (const [k, n] of Object.entries(given)) { if (!["value", "max"].includes(k)) fail(`${name}: المتاح value, max`); whole(n, 0, name); }
  return id ? given : { name, value: given.value ?? given.max ?? 0, max: given.max ?? 0 };
};
const noteRow = (name, value, id) => typeof value !== "string" ? fail(`${name}: يلزم نص`) : id ? { body: value } : { title: name, body: value };

/** Formulas and names that would only fail in the middle of play. */
function flaws(system, skills) {
  const wrong = [], known = [...skills, ...Object.values(STATS), ...Object.values(SAVES), "الضرر", "الحصة"];
  const formula = (text, at) => {
    if (!key(text)) return;
    for (const [, name] of String(text).matchAll(/\[([^\]]+)\]/g)) if (!known.some(k => same(k, name))) wrong.push(`${at}: لا توجد مهارة أو سمة باسم «${name}»`);
    if (!Roll.validate(String(text).replace(/\[[^\]]+\]/g, "1"))) wrong.push(`${at}: «${text}» ليست معادلة نرد`);
  };
  const ticks = (e, at) => (e?.ticks ?? []).forEach((t, i) => { if (!D.WORDED.includes(t.kind)) formula(t.amount, `${at}.ticks.${i}`); });
  (system.steps ?? []).forEach((step, i) => {
    if (["damage", "heal", "gain", "lose", "temp", "push", "pull", "summon"].includes(step.kind)) formula(step.amount, `steps.${i}`);
    if (["effect", "zone"].includes(step.kind)) {
      if (!key(step.effect.name)) wrong.push(`steps.${i}.effect.name: يلزم اسم التأثير`);
      ticks(step.effect, `steps.${i}.effect`);
    }
    if (step.kind === "chain" && !key(step.name)) wrong.push(`steps.${i}.name: يلزم اسم القدرة`);
  });
  return wrong;
}

/** Read the changes to abilities, and refuse them all if one is wrong. */
function planItems(actor, items, skills) {
  if (!Array.isArray(items)) fail("items: يلزم قائمة");
  const wrong = [], plans = items.map(given => {
    if (!isObject(given) || typeof given.name !== "string" || !key(given.name)) fail("كل عنصر يلزمه name");
    const { name, type, rename, img, ...change } = given;
    if (type && !MODELS[type]) fail(`${name}: النوع من ${PARTS.join(", ")}`);
    for (const text of [rename, img]) if (text !== undefined && (typeof text !== "string" || !text.trim())) fail(`${name}: rename و img نصوص`);
    const old = itemOf(actor, name, type), field = { fields: fieldsOf(old?.type ?? type ?? "ability") };
    if (rename && [...actor.items].some(i => i !== old && i.type === old?.type && same(i.name, rename))) fail(`${name}: الاسم «${rename}» مستعمل`);
    const mistakes = inspect(field, change, "");
    if (!mistakes.length) mistakes.push(...flaws(merge(field, old?.system.toObject(), change), skills));
    wrong.push(...mistakes.map(m => `${name}: ${m}`));
    return { old, field, name: name.trim(), type: old?.type ?? type ?? "ability", rename, img, change };
  });
  if (new Set(plans.map(p => `${p.type}/${key(p.name)}`)).size < plans.length) fail("عنصر مذكور مرتين");
  if (wrong.length) fail(wrong.join("\n"));
  return plans;
}

/* ---------------------------------------- */
/*  Taking it back                          */
/* ---------------------------------------- */

/** What to write, and what to drop, to go from one state of plain data back to an earlier one. */
function backward(before, now, path = "", out = { set: {}, gone: [] }) {
  for (const k of new Set([...Object.keys(before), ...Object.keys(now)])) {
    const at = path ? `${path}.${k}` : k, [was, is] = [before[k], now[k]];
    if (!(k in before)) out.gone.push(at);
    else if (isObject(was) && isObject(is)) backward(was, is, at, out);
    else if (JSON.stringify(was) !== JSON.stringify(is)) out.set[at] = was;
  }
  return out;
}
const kept = ({ name, img, system, prototypeToken: p }) => ({ name, img, system, ...p ? { prototypeToken: { name: p.name, actorLink: p.actorLink, disposition: p.disposition, ...p.sight ? { sight: { enabled: p.sight.enabled } } : {} } } : {} });
const same2 = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Everything a command did to a character, as what it takes to undo it. */
function trace(before, now) {
  const old = new Map((before.items ?? []).map(i => [i._id, i])), left = new Map((now.items ?? []).map(i => [i._id, i])), record = { actor: backward(kept(before), kept(now)), items: [], added: [], removed: [], effects: [] };
  for (const [id, item] of left) {
    const was = old.get(id);
    if (!was) record.added.push(id);
    else if (!same2(kept(was), kept(item))) record.items.push({ _id: id, ...backward(kept(was), kept(item)) });
    if (was && !same2(was.effects ?? [], item.effects ?? [])) record.effects.push({ item: id, list: was.effects });
  }
  for (const [id, item] of old) if (!left.has(id)) record.removed.push(item);
  if (!same2(before.effects ?? [], now.effects ?? [])) record.effects.push({ item: null, list: before.effects });
  return record;
}
const snapshot = actor => { const data = actor.toObject(); return { ...data, items: [...actor.items].map(i => ({ ...i.toObject(), effects: [...i.effects].map(e => e.toObject()) })), effects: [...actor.effects].map(e => e.toObject()) }; };
const written = ({ set, gone }) => ({ ...set, ...Object.fromEntries(gone.map(at => [at, _del])) });

async function restore(actor, { actor: own, items, added, removed, effects }) {
  const here = id => actor.items.get(id);
  const extra = added.filter(here), back = removed.filter(i => !here(i._id)), changed = items.filter(i => here(i._id));
  if (extra.length) await actor.deleteEmbeddedDocuments("Item", extra);
  if (back.length) await actor.createEmbeddedDocuments("Item", back, { keepId: true, keepEmbeddedIds: true });
  // Saved past the names' own following, which would only undo what is already being put back.
  const whole = written(own);
  if (Object.keys(whole).length) await Actor.implementation.updateDocuments([{ _id: actor.id, ...whole }]);
  if (changed.length) await actor.updateEmbeddedDocuments("Item", changed.map(({ _id, ...way }) => ({ _id, ...written(way) })));
  for (const { item, list } of effects) {
    const parent = item ? here(item) : actor, known = list.filter(e => parent?.effects.has(e._id));
    if (known.length) await parent.updateEmbeddedDocuments("ActiveEffect", known.map(({ _id, name, system }) => ({ _id, name, system })));
  }
}

/** Undo what a card tells of. */
export async function takeBack(message) {
  const { actor: id, created, record, done, ...other } = message.flags.sard.bridge;
  if (done) return;
  if (!created && !record) await takeOther(other);
  else {
    const actor = game.actors.get(id) ?? fail("لم تعد الشخصية موجودة");
    if (created) await actor.delete(); else await restore(actor, record);
  }
  await message.update({ "flags.sard.bridge.done": true });
}

/** One copy from before the first change, kept once for each character. */
async function keepFirst(actor) {
  if ([...game.actors].some(a => a.flags?.sard?.before === actor.id)) return;
  const copy = await backUp(actor);
  await copy.update({ "flags.sard.before": actor.id });
}

async function card(actor, told, more) {
  const { escapeHTML } = foundry.utils;
  await ChatMessage.implementation.create({
    content: `<div class="sard-bridge"><b>${more.created || more.made ? "أنشأ" : more.gone ? "حذف" : "عدّل"} الذكاء الاصطناعي: ${escapeHTML(actor.name)}</b><ul>${told.map(t => `<li>${escapeHTML(t)}</li>`).join("")}</ul><button type="button" data-bridge="undo">تراجع</button></div>`,
    whisper: [...game.users].filter(u => u.isGM).map(u => u.id), flags: { sard: { bridge: { actor: actor.id, ...more } } }
  });
}

/** Deleting waits for the GM's own hand. No answer in time is a no. */
async function allowed(actor, gone, wait) {
  const { escapeHTML } = foundry.utils, limit = Date.now() + wait;
  const yes = await sure(actor.name, `يطلب الذكاء الاصطناعي حذف: ${gone.map(escapeHTML).join("، ")}. هل توافق؟`);
  if (!yes) fail("رفض الراوي الحذف، ولم يتغير شيء");
  if (Date.now() > limit) fail("تأخرت الموافقة، ولم يتغير شيء");
}

const ASKED = ["actor", "set", "skills", "resist", "counters", "notes", "items", "remove", "delete"];
/** Everything is read and judged first, so a mistake anywhere changes nothing. */
function plan(actor, { set = {}, skills = {}, resist = {}, counters = {}, notes = {}, items = [], remove = [], ...other }) {
  const odd = Object.keys(other).filter(k => !ASKED.includes(k));
  if (odd.length) fail(`«${odd.join("، ")}» غير معروف. المتاح: ${ASKED.join(", ")}`);
  for (const [k, v] of Object.entries({ set, skills, resist, counters, notes })) if (!isObject(v)) fail(`${k}: يلزم كائن`);
  if (!Array.isArray(remove)) fail("remove: يلزم قائمة أسماء");
  const system = raw(actor), extra = isExtra({ role: set.role ?? system.role });
  if (extra && (set.rolls ?? system.rolls) !== "half") {
    const saves = Object.keys(set).filter(k => wordOf(k)?.startsWith("save_")), trained = Object.entries(skills).some(([, v]) => v !== null && (v?.points ?? v) !== 0);
    if (trained || saves.length) fail(`${trained ? "skills" : saves.join("، ")}: لا تستعملها شخصيات npc و mob.\n${EXTRAS()}`);
  }
  const told = [], skill = skillChanges(actor, skills, told), update = { ...numbers(actor, set, told), ...skill.update, ...resistChanges(actor, resist, told), ...tableChanges(actor, "counters", counters, told, counterRow, "عداد"), ...tableChanges(actor, "drafts", notes, told, noteRow, "ملاحظة") };
  const now = raw(actor).skills, left = [
    ...Object.values(now).filter(s => !skill.gone.some(g => same(g, s.name))).map(s => s.name),
    ...Object.entries(skills).filter(([, v]) => v !== null).map(([name, v]) => v?.name ?? name)
  ];
  const doomed = remove.map(name => itemOf(actor, name) ?? fail(`لا يملك ${actor.name} «${name}»`));
  const plans = planItems(actor, items, left);
  if (plans.some(p => doomed.includes(p.old))) fail("عنصر في items و remove معًا");
  for (const p of plans) told.push(p.old ? `عُدّلت «${p.name}»${p.rename ? ` وصار اسمها «${p.rename}»` : ""}: ${Object.keys(p.change).join("، ") || "المظهر"}` : `جديد: ${p.rename ?? p.name}`);
  for (const item of doomed) told.push(`حُذف «${item.name}»`);
  if (!Object.keys(update).length && !plans.length && !doomed.length) fail("لا يوجد تغيير");
  return { told, update, plans, doomed, gone: [...skill.gone, ...doomed.map(i => i.name)] };
}

async function carry(actor, { update, plans, doomed }) {
  if (Object.keys(update).length) await actor.update(update);
  for (const { old, rename } of plans) if (old && rename) await old.update({ name: rename.trim() });
  const changed = plans.filter(p => p.old), fresh = plans.filter(p => !p.old);
  // Merged with what is there now, since a new name may just have reached it.
  if (changed.length) await actor.updateEmbeddedDocuments("Item", changed.map(({ old, field, img, change }) => {
    const system = merge(field, actor.items.get(old.id).system.toObject(), change);
    return { _id: old.id, ...Object.fromEntries(Object.keys(change).map(k => [`system.${k}`, system[k]])), ...img ? { img } : {} };
  }));
  if (fresh.length) await actor.createEmbeddedDocuments("Item", fresh.map(({ field, name, rename, type, img, change }) => ({ name: (rename ?? name).trim(), type, ...img ? { img } : {}, system: merge(field, undefined, change) })));
  if (doomed.length) await actor.deleteEmbeddedDocuments("Item", doomed.map(i => i.id));
}

const warned = actor => {
  const chains = [...actor.items].filter(i => i.type === "ability").flatMap(i => i.system.steps.filter(s => s.kind === "chain" && !itemOf(actor, s.name, "ability")).map(s => `«${i.name}» تستدعي «${s.name}» وليست عنده`));
  const named = isExtra(actor.system) ? [...actor.items].filter(i => i.type === "ability" && i.system.steps.some(s => s.kind === "damage" && [...s.amount.matchAll(/\[([^\]]+)\]/g)].some(([, n]) => !["الضرر", "الحصة"].some(w => same(w, n))))).map(i => `ضرر «${i.name}» يذكر سمة أو مهارة، فلا يُضاف إليه نصف السمة. اكتب النرد وحده إن أردت القاعدة العامة`) : [];
  const list = [...isExtra(actor.system) ? [] : strays(actor, basic), ...named, ...chains];
  return list.length ? `\nتنبيه: ${list.join("؛ ")}` : "";
};

async function edit(args, { wait }) {
  const actor = find(args.actor ?? fail("actor: يلزم اسم الشخصية"));
  if (args.delete) {
    if (Object.keys(args).length > 2) fail("delete وحدها مع actor");
    await allowed(actor, [`شخصية ${actor.name} كلها`], wait);
    const data = snapshot(actor);
    await actor.delete();
    await card(actor, ["حُذفت"], { gone: { kind: "Actor", data } });
    return `حُذفت ${actor.name}`;
  }
  let work = plan(actor, args);
  if (work.gone.length) { await allowed(actor, work.gone, wait); work = plan(actor, args); }
  await keepFirst(actor);
  const before = snapshot(actor);
  try { await carry(actor, work); } catch (error) {
    await restore(actor, trace(before, snapshot(actor)));
    throw error;
  }
  await card(actor, work.told, { record: trace(before, snapshot(actor)) });
  return `تم: ${work.told.join("؛ ")}${warned(actor)}`;
}

async function create({ name, role = "mob", from, set = {}, ...rest }) {
  if (typeof name !== "string" || !key(name)) fail("name: يلزم اسم");
  if (characters().some(a => same(nameOf(a), name))) fail(`توجد شخصية باسم «${name}». عدّلها بدل إنشاء ثانية`);
  if (!D.ROLES[role]) fail(`role من: ${Object.keys(D.ROLES).join(", ")}`);
  let base = { type: "character" };
  if (from) {
    const model = characters().find(a => a.id === from || same(nameOf(a), from)) ?? await original(from) ?? fail(`لا توجد شخصية باسم «${from}» في العالم ولا في مكتبة سرد`);
    const { _id, folder, ownership, ...data } = model.toObject();
    base = data;
  }
  const actor = await Actor.implementation.create({ ...base, name: name.trim(), system: { ...base.system, role }, prototypeToken: { ...base.prototypeToken, name: name.trim(), ...tokenOf(role) } });
  try {
    const asked = Object.keys(set).length || Object.keys(rest).length, work = asked ? plan(actor, { set, ...rest }) : null;
    if (work) await carry(actor, work);
    await card(actor, work?.told ?? [from ? `نسخة من ${from}` : "شخصية فارغة"], { created: true });
    return `أُنشئت ${actor.name} [${actor.id}]${warned(actor)}`;
  } catch (error) { await actor.delete(); throw error; }
}

/* ---------------------------------------- */
/*  Things and journals of the world        */
/* ---------------------------------------- */

async function folderFor(type, name) {
  if (typeof name !== "string" || !name.trim()) fail("folder: يلزم اسم");
  return (game.folders.find(f => f.type === type && same(f.name, name)) ?? await Folder.implementation.create({ name: name.trim(), type })).id;
}
const text = (value, at) => value === undefined || typeof value === "string" ? value : fail(`${at}: يلزم نص`);
const plainOf = doc => doc.toObject();

/** Make a thing of the world, or change the one of that name. */
async function item({ name, type, rename, img, folder, delete: gone, ...change }, { wait }) {
  if (!key(text(name, "name"))) fail("name: يلزم اسم");
  if (type && !MODELS[type]) fail(`type من: ${Object.keys(MODELS).join(", ")}`);
  for (const [at, v] of Object.entries({ rename, img })) if (v !== undefined && !text(v, at).trim()) fail(`${at}: يلزم نص`);
  const old = only([...game.items].filter(i => MODELS[i.type] && (!type || i.type === type)), name, "غرض");
  if (gone) {
    if (!old) fail(`لا يوجد غرض باسم «${name}»`);
    await allowed(old, [`«${old.name}» من أغراض العالم`], wait);
    const data = plainOf(old);
    await old.delete();
    await card(old, ["حُذف"], { gone: { kind: "Item", data } });
    return `حُذف ${old.name}`;
  }
  const kind = old?.type ?? type ?? "ability", field = { fields: fieldsOf(kind) }, wrong = inspect(field, change, "");
  // Whoever will carry it is not known yet, so any name of a skill may be right.
  if (!wrong.length) wrong.push(...flaws(merge(field, old?.system.toObject(), change), basic).filter(w => !w.includes("لا توجد مهارة")));
  if (wrong.length) fail(wrong.join("\n"));
  const place = folder === undefined ? {} : { folder: await folderFor("Item", folder) }, face = img ? { img } : {};
  if (!old) {
    const made = await Item.implementation.create({ name: (rename ?? name).trim(), type: kind, ...face, ...place, system: merge(field, undefined, change) });
    await card(made, ["غرض جديد"], { made: { kind: "Item", id: made.id } });
    return `أُنشئ ${made.name} (${kind})`;
  }
  const before = plainOf(old), system = merge(field, old.system.toObject(), change);
  const update = { _id: old.id, ...rename ? { name: rename.trim() } : {}, ...face, ...place, ...Object.fromEntries(Object.keys(change).map(k => [`system.${k}`, system[k]])) };
  if (Object.keys(update).length < 2) fail("لا يوجد تغيير");
  await Item.implementation.updateDocuments([update]);
  const now = plainOf(game.items.get(old.id)), slim = d => ({ name: d.name, img: d.img, folder: d.folder ?? null, system: d.system });
  await card(old, [`عُدّل: ${[...rename ? ["الاسم"] : [], ...Object.keys(change)].join("، ") || "المكان أو الصورة"}`], { turned: { kind: "Item", id: old.id, way: backward(slim(before), slim(now)) } });
  return `تم تعديل ${rename ?? old.name}`;
}

/** Make a journal, or change the pages named in it and leave the rest. */
async function journal({ name, rename, folder, pages = [], delete: gone, ...odd }, { wait }) {
  if (Object.keys(odd).length) fail(`«${Object.keys(odd).join("، ")}» غير معروف. المتاح: name, rename, folder, pages, delete`);
  if (!key(text(name, "name"))) fail("name: يلزم اسم");
  if (rename !== undefined && !key(text(rename, "rename"))) fail("rename: يلزم اسم");
  if (!Array.isArray(pages)) fail("pages: يلزم قائمة");
  const old = only(game.journal, name, "يومية");
  if (gone) {
    if (!old) fail(`لا توجد يومية باسم «${name}»`);
    await allowed(old, [`يومية «${old.name}» كلها`], wait);
    const data = plainOf(old);
    await old.delete();
    await card(old, ["حُذفت"], { gone: { kind: "JournalEntry", data } });
    return `حُذفت ${old.name}`;
  }
  const fresh = [], changed = [], doomed = [], seen = new Set();
  for (const given of pages) {
    if (!isObject(given) || !key(text(given.name, "pages.name"))) fail("كل صفحة يلزمها name");
    const { name: title, rename: next, text: body, append, src, delete: drop, ...more } = given, page = old && only(old.pages, title, "صفحة");
    if (Object.keys(more).length) fail(`${title}: المتاح name, rename, text, append, src, delete`);
    if (seen.has(key(title))) fail(`${title}: مذكورة مرتين`);
    seen.add(key(title));
    for (const [at, v] of Object.entries({ rename: next, text: body, append, src })) text(v, `${title}.${at}`);
    if (body !== undefined && append !== undefined) fail(`${title}: text أو append، لا كلاهما`);
    if (drop) { doomed.push(page ?? fail(`لا توجد صفحة باسم «${title}»`)); continue; }
    if (!page) { fresh.push({ name: (next ?? title).trim(), ...src ? { type: "image", src } : { type: "text", text: { content: body ?? append ?? "", format: 1 } } }); continue; }
    if (page.type !== "text" && (body !== undefined || append !== undefined)) fail(`${title}: ليست صفحة نص`);
    if (page.type === "text" && src !== undefined) fail(`${title}: ليست صفحة صورة`);
    changed.push({ _id: page.id, ...next ? { name: next.trim() } : {}, ...src ? { src } : {}, ...body !== undefined ? { "text.content": body } : append !== undefined ? { "text.content": `${page.text.content ?? ""}${append}` } : {} });
  }
  if (doomed.length) await allowed(old, doomed.map(p => `صفحة «${p.name}»`), wait);
  const place = folder === undefined ? {} : { folder: await folderFor("JournalEntry", folder) };
  if (!old) {
    const made = await JournalEntry.implementation.create({ name: (rename ?? name).trim(), ...place, pages: fresh });
    await card(made, [`يومية جديدة، صفحاتها ${fresh.length}`], { made: { kind: "JournalEntry", id: made.id } });
    return `أُنشئت ${made.name}`;
  }
  const head = { ...rename ? { name: rename.trim() } : {}, ...place }, edits = changed.filter(u => Object.keys(u).length > 1);
  if (!Object.keys(head).length && !edits.length && !fresh.length && !doomed.length) fail("لا يوجد تغيير");
  const before = plainOf(old), touched = before.pages.filter(p => edits.some(u => u._id === p._id)), removed = before.pages.filter(p => doomed.some(d => d.id === p._id));
  if (Object.keys(head).length) await old.update(head);
  if (edits.length) await old.updateEmbeddedDocuments("JournalEntryPage", edits);
  const added = fresh.length ? (await old.createEmbeddedDocuments("JournalEntryPage", fresh)).map(p => p.id) : [];
  if (doomed.length) await old.deleteEmbeddedDocuments("JournalEntryPage", doomed.map(p => p.id));
  const lines = [...edits.length ? [`عُدّلت: ${touched.map(p => p.name).join("، ")}`] : [], ...fresh.length ? [`أُضيفت: ${fresh.map(p => p.name).join("، ")}`] : [], ...doomed.length ? [`حُذفت: ${removed.map(p => p.name).join("، ")}`] : [], ...Object.keys(head).length ? ["تغيّر اسمها أو مجلدها"] : []];
  await card(old, lines, { pages: { id: old.id, head: { name: before.name, folder: before.folder ?? null }, touched, added, removed } });
  return `تم: ${lines.join("؛ ")}`;
}

const HOMES = { Actor: () => [Actor, game.actors], Item: () => [Item, game.items], JournalEntry: () => [JournalEntry, game.journal] };
/** Undo what was done outside a character. */
async function takeOther({ gone, made, turned, pages }) {
  const missing = () => fail("لم يعد موجودًا");
  if (gone) await HOMES[gone.kind]()[0].implementation.create(gone.data, { keepId: true, keepEmbeddedIds: true });
  if (made) await (HOMES[made.kind]()[1].get(made.id) ?? missing()).delete();
  if (turned) { if (!game.items.get(turned.id)) missing(); await Item.implementation.updateDocuments([{ _id: turned.id, ...written(turned.way) }]); }
  if (pages) {
    const entry = game.journal.get(pages.id) ?? missing(), has = p => entry.pages.has(p._id ?? p);
    await entry.update(pages.head);
    const back = pages.touched.filter(has), extra = pages.added.filter(has), lost = pages.removed.filter(p => !has(p));
    if (back.length) await entry.updateEmbeddedDocuments("JournalEntryPage", back.map(p => ({ _id: p._id, name: p.name, src: p.src ?? null, "text.content": p.text?.content ?? "" })));
    if (extra.length) await entry.deleteEmbeddedDocuments("JournalEntryPage", extra);
    if (lost.length) await entry.createEmbeddedDocuments("JournalEntryPage", lost, { keepId: true });
  }
}

const COMMANDS = { read, edit, create, item, journal };
let line = Promise.resolve();
/** One at a time, so each command sees what the last one left. */
export function command(name, args = {}, { wait = 110000 } = {}) {
  const run = line.then(async () => {
    if (!game.user.isGM) fail("هذا للراوي وحده");
    if (!Object.hasOwn(COMMANDS, name)) fail(`أمر غير معروف: ${name}`);
    return COMMANDS[name](args, { wait });
  });
  line = run.catch(() => {});
  return run;
}
