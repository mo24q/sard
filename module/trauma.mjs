/**
 * What it costs to lose half of a resource at once: wounds, madness, cracks and
 * bad luck, and the rolls between life and death. Only tables and rules live
 * here; engine.mjs is what carries them out.
 */
import { MAGIC, key, tagsOf, isExtra, uses } from "./rules.mjs";
import { CONDITIONS, known, labelOf } from "./presets.mjs";

/** No one carries more marks of a kind than this, and as many wounds leave no way back from zero health. */
export const MOST = 5;
export const VICTIMS = { hero: "الأبطال فقط", named: "الأبطال والشخصيات", all: "الجميع حتى العشوائيين", off: "لا أحد" };

/** Does this happen to someone like this? */
export function suffers(system, who = "hero") {
  if (!system.resources) return false;
  return who === "all" || (who === "named" && system.role !== "mob") || (who !== "off" && who !== "named" && !isExtra(system) && system.role === "hero");
}

/** Half of the most it can hold, gone at once. Temporary points soak up the blow first. */
export const isGrave = (before, { value, max }) => max > 0 && (before - value) * 2 >= max;
/** Whoever was already at a quarter rolls one die. Anyone else rolls two and keeps the better. */
export const tableDice = (before, max) => before * 4 <= max ? "1d20" : "2d20kh";

const by = (name, value = -2) => ({ kind: "roll", key: name, value }), ban = name => ({ kind: "ban", key: name });
const still = { kind: "pace", value: 0 }, limp = { kind: "pace", value: 50 }, open = (value = 1) => ({ kind: "exposed", value });
const icon = path => `icons/${path}.webp`;
const DASH = "اندفاع";
const PARTS = { hand: "اليد", foot: "القدم", eye: "العين" };

/** A row that is one of the conditions everyone knows, at a level. It takes its name, its picture and its rules from there. */
const as = (id, to, text, { level = 1, stay = {}, ...row } = {}) => {
  const { name, img, system } = CONDITIONS.find(c => c.id === id);
  return { id, to, name: labelOf(name, level), text, img, stack: system.stack ?? 1, give: { is: id, level, ...stay }, ...row };
};
/** The same for a slip, which keeps its own name and is over by the end of the next turn. */
const brief = (is, level = 1) => ({ is, level, rounds: 1, timing: "end", shake: { on: false } });

/**
 * Each row: the highest face it covers, its name and its words. An injury stays until
 * it is treated, taken off by hand, or slept off as the one a long rest heals.
 * `stays` marks what no rest heals, and `cure` what does. `needs` and `pick` name a
 * thing of theirs that it takes away. No two rows do the same thing.
 */
