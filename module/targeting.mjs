/** Choosing who an ability affects, on the client of whoever uses it. */
import { inShape, lengthOf, blocker, chosen, chance, priced, RESOURCES } from "./rules.mjs";
import { request, contest } from "./engine.mjs";
import { askAttack } from "./roll.mjs";
import { openCasting } from "./spellbook.mjs";
import { openDrill } from "./drill.mjs";

const AREAS = ["circle", "burst", "cone", "line", "dash", "path", "point"];
/** Areas placed at the pointer instead of starting from the user. */
const FREE = ["circle", "path", "point"];
const perUnit = () => canvas.grid.size / canvas.grid.distance;

/** Centers of every grid space a token covers, so big creatures count correctly. */
function cells({ document: d }) {
  const size = canvas.grid.size, list = [];
  const w = Math.max(1, Math.round(d.width)), h = Math.max(1, Math.round(d.height));
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
    list.push({ x: d.x + (i + 0.5) * size * d.width / w, y: d.y + (j + 0.5) * size * d.height / h });
  }
  return list;
}

function distance(a, b) {
  let best = Infinity;
  for (const p of cells(a)) for (const q of cells(b)) best = Math.min(best, canvas.grid.measurePath([p, q], {}).distance);
  return best;
}

function sourceToken(actor) {
  if (!canvas.ready) return null;
  if (actor.isToken) return actor.token.object;
  const tokens = actor.getActiveTokens();
  return tokens.find(t => t.controlled) ?? tokens[0] ?? null;
}

const { DialogV2 } = foundry.applications.api;
const dialog = options => DialogV2.wait({ classes: ["sard", "sard-dialog"], rejectClose: false, ...options });

/**
 * Everything the user decides before an ability runs: option, targets, shares.
 * @returns {Promise<object|null>} A plan for the engine, or null when cancelled
 */
async function planUse(actor, item, event = null) {
  const { system } = item;
  let option = "";
  if (system.options.length) {
    option = await dialog({
      classes: ["sard", "sard-dialog", "sard-options"], position: { width: 320 },
      window: { title: item.name }, content: "<p>اختر طريقة الاستخدام</p>",
      buttons: system.options.map((o, i) => ({ action: `o${i}`, label: optionLabel(o, i, chosen(system, o.name, 0, actor.system.mods)), callback: () => o.name }))
    });
    if (option === null || option === undefined) return null;
  }
  /** What it costs over this distance, and why it cannot be paid. */
  const quote = (length = 0) => {
    const ability = chosen(system, option, length, actor.system.mods);
    return { ability, costs: bill(ability), reason: blocker(actor.system, ability, item.id) };
  };
  const { ability, reason } = quote();
  if (reason) throw new Error(`${item.name}: ${reason}`);
  // First how, then whom: the window knows an opponent only when one was marked beforehand.
  const aimed = [...game.user.targets].filter(t => t.actor).map(t => t.document.uuid);
  const adjust = await askAttack(actor, item, aimed.length === 1 ? aimed : [], event);
  if (adjust === null) return null;
  const plan = await chooseTargets(actor, item, ability.target, quote);
  if (!plan) return null;
  if (ability.target.split && !plan.open && !plan.shares) {
    plan.shares = await shareOut(item.name, ability.target.split, plan.targets);
    if (!plan.shares) return null;
    plan.targets = plan.targets.filter(t => plan.shares[t]);
  }
  if (adjust) plan.adjust = adjust;
  return { ...plan, option, scene: canvas.scene?.uuid ?? null };
}

/** "رمي · ضمن 60 · 2 مانا", so the choice is clear before it is made. */
const optionLabel = ({ name, range }, i, { costs }) => foundry.utils.escapeHTML([
  name || `الخيار ${i + 1}`, range && `ضمن ${range}`, ...bill({ costs }).map(priced)
].filter(Boolean).join(" · "));
/** What is paid in all, one line for each resource. */
const bill = ({ costs }) => Object.keys(RESOURCES).map(resource => ({ resource, amount: costs.reduce((n, c) => n + (c.resource === resource ? c.amount : 0), 0) })).filter(c => c.amount);

