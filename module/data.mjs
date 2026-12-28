import { ACTIONS, STATS, RESOURCES, BASE, AGAINST, EITHER, usualDefence, tagsOf, joinTags, collectMods, total, bonus, half, pace, edges, joined, halved, uses, ticksHere, SAVE, SAVES, saveOf, saveWords, isPlain, isExtra, testsOf } from "./rules.mjs";
import { CONDITIONS } from "./presets.mjs";

const F = foundry.data.fields;

export { ACTIONS, AGAINST };
/** Until 1.3 these were a separate field. Now they are tags like any other. */
const OLD_SLOTS = { weapon: "سلاح", armor: "درع", gear: "غرض", consumable: "مستهلك" };
export const SIDES = { all: "الجميع", foes: "الخصوم فقط", allies: "الحلفاء فقط" };
export const RESTS = { none: "لا تعود", short: "أي راحة", long: "راحة طويلة" };
export const TRIGGERS = { none: "متى أراد", hurt: "تُعرض عليه بعد أن تصيبه ضربة، وتُحسب من جديد إن رد", ally: "تُعرض عليه بعد أن تصيب ضربة حليفًا في مداه، أو تصيبه هو", cast: "تُعرض عليه بعد أن يلقي خصم سحرًا أمامه" };
export const TARGETS = {
  single: "هدف واحد", multi: "عدة أهداف", self: "المستخدم نفسه",
  circle: "دائرة توضع على الخريطة", burst: "دائرة حول المستخدم", cone: "مخروط من المستخدم", line: "خط من المستخدم",
  dash: "اندفاع: خط ينتهي حيث أشير", path: "مسار أرسمه بالنقر", point: "موضع على الخريطة"
};
export const CHECKS = {
  none: "بلا رمية", attack: "هجوم: يرمي المستخدم ضد كل هدف",
  test: "اختبار: يرمي المستخدم مرة واحدة"
};
export const STEPS = {
  damage: "ضرر", heal: "شفاء", gain: "زيادة مورد", lose: "إنقاص مورد", temp: "رصيد مؤقت",
  effect: "تطبيق تأثير", remove: "إزالة تأثير", push: "دفع", pull: "سحب",
  travel: "انتقال المستخدم", zone: "منطقة مستمرة", wall: "جدار يمنع الحركة والرؤية",
  summon: "استدعاء كائن", dispel: "إبطال السحر الذي يرد عليه",
  chain: "تشغيل قدرة أخرى", table: "نتيجة عشوائية من جدول", note: "نص للراوي"
};
export const WHEN = {
  always: "دائمًا", success: "عند نجاح الرمية", failure: "عند فشل الرمية", 
  graze: "كامل عند النجاح ونصف عند الفشل", critical: "عند نجاح حاسم"
};
/** How the user's token moves, and where a file is seen or heard. */
export const MOTIONS = { auto: "تلقائية حسب القدرة", none: "بلا حركة", lunge: "يندفع إلى الهدف ويعود", recoil: "يرتد إلى الخلف", hop: "يقفز في مكانه", dodge: "يتنحى جانبًا ويعود", spin: "يدور دورة كاملة" };
export const PLACES = {
  cast: "على المستخدم حين يبدأ", swing: "ضربة من المستخدم إلى الهدف", shot: "قذيفة من المستخدم إلى الهدف",
  hit: "على من أصابته أو نالته", miss: "على من نجا منها", area: "على المنطقة كلها", path: "تطير على المسار المرسوم"
};
export const RECIPIENTS = { target: "الهدف", self: "المستخدم" };
export const TESTS = { has: "عليه تأثير", lacks: "ليس عليه تأثير", below: "مورده عند نسبة أو أقل", above: "مورده فوق نسبة" };
export const TIMINGS = { start: "بداية دور صاحبه", end: "نهاية دور صاحبه" };
/** When something an effect carries happens, to whom, and what it is. */
export const EVENTS = {
  turn: "كل دور", apply: "حين يبدأ", end: "حين ينتهي", hurt: "إذا تضرر", hit: "إذا ضرب غيره", down: "إذا نفدت صحته"
};
export const WHOM = { self: "صاحبه", other: "الطرف الآخر" };
export const TICKS = {
  damage: "ضرر", heal: "شفاء", temp: "رصيد مؤقت", gain: "زيادة مورد", lose: "إنقاص مورد",
  effect: "تطبيق تأثير", remove: "إزالة تأثير", ability: "تشغيل قدرة له"
};
export const MODS = {
  taken: "نسبة الضرر المتلقى ٪", dealt: "نسبة الضرر المسبَّب ٪", resist: "مقاومة",
  extra: "ضرر إضافي", stat: "قيمة سمة", roll: "زيادة أو نقص على رمية (+ / −)", aimed: "زيادة أو نقص لكل من يهاجمه (+ / −)", hunted: "زيادة أو نقص لمن وسمه (+ / −)",
  edge: "أفضلية أو عقوبة (نرد)", exposed: "أفضلية كل من يهاجمه (نرد)", marked: "أفضلية من وسمه عليه (نرد)", speed: "السرعة", pace: "نسبة السرعة ٪",
  max: "أقصى مورد", cost: "تكلفة القدرات", ban: "يمنع القدرات", immune: "محصّن من تأثير"
};
/** Until 1.4 effects could change these. Now each is a number its player writes, and nothing else touches it. */
export const RETIRED = { ac: "", init: "" };
/** Kinds that apply to something named, and what may be named. */
export const KEYS = {
  taken: "نوع ضرر، أو فارغ للكل", dealt: "نوع ضرر أو وسم، أو فارغ للكل", resist: "نوع ضرر، أو فارغ لكل ضرر عدا النفسي والروحي", extra: "نوع ضرر أو وسم، أو فارغ للكل",
  stat: "الجسد أو الروح أو العقل", roll: "مهارة أو دفاع أو الهجوم أو وسم", edge: "مهارة أو دفاع أو الهجوم أو وسم",
  max: "الصحة أو الرشد أو المانا أو الحظ", cost: "وسم، أو فارغ للكل", ban: "وسم أو نوع فعل، أو فارغ للكل", immune: "اسم التأثير"
};
/** Which list of suggestions helps fill each of them. */
export const WORDS = { taken: "types", resist: "types", dealt: "strikes", extra: "strikes", stat: "stats", roll: "rolls", edge: "rolls", max: "resources", cost: "uses", ban: "uses", immune: "effects" };
/** Kinds that are simply there, with no amount. */
export const PLAIN = { ban: true, immune: true };
export const PER = {
  none: "ثابت", ...Object.fromEntries(Object.entries({ health: "جرح", sanity: "جنون", mana: "شرخ", luck: "نحس" }).map(([k, one]) => [k, `لكل ${one}`])),
  missing: "لكل 10٪ مفقودة"
};
/** Events that name something instead of rolling an amount. */
export const WORDED = ["effect", "remove", "ability"];
/** Conditions worth lending: ours, and those of Foundry that change what is seen. */
export const STATUSES = {
  ...Object.fromEntries(CONDITIONS.map(c => [c.id, c.name])), hover: "يحوم", fly: "يطير", burrow: "تحت الأرض", eye: "منتبه"
};
/** Whose sheet it is, and so how its tokens behave. */
export const ROLES = { hero: "بطل", npc: "شخصية", mob: "عشوائي" };
/** How everyone but the heroes rolls. */
export const ROLLS = { auto: "تلقائي", full: "السمة كاملة", half: "نصف السمة" };
/** What is written about someone on the card and in the name of their picture, in this order. */
export const CARD = {
  kind: ["سياسي", "نظامي", "حرفي", "معرفي", "تبادلي", "سري", "رحال", "عامي", "غيبي", "شرير"], race: null,
  age: ["ذكر", "انثى", "ولد", "بنت", "شايب", "عجوز"], group: null, level: ["فردي", "قروي", "مدني", "دولي", "ضعيف"], state: ["قوبل", "ميت", "حر", "سمعوه"]
};
export const CARD_NAMES = { kind: "الصنف", race: "العرق", age: "العمر", group: "الانتماء", level: "القوة", state: "الحالة" };
export const RACES = ["بشري", "إلف", "أورك", "قزم", "غوبلن", "هوبت", "نصف إلف", "جنّي", "تيفلين", "غنوم"];
/* What spells are made of. */
export const WEAVES = { none: "قدرة عادية", open: "تفتح نافذة الإلقاء", spell: "تعويذة محفوظة", drill: "تفتح نافذة الفنون", form: "تقنية محفوظة" };
export const WAYS = { harm: "تؤذي", heal: "تشفي" };
export const FORMS = {
  now: "تقع فورًا: ضرر أو شفاء", control: "تترك أثر الغائرة على من تصيبه", aspect: "هيئة تلبس صاحبها نعمة الغائرة", ward: "حماية قصيرة", aura: "هالة أو منطقة تبقى",
  wall: "جدار يمنع المرور والرؤية", blink: "انتقال إلى موضع", weapon: "تشحن ضربته التالية", sense: "تكشف من حوله", summon: "تستدعي كائنًا"
};
export const CONTESTS = { attack: "ترمي، ومن أفلت سلم", graze: "ترمي، ومن أفلت ناله النصف", none: "تصيب بلا رمية" };
/** How much of the skill that was rolled joins an amount. */
export const SKILLED = { none: "لا شيء", half: "نصف المهارة التي رُمي بها", full: "المهارة التي رُمي بها كاملة" };
/** What an inflection may change, and what its number means there. */
export const TWISTS = {
  quicker: "الفعل يصبح نفلًا", reaction: "تُلقى كردة", gift: "تقع على حليف بدل الملقي", reach: "المدى أو الحجم ٪", count: "أهداف إضافية", aim: "زيادة أو نقص على رمية الملقي", edge: "أفضلية أو عقوبة للملقي (نرد)",
  flat: "زيادة ثابتة في المقدار", dice: "نرد الإيماءة مرة أخرى", rounds: "جولات إضافية", push: "يدفع من يصيبه", pull: "يسحب من يصيبه",
  picky: "لا تصيب إلا من أراد", quiet: "لا يُرد عليها", safe: "لا يُضرب الملقي بسببها", guard: "عقوبة على من يبطلها", bare: "تكشف الملقي حتى دوره القادم", invert: "تنقلب إلى ضدها"
};
/** Changes that need no number. */
export const SIMPLE = { quicker: true, reaction: true, picky: true, quiet: true, safe: true, bare: true, invert: true, feint: true, infuse: true, steady: true, blood: true };
/* What techniques are made of. */
export const MOVES = { strike: "ضربة", guard: "صدّ يخفف الضربة", stance: "وقفة يلبسها وتبقى", tactic: "مناورة بلا ضربة", step: "حركة إلى موضع" };
/** What a maneuver hands out, besides what it leaves on people. */
export const GIVES = { none: "لا شيء", temp: "صحة مؤقتة", heal: "شفاء" };
export const DISTANCES = { any: "أي سلاح", near: "سلاح قريب", far: "سلاح بعيد" };
export const GROWTHS = { die: "نرد من السلاح", blow: "ضربة أخرى" };
/** What a knack may change, and an art always does. */
export const KNACKS = {
  quicker: "الفعل يصبح نفلًا", reaction: "تُستخدم ردة على من ضربه", project: "تصل ضربة القريب إلى بعيد، بالأقدام", coat: "نرد إضافي بهذا العدد من الأوجه", pierce: "يتجاهل من المقاومة",
  finish: "نرد سلاح إضافي على من صحته نصفها أو أقل", prey: "نرد إضافي على من لا يحمي نفسه، بعدد أوجهه", rounds: "جولات إضافية", reach: "المدى أو الحجم ٪", far: "أقدام إضافية للمدى والمساحة",
  push: "يدفع من يصيبه", pull: "يسحب من يصيبه", hamper: "ينقص سرعة من يصيبه بالأقدام", aim: "زيادة أو نقص على الرمية", edge: "أفضلية أو عقوبة (نرد)", count: "أهداف إضافية", feint: "تصدها الاستجابة وحدها",
  infuse: "تحمل غائرة يعرفها", gift: "الصد يقع على حليف، ومداه بالأقدام", poise: "زيادة على دفاعاته حتى دوره القادم", steady: "الضربات المتتالية لا يصغر نردها", quiet: "لا يُرد عليها",
  bare: "تكشفه حتى دوره القادم", blood: "نصف الثمن من صحته: نقطتان لكل مانا"
};
export const SHAPES = { any: "كل الإيماءات", single: "هدف", round: "دائرة", cone: "مخروط", line: "خط", self: "الملقي نفسه" };
export const FACES = { any: "الوجهين", main: "وجهها", dark: "وجهها المقلوب" };

