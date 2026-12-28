/** Resource bars: what they show, and how typing in them changes a character. */
import { isExtra, uses, inUse, RESOURCES, BURDENS, percentOf, digits, drain, refill } from "./rules.mjs";
import { isGrave } from "./trauma.mjs";
import { request } from "./engine.mjs";

/** Heroes have all four. Anyone else has health, whatever the GM added, and what its abilities cost. */
export const barsOf = ({ system, items }) => Object.keys(inUse()).filter(id => !isExtra(system) || id === "health" || system.bars.includes(id)
  || [...items].some(i => i.type === "ability" && i.system.costs.some(c => c.resource === id && c.amount)));

export function vitals(actor) {
  return barsOf(actor).map(id => [id, RESOURCES[id]]).map(([id, label]) => {
    const r = actor.system.resources[id];
    // Temporary points stretch the scale, so they always have room at the end.
    const whole = Math.max(r.max, r.value) + r.temp || 1;
    return {
      id, label, ...r, percent: r.value / whole * 100, tempPercent: r.temp / whole * 100, sum: r.value + r.temp,
      base: actor.system._source.resources[id].max, heavy: !isExtra(actor.system), burdenLabel: BURDENS[id], icon: ICONS[id], low: r.max > 0 && percentOf(r) <= 25
    };
  });
}

/** Wounds, madness, cracks and bad luck, small enough to sit at the end of their own bar. */
const ICONS = { health: "fa-heart-crack", sanity: "fa-brain", mana: "fa-burst", luck: "fa-skull" };

/** "-7" hurts (temporary points first), "+5" restores up to the maximum, "12" sets. */
export function adjusted(resource, text) {
  const typed = digits(text).replace(/\s/g, "").replace("−", "-");
  if (!/^[+-]?\d+$/.test(typed)) return null;
  const n = Math.abs(Number(typed));
  if (typed[0] === "-") {
    const { value, temp } = drain(resource, n);
    return { value, temp };
  }
  return { value: typed[0] === "+" ? refill(resource, n).value : Math.min(n, resource.max), temp: resource.temp };
}

async function write(actor, id, next, lost = false) {
  const now = { ...actor.system.resources[id] };
  const update = {};
  for (const [k, v] of Object.entries(next)) if (v !== now[k]) update[`system.resources.${id}.${k}`] = v;
  if (!Object.keys(update).length) return;
  const delta = (next.value ?? now.value) - now.value + (next.temp ?? now.temp) - now.temp;
  await actor.update(update, { sard: { numbers: { [id]: delta } } });
  // An unlinked token may be given a new actor by the change.
  if (actor.isToken) actor = actor.token.actor ?? actor;
  // A loss typed as "-12" is a blow like any other. A corrected number is not.
  if (lost && isGrave(now.value, actor.system.resources[id])) await request("strain", { actor: actor.uuid, resource: id, before: now.value });
}

/** Points written on a token. Less of them is a loss, whether it was typed as "-12" or as what is left. */
export function lower(actor, id, value, isDelta) {
  if (!uses(id)) return null;
  const now = actor.system.resources[id], by = isDelta ? value : value - now.value;
  if (!by) return null;
  // What is left is a number of the bar itself, so temporary points have no part in it.
  const next = !isDelta ? { value: Math.max(0, Math.min(now.max, value)) } : by < 0 ? (({ value, temp }) => ({ value, temp }))(drain(now, -by)) : { value: refill(now, by).value };
  return write(actor, id, next, by < 0);
}

/** An input that waits for Enter, forgets on Escape, and hands over what was typed. */
export function bindInput(input, shown, save) {
  const reset = () => { input.value = shown(); };
  input.addEventListener("focus", () => input.select());
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
    else if (event.key === "Escape") { event.stopPropagation(); reset(); input.blur(); }
  });
  input.addEventListener("change", async event => {
    event.stopPropagation();
    const typed = input.value;
    reset();
    await save(typed);
  });
}

/** Last width drawn for each bar, so a change slides instead of jumping. */
const drawn = new Map();

/** Make every bar inside an element live. Used by the sheet and by the play bar. */
export function bindVitals(root, actor) {
  for (const bar of root.querySelectorAll("[data-vital]")) {
    const id = bar.dataset.vital, now = () => actor.system.resources[id];
    const place = `${root.id}.${actor.uuid}.${id}`, percent = bar.style.getPropertyValue("--p");
    const sum = Number(bar.dataset.sum), before = drawn.get(place) ?? { percent, sum };
    drawn.set(place, { percent, sum });
    if (before.percent !== percent) {
      bar.classList.add(before.sum > sum ? "hurt" : "healed");
      bar.style.setProperty("--p", before.percent);
      bar.getBoundingClientRect();
      bar.style.setProperty("--p", percent);
    }
    if (!actor.isOwner) continue;

    for (const input of bar.querySelectorAll("input[data-field]")) {
      const { field } = input.dataset;
      bindInput(input, () => now()[field] || (field === "temp" ? "" : 0), async text => {
        const next = field === "value" ? adjusted(now(), text) : plain(now()[field], text, field);
        if (next) await write(actor, id, next, field === "value" && /^\s*[-−]/.test(text));
      });
    }
    const burden = bar.querySelector("[data-burden]");
    const count = by => actor.update({ [`system.resources.${id}.burden`]: Math.max(0, now().burden + by) });
    burden?.addEventListener("click", event => event.shiftKey ? request("strain", { actor: actor.uuid, resource: id }) : count(1));
    burden?.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); count(-1); });
  }

  // Numbers the player simply owns, such as initiative.
  for (const input of root.querySelectorAll("input[data-own]")) {
    const field = input.dataset.own;
    if (!actor.isOwner) { input.disabled = true; continue; }
    bindInput(input, () => actor.system[field], text => {
      const n = whole(text);
      if (n !== null && n !== actor.system[field]) return actor.update({ [`system.${field}`]: n });
    });
  }
}

/** A typed whole number in any digits, or null. */
export function whole(text) {
  const typed = digits(text).replace(/\s/g, "").replace("−", "-");
  return /^[+-]?\d+$/.test(typed) ? Number(typed) : null;
}

function plain(current, text, field) {
  const typed = digits(text).replace(/\s/g, "").replace("−", "-");
  if (!/^[+-]?\d+$/.test(typed)) return typed === "" ? { [field]: 0 } : null;
  return { [field]: Math.max(0, /^[+-]/.test(typed) ? current + Number(typed) : Number(typed)) };
}