/** Ask how many shots each target gets, starting from an even split. */
async function shareOut(title, total, uuids) {
  if (!uuids.length) return {};
  const even = Math.floor(total / uuids.length), rest = total % uuids.length;
  const rows = uuids.map((uuid, i) => `<label>${foundry.utils.escapeHTML(fromUuidSync(uuid)?.name ?? "")}
    <input type="number" name="s${i}" min="0" max="${total}" value="${even + (i < rest ? 1 : 0)}"></label>`).join("");
  const values = await dialog({
    window: { title }, content: `<p>وزّع ${total} على الأهداف</p>${rows}`,
    buttons: [{ action: "ok", label: "نفّذ", default: true, callback: (event, button) => uuids.map((_, i) => Math.max(0, Math.floor(Number(button.form.elements[`s${i}`].value) || 0))) }]
  });
  if (!Array.isArray(values)) return null;
  const sum = values.reduce((n, v) => n + v, 0);
  if (sum < 1 || sum > total) throw new Error(`مجموع الحصص ${sum}، والمتاح ${total}`);
  return Object.fromEntries(uuids.map((u, i) => [u, values[i]]));
}

async function chooseTargets(actor, item, target, quote) {
  const token = sourceToken(actor);
  const from = token?.document.uuid ?? null;
  if (target.kind === "self") return { token: from, targets: [from ?? actor.uuid] };

  // Playing without a map, or without a token on it: nothing to aim, so the dice speak alone.
  const marked = token || AREAS.includes(target.kind) ? [] : [...game.user.targets].filter(t => t.actor);
  if (!token && !marked.length) {
    const inside = target.kind === "burst" && !target.spareSelf && target.side !== "foes";
    return { open: true, targets: inside ? [actor.uuid] : [] };
  }

  if (AREAS.includes(target.kind)) {
    const placed = await placeArea(token, item, target, quote);
    return placed && { token: from, targets: placed.hit.map(t => t.document.uuid), area: placed.area };
  }

  if (target.split && token) {
    const shares = await pickShots(token, { item, target, odds: oddsOf(actor, item) });
    return shares && { token: from, targets: Object.keys(shares), shares };
  }

  // Targets marked beforehand with T are used when they fit; otherwise pick now.
  const limit = target.kind === "single" ? 1 : target.count;
  const aimed = [...game.user.targets].filter(t => t.actor);
  const ready = aimed.length && aimed.length <= limit && aimed.every(t => inRange(token, t, target.range));
  const picked = ready ? aimed : await pickTokens(token, { item, limit, range: target.range, odds: oddsOf(actor, item) });
  return picked && { token: from, targets: picked.map(t => t.document.uuid) };
}

/** The odds against each target, worked out once for as long as the aim lasts. */
function oddsOf(actor, item) {
  const known = new Map();
  return t => { if (!known.has(t)) known.set(t, odds(actor, item, t.actor)); return known.get(t); };
}

const inRange = (token, t, range) => !token || !range || distance(token, t) <= range + 1e-6;

/** Chance that this ability does what its user wants to this target, or null. */
export function odds(actor, { system }, other) {
  const { check } = system;
  if (check.kind !== "attack") return null;
  const { bonus: { value, edge }, dc } = contest(system, actor, other);
  return Math.round(chance(value, dc, Math.max(-4, Math.min(4, edge))) * 100);
}

/* ---------------------------------------- */
/*  Aiming on the map                       */
/* ---------------------------------------- */

/** The aim in progress, so choosing another ability can switch to it. */
let aiming = null;

/**
 * Take over the pointer until something is chosen. `move` returns the label to
 * show beside the pointer; `click` and `confirm` return a result, or undefined
 * to go on aiming. `back` takes back the last click, or says there was none.
 */
