/**
 * The map of a chase: places put anywhere, and arrows from one to another. What is kept of it, how the GM changes it, and where everything is drawn.
 * Kept in one setting of the world, so it needs no scene and no fight. Nothing here touches the screen.
 */
export const KINDS = { "": "عادية", danger: "خطر", block: "حاجز" };
export const SIGNS = { danger: "fa-triangle-exclamation", block: "fa-road-barrier" };
/** How far apart places are put when the GM does not say where. */
const ACROSS = 190, DOWN = 150;

const id = () => foundry.utils.randomID();
const place = (x, y, more = {}) => ({ id: id(), name: "", kind: "", hidden: false, x: Math.round(x), y: Math.round(y), ...more });
const arrow = (from, to) => ({ id: id(), from, to, both: false });

/** Where the middle of each place is, and which arrows join them. It begins as one way that parts and meets again. */
export function blankChase() {
  const places = [place(ACROSS / 2, 0), place(0, DOWN), place(ACROSS, DOWN), place(ACROSS / 2, DOWN * 2)], [a, b, c, d] = places.map(p => p.id);
  return { shown: false, places, links: [arrow(a, b), arrow(a, c), arrow(b, d), arrow(c, d)], cast: [] };
}

/** A chase kept by 3.9, which was one row with ways beside it, laid out as it looked then. */
export function unrow({ shown, road, ways = [], cast = [] }) {
  const column = new Map(), places = [], links = [], add = (c, x, y, hidden = false) => places.push({ id: c.id, name: c.name, kind: c.kind, hidden, x: Math.round(x), y });
  let last = -1;
  for (const c of road) {
    last = Math.max(last + 1, ...ways.filter(w => w.to === c.id).map(w => column.get(w.from) + w.cells.length + 1));
    column.set(c.id, last);
    // It ran from right to left.
    add(c, -last * ACROSS, 0);
  }
  const taken = [];
  for (const { from, to, hidden, cells } of ways) {
    const a = column.get(from), b = to ? column.get(to) : a + cells.length + 1;
    let row = 1;
    while (taken.some(t => t.row === row && t.a < b && a < t.b)) row = row > 0 ? -row : 1 - row;
    taken.push({ row, a, b });
    cells.forEach((c, i) => add(c, -(a + (b - a) * (i + 1) / (cells.length + 1)) * ACROSS, row * DOWN, hidden));
  }
  const chain = list => list.slice(1).forEach((to, i) => links.push(arrow(list[i], to)));
  chain(road.map(c => c.id));
  for (const { from, to, cells } of ways) chain([from, ...cells.map(c => c.id), ...to ? [to] : []]);
  return { shown, places, links, cast };
}

export const chaseNow = () => {
  const kept = game.settings.get("sard", "chase");
  return kept?.places ? foundry.utils.deepClone(kept) : kept?.road?.length ? unrow(foundry.utils.deepClone(kept)) : null;
};

export const placeOf = (chase, key) => chase.places.find(p => p.id === key) ?? null;
export const linkOf = (chase, key) => chase.links.find(l => l.id === key) ?? null;
const between = (chase, a, b) => chase.links.find(l => (l.from === a && l.to === b) || (l.from === b && l.to === a));

/** A place at this spot. With no spot it goes to the first free one near where it is reached from, or beside everything. */
export function addPlace(chase, { at = null, from = null } = {}) {
  const near = from && placeOf(chase, from), far = Math.max(...chase.places.map(p => p.x), chase.places.length ? -Infinity : -ACROSS), free = p => !chase.places.some(o => Math.abs(o.x - p.x) < ACROSS * 0.8 && Math.abs(o.y - p.y) < DOWN * 0.7);
  const start = near ?? { x: far + ACROSS, y: chase.places.find(p => p.x === far)?.y ?? 0 };
  const spots = near ? [[0, 1], [1, 1], [-1, 1], [1, 0], [-1, 0], [2, 1], [-2, 1], [0, -1]] : [[0, 0]];
  const spot = at ?? spots.map(([x, y]) => ({ x: start.x + x * ACROSS, y: start.y + y * DOWN })).find(free) ?? { x: far + ACROSS, y: start.y };
  const made = place(spot.x, spot.y);
  chase.places.push(made);
  if (near) chase.links.push(arrow(near.id, made.id));
  return made.id;
}

/** Take a place away. Whoever stands there waits beside the map. */
export function dropPlace(chase, key) {
  chase.places = chase.places.filter(p => p.id !== key);
  chase.links = chase.links.filter(l => l.from !== key && l.to !== key);
  for (const one of chase.cast) if (one.cell === key) one.cell = null;
}

/** Join two places with an arrow. If one already runs the other way, it opens both ways. */
export function join(chase, from, to) {
  if (from === to || !placeOf(chase, from) || !placeOf(chase, to)) return null;
  const old = between(chase, from, to);
  if (old) { if (old.from !== from) old.both = true; return old.id; }
  const made = arrow(from, to);
  chase.links.push(made);
  return made.id;
}

/** Put someone on a place, or beside the map. Whoever has one sheet is there once, so a second copy only moves them. */
export function put(chase, people, cell = null) {
  for (const { single, ...one } of people) {
    const old = single && chase.cast.find(c => c.actor === one.actor);
    if (old) old.cell = cell; else chase.cast.push({ id: id(), ...one, cell });
  }
}
export function move(chase, who, cell) {
  const one = chase.cast.find(c => c.id === who);
  if (one && (cell === null || placeOf(chase, cell))) one.cell = cell;
}

/** What the players are shown: without hidden places and people, and whatever leads to such a place or stands on it goes with it. */
export function asSeen(chase) {
  const places = chase.places.filter(p => !p.hidden), there = new Set(places.map(p => p.id));
  return { ...chase, places, links: chase.links.filter(l => there.has(l.from) && there.has(l.to)), cast: chase.cast.filter(c => !c.hidden && there.has(c.cell)) };
}

