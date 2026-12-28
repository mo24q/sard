/** What the name of a picture says about whom it shows, as Madar writes it: الاسم-الصنف-العرق-العمر-الانتماء-القوة-الحالة. */
import { key, same } from "./rules.mjs";
import { CARD, RACES } from "./data.mjs";

export const PICTURE = /\.(webp|png|jpe?g|jfif|gif|avif|apng)$/i;
export const blankCard = () => Object.fromEntries(Object.keys(CARD).map(k => [k, ""]));
/** Words alone, so "نصف_إلف" and "نصف إلف" are the same. */
export const words = text => key(String(text ?? "").replace(/[^\p{L}\p{M}\p{Nd}]+/gu, " "));
export const pick = (list, value) => list.find(s => words(s) === words(value)) ?? "";
/** One field of a file name. */
export const field = text => String(text ?? "").trim().replace(/[^\p{L}\p{M}\p{Nd}]+/gu, "_").replace(/^_+|_+$/g, "");
export const plainPath = path => { try { return decodeURIComponent(path); } catch { return path; } };
export const baseName = path => plainPath(path).split("/").pop();
const ending = file => file.match(/\.[^.]+$/)?.[0] ?? "";

/** The name a picture should bear for this name and card. */
export const fileOf = (name, card, old) => [name, ...Object.keys(CARD).map(k => card[k])].map(field).filter(Boolean).join("-") + ending(old).toLowerCase();

/** Between a name and its tags, as the page of whoever Madar knows is called: «أحمد - سري - قزم - ذكر - دولي - قوبل». */
const GAP = " - ";
const tagsOf = card => Object.keys(CARD).map(k => String(card?.[k] ?? "").trim()).filter(Boolean);
export const titleOf = (name, card) => [String(name).trim(), ...tagsOf(card)].join(GAP);

/**
 * Which tag each of these is, or null if they are no tags at all. The kind, the age, the power and the state are known words; the race
 * and the group are free, so they are told by what they were before (`was`), else by where they stand.
 */
function sortTags(parts, was) {
  const card = blankCard(), at = {}, free = [];
  parts.forEach((p, i) => {
    const k = ["kind", "age", "level", "state"].find(k => !card[k] && pick(CARD[k], p));
    if (k) { card[k] = pick(CARD[k], p); at[k] = i; } else free.push([p, i]);
  });
  const left = free.filter(([p, i]) => {
    const old = ["race", "group"].find(k => !card[k] && words(was?.[k]) && words(was[k]) === words(p)), k = old ?? (!card.race && pick(RACES, p) ? "race" : null);
    if (k) { card[k] = old ? was[k] : pick(RACES, p); at[k] = i; }
    return !k;
  });
  if (!Object.keys(at).length) return null;
  for (const [p, i] of left) {
    const late = i > Math.min(at.age ?? Infinity, at.level ?? Infinity), k = !card.race && !late ? "race" : !card.group ? "group" : null;
    if (!k || i < (at.kind ?? -1) || (k === "group" && i < (at.race ?? -1))) return null;
    card[k] = p; at[k] = i;
  }
  return card;
}

/** Read what someone wrote as the name of a page. `was` is its card and `base` its bare name before that. */
export function readTitle(text, was = null, base = "") {
  const whole = String(text ?? "").trim(), known = base && whole.startsWith(base + GAP);
  let parts = known ? [base, ...whole.slice(base.length + GAP.length).split(GAP)] : whole.split(/\s+-\s*|\s*-\s+/);
  if (parts.length < 2) parts = whole.split("-");
  const [name, ...rest] = parts.map(p => p.trim()).filter(Boolean), card = rest.length ? sortTags(rest, was) : null;
  return card ? { name, card, tagged: true } : { name: whole, card: blankCard(), tagged: false };
}
/** The bare name in a title that was written with this card. */
export function baseOf(title, card) {
  const tail = GAP + tagsOf(card).join(GAP);
  return tail !== GAP && title.endsWith(tail) && title.length > tail.length ? title.slice(0, -tail.length) : readTitle(title, card).name;
}
/** The same, also when the tags were once written after the name with nothing between: «أحمد ولد سري». */
export function bareName(title, card) {
  const tags = tagsOf(card).map(words);
  let name = baseOf(title, card);
  for (let hit = true; hit;) {
    hit = false;
    for (const tag of tags) {
      const list = name.split(/\s+/), n = tag.split(" ").length;
      if (list.length > n && words(list.slice(-n).join(" ")) === tag) { name = list.slice(0, -n).join(" "); hit = true; }
    }
  }
  return name;
}
/** What someone is called in play. What Madar knows of them is the GM's, and stays on the page. */
export const nameOf = actor => actor?.type === "character" && actor.flags?.sard?.madar && actor.system.role !== "hero" ? baseOf(actor.name, actor.system.card) : actor?.name;

