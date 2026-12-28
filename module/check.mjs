/** A short check that runs inside Foundry itself, on copies it deletes afterwards. */
import { key, same, SAVES, SKILLS, STATS } from "./rules.mjs";
import { refresh } from "./library.mjs";
import { request } from "./engine.mjs";
import { command, takeBack } from "./commands.mjs";
import { characters } from "./common.mjs";
import { aboutHere, aboutWorld } from "./weight.mjs";

/** Skills that abilities of this character roll, and it does not have. Such a roll quietly loses its points. Lacking a basic skill may be meant, so `also` can excuse those. */
export function strays(actor, also = []) {
  const known = [...also, ...Object.values(actor.system.skills).map(s => s.name), ...Object.values(SAVES), ...Object.values(STATS)];
  return [...actor.items].filter(i => i.type === "ability").flatMap(i => {
    const { check } = i.system, name = check.kind === "none" ? "" : check.skill;
    return key(name) && !known.some(k => same(k, name)) ? [`${actor.name}: «${i.name}» ترمي «${name}» وليست عنده`] : [];
  });
}

export const basic = SKILLS.map(s => s.name);
const need = (ok, text) => { if (!ok) throw new Error(text); };
const names = actor => Object.values(actor.system.skills).map(s => s.name);

/** Everything made here is remembered by id, and only that is deleted. */
async function onCopies(run) {
  const made = { Actor: [], Folder: [], ChatMessage: [] };
  const hooks = Object.keys(made).map(type => [`create${type}`, Hooks.on(`create${type}`, (doc, _, user) => { if (user === game.user.id && !doc.pack) made[type].push(doc.id); })]);
  try { return await run(); } finally {
    for (const [name, id] of hooks) Hooks.off(name, id);
    await Actor.implementation.deleteDocuments(made.Actor.filter(id => game.actors.has(id)));
    await ChatMessage.implementation.deleteDocuments(made.ChatMessage.filter(id => game.messages.has(id)));
    await Folder.implementation.deleteDocuments(made.Folder.filter(id => game.folders.has(id)));
  }
}

async function gmChecks(report) {
  const pack = game.packs.get("sard.characters"), heroes = await pack.getDocuments();
  await report("شخصيات المكتبة سليمة، وكل مهارة ترميها قدراتها موجودة", () => {
    need(heroes.length, "المكتبة فارغة");
    for (const a of heroes) need(names(a).length, `${a.name} بلا مهارات`);
    const lost = heroes.flatMap(a => strays(a, basic));
    need(!lost.length, lost.join("، "));
  });
  const from = heroes.find(a => a.items.some(i => i.type === "ability" && Object.values(a.system.skills).some(s => s.points && same(s.name, i.system.check.skill))));
  await report("شخصية المكتبة تُنسخ وتُحدّث دون أن تفقد مهارة أو قدرة", () => onCopies(async () => {
    const copy = await Actor.implementation.create({ ...from.toObject(), folder: null });
    const whole = when => {
      const lost = names(from).filter(n => !names(copy).some(m => same(m, n)));
      need(!lost.length, `ضاعت ${when}: ${lost.join("، ")}`);
      need(copy.items.size >= from.items.size, `نقصت القدرات ${when}`);
    };
    whole("عند النسخ");
    need(await refresh(copy), "لم أجد أصلها");
    whole("عند التحديث");
  }));
  await report("تغيير اسم مهارة لا يغيّر رميات قدراتها", () => onCopies(async () => {
    const copy = await Actor.implementation.create({ ...from.toObject(), folder: null });
    const item = copy.items.find(i => i.type === "ability" && Object.values(copy.system.skills).some(s => s.points && same(s.name, i.system.check.skill)));
    const roll = () => { const { skill, stat } = copy.items.get(item.id).system.check; return copy.system.bonus(skill, stat).value; };
    const [id] = Object.entries(copy.system.skills).find(([, s]) => same(s.name, item.system.check.skill)), was = roll();
    await copy.update({ [`system.skills.${id}.name`]: "مهارة الفحص" });
    need(copy.items.get(item.id).system.check.skill === "مهارة الفحص", "لم يتبع الاسم");
    need(roll() === was, `كانت ${was} وصارت ${roll()}`);
  }));
  await report("أوامر الذكاء الاصطناعي تعدّل الشخصية، والتراجع يعيدها كما كانت", () => onCopies(async () => {
    const copy = await Actor.implementation.create({ ...from.toObject(), folder: null });
    const now = () => JSON.stringify([copy.system.toObject(), [...copy.items].map(i => [i.id, i.name, i.system.toObject()]).sort(([a], [b]) => a < b ? -1 : 1)]), was = now();
    const [skill] = names(copy), first = copy.items.find(i => i.type === "ability");
    let card = null;
    const hook = Hooks.on("createChatMessage", message => { if (message.flags.sard?.bridge?.actor === copy.id) card = message; });
    try {
      await command("edit", { actor: copy.id, set: { health: 77, init: 33 }, skills: { [skill]: 21, "مهارة الفحص": 4 }, items: [{ name: first.name, description: "فحص" }, { name: "ضربة الفحص", steps: [{ amount: "2d6 + [الجسد]" }] }] });
    } finally { Hooks.off("createChatMessage", hook); }
    const added = copy.items.find(i => i.name === "ضربة الفحص");
    need(copy.system.resources.health.max === 77 && copy.system.init === 33 && names(copy).includes("مهارة الفحص"), "لم تصل الأرقام");
    need(copy.items.get(first.id).system.description === "فحص" && added?.system.steps[0].amount === "2d6 + [الجسد]", "لم تصل القدرات");
    need(card, "لم تظهر البطاقة");
    await takeBack(card);
    need(now() === was, "لم يعد كل شيء كما كان");
  }));
  await report("التأثير يصل إلى الشخصية ويُحفظ عليها", () => onCopies(async () => {
    const copy = await Actor.implementation.create({ ...from.toObject(), folder: null });
    const effect = (await game.packs.get("sard.abilities").getDocuments({ type: "effect" }))[0];
    need(await request("apply", { actor: copy.uuid, effect: { name: effect.name, img: effect.img, system: effect.system.toObject() } }), "رُفض الطلب");
    need(copy.effects.some(e => e.type === "state" && same(e.name, effect.name)), "لم يظهر");
  }));
}

