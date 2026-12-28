/** 3.14: runes give as well as harm, and what lasts is kept up with mana. Parts learn what the library learned, and whatever someone changed by hand stays theirs. */
import { reweaveAll } from "./arcana.mjs";
import { rehoneAll } from "./dojo.mjs";
import { key, same } from "./rules.mjs";
import { nameOf } from "./cards.mjs";

/** What each of these was until 3.13, for whatever is lighter now that lasting has a price of its own. */
const WAS = {
  "gesture/هالة": { cost: 3, dice: "1d4", per: "1d4", rounds: 3 }, "gesture/هيئة": { cost: 2, value: 2, step: 2, rounds: 5 }, "gesture/زائر": { cost: 2, dice: "10", per: "10", step: 2, rounds: 5 },
  "technique/الوقفة": { cost: 2, value: 2, step: 1, rounds: 5 }, "inflection/الدوام": { cost: 1, share: 50 }, "knack/الاستدامة": { cost: 1, share: 50 }
};
const LIGHTER = ["cost", "share"];
const TOLD = {
  "gesture/هالة": "دائرة تتحرك معك. تمس خصومك كل دور، أو حلفاءك إن كانت شفاء.", "gesture/هيئة": "تلبس الغائرة: تقاوم ضررها ويزيد ضررك منها، أو تتعافى بها كل دور.",
  "inflection/الدوام": "تبقى ثلاث جولات أطول.", "knack/الاستدامة": "الوقفة وأثر الضربة يبقيان ثلاث جولات أطول، والصدّ يرد ثلاث ضربات.",
  "inflection/الانقلاب": "تنقلب إلى ضدها: الشفاء يؤذي، والهيئة تصبح لعنة، والضرر يطفئ ما يشبهه عن حلفائك."
};
/** Whatever these make lasts, whoever wrote them. */
const LASTS = { gesture: ["aspect", "ward", "aura", "summon"], technique: ["stance"] }, UPKEEP = 25;

const row = (table, { type, name }) => table[Object.keys(table).find(k => k.startsWith(`${type}/`) && same(k.slice(type.length + 1), name))];
/**
 * What to save on a part, or nothing. Trying again changes nothing more.
 * @param {object} part      As plain data
 * @param {object[]} shipped The parts of the library, as plain data
 */
export function enriched(part, shipped) {
  const { type, system } = part, now = shipped.find(s => s.type === type && same(s.name, part.name)), update = {};
  if (type === "rune") for (const field of ["boon", "haze"]) if (now && now.system.way === system.way && key(now.system[field]?.name) && !key(system[field]?.name)) update[field] = structuredClone(now.system[field]);
  const was = row(WAS, part), told = row(TOLD, part);
  if (now && was && Object.entries(was).every(([k, v]) => system[k] === v)) for (const k of LIGHTER) if (now.system[k] !== system[k]) update[k] = now.system[k];
  if (now && told && system.description === told) update.description = now.system.description;
  if (LASTS[type]?.includes(system.form) && !system.upkeep) update.upkeep = UPKEEP;
  return Object.keys(update).length ? update : null;
}

const TYPES = ["rune", "gesture", "inflection", "technique", "knack"];
async function shipped() {
  const found = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item" && p.metadata.packageName === "sard")) {
    if ([...pack.index].some(e => TYPES.includes(e.type))) found.push(...(await pack.getDocuments({ type__in: TYPES })).map(d => d.toObject()));
  }
  if (!found.some(p => p.type === "rune" && key(p.system.boon?.name))) throw new Error("لم أجد غوائر المكتبة الجديدة");
  return found;
}
/** The option tells the world not to weave anything again by itself meanwhile. A new one for every save. */
const quiet = () => ({ render: false, sardWoven: true });
const flat = update => Object.fromEntries(Object.entries(update).map(([k, v]) => [`system.${k}`, v]));

export async function enrichWorld(tokens) {
  const library = await shipped(), of = items => items.flatMap(i => { const update = TYPES.includes(i.type) && enriched(i.toObject(), library); return update ? [{ _id: i.id, ...flat(update) }] : []; }), report = [];
  const loose = of([...game.items]);
  if (loose.length) await Item.implementation.updateDocuments(loose, quiet());
  const own = ({ actor, delta }) => [actor, i => delta._source.items.some(o => o._id === i.id)];
  for (const [actor, mine] of [...game.actors.filter(a => a.type === "character").map(a => [a, () => true]), ...tokens.map(own)]) {
    const updates = of(actor.items.filter(mine));
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, quiet());
    const changed = [...await reweaveAll(actor, mine, quiet()), ...await rehoneAll(actor, mine, quiet())];
    if (changed.length) report.push({ name: nameOf(actor), changed });
  }
  if (report.length) await tell(report);
}

/** Say to the Gamemasters whose kept spells and techniques cost otherwise now. */
async function tell(report) {
  const safe = foundry.utils.escapeHTML, list = report.map(({ name, changed }) => `<p><b>${safe(name)}</b></p><ul>${changed.map(c => `<li>${safe(c)}</li>`).join("")}</ul>`);
  await ChatMessage.implementation.create({ whisper: game.users.filter(u => u.isGM).map(u => u.id), content: `<div dir="rtl"><h3>ما تغيّر ثمنه بعد تحديث سرد 3.14</h3><p>ما يبقى صار أخف عند الإلقاء، ويأخذ مانا أول كل دور.</p>${list.join("")}</div>` });
}