const INJURIES = [
  { id: "amputation", to: 1, name: "بتر", text: "فقد جزءًا من جسده إلى الأبد. اليد: تتعطل قطعة من معداته. القدم: ربع الحركة ولا اندفاع. العين: −2 على الهجوم والإدراك.", parts: ["hand", "foot", "eye"], stays: true, img: icon("skills/melee/strike-axe-blood-red"),
    give: { hand: { pick: "gear" }, foot: { mods: [{ kind: "pace", value: 25 }, ban(DASH)] }, eye: { mods: [by("الهجوم"), by("الإدراك")] } } },
  { id: "fracture", to: 2, name: "كسر", text: "اليد: −4 على ما وسمه سلاح. القدم: نصف الحركة ولا اندفاع. لا تجبره الراحة حتى يُثبَّت.", parts: ["hand", "foot"], cure: ["splint"], img: icon("skills/melee/unarmed-punch-fist-blue"),
    give: { hand: { mods: [by("سلاح", -4)] }, foot: { mods: [limp, ban(DASH)] } } },
  as("bleeding", 3, "جرح عميق: يخسر 2d6 في نهاية كل دور ما دامت صحته فوق الصفر، حتى يُضمَّد أو يستعيد شيئًا من صحته.", { level: 2, cure: ["bandage"] }),
  as("unconscious", 4, "فاقد الوعي حتى يوقظه أحد بفعل وصحته فوق الصفر، ثم يبقى مترنحًا.", { cure: ["wake"] }),
  { id: "broken", to: 5, name: "تحطم", text: "تحطمت قطعة من معداته، ولا تعمل حتى تُصلح.", needs: "gear", stays: true, cure: ["repair"], img: icon("skills/melee/shield-damaged-broken-gold"), give: {} },
  as("concussion", 6, "رأسه يدور: −2 على كل اختبارات العقل."),
  as("sprain", 7, "مفصل لا يحمله: عشر أقدام أقل، و−2 على كل اختبارات الجسد."),
  as("bruise", 9, "−1 على كل رمية."),
  as("daze", 11, "الوجع يسبقه: لا ردة له."),
  as("weak", 13, "وهن في ذراعه: −2 على كل ضرر يسببه، بحد أدنى صفر."),
  as("stagger", 15, "لا يثبت على قدميه: −2 على كل هجوم."),
  { id: "worn", to: 17, name: "تلف", text: "علامة تلف على قطعة من معداته. تعمل حتى العلامة الثالثة، ثم تتعطل حتى تُصلح.", needs: "gear", stays: true, stack: 3, cure: ["repair"], img: icon("equipment/chest/breastplate-collared-leather-brown"), give: {} },
  { id: "safe", to: 20, name: "سلامة", text: "لا إصابة إضافية. يبقى جرح الضربة." }
];

const MADNESS = [
  as("fear", 1, "ما كسره اليوم لن ينساه: −2 على كل رمية، ونصف سرعته. لا تشفيه الراحة، بل أن يواجه خوفه.", { level: 2, stays: true, cure: ["face"] }),
  as("collapse", 2, "يداه ترتجفان ولا يقوى على أي فعل. تبقى له الحركة والنفل حتى يهدّئه أحد.", { cure: ["calm"] }),
  as("rage", 3, "لا يرى إلا الدم: ضرره +2، و+2 لمن يهاجمه، حتى يهدّئه أحد.", { cure: ["calm"] }),
  as("sleepless", 4, "لا نوم يريحه: أقصى صحته أقل بخمس."),
  { id: "forget", to: 5, name: "نسيان", text: "غابت عنه قدرة من قدراته حتى يذكّره بها أحد.", needs: "skill", cure: ["remind"], img: icon("magic/perception/eye-ringed-glow-angry-small-teal"), give: {} },
  as("visions", 7, "يرى ويسمع ما ليس هناك: −4 على الإدراك.", { level: 2 }),
  as("dread", 9, "−1 على دفاعاته الثلاثة."),
  as("distrust", 11, "الكل يريد أذيته: −2 على كل اختبارات الروح."),
  as("erosion", 13, "شيء منه لا يعود: أقصى رشده أقل بثلاث."),
  as("startle", 17, "يجفل من كل شيء: −2 على الاستجابة."),
  { id: "safe", to: 20, name: "تماسك", text: "تمالك نفسه. لا شيء إضافي." }
];

const CRACKS = [
  { id: "severed", to: 1, name: "انقطاع", text: "انقطع الخيط بينه وبين قدرة سحرية من قدراته. لا تعيده الراحة، بل ساحر يجبره.", needs: "magic", stays: true, cure: ["mend"], img: icon("magic/lightning/bolt-strike-blue"), give: {} },
  as("silence", 2, "انسد مجراه: لا سحر له حتى يفتحه أحد.", { cure: ["mend"] }),
  as("leak", 3, "يخسر 1d4 مانا في نهاية كل دور، حتى يُسد الشق أو يستعيد شيئًا من ماناه.", { cure: ["seal"] }),
  as("frail", 5, "جسده لا يصد السحر: الضرر السحري عليه مرة ونصف."),
  as("burden", 7, "كل سحر يكلفه نقطة زيادة."),
  as("hairline", 9, "−1 على ضرر كل سحر يلقيه."),
  as("flare", 11, "الشقوق تلمع في جلده: يضيء ما حوله، و−4 على التخفي."),
  as("dull", 13, "أقصى ماناه أقل بثلاث."),
  as("unsteady", 17, "المانا لا تطيعه: −2 على كل هجوم بالسحر."),
  { id: "safe", to: 20, name: "التئام", text: "انغلق الشق قبل أن يتسع. لا شيء إضافي." }
];