async function aim({ item, move, click, confirm = () => undefined, back = () => false }) {
  const windows = [...foundry.applications.instances.values()].filter(a => a.hasFrame && a.rendered && !a.minimized && !a.window?.windowId);
  const overlay = new PIXI.Container();
  overlay.eventMode = "static";
  overlay.hitArea = canvas.dimensions.rect;
  overlay.cursor = "crosshair";
  const drawing = overlay.addChild(new PIXI.Graphics());
  const label = document.createElement("div");
  label.className = "sard sard-aim";
  label.dir = "rtl";
  label.hidden = true;
  document.body.append(label);
  canvas.stage.addChild(overlay);
  let last = null, pointer = null, frame = 0;
  const refresh = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!last || overlay.destroyed) return;
    if (pointer) label.style.translate = `${pointer.x + 18}px ${pointer.y + 14}px`;
    const { text, note = "", tone = "", facts = [] } = move(last, drawing);
    label.hidden = false;
    label.dataset.tone = tone;
    label.replaceChildren(Object.assign(document.createElement("b"), { textContent: text }), Object.assign(document.createElement("small"), { textContent: note }));
    if (!facts.length) return;
    const row = document.createElement("p");
    row.append(...facts.map(f => Object.assign(document.createElement("span"), { textContent: f.text, className: f.kind ?? "" })));
    label.querySelector("b").after(row);
  };
  const undo = () => { if (back()) refresh(); else cancel(); };

  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const cancel = () => finish(null);
  let release;
  aiming = { item, cancel, over: new Promise(resolve => { release = resolve; }) };
  const offer = result => { if (result !== undefined) finish(result); else refresh(); };
  const onKey = event => {
    if (!["Escape", "Enter", "Backspace"].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") cancel(); else if (event.key === "Enter") offer(confirm()); else if (back()) refresh();
  };
  window.addEventListener("keydown", onKey, true);
  Hooks.on("canvasTearDown", cancel);
  overlay.on("pointermove", event => {
    const { x, y } = event.getLocalPosition(overlay);
    last = { x, y };
    pointer = { x: event.clientX, y: event.clientY };
    // A mouse may tell of a thousand moves a second, and the screen shows only one a frame.
    frame ||= requestAnimationFrame(refresh);
  });
  overlay.on("pointerdown", event => {
    event.stopPropagation();
    if (event.button === 2) return undo();
    if (event.button !== 0) return;
    const { x, y } = event.getLocalPosition(overlay);
    last = { x, y };
    offer(click(last, drawing));
  });
  await Promise.all(windows.map(w => w.minimize()));

  try {
    return await done;
  } finally {
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", onKey, true);
    Hooks.off("canvasTearDown", cancel);
    label.remove();
    if (!overlay.destroyed) overlay.destroy({ children: true });
    if (canvas.ready) canvas.tokens.setTargets([]);
    await Promise.all(windows.map(w => w.maximize()));
    aiming = null;
    release();
  }
}

const visible = t => t.actor && t.visible && (game.user.isGM || !t.document.hidden);
const under = (tokens, p) => tokens.findLast(t => p.x >= t.x && p.x <= t.x + t.w && p.y >= t.y && p.y <= t.y + t.h);

/** Click tokens one by one. The label shows the odds against the one pointed at. */
function pickTokens(token, { item, limit, range, odds }) {
  const tokens = canvas.tokens.placeables.filter(visible);
  const near = new Set(tokens.filter(t => inRange(token, t, range)));
  const chosen = new Set();
  const ring = (g, t, color, alpha, width) => g.lineStyle(width, color, alpha).drawCircle(t.center.x, t.center.y, Math.max(t.w, t.h) / 2 + 4);
  const point = p => {
    const t = under(tokens, p);
    if (!t) return {
      text: chosen.size ? `${chosen.size} من ${limit}` : item.name,
      note: chosen.size ? "انقر خارج الرموز أو اضغط Enter للتنفيذ" : "اختر هدفًا، أو انقر باليمين للإلغاء"
    };
    if (!near.has(t)) return { text: "خارج المدى", note: `المدى ${range} ${canvas.scene.grid.units}`, tone: "bad" };
    const p100 = odds(t);
    return { text: p100 === null ? t.name : `${p100}٪`, note: p100 === null ? "" : t.name, tone: p100 === null || p100 >= 50 ? "good" : "warn" };
  };
  return aim({
    item,
    move(p, g) {
      const over = under(tokens, p);
      g.clear();
      if (token && range) g.lineStyle(2, 0xD9B36A, 0.45).beginFill(0xD9B36A, 0.05).drawCircle(token.center.x, token.center.y, range * perUnit() + token.w / 2).endFill();
      for (const t of near) if (t !== over && !chosen.has(t)) ring(g, t, 0xD9B36A, 0.35, 2);
      for (const t of chosen) ring(g, t, 0xF0D492, 1, 5);
      if (over) ring(g, over, near.has(over) ? 0xF0D492 : 0xE5484D, 1, 5);
      return point(p);
    },
    click(p) {
      const t = under(tokens, p);
      if (!t) return chosen.size ? [...chosen] : undefined;
      if (!near.has(t)) return undefined;
      if (limit === 1) return [t];
      if (chosen.has(t)) chosen.delete(t);
      else if (chosen.size < limit) chosen.add(t);
      return undefined;
    },
    confirm: () => chosen.size ? [...chosen] : undefined
  });
}