async function playerChecks(report) {
  await report("لك شخصية تملكها، ومهاراتها ظاهرة", () => {
    const own = characters().filter(a => a.isOwner);
    need(own.length, "لا تملك أي شخصية");
    for (const a of own) need(names(a).length, `${a.name} بلا مهارات`);
  });
  // No characters named, so nothing changes: it only shows that the GM's side answers.
  await report("جهاز الراوي يستلم طلباتك ويرد", async () => need(await request("apply", { actors: [], effect: {} }), "لم يصل رد"));
}

export async function check() {
  const rows = [], report = async (title, run) => {
    try { await run(); rows.push({ title, ok: true }); } catch (error) { console.error("سرد |", error); rows.push({ title, ok: false, why: error.message }); }
  };
  await (game.user.isGM ? gmChecks : playerChecks)(report);
  const notes = characters().filter(a => a.isOwner).flatMap(a => strays(a)), { escapeHTML } = foundry.utils;
  const list = rows.map(r => `<li>${r.ok ? "✓" : "✗"} ${escapeHTML(r.title)}${r.why ? `<br><b>${escapeHTML(r.why)}</b>` : ""}</li>`).join("");
  const more = notes.length ? `<p><b>للمراجعة في عالمك:</b> قدرات ترمي مهارة لا يملكها صاحبها، فتُحسب بنصف السمة وحدها.</p><ul>${notes.map(n => `<li>${escapeHTML(n)}</li>`).join("")}</ul>` : "";
  const heavy = [...aboutHere(), ...game.user.isGM ? await aboutWorld() : []];
  const slow = heavy.length ? `<p><b>ما يبطّئ اللعب:</b></p><ul>${heavy.map(n => `<li>${escapeHTML(n)}</li>`).join("")}</ul>` : "<p>لم أجد في جهازك ولا في الخريطة المفتوحة سببًا للبطء.</p>";
  await foundry.applications.api.DialogV2.prompt({
    classes: ["sard", "sard-dialog"], window: { title: rows.every(r => r.ok) ? "فحص سرد: كل شيء سليم" : "فحص سرد: يوجد خلل" }, rejectClose: false,
    content: `<ul>${list}</ul>${slow}${more}`, ok: { label: "تم" }
  });
  return { rows, notes, heavy };
}
