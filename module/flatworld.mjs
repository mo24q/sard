/** The step of 3.15 over a whole world: see flatten.mjs for what it turns, and flat-table.mjs for what into. */
import { castAbility, reweaveAll } from "./arcana.mjs";
import { drillAbility, drillOf, isFighter, rehoneAll } from "./dojo.mjs";
import { nameOf } from "./cards.mjs";
import { flatten, throwsDice } from "./flatten.mjs";

/** The option tells the world not to weave anything again by itself meanwhile. A new one for every save. */
const quiet = () => ({ render: false, sardWoven: true });

export async function flattenWorld(tokens) {
  const table = await import("./flat-table.mjs"), report = [], left = new Set();
  const turn = docs => docs.flatMap(doc => {
    const { name, type, system } = doc.toObject(), data = { name, type, system }, changed = flatten(data, table);
    // Dice someone wrote themselves are only told of.
    const who = doc.actor ?? (doc.parent?.type === "character" ? doc.parent : null);
    if (who && throwsDice(data, table.STRONG)) left.add(`${name} (${nameOf(who)})`);
    return changed ? [{ _id: doc.id, system: data.system }] : [];
  });
  const states = async (parent, mine = () => true) => {
    const list = turn(parent.effects.filter(e => e.type === "state" && mine(e)));
    if (list.length) await parent.updateEmbeddedDocuments("ActiveEffect", list, quiet());
  };
  const loose = turn([...game.items]);
  if (loose.length) await Item.implementation.updateDocuments(loose, quiet());
  for (const item of game.items) await states(item);
  const own = ({ actor, delta }) => [actor, i => delta._source.items.some(o => o._id === i.id), e => delta._source.effects.some(o => o._id === e.id)];
  for (const [actor, mine, worn] of [...game.actors.filter(a => a.type === "character").map(a => [a, () => true, () => true]), ...tokens.map(own)]) {
    const items = actor.items.filter(mine), updates = turn(items);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates, quiet());
    for (const item of actor.items.filter(mine)) await states(item);
    await states(actor, worn);
    const changed = [...await reweaveAll(actor, mine, quiet()), ...await rehoneAll(actor, mine, quiet())];
    if (changed.length) report.push({ name: nameOf(actor), changed });
  }
  // What was reached from the sheet itself is reached through an ability now.
  for (const actor of game.actors.filter(a => a.type === "character")) {
    const lacks = [];
    if (actor.items.some(i => i.type === "rune") && !actor.items.some(i => i.type === "ability" && i.system.weave?.mode === "open")) lacks.push(await castAbility());
    if (isFighter(actor) && !drillOf(actor)) lacks.push(await drillAbility());
    if (lacks.length) await actor.createEmbeddedDocuments("Item", lacks, { ...quiet(), sardTaught: true });
  }
  if (report.length || left.size) await tell(report, [...left]);
}

/** Say to the Gamemasters whose kept spells and techniques cost otherwise now, and which effects of theirs still throw dice. */
async function tell(report, left) {
  const safe = foundry.utils.escapeHTML, list = rows => `<ul>${rows.map(r => `<li>${safe(r)}</li>`).join("")}</ul>`;
  const prices = report.length ? `<p>ما تغيّر ثمنه:</p>${report.map(({ name, changed }) => `<p><b>${safe(name)}</b></p>${list(changed)}`).join("")}` : "";
  const dice = left.length ? `<p>هذه فيها عقوبة أو أفضلية كتبتها أو عدّلتها بيدك، فبقيت كما هي:</p>${list(left.slice(0, 30))}` : "";
  await ChatMessage.implementation.create({ whisper: game.users.filter(u => u.isGM).map(u => u.id), content: `<div dir="rtl"><h3>سرد 3.15: أغلب التأثيرات صارت أرقامًا</h3>${prices}${dice}</div>` });
}
