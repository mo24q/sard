/**
 * The drawers: groups made ready to be put on any map, as often as wanted, and one where tokens wait on their way from map to map.
 * Both are kept with the world, so whoever waits is still there after a restart. Tokens are written down before they leave their
 * map and struck off only after they stand on the next, so a fault on the way loses nobody.
 */
import { talksOf } from "./talks.mjs";
import { maskFace, NOBODY } from "./veil.mjs";
import { membersOf } from "./party.mjs";
import { fault } from "./common.mjs";

/** Beyond this many squares from side to side a group does not keep its shape unless told to. */
export const WIDE = 14;

const boxOf = list => ({ x: Math.min(...list.map(t => t.x)), y: Math.min(...list.map(t => t.y)), x2: Math.max(...list.map(t => t.x + t.w)), y2: Math.max(...list.map(t => t.y + t.h)) });
export const spread = list => { const b = boxOf(list); return Math.max(b.x2 - b.x, b.y2 - b.y); };

/**
 * Where each of a group stands around a point. Everything is in squares, so maps of different scales agree.
 * `list` holds { x, y, w, h }. Close together they fill rows; otherwise they keep the shape they stood in.
 */
export function arrange(list, at, { close = false, room = null } = {}) {
  let spots;
  if (close) {
    // The largest first, each in a cell that fits the largest.
    const cell = Math.max(1, ...list.map(t => Math.ceil(Math.max(t.w, t.h)))), across = Math.ceil(Math.sqrt(list.length));
    spots = list.map((t, i) => ({ x: (i % across) * cell, y: Math.floor(i / across) * cell, w: t.w, h: t.h }));
  } else spots = list.map(t => ({ ...t }));
  const box = boxOf(spots), dx = at.x - (box.x + box.x2) / 2, dy = at.y - (box.y + box.y2) / 2;
  const inside = (n, size, from, whole) => Math.max(from, Math.min(from + whole - size, n));
  return spots.map(s => {
    const x = Math.round(s.x + dx), y = Math.round(s.y + dy);
    return room ? { x: inside(x, s.w, room.x, room.w), y: inside(y, s.h, room.y, room.h) } : { x, y };
  });
}

const unit = scene => scene.grid.size;
const inSquares = (scene, tokens) => tokens.map(t => ({ x: t.x / unit(scene), y: t.y / unit(scene), w: t.width, h: t.height }));

/** Real places on a scene for these tokens around a point of it, in pixels. */
export function placesFor(scene, squares, at, close) {
  const size = unit(scene), { sceneRect: r } = scene.dimensions, { x: ox, y: oy } = { x: r.x / size, y: r.y / size };
  const room = { x: 0, y: 0, w: Math.floor(r.width / size), h: Math.floor(r.height / size) };
  return arrange(squares, { x: at.x / size - ox, y: at.y / size - oy }, { close, room }).map(p => {
    const rough = { x: r.x + p.x * size, y: r.y + p.y * size };
    if (scene.grid.isGridless) return rough;
    const { x, y } = scene.grid.getSnappedPoint(rough, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER });
    return { x: Math.round(x), y: Math.round(y) };
  });
}

/* ---------------------------------------- */
/*  Free squares                            */
/* ---------------------------------------- */

const cellOf = (scene, p) => `${Math.round(p.x / unit(scene))} ${Math.round(p.y / unit(scene))}`;
/** Every square that tokens of a scene stand on. */
function standing(scene, except = new Set()) {
  const taken = new Set(), size = unit(scene);
  for (const t of scene.tokens.filter(t => !except.has(t.id))) for (let i = 0; i < Math.max(1, t.width); i++) for (let j = 0; j < Math.max(1, t.height); j++) taken.add(cellOf(scene, { x: t.x + i * size, y: t.y + j * size }));
  return taken;
}

/** The nearest free place to each of these, so nobody is put on top of another. */
function apart(scene, places, taken) {
  const size = unit(scene), { sceneRect: r } = scene.dimensions, inside = p => p.x >= r.x && p.y >= r.y && p.x + size <= r.x + r.width + 1 && p.y + size <= r.y + r.height + 1;
  return places.map(p => {
    for (let ring = 0; ring < 30; ring++) for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      const q = { x: p.x + dx * size, y: p.y + dy * size }, cell = cellOf(scene, q);
      if (taken.has(cell) || (ring && !inside(q))) continue;
      taken.add(cell);
      return q;
    }
    return p;
  });
}

/* ---------------------------------------- */
/*  What is kept                            */
/* ---------------------------------------- */

