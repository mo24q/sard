/** 3.15: most effects are plain numbers, and only what is truly strong throws another die. Whatever still does exactly what the library gave it follows the library, and whatever someone changed by hand stays theirs. */
import { same } from "./rules.mjs";

/** What rows of an effect do, as one line to compare by. */
export const plainMods = (mods = []) => mods.map(({ kind, key = "", value = 1, per = "none", at = 1, flat = false }) => [kind, key, ["ban", "immune"].includes(kind) ? 1 : value, per, at, flat].join("/")).join("|");

/**
 * Turn the data of a document, and everything inside it that lays an effect on someone. Says whether anything changed.
 * @param {object} data                      Plain data with a name and a system
 * @param {{MODS: object[], WORDS: string[][], PARTS: object[]}} table
 */
export function flatten(data, { MODS, WORDS, PARTS }) {
  const words = new Map(WORDS);
  let changed = false;
  const walk = (at, name) => {
    if (!at || typeof at !== "object") return;
    if (Array.isArray(at)) { for (const row of at) walk(row, name); return; }
    if (typeof at.name === "string" && at.name) name = at.name;
    if (words.has(at.description)) { at.description = words.get(at.description); changed = true; }
    if (at.mods?.length) {
      const was = plainMods(at.mods), row = MODS.find(r => same(r.name, name) && r.was === was);
      if (row) { at.mods = structuredClone(row.now); changed = true; }
    }
    for (const value of Object.values(at)) walk(value, name);
  };
  walk(data.system, data.name);
  const part = PARTS.find(r => r.type === data.type && same(r.name, data.name)), { system } = data;
  if (part && system.cost === part.was.cost && system.share === part.was.share && JSON.stringify(system.changes.map(c => [c.kind, c.value])) === JSON.stringify(part.was.changes.map(c => [c.kind, c.value]))) {
    Object.assign(system, structuredClone(part.now));
    changed = true;
  }
  return changed;
}

const DICE = ["edge", "exposed", "marked"];
/** Whether something in it still throws another die, other than what does so on purpose. */
export function throwsDice(data, strong) {
  const within = (at, name) => {
    if (!at || typeof at !== "object") return false;
    if (Array.isArray(at)) return at.some(row => within(row, name));
    if (typeof at.name === "string" && at.name) name = at.name;
    return (!strong.some(s => same(s, name)) && !!at.mods?.some(m => DICE.includes(m.kind))) || Object.values(at).some(v => within(v, name));
  };
  return within(data.system, data.name);
}