/**
 * Hand out shots one click at a time. A ring around the pointer has a part for
 * each shot, and it is over when the last one has a target.
 * @returns {Promise<Record<string, number>|null>}  Shots per token uuid
 */
function pickShots(token, { item, target: { split, range, count }, odds }) {
  const tokens = canvas.tokens.placeables.filter(visible), near = new Set(tokens.filter(t => inRange(token, t, range))), shots = [];
  const counted = () => shots.reduce((map, t) => map.set(t, (map.get(t) ?? 0) + 1), new Map());
  const result = () => Object.fromEntries([...counted()].map(([t, n]) => [t.document.uuid, n]));
  const full = t => !shots.includes(t) && new Set(shots).size >= count;
  return aim({
    item,
    move(p, g) {
      const over = under(tokens, p), zoom = canvas.stage.scale.x, mine = counted(), left = split - shots.length;
      g.clear();
      if (range) g.lineStyle(2, 0xD9B36A, 0.45).beginFill(0xD9B36A, 0.05).drawCircle(token.center.x, token.center.y, range * perUnit() + token.w / 2).endFill();
      for (const t of near) {
        const radius = Math.max(t.w, t.h) / 2 + 5, n = mine.get(t) ?? 0;
        g.lineStyle(t === over ? 4 : 2, t === over ? 0xF0D492 : 0xD9B36A, t === over || n ? 1 : 0.35).drawCircle(t.center.x, t.center.y, radius);
        dial(g, t.center, radius + 7, split, n, 6);
      }
      if (over && !near.has(over)) g.lineStyle(5, 0xE5484D, 1).drawCircle(over.center.x, over.center.y, Math.max(over.w, over.h) / 2 + 4);
      // The pointer's own ring keeps its size however far the map is zoomed out.
      dial(g, p, 46 / zoom, split, left, 8 / zoom, true);
      const facts = [{ text: `بقي ${left} من ${split}`, kind: "luck" }], note = shots.length ? "باليمين للتراجع عن طلقة، وEnter للإطلاق الآن" : "كل نقرة طلقة، وباليمين للإلغاء";
      if (!over) return { text: item.name, note, facts };
      if (!near.has(over)) return { text: "خارج المدى", note: `المدى ${range} ${canvas.scene.grid.units}`, tone: "bad", facts };
      if (full(over)) return { text: `أقصى عدد ${count}`, note, tone: "bad", facts };
      const p100 = odds(over);
      return { text: [over.name, mine.get(over) && `× ${mine.get(over)}`, p100 !== null && `${p100}٪`].filter(Boolean).join(" "), note, tone: p100 === null || p100 >= 50 ? "good" : "warn", facts };
    },
    click(p) {
      const t = under(tokens, p);
      if (!t || !near.has(t) || full(t)) return undefined;
      shots.push(t);
      return shots.length === split ? result() : undefined;
    },
    confirm: () => shots.length ? result() : undefined,
    back: () => !!shots.pop()
  });
}