/** Drawers: [{ id, name, veil, list: [entry] }]. Waiting: { list: [entry], talks: [{ talk, placed }] }. */
export const drawers = () => foundry.utils.deepClone(game.settings.get("sard", "drawers") ?? []);
export const waiting = () => ({ list: [], talks: [], ...foundry.utils.deepClone(game.settings.get("sard", "waiting") ?? {}) });
const keep = (key, value) => game.settings.set("sard", key, value);

let line = Promise.resolve();
/** One change at a time, each reading what the last one left: a second drop never puts down what the first already took. */
const inTurn = work => { const run = line.then(work); line = run.catch(() => {}); return run; };

/** A token as it is kept: its data without its place, and where it stood, in squares. */
function entryOf(token) {
  const { _id, _movementHistory, _regions, x, y, ...data } = token.toObject(), size = unit(token.parent);
  return { key: foundry.utils.randomID(), was: token.id, scene: token.parent.id, x: x / size, y: y / size, data: slim(data) };
}
let usual = null;
/** Without whatever any new token has anyway: every computer at the table keeps a copy of the drawers. */
function slim(data) {
  try { return foundry.utils.diffObject(usual ??= new TokenDocument.implementation({ x: 0, y: 0 }).toObject(), data); } catch { return data; }
}
const squareOf = e => ({ x: e.x, y: e.y, w: e.data.width ?? 1, h: e.data.height ?? 1 });

/** Put kept tokens on a scene. Returns the id that each has there, by its key. */
async function put(scene, list, { at = null, places = null, veil = false, band = "", own = false }) {
  const ids = new Map(), arrivals = [], moves = [], used = new Set(scene.tokens.map(t => t.id));
  // Someone there is only one of is not doubled: their token on this map comes instead.
  const there = list.map(({ data }) => data.actorLink && data.actorId ? scene.tokens.find(t => t.actorLink && t.actorId === data.actorId) : null);
  if (!places) {
    const squares = list.map(squareOf), mixed = new Set(list.map(e => e.scene)).size > 1;
    places = placesFor(scene, squares, at, mixed || spread(squares) > WIDE);
  }
  places = apart(scene, places, standing(scene, new Set(there.filter(Boolean).map(t => t.id))));
  const level = scene.levels?.size ? (scene === canvas.scene ? canvas.level : null) ?? scene.initialLevel : null;
  for (const [i, entry] of list.entries()) {
    if (there[i]) { ids.set(entry.key, there[i].id); moves.push({ _id: there[i].id, ...places[i] }); continue; }
    const id = own && entry.was && !used.has(entry.was) ? entry.was : foundry.utils.randomID(), data = { ...foundry.utils.deepClone(entry.data), ...places[i], _id: id };
    used.add(id);
    ids.set(entry.key, id);
    if (data.delta) data.delta._id = id;
    if (level && !scene.levels.has(data.level)) Object.assign(data, { level: level.id, elevation: Number.isFinite(level.elevation?.bottom) ? level.elevation.bottom : 0 });
    if (veil) foundry.utils.setProperty(data, "flags.sard.veil", data.flags?.sard?.veil ?? { name: "" });
    if (band) foundry.utils.setProperty(data, "flags.sard.band", band);
    arrivals.push(data);
  }
  const made = arrivals.length ? await scene.createEmbeddedDocuments("Token", arrivals, { keepId: true }) : [];
  if (made.length < arrivals.length) {
    if (made.length) await scene.deleteEmbeddedDocuments("Token", made.map(t => t.id));
    throw new Error("لم تقبل الخريطة كل الرموز، فبقوا في درجهم");
  }
  if (moves.length) await scene.updateEmbeddedDocuments("Token", moves, { animate: false });
  return ids;
}

/* ---------------------------------------- */
/*  Waiting                                 */
/* ---------------------------------------- */

/** Take tokens off their map, to wait until they are put on another. */
export const stash = tokens => inTurn(async () => {
  const from = tokens[0]?.parent;
  if (!from) throw new Error("حدد رموزًا أولًا");
  const busy = tokens.filter(t => game.combats?.some(c => c.combatants.some(m => m.tokenId === t.id && (m.sceneId ?? from.id) === from.id)));
  if (busy.length) throw new Error(`في مواجهة الآن: ${busy.slice(0, 5).map(t => t.name).join("، ")}. أخرجهم منها أولًا`);
  const before = waiting(), now = waiting(), entries = tokens.map(entryOf), keys = new Map(entries.map(e => [e.was, e.key])), gone = {};
  // A talk goes with its people once all who speak in it go.
  for (const [id, talk] of Object.entries(talksOf(from))) {
    const who = speakers(talk);
    if (!who.length || !who.every(w => keys.has(w))) continue;
    now.talks.push({ talk: renamed(talk, w => keys.get(w)), placed: {} });
    gone[`flags.sard.talks.${id}`] = _del;
  }
  now.list.push(...entries);
  await keep("waiting", now);
  try { await from.deleteEmbeddedDocuments("Token", tokens.map(t => t.id)); } catch (error) { await keep("waiting", before); throw error; }
  if (Object.keys(gone).length) await from.update(gone);
});

