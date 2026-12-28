import { ACTIONS, MAGIC, testsOf, signed, edgeWord } from "./rules.mjs";

/** Starting points offered by the ability editor while an ability is still empty. */
const icon = p => `icons/${p}.webp`;

export const PRESETS = [
  { name: "هجوم قريب", img: icon("weapons/swords/sword-guard"), system: {
    tags: "سلاح، قريب", target: { kind: "single", range: 5 }, check: { kind: "attack", skill: "السيافة", stat: "body" },
    steps: [{ kind: "damage", when: "success", amount: "1d8 + [الجسد]", type: "قاطع" }] } },
  { name: "هجوم بعيد", img: icon("weapons/bows/shortbow-leather"), system: {
    tags: "سلاح، بعيد", target: { kind: "single", range: 60 }, check: { kind: "attack", skill: "الرماية", stat: "body" },
    steps: [{ kind: "damage", when: "success", amount: "1d8 + [الجسد]", type: "ثاقب" }] } },
  { name: "انفجار", img: icon("magic/fire/explosion-fireball-large-orange"), system: {
    tags: "سحر، منطقة", costs: [{ resource: "mana", amount: 3 }], target: { kind: "circle", range: 60, size: 10, spareSelf: false },
    check: { kind: "attack", stat: "mind", against: "mind" }, steps: [{ kind: "damage", when: "graze", amount: "3d6", type: "نار" }] } },
  { name: "شفاء", img: icon("magic/holy/prayer-hands-glowing-yellow"), system: {
    tags: "سحر، شفاء", action: "bonus", costs: [{ resource: "mana", amount: 2 }], target: { kind: "single", range: 30 },
    steps: [{ kind: "heal", amount: "1d8 + [الروح]" }] } },
  { name: "تقوية", img: icon("magic/defensive/barrier-shield-dome-deflect-teal"), system: {
    tags: "سحر، حماية", action: "bonus", costs: [{ resource: "mana", amount: 1 }], target: { kind: "single", range: 30 },
    steps: [{ kind: "effect", effect: { name: "حماية", rounds: 3, mods: [{ kind: "aimed", value: -2 }] } }] } },
  { name: "ردة تنصّف الضرر", img: icon("magic/defensive/armor-stone-skin"), system: {
    tags: "دفاع", action: "reaction", trigger: "hurt", target: { kind: "self" },
    steps: [{ kind: "effect", effect: { name: "درء الضربة", hits: 1, mods: [{ kind: "taken", key: "", value: 50 }] } }] } },
  { name: "درع أو لباس", img: icon("equipment/chest/breastplate-collared-leather-brown"), passive: [{ kind: "resist", value: 1 }], system: {
    tags: "درع", action: "passive", toggle: true, target: { kind: "self" }, steps: [] } },
  { name: "غرض يُستهلك", img: icon("consumables/potions/potion-flask-corked-shiny-red"), system: {
    tags: "مستهلك", action: "bonus", uses: { value: 3, max: 3, reload: "free" }, target: { kind: "single", range: 5 },
    steps: [{ kind: "heal", amount: "2d4 + 2" }] } }
];

/**
 * The one list of what may lie on anyone. The panel, the tables of injuries, critical failures, runes and
 * abilities all take from here, by id and by level, so the same thing never has two names or two rules.
 * A level multiplies every row: 1d6 is 2d6 at the second. A row that is `flat` stays as it is, and one with
 * `at` joins from that level on. The ids of Foundry's own conditions are kept, so its eyes and ears understand them.
 */
export const GROUPS = { body: "الجسد", senses: "الحواس", mind: "العقل", wounds: "ضرر مستمر", magic: "المانا", help: "عون", harm: "ضعف" };
/**
 * How hard an effect bites: one point for each level of what reaches every roll, two of what reaches one thing. Only what takes
 * someone's eyes, their will or their body away, or hides them from sight, throws another die.
 */
