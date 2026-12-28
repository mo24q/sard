/** Pictures in Madar's folder and the pages they belong to, kept together whichever of them is renamed. */
import { same } from "./rules.mjs";
import { bareName, baseName, baseOf, blankCard, fileOf, firstName, nameOf, PICTURE, plainPath, printOf, readFile, readTitle, titleOf, trace, words } from "./cards.mjs";
import { HUB, HEADERS } from "./bridge.mjs";
import { characters, fault, whenReady } from "./common.mjs";
import { callInDrawers, followDrawers } from "./carry.mjs";

const Picker = () => foundry.applications.apps.FilePicker.implementation;
export const folderOf = () => game.settings.get("sard", "madarFolder");
const replaced = () => game.settings.get("sard", "madarOld");
export const alike = (a, b) => !!a && !!b && plainPath(a) === plainPath(b);
/** A new one for every save: Foundry writes into it. */
const quiet = () => ({ sardMadar: true });
/** The players' own are never Madar's: not listed, not tied, and none of their pictures renamed. */
const isHero = actor => actor.system?.role === "hero";
export const linkOf = actor => isHero(actor) ? null : actor.flags?.sard?.madar ?? null;
export const pages = () => characters().filter(a => !isHero(a));
export const ofHeroes = file => [...game.actors].some(a => a.type === "character" && isHero(a) && [a.img, a.prototypeToken?.texture?.src, ...a.system.images ?? []].some(src => alike(src, file)));
const ASIDE = "_قديم";

let line = Promise.resolve();
/** Renames and searches never run together, or each would see the other half done. */
export const inTurn = work => { const run = line.then(work); line = run.catch(() => {}); return run; };

/** The pictures of the folder and, if asked for, of those inside it, without the ones a rename has already replaced. */
export async function pictures(folder = folderOf(), deep = game.settings.get("sard", "madarDeep")) {
  const dirs = new Set([folder]), files = new Set(), old = replaced(), home = plainPath(folder);
  for (const dir of dirs) {
    const found = await Picker().browse("data", dir);
    for (const f of found.files) files.add(f);
    // Never out of the folder that was chosen, nor into what was put aside.
    if (deep) for (const d of found.dirs ?? []) if ((!home || plainPath(d).startsWith(`${home}/`)) && baseName(d) !== ASIDE) dirs.add(d);
  }
  const gone = new Set(old.map(o => plainPath(o.old)));
  return [...files].filter(f => PICTURE.test(plainPath(f)) && !gone.has(plainPath(f)));
}

const prints = new Map();
export async function printFile(path) {
  const at = plainPath(path);
  if (!prints.has(at)) {
    const response = await fetch(foundry.utils.getRoute?.(path) ?? path, { cache: "no-store" });
    if (!response.ok) throw new Error(`تعذرت قراءة ${baseName(path)}`);
    prints.set(at, printOf(new Uint8Array(await response.arrayBuffer())));
  }
  return prints.get(at);
}

/* ---------------------------------------- */
/*  Everything that shows a picture         */
/* ---------------------------------------- */

/** What to change in a document, by path, so that it shows the new file wherever it showed the old one. */
function swapped(now, from, to) {
  return Object.fromEntries(Object.entries(now).filter(([, src]) => Array.isArray(src) ? src.some(s => alike(s, from)) : alike(src, from))
    .map(([at, src]) => [at, Array.isArray(src) ? src.map(s => alike(s, from) ? to : s) : to]));
}
const get = (doc, at) => foundry.utils.getProperty(doc._source, at);
const change = (doc, paths, from, to) => swapped(Object.fromEntries(paths.map(p => [p, get(doc, p)])), from, to);
const some = update => Object.keys(update).length > 0;