/**
 * What a critical failure of an attack or a test costs, on 1d20. All of it happens at once
 * or is over by the end of the next turn. `half` lands half of the blow on someone, and `who`
 * says on whom it falls.
 */
const FUMBLES = [
  { id: "stray", to: 2, name: "ضربة طائشة", text: "نصف ضرر الضربة يقع على أقرب حليف إليه.", half: true, who: "ally" },
  { id: "rebound", to: 4, name: "ارتداد", text: "نصف ضرر الضربة يعود عليه.", half: true },
  { id: "drop", to: 6, name: "إفلات", text: "يفلت منه ما استخدمه، ولا يعود إليه حتى نهاية دوره القادم.", takes: true, img: icon("skills/melee/shield-damaged-broken-gold"), give: {} },
  { id: "trip", to: 8, name: "تعثر", text: "يسقط أرضًا.", give: { is: "prone", level: 1 } },
  { id: "snag", to: 10, name: "تعلّق", text: "يعلق في مكانه، فلا حركة له حتى نهاية دوره القادم.", give: brief("grappled") },
  { id: "opening", to: 12, name: "انكشاف", text: "+2 لمن يهاجمه حتى نهاية دوره القادم.", give: brief("target") },
  { id: "obscure", to: 14, name: "غشاوة", text: "−2 على هجومه حتى نهاية دوره القادم.", give: brief("stagger") },
  { id: "distract", to: 16, name: "إرباك", text: "يربك أقرب حليف إليه، فلا ردة له حتى نهاية دوره القادم.", who: "ally", give: brief("daze") },
  { id: "noise", to: 18, name: "ضجيج", text: "ضجة تفضح مكانه، ويزول عنه التخفي.", reveals: true },
  { id: "twist", to: 20, name: "مفارقة", text: "ينكسر شيء في المشهد أو ينفتح أو يقع، والراوي يختاره." }
];

/** Bad luck has no table: it is worse dice, for as long as any of it is left. */
export const TABLES = { health: INJURIES, sanity: MADNESS, mana: CRACKS, fumble: FUMBLES };
export const TITLES = { fumble: "الإخفاق الحرج", health: "جدول الجروح", sanity: "جدول الجنون", mana: "جدول الشروخ" };
export const jinx = marks => `إخفاقه الحرج الآن على 1 إلى ${marks + 1}، ولا يزول النحس بالراحة`;
export const rowOf = (resource, die) => TABLES[resource].find(r => die <= r.to);
const find = (resource, id) => TABLES[resource]?.find(r => r.id === id);

const GEAR = ["سلاح", "درع", "غرض"].map(key);
const has = (item, words) => tagsOf(item.system.tags).some(t => words.includes(key(t)));
const FITS = {
  gear: i => has(i, GEAR) && (!i.system.toggle || i.system.equipped),
  skill: i => !has(i, GEAR) && i.system.action !== "passive",
  magic: i => has(i, [key(MAGIC)]) && i.system.action !== "passive"
};
/** The things of theirs that such an injury could take away. */
export const things = (actor, pick) => pick ? [...actor.items].filter(i => i.type === "ability" && FITS[pick](i)) : [];
const pickOf = (row, part) => row.needs ?? row.give?.[part]?.pick;