const by = (key, value, more = {}) => ({ kind: "roll", key, value, ...more }), aimed = (value, more = {}) => ({ kind: "aimed", value, ...more });
const penalty = (key, value = -1, more = {}) => ({ kind: "edge", key, value, ...more }), still = { kind: "pace", value: 0, flat: true }, helpless = { kind: "ban", key: "" };
const open = (value = 1, more = {}) => ({ kind: "exposed", value, ...more }), pace = (value, more = {}) => ({ kind: "pace", value, flat: true, ...more }), most = (key, value) => ({ kind: "max", key, value });
const each = (kind, amount, more = {}) => ({ on: "turn", kind, amount, ...more }), flat = { flat: true }, from = at => ({ at, flat: true });
const until = (stat, dc = 12) => ({ on: true, stat, dc });
/** Levels that only add dice or a point may climb high. The rest stop at three. */
const HIGH = 10, SMALL = 20, STEPS = 3;
const condition = (id, group, name, img, description, system) => ({ id, group, name, img: icon(img), system: { description, status: id, timing: "end", ...system } });
export const CONDITIONS = [
  condition("prone", "body", "طايح", "skills/wounds/injury-pain-body-orange", "على الأرض: نصف سرعته، و−2 على هجومه، و+2 لمن يهاجمه. يزول حين يقوم.", { mods: [pace(50), by("الهجوم", -2), aimed(2)] }),
  condition("unconscious", "body", "مغمى عليه", "magic/control/hypnosis-mesmerism-swirl", "لا يتحرك ولا يفعل شيئًا، ومن يهاجمه له أفضليتان، واستجابته −4.", { mods: [still, helpless, open(2), by("الاستجابة", -4)] }),
  condition("sleep", "body", "نائم", "magic/control/sleep-bubble-purple", "كالمغمى عليه، لكن أي ضرر يوقظه.", { mods: [still, helpless, open()], ticks: [{ on: "hurt", kind: "remove" }] }),
  condition("stun", "body", "مصعوق", "magic/lightning/bolt-forked-blue-yellow", "تضيع عليه جولته: لا حركة ولا قدرات.", { rounds: 1, mods: [still, helpless, open()] }),
  condition("restrain", "body", "مقيّد", "magic/control/debuff-chains-ropes-blue", "لا يتحرك من مكانه: −2 على هجومه واستجابته، و+2 لمن يهاجمه. يحاول الإفلات كل دور، وكل درجة قيد يحتاج إفلاتًا.", { stack: STEPS, shake: until("body"), mods: [still, aimed(2, flat), by("الهجوم", -2, flat), by("الاستجابة", -2, flat)] }),
  condition("grappled", "body", "ممسوك", "skills/melee/unarmed-punch-fist-blue", "عالق في مكانه. يحاول الإفلات كل دور، وكل درجة قبضة تحتاج إفلاتًا.", { stack: STEPS, shake: until("body"), mods: [still] }),
  condition("slow", "body", "بطيء", "magic/control/debuff-chains-blue", "نصف سرعته، ثم ربعها، ثم لا يتحرك.", { stack: STEPS, mods: [pace(50), pace(50, { at: 2 }), pace(0, { at: 3 })] }),
  condition("tired", "body", "منهك", "skills/wounds/injury-face-impact-orange", "لكل درجة: −1 على كل رمية، وعشر أقدام أقل، حتى يرتاح.", { stack: STEPS, mods: [by("", -1), { kind: "speed", key: "", value: -10 }] }),
  condition("concussion", "body", "ارتجاج", "skills/wounds/injury-face-impact-orange", "رأسه يدور: −2 على كل اختبارات العقل لكل درجة.", { stack: STEPS, mods: [by(testsOf("mind"), -2)] }),
  condition("sprain", "body", "التواء", "skills/wounds/injury-pain-body-orange", "مفصل لا يحمله. لكل درجة: عشر أقدام أقل، و−2 على كل اختبارات الجسد.", { stack: STEPS, mods: [{ kind: "speed", key: "", value: -10 }, by(testsOf("body"), -2)] }),
  condition("bruise", "body", "كدمة", "skills/movement/arrow-down-pink", "−1 على كل رمية لكل درجة.", { stack: SMALL, mods: [{ kind: "roll", key: "", value: -1 }] }),
  condition("blind", "senses", "أعمى", "skills/wounds/injury-eyes-blood-red", "لا يرى: يهاجم بعقوبة، و+2 لمن يهاجمه، و−4 على إدراكه.", { mods: [penalty("الهجوم"), aimed(2), by("الإدراك", -4)] }),
  condition("deaf", "senses", "أصم", "magic/sonic/scream-wail-shout-teal", "لا يسمع: −2 على إدراكه.", { mods: [by("الإدراك", -2)] }),
  condition("invisible", "senses", "مخفي", "magic/perception/silhouette-stealth-shadow", "لا يراه أحد: يهاجم بأفضلية، ومن يهاجمه بعقوبة، و+4 على تخفيه. ينكشف إذا ضرب.", { look: { alpha: 0.4 }, mods: [penalty("الهجوم", 1), open(-1), by("التخفي", 4)], ticks: [{ on: "hit", kind: "remove" }] }),
  condition("fear", "mind", "خائف", "magic/control/fear-fright-monster-purple-blue", "−1 على كل رمية لكل درجة، ونصف سرعته. الثالثة: يتجمد فلا يقوى على أي فعل. يحاول أن يتماسك كل دور.", { stack: STEPS, shake: until("soul"), mods: [by("", -1), pace(50), { kind: "ban", key: ACTIONS.action, at: 3 }] }),
  condition("confused", "mind", "مرتبك", "magic/control/hypnosis-mesmerism-eye", "−2 على كل رمية لكل درجة. يحاول أن يفيق كل دور.", { stack: STEPS, shake: until("soul"), mods: [by("", -2)] }),
  condition("charmed", "mind", "مفتون", "magic/control/mouth-smile-deception-purple", "لا يرفع يده على من فتنه: −4 على حدسه، و−2 على عزيمته. يحاول أن يفيق كل دور.", { shake: until("soul"), mods: [by("الحدس", -4), by("العزيمة", -2)] }),
  condition("daze", "mind", "مشتت", "magic/control/hypnosis-mesmerism-swirl", "لا ردة له. الدرجة الثانية: و−2 على هجومه. الثالثة: و−1 على كل رمية.", { stack: STEPS, rounds: 1, mods: [{ kind: "ban", key: ACTIONS.reaction }, by("الهجوم", -2, from(2)), by("", -1, from(3))] }),
  condition("startle", "mind", "مجفل", "magic/control/fear-fright-mask-orange", "يجفل من كل شيء: −2 على الاستجابة لكل درجة.", { stack: STEPS, rounds: 2, mods: [by("الاستجابة", -2)] }),
  condition("collapse", "mind", "منهار", "magic/control/control-influence-puppet", "يداه ترتجفان ولا يقوى على أي فعل. تبقى له الحركة والنفل.", { mods: [{ kind: "ban", key: ACTIONS.action }] }),
  condition("visions", "mind", "هلاوس", "magic/perception/eye-ringed-glow-angry-small-teal", "يرى ويسمع ما ليس هناك: −2 على الإدراك لكل درجة.", { stack: STEPS, mods: [by("الإدراك", -2)] }),
  condition("dread", "mind", "وسواس", "magic/unholy/silhouette-robe-evil-power", "−1 على دفاعاته الثلاثة لكل درجة.", { stack: SMALL, mods: [{ kind: "roll", key: "الإنقاذ", value: -1 }] }),
  condition("distrust", "mind", "ريبة", "magic/control/mouth-smile-deception-purple", "الكل يريد أذيته: −2 على كل اختبارات الروح لكل درجة.", { stack: STEPS, mods: [by(testsOf("soul"), -2)] }),
  condition("sleepless", "mind", "أرق", "magic/control/fear-fright-white", "لا نوم يريحه: أقصى صحته أقل بخمس لكل درجة.", { stack: STEPS, mods: [most("الصحة", -5)] }),
  condition("erosion", "mind", "تآكل", "magic/control/debuff-energy-hold-pink", "شيء منه لا يعود: أقصى رشده أقل بثلاث لكل درجة.", { stack: STEPS, mods: [most("الرشد", -3)] }),
  condition("burning", "wounds", "احتراق", "magic/fire/flame-burning-fist-strike", "نار تأكله كل دور حتى تنطفئ: 1d6 لكل درجة.", { stack: HIGH, timing: "start", rounds: 3, look: { light: 10, color: "#ff8a3c" }, shake: until("mind"), ticks: [each("damage", "1d6", { type: "نار" })] }),
  condition("bleeding", "wounds", "نزيف", "skills/wounds/injury-triple-slash-bleed", "يخسر 1d6 لكل درجة في نهاية كل دور، حتى يُضمَّد أو يستعيد شيئًا من صحته.", { stack: HIGH, shake: until("body"), ticks: [each("damage", "1d6")] }),
  condition("poison", "wounds", "مسموم", "magic/death/skull-poison-green", "سم يسري: 1d4 لكل درجة، و−2 على الهجوم.", { stack: HIGH, timing: "start", rounds: 3, shake: until("body"), mods: [by("الهجوم", -2, flat)], ticks: [each("damage", "1d4", { type: "سم" })] }),
  condition("frozen", "wounds", "متجمد", "magic/water/barrier-ice-water-cube", "صقيع يؤلمه 1d4 لكل درجة، ونصف سرعته.", { stack: HIGH, timing: "start", rounds: 2, mods: [pace(50)], ticks: [each("damage", "1d4", { type: "برد" })] }),
  condition("leak", "magic", "تسرّب", "magic/water/wave-water-blue", "يخسر 1d4 مانا لكل درجة في نهاية كل دور، حتى يُسد الشق أو يستعيد شيئًا من ماناه.", { stack: HIGH, ticks: [each("lose", "1d4", { resource: "mana" })] }),
  condition("silence", "magic", "صامت", "magic/control/debuff-chains-ropes-blue", "لا يخرج منه سحر: لا يستخدم ما وسمه «سحر».", { mods: [{ kind: "ban", key: MAGIC }] }),
  condition("burden", "magic", "ثقل", "magic/control/debuff-chains-blue", "كل سحر يكلفه نقطة زيادة لكل درجة.", { stack: STEPS, mods: [{ kind: "cost", key: MAGIC, value: 1 }] }),
  condition("unsteady", "magic", "اضطراب", "magic/lightning/bolt-forked-blue-yellow", "المانا لا تطيعه: −2 على كل هجوم بالسحر لكل درجة.", { stack: STEPS, mods: [by(MAGIC, -2)] }),
  condition("hairline", "magic", "صدع", "magic/lightning/orb-ball-spiral-blue", "−1 على ضرر كل سحر يلقيه لكل درجة.", { stack: SMALL, mods: [{ kind: "extra", key: MAGIC, value: -1 }] }),
  condition("dull", "magic", "خفوت", "magic/unholy/orb-glowing-purple", "أقصى ماناه أقل بثلاث لكل درجة.", { stack: STEPS, mods: [most("المانا", -3)] }),
  condition("flare", "magic", "توهّج", "magic/light/explosion-star-blue", "الشقوق تلمع في جلده: يضيء ما حوله، و−4 على التخفي.", { look: { light: 20, color: "#7fd0ff" }, mods: [by("التخفي", -4)] }),
  condition("frail", "magic", "هشاشة سحرية", "magic/fire/explosion-embers-evade-silhouette", "جسده لا يصد السحر: يزيد الضرر السحري عليه نصفًا لكل درجة.", { stack: STEPS, mods: [{ kind: "taken", key: MAGIC, value: 150 }] }),
  condition("regen", "help", "يتعافى", "magic/life/heart-cross-green", "يستعيد 1d6 من صحته لكل درجة، كل دور.", { stack: HIGH, timing: "start", rounds: 3, ticks: [each("heal", "1d6")] }),
  condition("bless", "help", "مبارك", "magic/holy/angel-winged-humanoid-blue", "+1 على كل رمية لكل درجة.", { stack: STEPS, rounds: 3, mods: [by("", 1)] }),
  condition("dodge", "help", "متأهب", "magic/defensive/barrier-shield-dome-deflect-teal", "−2 لكل من يهاجمه، و+2 على استجابته، حتى نهاية دوره القادم.", { rounds: 1, mods: [aimed(-2), by("الاستجابة", 2)] }),
  condition("guard", "help", "محمي", "magic/defensive/armor-stone-skin", "نصف الضرر من كل شيء، وكل درجة تنصّف ما بقي.", { stack: STEPS, rounds: 2, mods: [1, 2, 3].map(at => ({ kind: "taken", key: "", value: 50, ...from(at) })) }),
  condition("haste", "help", "مسرع", "skills/movement/feet-winged-boots-brown", "ضعف سرعته، وتزيد مرة لكل درجة، و+2 على استجابته.", { stack: STEPS, rounds: 3, mods: [{ kind: "pace", key: "", value: 200 }, by("الاستجابة", 2, flat)] }),
  condition("rage", "help", "غاضب", "magic/control/buff-strength-muscle-damage-orange", "لا يرى إلا الدم: ضرره +2 لكل درجة، ولا يحمي نفسه، فلمن يهاجمه +2.", { stack: HIGH, rounds: 3, mods: [{ kind: "extra", key: "", value: 2 }, aimed(2, flat)] }),
  condition("curse", "harm", "ملعون", "magic/control/debuff-energy-hold-pink", "−1 على كل رمية لكل درجة، حتى تُفك اللعنة.", { stack: STEPS, mods: [by("", -1)] }),
  condition("stagger", "harm", "مترنح", "magic/control/hypnosis-mesmerism-eye", "لا يثبت على قدميه: −2 على كل هجوم لكل درجة.", { stack: STEPS, rounds: 2, mods: [by("الهجوم", -2)] }),
  condition("target", "harm", "مكشوف", "skills/targeting/crosshair-triple-strike-orange", "+2 لمن يهاجمه لكل درجة.", { stack: STEPS, rounds: 2, mods: [aimed(2)] }),
  condition("weak", "harm", "ضعيف", "magic/control/debuff-energy-hold-pink", "−2 على كل ضرر يسببه لكل درجة، بحد أدنى صفر.", { stack: HIGH, rounds: 2, mods: [{ kind: "extra", key: "", value: -2 }] }),
  condition("corrode", "harm", "هش", "skills/melee/shield-damaged-broken-gold", "يزيد الضرر عليه نصفًا لكل درجة.", { stack: STEPS, rounds: 2, mods: [{ kind: "taken", key: "", value: 150 }] })
];