/** A ring cut into equal parts, the first `n` of them lit. */
function dial(g, { x, y }, radius, parts, n, width, dim = false) {
  const part = Math.PI * 2 / parts, gap = Math.min(0.12, part / 5);
  for (let i = 0; i < parts; i++) {
    if (i >= n && !dim) break;
    const from = -Math.PI / 2 + i * part + gap / 2, to = from + part - gap;
    g.lineStyle(width, i < n ? 0xF6C453 : 0x2A2330, i < n ? 1 : 0.8).moveTo(x + radius * Math.cos(from), y + radius * Math.sin(from)).arc(x, y, radius, from, to);
  }
}

/**
 * Draw the area under the pointer until it is confirmed or cancelled. A path
 * takes one click per corner and ends when its last corner is clicked again.
 * The label says how long it is and what that costs.
 */
function placeArea(token, item, target, quote) {
  const scale = perUnit(), start = token?.center ?? null, { kind } = target;
  const free = FREE.includes(kind), corners = [];
  const mine = token?.document.disposition;
  const candidates = canvas.tokens.placeables.filter(t => visible(t) && !(target.spareSelf && t === token)
    && (target.side === "all" || mine === undefined || (t.document.disposition === mine) === (target.side === "allies")));
  const color = Number(game.user.color ?? 0xE6D5B8);
  let hit = [], area = null, problem = "", facts = [], graphics = null;

  const draw = (p, g) => {
    const reach = start ? Math.hypot(p.x - start.x, p.y - start.y) : 0;
    area = { kind, ...(free ? p : { x: start.x, y: start.y }), size: target.size * scale, width: target.width * scale, angle: target.angle, rotation: 0 };
    problem = "";
    if (!free) area.rotation = Math.atan2(p.y - start.y, p.x - start.x);
    if (kind === "dash") {
      area.size = Math.min(area.size, reach);
      area.points = [start, { x: start.x + area.size * Math.cos(area.rotation), y: start.y + area.size * Math.sin(area.rotation) }];
    }
    if (kind === "path") {
      area.points = [...corners, p];
      if (target.size && lengthOf(area.points) > target.size * scale + 1) problem = `أقصى طول ${target.size}`;
    }
    const measured = kind === "path" && corners.length ? Math.hypot(corners[0].x - (start?.x ?? 0), corners[0].y - (start?.y ?? 0)) : reach;
    const length = area.points ? lengthOf(area.points) / scale : 0, { costs, reason } = quote(length);
    facts = [
      ...area.points ? [{ text: `${Math.round(length)}${target.size ? ` من ${target.size}` : ""} ${canvas.scene.grid.units}` }] : [],
      ...costs.map(c => ({ text: priced(c), kind: c.resource }))
    ];
    if (free && token && target.range && measured > target.range * scale + 1) problem = kind === "path" ? `ابدأ ضمن ${target.range}` : "خارج المدى";
    else problem ||= reason ?? "";
    graphics = g;
    hit = problem ? [] : candidates.filter(t => cells(t).some(c => inShape(c, area, area)));
    paint(g, { area, start, color: problem ? 0xE11D48 : color, ring: free && token && target.range * scale });
    if (hit.length !== game.user.targets.size || hit.some(t => !game.user.targets.has(t))) canvas.tokens.setTargets(hit.map(t => t.id));
  };

  return aim({
    item,
    move(p, g) {
      draw(p, g);
      if (problem) return { text: problem, tone: "bad", facts };
      const note = kind !== "path" ? "انقر للتثبيت، وباليمين للإلغاء"
        : corners.length ? "انقر لكل زاوية، وEnter أو نقرة ثانية للإنهاء، وباليمين للتراجع" : `انقر حيث يبدأ المسار${target.range ? `، في أي مكان ضمن ${target.range}` : ""}`;
      return { facts, text: kind === "point" ? "انتقل إلى هنا" : hit.length ? `يصيب ${hit.length}` : "لا أحد هنا", note };
    },
    click(p, g) {
      const last = corners.at(-1);
      const again = last && Math.hypot(p.x - last.x, p.y - last.y) < canvas.grid.size / 4;
      if (kind === "path" && again && corners.length < 2) return undefined;
      // Clicking the last corner again finishes the path at that corner.
      draw(kind === "path" && again ? corners.pop() : p, g);
      if (problem) return undefined;
      if (kind === "path" && !again) { corners.push(p); return undefined; }
      return { hit, area };
    },
    /** Enter ends a path at its last corner. */
    confirm() {
      if (kind !== "path" || corners.length < 2 || !graphics) return undefined;
      draw(corners.pop(), graphics);
      return problem ? undefined : { hit, area };
    },
    back: () => !!corners.pop()
  });
}