const speakers = talk => [...new Set(talk.order === "random" ? talk.tokens : talk.lines.map(l => l.who))];
/** The same talk with its people called something else. Whoever has no other name is left out. */
const renamed = (talk, of) => ({ ...foundry.utils.deepClone(talk), tokens: talk.tokens.map(of).filter(Boolean), lines: talk.lines.map(l => ({ ...l, who: of(l.who) })).filter(l => l.who || talk.order === "random") });

async function unstash(entries, where) {
  const now = waiting(), landed = new Map();
  for (const [scene, list, options] of where(entries)) {
    const ids = await put(scene, list, { ...options, own: true });
    for (const [key, id] of ids) landed.set(key, { scene: scene.id, id });
    now.list = now.list.filter(e => !ids.has(e.key));
    await keep("waiting", now);
  }
  // A talk begins again where the last of its people is put down, among those who are there.
  const left = [];
  for (const t of now.talks) {
    for (const who of new Set([...speakers(t.talk), ...t.talk.tokens])) if (landed.has(who)) t.placed[who] = landed.get(who);
    const last = speakers(t.talk).map(w => t.placed[w]);
    if (last.some(p => !p)) { left.push(t); continue; }
    const scene = game.scenes.get([...landed.values()].at(-1)?.scene ?? last.at(-1).scene), talk = renamed(t.talk, w => t.placed[w]?.scene === scene?.id ? t.placed[w].id : null);
    if (scene && talk.lines.length && (talk.order !== "random" || talk.tokens.length)) await scene.update({ [`flags.sard.talks.${foundry.utils.randomID()}`]: talk });
  }
  now.talks = left;
  await keep("waiting", now);
  return landed;
}

const wanted = keys => { const { list } = waiting(), chosen = keys ? list.filter(e => keys.includes(e.key)) : list; if (!chosen.length) throw new Error("درج الانتظار فارغ"); return chosen; };

/** Put those who wait on a scene, around a point. Players whose own token came along are brought to see it. */
export const arrive = (scene, at, keys = null) => inTurn(async () => {
  const list = wanted(keys);
  await unstash(list, entries => [[scene, entries, { at }]]);
  const owners = game.users.filter(u => !u.isGM && u.active && u.viewedScene !== scene.id && list.some(e => e.data.actorLink && game.actors.get(e.data.actorId)?.testUserPermission(u, "OWNER")));
  if (owners.length) scene.pullUsers(owners);
  return list.length;
});

/** Everyone back where they were taken from. */
export const sendBack = (keys = null) => inTurn(() => {
  const list = wanted(keys);
  if (list.some(e => !game.scenes.has(e.scene))) throw new Error("حُذفت خريطة بعضهم. أنزلهم في خريطة أخرى");
  return unstash(list, entries => [...Map.groupBy(entries, e => e.scene)].map(([id, group]) => {
    const scene = game.scenes.get(id), size = unit(scene);
    return [scene, group, { places: group.map(e => ({ x: e.x * size, y: e.y * size })) }];
  }));
});

/* ---------------------------------------- */
/*  Drawers made ready                      */
/* ---------------------------------------- */

const change = (id, edit) => inTurn(async () => {
  const all = drawers(), one = all.find(d => d.id === id);
  if (!one) throw new Error("حُذف هذا الدرج");
  await edit(one, all);
  await keep("drawers", all);
});

export const newDrawer = (name, tokens = []) => inTurn(async () => {
  const id = foundry.utils.randomID();
  await keep("drawers", [...drawers(), { id, name, veil: false, list: tokens.map(entryOf) }]);
  return id;
});
export const dropDrawer = id => inTurn(() => keep("drawers", drawers().filter(d => d.id !== id)));
export const setDrawer = (id, more) => change(id, one => Object.assign(one, more));
export const fill = (id, tokens) => change(id, one => {
  // Someone there is only one of is kept once.
  const fresh = tokens.map(entryOf).filter(e => !(e.data.actorLink && one.list.some(o => o.data.actorLink && o.data.actorId === e.data.actorId)));
  if (!fresh.length) throw new Error("كلهم في الدرج من قبل");
  one.list.push(...fresh);
});
export const takeOut = (id, key) => change(id, one => { one.list = one.list.filter(e => e.key !== key); });