export async function follow(from, to) {
  const actors = [...game.actors].map(a => ({ _id: a.id, ...change(a, ["img", "prototypeToken.texture.src", "prototypeToken.ring.subject.texture", "system.images", "flags.sard.madar.file"], from, to) })).filter(u => Object.keys(u).length > 1);
  if (actors.length) await Actor.implementation.updateDocuments(actors, quiet());
  for (const scene of game.scenes) {
    const tokens = [...scene.tokens].map(t => ({ _id: t.id, ...change(t, ["texture.src", "ring.subject.texture", "flags.sard.face.src", "flags.sard.face.ring", "delta.img"], from, to) })).filter(u => Object.keys(u).length > 1);
    if (tokens.length) await scene.updateEmbeddedDocuments("Token", tokens, { animate: false });
  }
  await followDrawers(from, to, alike);
  const items = [...game.items].map(i => ({ _id: i.id, ...change(i, ["img"], from, to) })).filter(u => Object.keys(u).length > 1);
  if (items.length) await Item.implementation.updateDocuments(items);
  for (const entry of game.journal) {
    const list = [...entry.pages].map(p => {
      const update = change(p, ["src"], from, to), text = get(p, "text.content");
      if (text) {
        // Text may hold the address as it is served or as it is read.
        const next = [...new Set([from, plainPath(from), encodeURI(plainPath(from))])].reduce((t, f) => t.replaceAll(f, to), text);
        if (next !== text) update["text.content"] = next;
      }
      return { _id: p.id, ...update };
    }).filter(u => some({ ...u, _id: undefined }) && Object.keys(u).length > 1);
    if (list.length) await entry.updateEmbeddedDocuments("JournalEntryPage", list);
  }
}

/* ---------------------------------------- */
/*  Renaming                                */
/* ---------------------------------------- */

/**
 * Foundry cannot rename a file, so the picture is stored again under its new name, everything is
 * pointed at it, and the old one is put aside by the helper on this computer whenever it runs.
 */
async function moveNow(from, name) {
  if (baseName(from) === name) return from;
  if (!game.user.isGM || !game.user.can("FILES_UPLOAD")) throw new Error("تسمية الصور للراوي وحده");
  if (ofHeroes(from)) throw new Error("هذه صورة بطل، ومدار لا يغير صور اللاعبين");
  const dir = plainPath(from).split("/").slice(0, -1).join("/"), there = await Picker().browse("data", dir);
  if (!there.files.some(f => alike(f, from))) throw new Error(`لم أجد ${baseName(from)}. اضغط «حدّث» في مدار`);
  const waiting = replaced(), back = waiting.find(o => plainPath(o.old) === `${dir}/${name}`), print = await printFile(from);
  if (there.files.some(f => baseName(f).toLowerCase() === name.toLowerCase()) && !(back && await printFile(back.old).catch(() => "") === print)) throw new Error(`يوجد ملف باسم «${name}». لن أستبدله`);
  const response = await fetch(foundry.utils.getRoute?.(from) ?? from, { cache: "no-store" });
  if (!response.ok) throw new Error(`تعذرت قراءة ${baseName(from)}`);
  const blob = await response.blob(), sent = await Picker().upload("data", dir, new File([blob], name, { type: blob.type }), {}, { notify: false });
  if (!sent?.path) throw new Error("لم يقبل الخادم حفظ الاسم الجديد");
  prints.set(plainPath(sent.path), print);
  await follow(from, sent.path);
  await game.settings.set("sard", "madarOld", [...waiting.filter(o => o !== back), { old: from, now: sent.path }]);
  tidy();
  return sent.path;
}
export const move = (from, name) => inTurn(() => moveNow(from, name));

/** Ask the helper to put aside what was replaced. Without it they only wait, hidden from Madar's window. */
export async function tidy() {
  const list = replaced();
  if (!list.length || !game.user.isActiveGM || !game.settings.get("sard", "bridge")) return;
  try {
    const response = await fetch(`${HUB}/aside`, { method: "POST", headers: HEADERS, body: JSON.stringify(list.map(o => ({ old: plainPath(o.old), now: plainPath(o.now) }))) });
    if (!response.ok) return;
    const { done } = await response.json(), left = replaced().filter(o => !done.includes(plainPath(o.old)));
    if (left.length < replaced().length) await game.settings.set("sard", "madarOld", left);
  } catch { /* It is not running. They wait. */ }
}

/** Tie a page to a picture, and read onto its card what the name of the picture says. */
export async function link(actor, file, { card = true } = {}) {
  const read = readFile(file), said = Object.values(read.card).some(Boolean);
  await actor.update({ "flags.sard.madar": { file, print: await printFile(file) }, ...card && said ? { "system.card": read.card } : {} }, quiet());
}

/* ---------------------------------------- */
/*  The name of the page                    */
/* ---------------------------------------- */

const { getProperty, setProperty } = foundry.utils;
/**
 * Before a page changes: its name and its card are made to say the same, in the same update. A tag chosen on the page is written into
 * the name, and one written into the name is put on the card. The token goes by the bare name. Returns what the token was and is called.
 */