export const DAMAGE_TYPES = ["نار", "برد", "برق", "حمض", "سم", "قاطع", "ثاقب", "ساحق", "روحي", "نفسي", "نور", "ظلام"];

const str = (initial = "") => new F.StringField({ required: true, blank: true, initial });
const pick = (choices, initial) => new F.StringField({ required: true, blank: false, choices: Object.keys(choices), initial });
const int = (initial = 0, min = 0) => new F.NumberField({ required: true, nullable: false, integer: true, initial, min });
const num = (initial = 0, min = 0) => new F.NumberField({ required: true, nullable: false, initial, min });
const rows = schema => new F.ArrayField(new F.SchemaField(schema));
const table = schema => new F.TypedObjectField(new F.SchemaField(schema));

/** Before 1.6 any skill could be a save. Each of them is now one of the three, known by its stat. */
const settleSave = check => {
  if (check?.skill) Object.assign(check, { stat: saveOf(check.skill, check.stat ?? "body"), skill: "" });
};

/** What luck and dice decided when the target rolled is said the other way round now that only the user does. */
const TURNED = { success: "failure", failure: "success", half: "graze" };
/**
 * Before 3.3 targets rolled saves against the skill of the user, and attacks were made against armour or
 * a skill. Now the user always rolls, against one of the three defences.
 */