/* ---------------------------------------- */
/*  Where it is drawn                       */
/* ---------------------------------------- */

export const WIDE = 140;
const BARE = 46, ROOM = 26, STEP = 22, ROUND = 9;
/** Everyone on a place stands inside its box above the name, so arrows never run into them. A crowd stands smaller. */
const boxOf = n => ({ small: n > 2, high: BARE + (n > 2 ? Math.ceil(n / 3) * 39 + 4 : n ? 54 : 0) });

/** Whether a straight piece of an arrow runs through a box. */
const cuts = (a, b, { x, y, w, h }) => Math.max(a.x, b.x) > x - 4 && Math.min(a.x, b.x) < x + w + 4 && Math.max(a.y, b.y) > y - 4 && Math.min(a.y, b.y) < y + h + 4;
const same = (a, b) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

/** A line through these points with its corners rounded. */
function curve(points) {
  const list = points.filter((p, i) => !i || !same(p, points[i - 1])), n = v => Math.round(v * 10) / 10;
  let d = `M${n(list[0].x)} ${n(list[0].y)}`;
  for (let i = 1; i < list.length; i++) {
    const p = list[i], before = list[i - 1], next = list[i + 1];
    if (!next) { d += `L${n(p.x)} ${n(p.y)}`; continue; }
    const back = Math.hypot(p.x - before.x, p.y - before.y), on = Math.hypot(next.x - p.x, next.y - p.y), r = Math.min(ROUND, back / 2, on / 2);
    d += `L${n(p.x + (before.x - p.x) * r / back)} ${n(p.y + (before.y - p.y) * r / back)}Q${n(p.x)} ${n(p.y)} ${n(p.x + (next.x - p.x) * r / on)} ${n(p.y + (next.y - p.y) * r / on)}`;
  }
  return d;
}

/** Every box with its corner, and every arrow as a line, measured from the corner of a sheet that has `edge` to spare around them all. */
export function layout({ places, links, cast }, edge = 24) {
  const crowds = Map.groupBy(cast.filter(c => c.cell), c => c.cell);
  const boxes = places.map(p => { const people = crowds.get(p.id) ?? [], { small, high } = boxOf(people.length); return { ...p, people, small, w: WIDE, h: high, x: p.x - WIDE / 2, y: p.y - high / 2 }; });
  const least = { x: Math.min(...boxes.map(b => b.x)), y: Math.min(...boxes.map(b => b.y)) }, origin = boxes.length ? { x: edge - least.x, y: edge - least.y } : { x: edge, y: edge };
  for (const b of boxes) { b.x += origin.x; b.y += origin.y; }
  const box = new Map(boxes.map(b => [b.id, b])), middle = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

  // Which side each arrow leaves by and arrives at.
  const runs = links.filter(l => box.has(l.from) && box.has(l.to)).map(l => {
    const a = box.get(l.from), b = box.get(l.to), p = middle(a), q = middle(b), over = Math.abs(p.y - q.y) - (a.h + b.h) / 2, beside = Math.abs(p.x - q.x) - (a.w + b.w) / 2;
    const upright = over >= ROOM || over >= beside;
    return { link: l, a, b, upright, out: upright ? (q.y >= p.y ? "bottom" : "top") : q.x >= p.x ? "right" : "left", into: upright ? (q.y >= p.y ? "top" : "bottom") : q.x >= p.x ? "left" : "right" };
  });
  // Several arrows on one side of a box share it out, in the order of where they go, so they do not cross at once.
  const sides = new Map();
  for (const r of runs) for (const [end, b, side, other] of [["start", r.a, r.out, r.b], ["stop", r.b, r.into, r.a]]) {
    const key = `${b.id} ${side}`;
    sides.set(key, [...sides.get(key) ?? [], { r, end, b, side, to: r.upright ? middle(other).x : middle(other).y }]);
  }
  for (const list of sides.values()) list.sort((p, q) => p.to - q.to).forEach(({ r, end, b, side }, i) => {
    const part = (i + 1) / (list.length + 1);
    r[end] = side === "top" || side === "bottom" ? { x: b.x + b.w * part, y: side === "top" ? b.y : b.y + b.h } : { x: side === "left" ? b.x : b.x + b.w, y: b.y + b.h * part };
  });

  const drawn = runs.map(({ link, a, b, upright, start, stop }) => {
    const [along, across] = upright ? ["y", "x"] : ["x", "y"], way = Math.sign(stop[along] - start[along]) || 1, reach = Math.abs(stop[along] - start[along]);
    // A small step sideways looks like a mistake, so such an arrow is drawn straight.
    if (Math.abs(start[across] - stop[across]) < 16) start[across] = stop[across] = (start[across] + stop[across]) / 2;
    const others = boxes.filter(o => o !== a && o !== b), turn = at => [start, { [along]: at, [across]: start[across] }, { [along]: at, [across]: stop[across] }, stop];
    const tries = (reach < STEP * 2 ? [reach / 2] : [reach / 2, STEP, reach - STEP]).map(s => turn(start[along] + way * s));
    const hits = points => points.slice(1).reduce((n, p, i) => n + others.filter(o => cuts(points[i], p, o)).length, 0);
    const points = tries.reduce((best, t) => hits(t) < hits(best) ? t : best);
    return { id: link.id, both: link.both, hidden: a.hidden || b.hidden, d: curve(points) };
  });
  return {
    origin, boxes, links: drawn,
    width: Math.max(0, ...boxes.map(b => b.x + b.w)) + edge, height: Math.max(0, ...boxes.map(b => b.y + b.h)) + edge
  };
}