export function agree(actor, changes) {
  if (actor.type !== "character" || actor.isToken || !(changes.flags?.sard?.madar ?? actor.flags?.sard?.madar)) return null;
  const { card: old, role: wasRole } = actor.system, role = changes.system?.role ?? wasRole, given = changes.system?.card ?? {}, tied = !!actor.flags?.sard?.madar;
  if (tied && changes.name === undefined && !changes.system?.card && role === wasRole) return null;
  const base = wasRole === "hero" ? actor.name : tied ? baseOf(actor.name, old) : bareName(actor.name, { ...old, ...given });
  const read = changes.name === undefined || changes.name === actor.name ? null : readTitle(changes.name, { ...old, ...given }, base);
  const card = { ...blankCard(), ...read?.tagged ? read.card : old, ...given }, name = read?.name || base;
  changes.name = role === "hero" ? name : titleOf(name, card);
  for (const k of Object.keys(card)) if (card[k] !== (old[k] ?? "")) setProperty(changes, `system.card.${k}`, card[k]);
  // A token that was called something of its own keeps that.
  const called = actor.prototypeToken?.name, now = firstName(name);
  const follows = called === actor.name ? name !== actor.name : name !== base && [base, firstName(base)].includes(called);
  if (getProperty(changes, "prototypeToken.name") !== undefined || !follows || called === now) return null;
  setProperty(changes, "prototypeToken.name", now);
  return { from: called, to: now };
}

/** What the tokens of a page were and will be called, between asking for a change and its coming about. */
const calls = new Map();
/** Tokens that already stand somewhere, or wait in a drawer, are called by the new name if they bore the old one. */
async function callTokens(actor, { from, to }) {
  for (const scene of game.scenes) {
    const list = [...scene.tokens].filter(t => t.actorId === actor.id && t._source.name === from);
    if (list.length) await scene.updateEmbeddedDocuments("Token", list.map(t => ({ _id: t.id, name: to })), { animate: false });
  }
  await callInDrawers(actor.id, from, to);
}

/** Pages from before their names held their tags get them now. */
async function entitle() {
  const list = [];
  for (const actor of pages().filter(linkOf)) {
    const { file } = linkOf(actor), card = { ...blankCard(), ...actor.system.card }, read = readFile(file, card);
    let name = bareName(actor.name, card);
    // «أحمد ولد» of the picture «أحمد ولد سري» was once taken for a whole name.
    if (!card.age && read.card.age && same(name, `${read.name} ${read.card.age}`)) { name = read.name; card.age = read.card.age; }
    const title = titleOf(name, card);
    if (title !== actor.name) list.push({ _id: actor.id, name: title, system: { card } });
  }
  if (list.length) await Actor.implementation.updateDocuments(list, quiet());
  return list.length;
}

/** Name again each picture that says something else than its page. Returns how many, and what could not be. */
export const matchFiles = () => inTurn(async () => {
  const out = { done: 0, missed: [] };
  for (const actor of pages().filter(linkOf)) {
    const { file } = linkOf(actor), card = { ...blankCard(), ...actor.system.card }, name = nameOf(actor), read = readFile(file, card);
    if (words(read.name) === words(name) && Object.keys(card).every(k => words(read.card[k]) === words(card[k]))) continue;
    try { await moveNow(file, fileOf(name, card, baseName(file))); out.done++; } catch (error) { out.missed.push(`${name}: ${error.message}`); }
  }
  return out;
});

/** Madar's window, if it is open, shows what changed elsewhere. */
const tell = () => Hooks.callAll("sard.madar");

const timers = new Map();
/** The page changed its name or its card, so its picture is named again, once the typing stops. */
function rename(actor) {
  clearTimeout(timers.get(actor.id));
  timers.set(actor.id, setTimeout(() => inTurn(async () => {
    timers.delete(actor.id);
    const file = linkOf(actor)?.file;
    if (!file || !game.actors.has(actor.id)) return;
    await moveNow(file, fileOf(nameOf(actor), actor.system.card, baseName(file)));
  }).catch(error => fault(error, `صورة ${nameOf(actor)}: ${error.message}`)).finally(tell), 600));
}

/* ---------------------------------------- */
/*  Files renamed outside Foundry           */
/* ---------------------------------------- */