const settleCheck = source => {
  const { check, steps } = source;
  if (!check) return;
  if (check.kind === "save") {
    settleSave(check);
    Object.assign(check, { kind: "attack", times: 1, against: check.stat ?? "body", skill: check.vsSkill ?? "", stat: check.vsStat ?? "body", fixed: false });
    for (const step of Array.isArray(steps) ? steps : []) step.when = TURNED[step.when] ?? step.when;
  } else if (check.against === undefined && ("versus" in check || "vsSkill" in check)) {
    const plain = check.versus ? check.versus === "ac" : !check.vsSkill;
    check.against = plain ? usualDefence(source) : saveOf(check.vsSkill, check.vsStat ?? "body");
  }
  for (const old of ["versus", "vsSkill", "vsStat", "base"]) delete check[old];
};

/** What an effect does. Shared by effect items, ability steps and applied states. */
const effectSchema = () => ({
  description: str(),
  rounds: int(), hits: int(), /** Rounds it stays on whoever leaves the zone that gave it. */ linger: int(), timing: pick(TIMINGS, "start"),
  /** The level it comes with, and the highest it can reach. Applied again, it climbs by its level instead of only starting over. */
  level: int(1, 1), stack: int(1, 1),
  /** A roll its bearer makes each turn to be rid of it. */
  shake: new F.SchemaField({ on: new F.BooleanField(), skill: str(), stat: pick(STATS, "body"), dc: int(), /** Added to a difficulty that is borrowed from the ability. */ more: int() }),
  status: str(),
  /** How it changes the token while it lasts. */
  look: new F.SchemaField({ img: str(), scale: num(1), alpha: num(1), light: num(), color: str(), /** How far it feels others, even through walls. */ sense: num() }),
  gate: new F.SchemaField({ resource: pick(RESOURCES, "health"), percent: int() }),
  mods: rows({ kind: pick({ ...MODS, ...RETIRED }, "resist"), key: str(), value: int(1, -9999), per: pick(PER, "none"), /** The level it joins at, and whether it stays as it is above that. */ at: int(1, 1), flat: new F.BooleanField() }),
  ticks: rows({ on: pick(EVENTS, "turn"), who: pick(WHOM, "self"), kind: pick(TICKS, "damage"), amount: str("1d4"), type: str(), resource: pick(RESOURCES, "health"), name: str(), at: int(1, 1), flat: new F.BooleanField() })
});