/** Characters from the sidebar, a folder of them, or a group with everyone in it. */
export async function fillActors(id, actors) {
  const all = actors.flatMap(a => a.type === "group" ? membersOf(a).flatMap(m => Array(m.actor.prototypeToken.actorLink ? 1 : m.count).fill(m.actor)) : [a]);
  const data = [];
  for (const actor of all) { const { _id, x, y, ...rest } = (await actor.getTokenDocument({}, { parent: canvas.scene })).toObject(); data.push(slim(rest)); }
  await change(id, one => {
    for (const d of data) {
      if (d.actorLink && one.list.some(o => o.data.actorLink && o.data.actorId === d.actorId)) continue;
      const n = one.list.length;
      one.list.push({ key: foundry.utils.randomID(), was: null, scene: null, x: n % 5, y: Math.floor(n / 5), data: d });
    }
  });
}

/** Put a drawer on a scene, or only one of it. The drawer stays as full as it was. */
export const spill = (id, scene, at, key = null) => inTurn(async () => {
  const one = drawers().find(d => d.id === id), list = one?.list.filter(e => !key || e.key === key) ?? [];
  if (!list.length) throw new Error("الدرج فارغ. أضف إليه رموزًا");
  await put(scene, list, { at, veil: one.veil, band: key ? "" : one.name });
});

/** A picture was renamed, so those who wait with it follow. */
export async function followDrawers(from, to, alike) {
  const swap = list => list.filter(({ data: d }) => {
    let hit = false;
    if (alike(d.texture?.src, from)) { d.texture.src = to; hit = true; }
    if (alike(d.ring?.subject?.texture, from)) { d.ring.subject.texture = to; hit = true; }
    return hit;
  }).length;
  await inTurn(async () => {
    const all = drawers(), wait = waiting();
    if (all.map(d => swap(d.list)).some(Boolean)) await keep("drawers", all);
    if (swap(wait.list)) await keep("waiting", wait);
  });
}

/** Someone took another name, so those of them who wait are called by it too. */
export const callInDrawers = (id, from, to) => inTurn(async () => {
  const all = drawers(), wait = waiting(), call = list => list.filter(({ data: d }) => d.actorId === id && d.name === from && (d.name = to)).length;
  if (all.map(d => call(d.list)).some(Boolean)) await keep("drawers", all);
  if (call(wait.list)) await keep("waiting", wait);
});

/* ---------------------------------------- */
/*  Nobody in particular                    */
/* ---------------------------------------- */

/** The character behind every nameless token. Each of them has its own health all the same. */
async function blankActor() {
  return game.actors.find(a => a.flags?.sard?.blank) ?? Actor.implementation.create({
    name: NOBODY, type: "character", img: maskFace(), system: { role: "mob" }, flags: { sard: { blank: true } },
    prototypeToken: { name: NOBODY, actorLink: false, lockRotation: true, disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL, texture: { src: maskFace() } }
  });
}

const some = v => Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(some) : v !== null && v !== undefined;

/** What a token becomes as this character: all that the character's own token would be, where it stands now, and in plain sight. */
export async function become(token, actor) {
  const whole = (await actor.getTokenDocument({}, { parent: token.parent })).toObject(), own = Object.keys(actor.prototypeToken.toObject()).filter(k => k in whole && k !== "flags" && k !== "rotation");
  // Wounds it took while it was nobody are not this character's.
  const { _id, ...left } = token._source?.delta ?? {};
  if (some(left)) await token.delta?.restore?.();
  await token.parent.updateEmbeddedDocuments("Token", [{
    _id: token.id, ...Object.fromEntries(own.map(k => [k, whole[k]])), actorId: actor.id, "flags.sard.veil": _del, "flags.sard.blank": _del, "flags.sard.face": _del
  }], { animate: false });
}