/** Which part of the body is hit, by a number from 0 to 1. */
export const partOf = (row, place) => row.parts?.[Math.floor(place * row.parts.length)] ?? "";
export const nameOf = (row, part) => [row.name, part && PARTS[part]].filter(Boolean).join(" ");
/** Everything the GM may choose instead, the table that was rolled on first. A fumble is only ever changed for another. */
export const choices = resource => (resource === "fumble" ? [resource] : [resource, ...MENDS.filter(r => r !== resource && uses(r))]).map(kind => ({
  label: TITLES[kind], list: TABLES[kind].flatMap(row => (row.parts ?? [""]).map(part => ({ id: `${kind} ${row.id} ${part}`.trim(), name: nameOf(row, part), text: row.text })))
}));
export function chosenRow(id) {
  const [kind, row, part = ""] = String(id).split(" "), found = find(kind, row);
  if (!found || (found.parts ? !found.parts.includes(part) : part)) throw new Error("لم أجد هذه الإصابة في الجداول");
  return { kind, row: found, part };
}

/**
 * Make the effect of a row for someone, or null when it finds nothing to take.
 * @param {number} luck   0 to 1, which of their things
 */
export function injury(resource, row, part, actor, luck = 0) {
  const pick = pickOf(row, part), list = things(actor, pick);
  if (!row.give || (row.needs && !list.length)) return null;
  return effectOf(resource, row, part, list[Math.floor(luck * list.length)]);
}

function effectOf(resource, row, part, item = null) {
  const { pick, is, level, ...give } = part ? row.give[part] : row.give;
  // Nothing from a table wears off by itself.
  const base = is ? known(is, level, { rounds: 0, shake: { on: false } }) : { name: nameOf(row, part) + (item ? `: ${item.name}` : ""), img: row.img, system: { description: row.text, stack: row.stack ?? 1 } };
  return {
    ...base,
    system: {
      ...base.system, ...structuredClone(give),
      trauma: { kind: resource, id: row.id, part, treated: false, item: item?.id ?? "" }
    }
  };
}

/** The state a fumble leaves for a round. Only one that keeps a thing from them has to be told apart. */
export const slipState = (row, item) => row.give.is ? known(row.give.is, row.give.level, (({ is, level, ...more }) => structuredClone(more))(row.give)) : ({
  name: row.name + (row.takes && item ? `: ${item.name}` : ""), img: row.img,
  system: { description: row.text, rounds: 1, timing: "end", ...structuredClone(row.give), ...row.takes && { trauma: { kind: "fumble", id: row.id, part: "", treated: false, item: item?.id ?? "" } } }
});

/** The same injury on the next of their things, or null when there is no other. */
export function moved(effect, actor) {
  const { kind, id, part, item } = effect.system.trauma, row = find(kind, id), list = things(actor, pickOf(row, part));
  const next = list[(list.findIndex(i => i.id === item) + 1) % list.length];
  return next && next.id !== item ? effectOf(kind, row, part, next) : null;
}
export const STAGGER = () => effectOf("health", find("health", "stagger"), "");

/** What injuries were called until 3.4, by the condition each of them is now. */
const FORMER_IDS = { faint: "unconscious", pain: "daze", weakness: "weak", terror: "fear", frenzy: "rage", clogged: "silence" };
/** An injury carried from an older version, as its table gives it now, or null when nothing about it changed. */
export function renewed({ kind, id, part, treated }, count = 1) {
  const row = find(kind, FORMER_IDS[id] ?? id);
  if (kind === "fumble" || !row?.give?.is) return null;
  const { name, img, system } = effectOf(kind, row, part), { level } = system;
  return { name, img, system: { ...system, trauma: { ...system.trauma, treated }, count: Math.min(system.stack ?? 1, level * count) } };
}
/** How many levels of an effect one injury of this kind is. */
export const sizeOf = ({ kind, id }) => find(kind, id)?.give?.level ?? 1;