const targetSchema = (range = 30) => new F.SchemaField({
  kind: pick(TARGETS, "single"), range: num(range), size: num(10),
  angle: int(90, 1), width: num(5), count: int(2, 1), split: int(), side: pick(SIDES, "all"), spareSelf: new F.BooleanField({ initial: true })
});
/** What is seen and heard, one file or sound in each row. */
const showFields = () => ({ at: pick(PLACES, "hit"), option: str(), img: str(), sound: str(), scale: num(1), volume: num(0.7), delay: int(), from: int(), length: int() });

const placedEffect = () => new F.SchemaField({ name: str(), img: str(), ...effectSchema() });

/** A group: whoever the GM gathered, how many there are of each, and what is written about them. */
export class GroupData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { members: rows({ id: str(), count: int(1, 1) }), notes: str() };
  }
}

export class CharacterData extends foundry.abstract.TypeDataModel {
  /** Before 1.4 there was one page of notes. */
  static migrateData(source) {
    if (typeof source.notes === "string") {
      if (source.notes.trim() && !source.drafts) source.drafts = { firstdraft000000: { title: "السيرة", body: source.notes } };
      delete source.notes;
    }
    // Before 1.6 saves were ordinary skills. Whatever was invested in them moves to the three that replaced them.
    // "turn" is only there when a whole character is read, never when a sheet sends its changes.
    if (source.skills && source.turn && !source.saves) {
      source.saves = {};
      for (const s of Object.values(source.skills)) for (const stat of Object.keys(SAVES)) {
        if (saveOf(s?.name, "") === stat) source.saves[stat] = Math.max(source.saves[stat] ?? 0, s.points ?? 0);
      }
    }
    // Before 1.5 the turn order was worked out. Keep the number people were used to. Armour is gone since 3.3.
    if (typeof source.ac === "object" && source.ac) source.init ??= half(source.stats?.body ?? 0);
    delete source.ac;
    return super.migrateData(source);
  }

