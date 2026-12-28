/** Bringing a character in the world up to date with the one in the compendium it came from. */
import { same } from "./rules.mjs";
import { BACKUPS, sure } from "./common.mjs";
import { nameOf } from "./cards.mjs";

/** The compendium character of this name, if the system ships one. */
export async function original(name) {
  for (const pack of game.packs.filter(p => p.documentName === "Actor" && p.metadata.packageName === "sard")) {
    const entry = [...pack.index].find(e => same(e.name, name));
    if (entry) return pack.getDocument(entry._id);
  }
  return null;
}

/** A copy only the GM can see, so nothing is lost. */
export async function backUp(actor) {
  const folder = game.folders.find(f => f.type === "Actor" && f.name === BACKUPS) ?? await Folder.implementation.create({ name: BACKUPS, type: "Actor" });
  const { _id, ownership, ...data } = actor.toObject();
  return Actor.implementation.create({ ...data, name: `${actor.name} (${BACKUPS})`, folder: folder.id, ownership: { default: 0 } }, { keepEmbeddedIds: true });
}

/**
 * Give a character the numbers and abilities of its compendium original. Abilities
 * are matched by name; whatever the players added, wrote or drew stays theirs.
 * @returns {Promise<boolean>}  Whether there was an original to follow
 */
export async function refresh(actor) {
  const from = await original(nameOf(actor));
  if (!from) return false;
  await backUp(actor);
  const { stats, saves, speed, init, skills, resources } = from.system.toObject(), now = actor.system.toObject();
  const update = { stats, saves, speed, init, skills: { ...now.skills }, resources: {} };
  for (const [id, skill] of Object.entries(skills)) {
    const mine = Object.keys(now.skills).find(k => same(now.skills[k].name, skill.name));
    update.skills[mine ?? id] = { ...skill, marked: mine ? now.skills[mine].marked : false };
  }
  // Luck someone raised by hand is not taken away.
  for (const [id, r] of Object.entries(resources)) update.resources[id] = id === "luck" && now.resources.luck.max > r.max ? now.resources.luck : { ...now.resources[id], value: r.max, max: r.max };
  await actor.update({ system: update });

  const mine = actor.items.filter(i => i.type === "ability"), retired = from.flags.sard?.retired ?? [];
  const gone = mine.filter(i => retired.some(name => same(i.name, name)));
  if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone.map(i => i.id));
  const fresh = [];
  for (const item of from.items) {
    const old = mine.find(i => same(i.name, item.name));
    if (!old) { fresh.push(item.toObject()); continue; }
    const { system, img, effects } = item.toObject();
    // Its place on the sheet and its tick stay.
    await old.update({ img, system: _replace({ ...system, marked: old.system.marked }) }, { diff: false });
    if (old.effects.size) await old.deleteEmbeddedDocuments("ActiveEffect", old.effects.map(e => e.id));
    if (effects.length) await old.createEmbeddedDocuments("ActiveEffect", effects);
  }
  if (fresh.length) await actor.createEmbeddedDocuments("Item", fresh);
  return true;
}

/** What every ability of the compendiums shows, by the name of its owner and its own, and by its own alone. */
async function wardrobe() {
  const looks = new Map(), word = text => text.trim();
  const keep = (name, { motion, land, shows }) => { if ((shows.length || motion !== "auto") && !looks.has(name)) looks.set(name, { motion, land, shows }); };
  for (const pack of game.packs.filter(p => p.metadata.packageName === "sard" && ["Actor", "Item"].includes(p.documentName))) {
    for (const doc of await pack.getDocuments()) {
      if (doc.type === "ability") keep(word(doc.name), doc.system.toObject());
      for (const item of doc.items ?? []) if (item.type === "ability") {
        keep(`${word(doc.name)}/${word(item.name)}`, item.system.toObject());
        keep(word(item.name), item.system.toObject());
      }
    }
  }
  return (item, owner = "") => looks.get(`${word(owner)}/${word(item.name)}`) ?? looks.get(word(item.name));
}

/** Dress abilities that show nothing yet as the compendium dresses theirs. What they do is left exactly as it is. */
export async function dress(lists) {
  const look = await wardrobe();
  for (const { owner, items, save } of lists) {
    const updates = items.filter(i => i.type === "ability" && !i.system.shows.length && i.system.motion === "auto").flatMap(i => {
      const found = look(i, owner);
      return found ? [{ _id: i.id, "system.motion": found.motion, "system.land": found.land, "system.shows": found.shows }] : [];
    });
    if (updates.length) await save(updates);
  }
}

/** Offer it to the GM in the menu of any character that has an original. */
export function registerLibrary() {
  Hooks.on("getHeaderControlsActorSheetV2", (sheet, controls) => {
    if (!game.user.isGM || sheet.document.pack || !sheet.document.system.stats) return;
    controls.push({
      icon: "fa-solid fa-book-sparkles", label: "حدّثها من المكتبة", action: "sardRefresh",
      onClick: async () => {
        const { name } = sheet.document;
        const yes = await sure(name, `تعود أرقام ${foundry.utils.escapeHTML(name)} وقدراته المشتركة كما في المكتبة. ما أضفته بنفسك يبقى، وتُحفظ نسخة قبل التحديث.`);
        if (yes && !await refresh(sheet.document)) ui.notifications.warn(`لا توجد شخصية باسم ${name} في المكتبة`);
      }
    });
  });
}