/** Find every page its picture again. Returns how many were found, and the pages still without. */
export const reconcile = (files = null) => inTurn(async () => {
  files ??= await pictures();
  const linked = pages().filter(linkOf), known = new Map(files.map(f => [plainPath(f), f])), has = path => known.has(plainPath(path)), result = { found: 0, lost: [] };
  const lost = linked.filter(a => !has(linkOf(a).file) && plainPath(linkOf(a).file).startsWith(`${plainPath(folderOf())}/`));
  let unclaimed = lost.length ? files.filter(f => !linked.some(a => alike(linkOf(a).file, f))) : [];
  const marked = [];
  for (const file of unclaimed) marked.push({ file, print: await printFile(file).catch(() => "") });
  unclaimed = marked;
  for (const actor of lost) {
    const { file } = linkOf(actor);
    // Found already, with another page that shows the same picture.
    if (has(file)) continue;
    const found = trace(linkOf(actor), unclaimed);
    if (!found) { result.lost.push(nameOf(actor)); continue; }
    unclaimed = unclaimed.filter(f => f !== found);
    const was = { ...blankCard(), ...actor.system.card }, read = readFile(found.file, was), said = Object.values(read.card).some(Boolean);
    const renamed = words(readFile(file, was).name) !== words(read.name);
    await follow(file, found.file);
    await actor.update({
      "flags.sard.madar.print": found.print, ...said ? { "system.card": read.card } : {}, ...renamed ? { name: read.name } : {}
    }, quiet());
    // A bare name says nothing of the tags, so they stay, and the picture bears them again.
    if (!said && Object.values(was).some(Boolean)) await moveNow(found.file, fileOf(nameOf(actor), was, baseName(found.file))).catch(error => fault(error, `صورة ${nameOf(actor)}: ${error.message}`));
    result.found++;
  }
  // Pages that already show a picture of the folder are tied to it.
  for (const actor of pages().filter(a => !linkOf(a))) {
    const file = [actor.img, actor.prototypeToken?.texture?.src].filter(Boolean).map(src => known.get(plainPath(src))).find(Boolean);
    if (file && !ofHeroes(actor.img)) await link(actor, file, { card: !Object.values(actor.system.card).some(Boolean) });
  }
  result.titled = await entitle();
  if (result.found || result.titled) tell();
  return result;
});

export function registerLinks() {
  game.settings.register("sard", "madarFolder", { scope: "world", config: false, type: String, default: "npc" });
  game.settings.register("sard", "madarDeep", { scope: "world", config: false, type: Boolean, default: true });
  game.settings.register("sard", "madarOld", { scope: "world", config: false, type: Array, default: [] });
  Hooks.on("preUpdateActor", (actor, changes) => {
    if (!game.user.isGM) return;
    const before = actor.name, called = agree(actor, changes);
    if (called) calls.set(actor.id, called); else calls.delete(actor.id);
    // Someone wiped the tags out of the name but not off the card: nothing changes, and the page shows them again.
    if (changes.name === before) { delete changes.name; setTimeout(() => actor.render?.(false), 50); }
  });
  Hooks.on("updateActor", (actor, changes, options, user) => {
    const called = user === game.user.id && calls.get(actor.id);
    if (called) { calls.delete(actor.id); callTokens(actor, called).catch(fault); }
    if (user !== game.user.id || options.sardMadar || !linkOf(actor) || (changes.name === undefined && !changes.system?.card)) return;
    if (game.user.isGM) rename(actor);
  });
  whenReady(() => {
    let told = "", seen = "";
    const look = async (full = false) => {
      if (!game.user.isActiveGM || !pages().some(linkOf)) return;
      try {
        // Reading the names is cheap. The rest waits until one of them is another.
        const files = await pictures(), now = files.join("\n");
        if (!full && now === seen) return;
        seen = now;
        const { found, lost } = await reconcile(files);
        if (found) ui.notifications.info(`تغيرت أسماء ${found} صور خارج فاوندري، فتغيرت صفحاتها معها`);
        // Said once for each set of lost pictures, not every time.
        if (lost.length && lost.join() !== told) ui.notifications.warn(`لم أجد صور: ${lost.join("، ")}. افتح مدار لاختيارها من جديد`);
        told = lost.join();
        await tidy();
      } catch (error) { console.warn("سرد |", error); }
    };
    // Pictures are renamed outside this window, so whoever comes back to it is when to look, though not after a glance elsewhere nor twice in a row.
    let last = 0, left = Infinity, wait = null;
    const again = full => { clearTimeout(wait); last = Date.now(); return look(full); };
    setTimeout(() => again(true), 5000);
    window.addEventListener("blur", () => { left = Date.now(); });
    window.addEventListener("focus", () => {
      if (Date.now() - left < 3000) return;
      clearTimeout(wait);
      wait = setTimeout(again, Math.max(300, last + 45000 - Date.now()), false);
    });
    setInterval(() => again(true), 600000);
  });
}