  static defineSchema() {
    const start = { health: 20, sanity: 10, mana: 10, luck: 10 };
    return {
      stats: new F.SchemaField(Object.fromEntries(Object.keys(STATS).map(k => [k, int(0, -99)]))),
      /** Training in the three saves that everyone has. */
      saves: new F.SchemaField(Object.fromEntries(Object.keys(SAVES).map(k => [k, int(0, -99)]))),
      /** Saves that succeeded since their ticks were last cleared. */
      marks: new F.SchemaField(Object.fromEntries(Object.keys(SAVES).map(k => [k, new F.BooleanField()]))),
      resources: new F.SchemaField(Object.fromEntries(Object.keys(RESOURCES).map(k => [k, new F.SchemaField({
        value: int(start[k]), max: int(start[k]), temp: int(), burden: int()
      })]))),
      speed: int(30),
      /** Added to the turn order roll. Typed by hand. */
      init: int(0, -99),
      /** The rolls made at zero health since falling. */
      death: new F.SchemaField({ wins: int(), fails: int() }),
      /** What this character already spent this turn. */
      turn: new F.SchemaField({ action: new F.BooleanField(), bonus: new F.BooleanField(), reaction: new F.BooleanField() }),
      skills: table({ name: str(), stat: pick(STATS, "body"), points: int(0, -99), marked: new F.BooleanField() }),
      resistances: table({ name: str(), value: int(0, -9999) }),
      /** Empty until the character is first made. */
      role: new F.StringField({ required: true, blank: true, choices: ["", ...Object.keys(ROLES)], initial: "" }),
      rolls: pick(ROLLS, "auto"),
      /** Resources shown besides health, and counters of its own, for whoever is not a hero. */
      bars: new F.ArrayField(str()),
      counters: table({ name: str(), value: int(), max: int() }),
      card: new F.SchemaField(Object.fromEntries(Object.keys(CARD).map(k => [k, str()]))),
      /** Free pages: a past, a secret, a shopping list. */
      drafts: table({ title: str(), body: str(), color: str(), pinned: new F.BooleanField(), time: int() }),
      /** Faces to switch between, on the sheet and on the token. */
      images: new F.ArrayField(str())
    };
  }

  /** Applied Sard states that are switched on. */
  get states() {
    return [...this.parent.allApplicableEffects()].filter(e => e.type === "state" && e.active);
  }

  prepareDerivedData() {
    // What this world does without is empty for everyone. What they had stays written, for the day it returns.
    for (const [id, r] of Object.entries(this.resources)) if (!uses(id)) Object.assign(r, { value: 0, max: 0, temp: 0, burden: 0 });
    this.mods = collectMods(this.states.map(e => e.system), this.resources);
    for (const [id, r] of Object.entries(this.resources)) if (uses(id)) r.max = Math.max(0, this._source.resources[id].max + total(this.mods, "max", RESOURCES[id]));
    this.pace = pace(this.speed, this.mods);
  }

  /** The stat as someone who is not a hero rolls it when it is clicked. */
  statRoll(stat) {
    const it = this.bonus("", stat);
    return isPlain(this) || this.rolls === "half" ? it : halved(it);
  }

  /** What stands behind an ability: the trained skill of a hero, and the whole stat of anyone else however they roll. */
  power(skill, stat) {
    if (!isExtra(this)) return this.bonus(skill, stat);
    const { stat: used, value } = bonus(Object.create(this, { rolls: { value: "full" } }), skill, stat, this.mods);
    return { label: STATS[used], value };
  }

  /** One of the three saves. */
  save(stat) {
    return this.bonus(SAVES[stat], stat, saveWords(stat));
  }