const CURES = {
  splint: "ثبّت الكسر", bandage: "ضمّد الجرح", wake: "أيقظه", repair: "أصلحها", face: "واجه خوفه", calm: "هدّئه", remind: "ذكّره", mend: "اجبره", seal: "سُد الشق", other: "قطعة أخرى"
};
/** What can be done about an injury, for the buttons on its card and on the sheet. */
export function cures({ kind = "", id = "", treated, part, item } = {}, status = "") {
  const row = find(kind, id);
  // Whoever bleeds can be bandaged, wherever the wound came from.
  if (!row) return status === "bleeding" ? [{ how: "bandage", label: CURES.bandage }] : [];
  return [...(row.cure ?? []).filter(how => !(treated && how === "splint")), ...(item && pickOf(row, part) === "gear" ? ["other"] : [])].map(how => ({ how, label: CURES[how] }));
}

/** What still stands between someone and being well. */
export function healing({ kind, id, treated }) {
  const row = kind !== "fumble" && find(kind, id);
  return !row ? "" : row.stays ? "لا تشفيه الراحة" : id === "fracture" && !treated ? "يحتاج تثبيتًا" : "تشفيه راحة طويلة";
}
/** Could a long rest heal this? Not a bone nobody has set. */
export const mendsAtRest = ({ kind, id, treated }) => !find(kind, id)?.stays && (id !== "fracture" || treated);

/* ---------------------------------------- */
/*  Between life and death                  */
/* ---------------------------------------- */

export const WINS = 3, DEATH_DC = 10;
/** Wounds, madness and cracks alike fill the circles of death before the first roll. */
export const scarsOf = ({ health, sanity, mana }) => health.burden + sanity.burden + mana.burden;
/** How many failures are left to someone with this many of them. */
export const breath = scars => Math.max(0, MOST - scars);
/** A long rest takes one of these away, the first there is. */
export const MENDS = ["health", "sanity", "mana"];

/** One roll at zero health. Whoever comes through with any failure carries a wound out of it. */
export function deathStep({ wins, fails }, scars, grade) {
  const now = { wins: wins + (grade === 1 ? 1 : 0), fails: fails + (grade < 0 ? 2 : grade === 0 ? 1 : 0) };
  const outcome = now.fails >= breath(scars) ? "dead" : grade === 2 ? "up" : now.wins >= WINS ? "stable" : "";
  return { ...now, outcome, scar: (outcome === "up" || outcome === "stable") && fails > 0 };
}

const fallen = (id, name, img, description, system) => ({ name, img: icon(img), system: { description, trauma: { kind: "death", id }, ...system } });
export const DYING = fallen("dying", "يحتضر", "magic/death/skull-energy-light-purple", "صحته صفر. يرمي رمية موت أول كل دور حتى يستقر أو يموت أو يعود له شيء من صحته.", { status: "unconscious", mods: [still, ban(""), open(2)] });
export const DEAD = fallen("dead", "ميت", "magic/death/undead-ghost-scream-teal", "انتهت أنفاسه.", { status: "dead", mods: [still, ban("")] });
export const isFallen = effect => effect.system.trauma.kind === "death";

/** Marks to draw while someone is down, or null. */
export function deathOf(system) {
  const down = system.states.find(isFallen);
  if (!down) return null;
  const { wins, fails } = system.death, old = Math.min(MOST, scarsOf(system.resources));
  const row = (kind, count, of, before = 0) => Array.from({ length: of }, (_, i) => ({ kind, n: i + 1 - before, on: i < count + before, old: i < before }));
  const dead = down.system.trauma.id === "dead", stable = !dead && wins >= WINS;
  return { dead, stable, rolling: !dead && !stable, wins: row("wins", wins, WINS), fails: row("fails", fails, MOST, old), label: dead ? "ميت" : stable ? "مستقر" : "يحتضر" };
}