/** Abilities whose dice are still on the table. A second click waits for them instead of paying twice. */
export const pending = new Set();

/**
 * Use an ability from any window: plan it, then ask the GM's client to run it.
 * @param {object} [spell]   What the casting window wove: the recipe, and the ability it makes
 * @returns {Promise<boolean>}  Whether it was carried out
 */
export async function useAbility(actor, id, event = null, spell = null) {
  const item = actor?.items.get(id);
  game.tooltip?.deactivate();
  if (!item) return void ui.notifications.warn("هذه القدرة لم تعد عند الشخصية");
  if (!spell && item.system.weave?.mode === "open") return void openCasting(actor, item);
  if (!spell && item.system.weave?.mode === "drill") return void openDrill(actor, item);
  if (pending.has(item.uuid)) return false;
  if (aiming) {
    const again = aiming.item === item;
    aiming.cancel();
    await aiming.over;
    if (again && !spell) return false;
  }
  Hooks.callAll("sard.aim", item);
  try {
    const plan = await planUse(actor, spell?.item ?? item, event);
    if (!plan) return false;
    pending.add(item.uuid);
    Hooks.callAll("sard.pending", item);
    return await request("use", { actor: actor.uuid, item: item.id, ...spell && { recipe: spell.recipe }, ...plan });
  } catch (error) {
    console.error("سرد |", error);
    ui.notifications.warn(error.message);
    return false;
  } finally {
    pending.delete(item.uuid);
    Hooks.callAll("sard.pending", item);
    Hooks.callAll("sard.aimed", item);
  }
}

function paint(g, { area, start, color, ring }) {
  const { x, y, size, rotation, kind } = area;
  g.clear();
  if (ring) g.lineStyle(2, 0xE6D5B8, 0.35).drawCircle(start.x, start.y, ring);
  if (kind === "path") {
    g.lineStyle({ width: Math.max(4, area.width), color, alpha: 0.35, cap: "round", join: "round" }).moveTo(area.points[0].x, area.points[0].y);
    for (const p of area.points.slice(1)) g.lineTo(p.x, p.y);
    // A bright thread along the middle, with a bead on every corner.
    g.lineStyle({ width: 3, color: 0xFFF3D0, alpha: 0.9, cap: "round", join: "round" }).moveTo(area.points[0].x, area.points[0].y);
    for (const p of area.points.slice(1)) g.lineTo(p.x, p.y);
    g.lineStyle(2, 0x131016, 0.9);
    for (const [i, p] of area.points.entries()) g.beginFill(i ? 0xFFF3D0 : 0xF6C453).drawCircle(p.x, p.y, i ? 5 : 8).endFill();
    return;
  }
  g.lineStyle(3, color, 0.95).beginFill(color, 0.22);
  if (kind === "cone") {
    const spread = area.angle * Math.PI / 360;
    g.moveTo(x, y).arc(x, y, size, rotation - spread, rotation + spread).lineTo(x, y);
  } else if (kind === "line" || kind === "dash") {
    const cos = Math.cos(rotation), sin = Math.sin(rotation), w = area.width / 2;
    const at = (along, across) => [x + along * cos - across * sin, y + along * sin + across * cos];
    g.drawPolygon([...at(0, -w), ...at(size, -w), ...at(size, w), ...at(0, w)]);
  } else g.drawCircle(x, y, kind === "point" ? canvas.grid.size / 4 : size);
  g.endFill();
}