  /** What whoever attacks this defence must reach, and which one it is. Everyone but the heroes defends with the stat itself. */
  defence(against) {
    if (against === EITHER) return ["body", "mind"].map(s => this.defence(s)).reduce((a, b) => b.dc > a.dc ? b : a);
    const { value, edge, parts } = this.save(against);
    return { dc: Math.max(0, BASE + value), value, edge, parts, stat: against, vs: (isExtra(this) ? STATS : SAVES)[against] };
  }

  /** @param {string[]} also  Other words modifiers may reach this roll by, such as a tag */
  bonus(skill, stat, also = []) {
    // An injury may reach every test of a stat, whatever the skill, but never the save.
    const words = [...also, ...also.includes(SAVE) ? [] : [testsOf(bonus(this, skill, stat).stat)]];
    const result = bonus(this, skill, stat, this.mods, words);
    // Each mark of bad luck makes one more face as bad as a 1.
    return { ...joined(result, edges(this.mods, result.label, words)), slip: 1 + this.resources.luck.burden };
  }
}

export class AbilityData extends foundry.abstract.TypeDataModel {
  static migrateData(source) {
    // Before 1.3 equipment was its own kind of ability.
    if ("slot" in source) {
      const tag = OLD_SLOTS[source.slot];
      if (tag) Object.assign(source, { toggle: true, tags: joinTags([tag, ...tagsOf(source.tags)]) });
      delete source.slot;
    }
    settleCheck(source);
    for (const step of Array.isArray(source.steps) ? source.steps : []) settleSave(step?.effect?.shake);
    return super.migrateData(source);
  }

  static defineSchema() {
    return {
      description: str(), tags: str(), action: pick(ACTIONS, "action"),
      /** It succeeded since its tick was last cleared. */
      marked: new F.BooleanField(),
      /** Its lasting effect can be switched off, as when armour is taken off. */
      toggle: new F.BooleanField(), equipped: new F.BooleanField({ initial: true }), trigger: pick(TRIGGERS, "none"),
      /** Choices offered at use. Costs and steps may belong to one of them. */
      options: rows({ name: str(), range: num() }),
      costs: rows({ resource: pick(RESOURCES, "mana"), amount: int(1), per: int(), option: str() }),
      /** Mana it takes at the start of each of its user's turns, as long as what it made is still there. */
      upkeep: int(),
      uses: new F.SchemaField({ value: int(), max: int(), reload: pick(ACTIONS, "bonus"), rest: pick(RESTS, "none") }),
      cooldown: new F.SchemaField({ rounds: int(), left: int() }),
      target: targetSchema(),
      check: new F.SchemaField({
        kind: pick(CHECKS, "none"), times: int(1, 1), skill: str(), stat: pick(STATS, "body"),
        fixed: new F.BooleanField(), dc: int(12), /** What the target defends with. */ against: pick(AGAINST, EITHER),
        /** Extra dice in favour of the user, or against when negative. */
        edge: int(0, -4),
        /** A plain number on the same roll. */
        aim: int(0, -99)
      }),
      /** Whoever it hits cannot answer it. */
      quiet: new F.BooleanField(),
      /** Whoever lies in wait for spells cannot strike its caster for it. */
      safe: new F.BooleanField(),
      /** How many penalties whoever tries to break this spell rolls with. */
      guard: int(),
      /** What a spell is woven from. It stays with the finished spell, so it can be woven again. */
      weave: new F.SchemaField({
        mode: pick(WEAVES, "none"), rune: str(), gesture: str(), inflections: new F.ArrayField(str()), power: int(1, 1), type: str(), dark: new F.BooleanField(),
        /** The same for a technique: its art and technique, and the weapon in hand with the way it is held. */
        art: str(), technique: str(), arm: str(), grip: str()
      }),
      steps: rows({
        kind: pick(STEPS, "damage"), when: pick(WHEN, "always"), to: pick(RECIPIENTS, "target"),
        amount: str("1d6"), skilled: pick(SKILLED, "none"), type: str(), resource: pick(RESOURCES, "health"), name: str(), option: str(),
        /** Resistance this damage goes through. */
        pierce: int(),
        effect: placedEffect(),
        /** A zone that moves with the user, as an aura. */
        follow: new F.BooleanField(),
        any: new F.BooleanField(),
        conditions: rows({
          who: pick(RECIPIENTS, "target"), test: pick(TESTS, "has"), name: str(),
          resource: pick(RESOURCES, "health"), percent: int(50)
        })
      }),
      /** What is seen and heard. It never changes what happens. */
      motion: pick(MOTIONS, "auto"),
      /** Milliseconds until the blow lands; zero leaves it to the kind of movement. */
      land: int(),
      shows: rows(showFields())
    };
  }
}