/** One of them at a level, ready to be applied. `more` changes how long it lasts or how it is shaken off. */
export function known(id, level = 1, more = {}) {
  const { name, img, system } = CONDITIONS.find(c => c.id === id);
  return { name, img, system: { ...structuredClone(system), ...more, level } };
}
export const labelOf = (name, level = 1) => level > 1 ? `${name} ${level}` : name;

/** Starting points for effects, offered while one does nothing yet. */
export const EFFECTS = [
  { name: "أشواك", img: icon("magic/nature/root-vine-barrier-wall-brown"), system: { rounds: 5, ticks: [{ on: "hurt", who: "other", kind: "damage", amount: "1d4", type: "ثاقب" }] } },
  { name: "امتصاص الحياة", img: icon("magic/unholy/hand-claw-glow-orange"), system: { rounds: 3, ticks: [{ on: "hit", kind: "heal", amount: "[الضرر] / 2" }] } },
  { name: "نهوض العنقاء", img: icon("magic/fire/explosion-embers-evade-silhouette"), system: { ticks: [{ on: "down", kind: "heal", amount: "2d8 + 5" }, { on: "down", kind: "remove" }] } },
  { name: "تضخم", img: icon("magic/control/buff-strength-muscle-damage-orange"), system: {
    rounds: 10, look: { scale: 2 }, mods: [{ kind: "stat", key: "الجسد", value: 2 }, { kind: "max", key: "الصحة", value: 10 }], ticks: [{ on: "apply", kind: "heal", amount: "10" }] } },
  { name: "غضب الجريح", img: icon("skills/wounds/injury-face-impact-orange"), system: { mods: [{ kind: "extra", value: 1, per: "missing" }] } },
  { name: "حصانة من النار", img: icon("magic/defensive/shield-barrier-flaming-diamond-orange"), system: { mods: [{ kind: "taken", key: "نار", value: 0 }, { kind: "immune", key: "احتراق" }] } }
];

/** Every roll made against someone, as a thing an effect made on the spot may reach. */
export const FOES = "كل من يهاجمه";
/**
 * Something made on the spot: a plain number, or dice for what is truly strong. What it reaches, how much, how long,
 * and what it is called, since its name is what a roll shows beside the number.
 */
export function quick({ key = "", value = -1, rounds = 0, dice = false, name = "" }) {
  const foes = key === FOES, on = key || "كل الرميات", good = foes ? value < 0 : value > 0;
  return {
    name: name.trim() || (dice ? `${edgeWord(value)} على ${on}` : `${signed(value)} على ${on}`).replace(`على ${FOES}`, `ل${FOES}`),
    img: icon(good ? "magic/control/buff-luck-fortune-green" : "skills/movement/arrow-down-pink"),
    system: { rounds, timing: "end", mods: [foes ? { kind: dice ? "exposed" : "aimed", key: "", value } : { kind: dice ? "edge" : "roll", key, value }] }
  };
}