/** Free squares about a point, taken at random so a crowd does not stand in ranks. */
export function scatter(count, at, taken, room, random = Math.random) {
  const found = [];
  for (let reach = count > 1 ? Math.ceil(Math.sqrt(count) * 0.9) : 0; found.length < count && reach < 60; reach += 2) {
    const near = [];
    for (let x = at.x - reach; x <= at.x + reach; x++) for (let y = at.y - reach; y <= at.y + reach; y++) {
      if (x >= room.x && y >= room.y && x < room.x + room.w && y < room.y + room.h && !taken.has(`${x} ${y}`)) near.push({ x, y });
    }
    while (near.length && found.length < count) { const [p] = near.splice(Math.floor(random() * near.length), 1); taken.add(`${p.x} ${p.y}`); found.push(p); }
  }
  return found;
}

/** Put nameless tokens around a point: all alike, until one of them is given a face. */
export const crowdIn = (scene, at, count = 1) => inTurn(async () => {
  const actor = await blankActor(), size = unit(scene), { sceneRect: r } = scene.dimensions, taken = new Set(), ox = r.x / size, oy = r.y / size;
  for (const cell of standing(scene)) { const [x, y] = cell.split(" ").map(Number); taken.add(`${Math.round(x - ox)} ${Math.round(y - oy)}`); }
  const spots = scatter(count, { x: Math.floor(at.x / size - ox), y: Math.floor(at.y / size - oy) }, taken, { x: 0, y: 0, w: Math.floor(r.width / size), h: Math.floor(r.height / size) }), tokens = [];
  for (const p of spots) {
    const data = (await actor.getTokenDocument({ x: Math.round(r.x + p.x * size), y: Math.round(r.y + p.y * size) }, { parent: scene })).toObject();
    foundry.utils.setProperty(data, "texture.src", maskFace());
    foundry.utils.setProperty(data, "flags.sard", { ...data.flags?.sard, blank: true, veil: { name: "" } });
    if (scene === canvas.scene && canvas.level) data.level = canvas.level.id;
    delete data._id;
    tokens.push(data);
  }
  if (tokens.length) await scene.createEmbeddedDocuments("Token", tokens);
});

/** Bring tokens of the open map together around a point of it, whatever walls stand between. */
export async function gather(tokens, at, close = true) {
  const scene = tokens[0].parent, places = placesFor(scene, inSquares(scene, tokens), at, close);
  await scene.updateEmbeddedDocuments("Token", tokens.map((t, i) => ({ _id: t.id, ...places[i] })), { animate: false });
}

/* ---------------------------------------- */
/*  A click on the map                      */
/* ---------------------------------------- */

/** Ends what is being put down now. There is never more than one, and whatever asks next takes its place. */
let stop = null;
export const stopPlacing = () => stop?.();

/**
 * Hand the place that is clicked on the map to `put`: once, or with `many` until it is ended. A right click ends it, as do Escape
 * and leaving the map. The right button still drags the map. Returns a promise of the end, which no window should wait for.
 */
export function placeAt(say, put, { many = false } = {}) {
  stopPlacing();
  const label = Object.assign(document.createElement("div"), { className: "sard sard-aim", dir: "rtl", hidden: true });
  label.append(Object.assign(document.createElement("b"), { textContent: say }), Object.assign(document.createElement("small"), { textContent: many ? "كل نقرة تنزل. كليك يمين حين تكتفي" : "انقر المكان، وكليك يمين يلغي" }));
  document.body.append(label);
  document.body.classList.add("sard-picking");
  return new Promise(resolve => {
    let right = null;
    const onMap = event => event.target === canvas.app.view || event.target?.id === "board";
    const down = event => {
      if (!onMap(event)) return;
      if (event.button === 2) right = { x: event.clientX, y: event.clientY };
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const at = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
      if (!many) end();
      Promise.resolve(at).then(put).catch(fault);
    };
    const up = event => {
      if (event.button !== 2 || !right) return;
      const still = Math.hypot(event.clientX - right.x, event.clientY - right.y) < 6;
      right = null;
      if (!still) return;
      end();
      // The same click opened the menu of whoever stands there.
      setTimeout(() => canvas.hud?.token?.close?.(), 0);
    };
    const move = event => { label.hidden = !onMap(event); label.style.translate = `${event.clientX + 18}px ${event.clientY + 14}px`; };
    const key = event => { if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); end(); } };
    const listen = { pointerdown: down, pointerup: up, pointermove: move, keydown: key }, end = stop = () => {
      stop = null;
      for (const [name, run] of Object.entries(listen)) window.removeEventListener(name, run, true);
      Hooks.off("canvasTearDown", left);
      document.body.classList.remove("sard-picking");
      label.remove();
      resolve();
    };
    for (const [name, run] of Object.entries(listen)) window.addEventListener(name, run, true);
    const left = Hooks.on("canvasTearDown", end);
  });
}