/* ---------------------------------------- */
/*  Spellcraft                              */
/* ---------------------------------------- */

/** The power behind a spell: what it is made of, and what it does to people. */
export class RuneData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: str(), color: str("#c9a35f"), way: pick(WAYS, "harm"), resource: pick(RESOURCES, "health"),
      /** Kinds of damage. With more than one, the caster picks each time. */
      types: str(),
      /** What a healing rune does to people once turned around. */
      dark: str(),
      against: pick(AGAINST, "mind"), skill: str("السحر"), stat: pick(STATS, "mind"), opposed: str(),
      /** Its deeper properties are open to this character. */
      mastered: new F.BooleanField(),
      /** What a critical success leaves on people, with the rune as it is and turned around. */
      mark: placedEffect(), darkMark: placedEffect(),
      /** What it gives whoever wears it, and what the air of it does to foes who stand in it. */
      boon: placedEffect(), haze: placedEffect(),
      /** What it looks like when it is called up as a creature. */
      spirit: new F.SchemaField({ name: str(), img: str() }),
      shows: rows({ ...showFields(), shape: pick(SHAPES, "any"), face: pick(FACES, "any") })
    };
  }

  /** What works on something this world does without works on the body. */
  prepareDerivedData() {
    if (!uses(this.resource)) this.resource = "health";
  }
}

/** The shape a spell takes: whom it reaches, how, and how strong it is for its mana. */
export class GestureData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: str(), /** Begins the name of the spell. */ word: str(), /** The same, for a curse. */ bane: str(),
      /** Whoever has a rune can do it. */
      basic: new F.BooleanField(),
      action: pick(ACTIONS, "action"), form: pick(FORMS, "now"), cost: int(1),
      /** Rolled amounts, at the first degree of intensity and for each one after it. The price doubles with every degree. */
      dice: str("1d6"), per: str("1d6"), bonus: new F.BooleanField({ initial: true }),
      /** Plain amounts, such as resistance or feet, for forms that roll nothing. */
      value: int(), step: int(),
      /** The highest degree. Zero leaves it to the mana of the caster. */
      most: int(5), rounds: int(), /** The part of what the intensity takes, in hundredths, that it takes again every turn it lasts. */ upkeep: int(), move: new F.BooleanField(),
      /** Who answers a summons, and who answers instead from some degree on. */
      creature: str(), elder: str(), elderAt: int(3, 1),
      /** What foes defend with. Left blank, the rune decides. */
      against: new F.StringField({ required: true, blank: true, choices: ["", ...Object.keys(AGAINST)], initial: "" }),
      check: pick(CONTESTS, "attack"), target: targetSchema()
    };
  }
}

/** A twist on a spell. Each row changes one thing, so new ones need no code. */
export class InflectionData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: str(), /** Ends the name of the spell. */ phrase: str(),
      /** Mana it adds, or a share of what the intensity takes when that is more. Below zero they save instead. */
      cost: int(0, -9), share: int(0, -100),
      /** How many times one spell may take it. */
      stack: int(1, 1),
      changes: rows({ kind: pick(TWISTS, "flat"), value: int(1, -999) })
    };
  }
}

/* ---------------------------------------- */
/*  Arts of war                             */
/* ---------------------------------------- */

const knackRows = () => rows({ kind: pick(KNACKS, "edge"), value: int(1, -999) });

/** A way of fighting: which weapons it is made for, and what it does to every technique done with them. */
export class ArtData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: str(), /** Where in the world it may be learned. */ source: str(), color: str("#c98f5f"), /** Ends the name of a technique. */ phrase: str(),
      /** Words found in the names or tags of its weapons, and what techniques may ask for. */
      weapons: str(), tags: str(),
      skill: str("السيافة"), stat: pick(STATS, "body"), against: pick(AGAINST, EITHER),
      /** For whoever has no such weapon on the sheet. */
      dice: str("1d8"), type: str("قاطع"), range: num(5),
      /** What it always does, by name. */
      trait: str(), changes: knackRows(),
      /** Mastered, a critical success leaves this on people. */
      mastered: new F.BooleanField(), mark: placedEffect(),
      shows: rows(showFields())
    };
  }
}