/** Names that are not whole without the word after them, and words that belong to the one before. */
const OPENS = /^(عبد|[أاآ]ب[وايى]|[أا]م|[إا]?بن|[إا]بنة|بنت|ذو|آل)$/, CLOSES = /^(الله|الدين|الإسلام|الاسلام|الحق|الزمان)$/;
/** What someone is called for short: «أحمد ولد سري» is أحمد, and «عبد الله سالم» is عبد الله. */
export function firstName(name) {
  const list = String(name ?? "").split(GAP)[0].trim().split(/\s+/);
  let n = 1;
  while (n < list.length && OPENS.test(list[n - 1])) n++;
  if (CLOSES.test(list[n] ?? "")) n++;
  return list.slice(0, n).join(" ");
}
/** What to write on the token of a page that takes a new name, unless its token was called something of its own. */
export const tokenName = (actor, name) => [actor.name, firstName(actor.name)].includes(actor.prototypeToken?.name) ? { "prototypeToken.name": firstName(name) } : {};

/** Read a name back, whether Madar wrote it or someone typed it loosely. `was` is the card of whoever it showed before. */
export function readFile(file, was = null) {
  const stem = baseName(file).replace(/\.[^.]+$/, ""), card = blankCard(), out = { name: stem.replaceAll("_", " ").trim(), card };
  const parts = stem.split("-").map(p => p.replaceAll("_", " ").replace(/^[\s#]+|[\s#]+$/g, "")).filter(Boolean), sorted = parts.length > 1 ? sortTags(parts.slice(1), was) : null;
  // A kind inside the first part means it was typed loosely, unless there is another after it.
  if (sorted && (sorted.kind || !parts[0].split(" ").some((w, i) => i && pick(CARD.kind, w)))) return { name: parts[0], card: sorted };
  const rest = stem.split(/[\s#_-]+/).filter(Boolean), last = pick(CARD.state, rest.at(-1));
  // «حر» and «ميت» may end a name; the other two are said of nobody but by the GM.
  if (last && rest.length > 1 && (["قوبل", "سمعوه"].includes(last) || pick(CARD.level, rest.at(-2)))) { card.state = last; rest.pop(); }
  let at = rest.findIndex((w, i) => i && pick(CARD.kind, w));
  if (at > 0) card.kind = pick(CARD.kind, rest[at]);
  else at = rest.findIndex((w, i) => i && (pick(CARD.age, w) || pick(CARD.level, w)));
  if (at < 1) { if (card.state) out.name = rest.join(" "); return out; }
  // «أحمد ولد سري»: the age may come before the kind.
  if (card.kind && at > 1 && pick(CARD.age, rest[at - 1])) card.age = pick(CARD.age, rest[at - 1]);
  out.name = rest.slice(0, card.age ? at - 1 : at).join(" ");
  const tail = rest.slice(at + (card.kind ? 1 : 0));
  if (tail.length && pick(CARD.level, tail.at(-1))) card.level = pick(CARD.level, tail.pop());
  const age = card.age ? -1 : tail.findIndex(w => pick(CARD.age, w));
  if (age >= 0) { card.age = pick(CARD.age, tail[age]); card.group = tail.slice(age + 1).join(" "); }
  card.race = tail.slice(0, age < 0 ? tail.length : age).join(" ");
  return out;
}

/** 0 only a name, 1 some of it, 2 all that matters: whom they belong to and what became of them are optional. */
export const shelfOf = card => ["kind", "race", "age", "level"].every(k => card[k]) ? 2 : Object.values(card).some(Boolean) ? 1 : 0;

/** A short mark of what is in a file, the same whatever its name. It tells pictures apart and guards nothing. */
export function printOf(bytes) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const n of bytes) { a = Math.imul(a ^ n, 0x01000193); b = Math.imul(b + n ^ b >>> 15, 0x85ebca6b); }
  return `${bytes.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** Which of the unclaimed files is the lost picture: the same bytes, else the only one with the same name. */
export function trace(lost, unclaimed) {
  const twin = unclaimed.find(f => f.print && f.print === lost.print);
  if (twin) return twin;
  const { name } = readFile(lost.file), named = unclaimed.filter(f => same(readFile(f.file).name, name));
  return named.length === 1 ? named[0] : null;
}