/** A movement of the body. The weapon says how much it hurts, and this says whom it reaches and how. */
export class TechniqueData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: str(), source: str(), /** Begins the name. */ word: str(), /** Whoever has an art can do it. */ basic: new F.BooleanField(),
      action: pick(ACTIONS, "action"), form: pick(MOVES, "strike"), cost: int(1), /** The highest degree. Zero leaves it to their mana. */ most: int(5),
      distance: pick(DISTANCES, "any"), needs: str(),
      /** Weapon dice it adds at the first degree, and what each degree after it adds. */
      first: int(), grows: pick(GROWTHS, "die"), times: int(1, 1), lighter: new F.BooleanField(), pierce: int(), move: new F.BooleanField(),
      /** Plain amounts for forms that do not strike. */
      value: int(), step: int(), rounds: int(), upkeep: int(), gives: pick(GIVES, "none"),
      against: new F.StringField({ required: true, blank: true, choices: ["", ...Object.keys(AGAINST)], initial: "" }),
      check: pick(CONTESTS, "attack"), /** A range of zero is that of the weapon. */ target: targetSchema(0), /** What it leaves on whoever it hits, or what a stance puts on its owner. */ mark: placedEffect(),
      shows: rows(showFields())
    };
  }
}

/** A trick learned from someone or somewhere. Each row changes one thing, so new ones need no code. */
export class KnackData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { description: str(), source: str(), phrase: str(), cost: int(0, -9), share: int(0, -100), stack: int(1, 1), changes: knackRows() };
  }
}

export class EffectData extends foundry.abstract.TypeDataModel {
  static migrateData(source) {
    settleSave(source.shake);
    return super.migrateData(source);
  }

  static defineSchema() {
    return effectSchema();
  }
}

export class SkillPackData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { description: str(), skills: rows({ name: str(), stat: pick(STATS, "body") }) };
  }
}

export class StateData extends foundry.data.ActiveEffectTypeDataModel {
  static migrateData(source) {
    settleSave(source.shake);
    return super.migrateData(source);
  }

  static defineSchema() {
    return {
      ...super.defineSchema(), ...effectSchema(),
      left: int(), hitsLeft: int(), /** Its level now. */ count: int(1, 1), zone: str(), origin: str(), originName: str(),
      /** The one casting that keeps it going: who pays for it each turn, and how much. */
      hold: new F.SchemaField({ id: str(), by: str(), cost: int(), name: str(), img: str() }),
      /** An injury: whose table it is from, what heals it, and what it took away. */
      trauma: new F.SchemaField({ kind: str(), id: str(), part: str(), treated: new F.BooleanField(), item: str() }),
      /** Turn on which the state was applied, and the last turn it was processed. */
      born: str(), last: str()
    };
  }

  /** Foundry itself applies changes to tokens, so its rows are written from the plain fields. */
  prepareBaseData() {
    super.prepareBaseData?.();
    this.ticks = ticksHere(this.ticks);
    const { img, scale, alpha, light, color } = this.look, row = (key, value, type = "override") => ({ key: `token.${key}`, value, type, phase: "initial", priority: 20 });
    this.changes = [
      ...(img ? [row("texture.src", img)] : []), ...(alpha < 1 ? [row("alpha", alpha)] : []),
      ...(scale !== 1 && scale > 0 ? [row("width", scale, "multiply"), row("height", scale, "multiply")] : []),
      ...(light ? [row("light.bright", light / 2, "upgrade"), row("light.dim", light, "upgrade"), ...(color ? [row("light.color", color), row("light.alpha", 0.35)] : [])] : [])
    ];
  }
}

export class UsageData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { state: new F.ObjectField() };
  }
}

/** Map region that lends an effect to whoever stands in it. Events are Foundry's own. */
export class ZoneData extends foundry.data.regionBehaviors.RegionBehaviorType {
  static migrateData(source) {
    settleSave(source.effect?.shake);
    return super.migrateData(source);
  }

  static defineSchema() {
    return { origin: str(), originName: str(), side: pick(SIDES, "all"), disposition: int(0, -9), effect: placedEffect() };
  }

  /** Assigned by the engine, which owns all changes to actors. */
  static handlers = {};
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER](event) { return ZoneData.handlers.enter?.(this, event); },
    [CONST.REGION_EVENTS.TOKEN_EXIT](event) { return ZoneData.handlers.exit?.(this, event); }
  };
}
