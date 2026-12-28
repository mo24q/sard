/**
 * What an ability looks and sounds like. The engine says what happened and every
 * client plays it as well as it can: attackers step into the blow, whoever escapes
 * it moves aside, and the files chosen in the editor appear where they belong.
 *
 * All of it is for show. A file that is missing or slow is skipped, nothing here is
 * waited for longer than a moment, and no error leaves this module.
 */
import { lengthOf } from "./rules.mjs";

const QUERY = "sard.stage";
/** How long a blow takes to arrive, in milliseconds, unless the ability says otherwise. */
const LAND = { lunge: 300, shot: 450, area: 350, cast: 250 };
/** Between bullets sent at one target. */
const GAP = 110;
/** The most that one ability may add to a turn, however many it strikes. */
const PATIENCE = 8000;
const MOST = 14, LATE = 1200;

const warn = error => console.warn("سرد | الحركة", error);
const pause = ms => new Promise(done => setTimeout(done, ms));

/* ---------------------------------------- */
/*  On the GM's side                        */
/* ---------------------------------------- */

/** "file-0[1-5].ogg" is any of five files. The engine chooses, so everyone sees the same one. */
export const anyOf = (src, roll = Math.random) => src.replace(/\[(\d)-(\d)\]/g, (_, a, b) => Number(a) + Math.floor(roll() * (Number(b) - Number(a) + 1)));

/** How the user's token moves. Left to the system, it follows from the ability itself. */
export function motionOf({ motion = "auto", check, target }, distance = null) {
  if (motion !== "auto") return motion;
  if (["single", "multi"].includes(target.kind) && check.kind === "attack") return (distance ?? target.range) > 10 ? "recoil" : "lunge";
  return target.kind === "cone" && target.size <= 15 && check.kind !== "none" ? "lunge" : "none";
}

const rowsAt = (ability, ...places) => (ability.shows ?? []).filter(r => places.includes(r.at) && (r.img || r.sound)).map(r => ({ ...r, img: anyOf(r.img), sound: anyOf(r.sound) }));
/** Struck one after the other, rather than all together by whatever filled an area. */
const isAimed = ({ ability, area }) => !area && (ability.check.kind === "attack" || (ability.shows ?? []).some(r => ["swing", "shot"].includes(r.at)));
const HARM = ["damage", "lose", "push", "table"];

/** What each usage has already spent, and when its flight began. */
const clocks = new WeakMap();
async function hold(usage, ms) {
  const clock = clocks.get(usage) ?? {}, left = Math.min(ms, PATIENCE - (clock.spent ?? 0));
  clock.spent = (clock.spent ?? 0) + Math.max(0, left);
  clocks.set(usage, clock);
  if (left > 0) await pause(left);
}

/** Whoever is flown over first is struck first. */
export function reachedAt(points, spot) {
  let best = { off: Infinity, at: 0 }, gone = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy);
    if (!long) continue;
    const t = Math.max(0, Math.min(1, ((spot.x - a.x) * dx + (spot.y - a.y) * dy) / long ** 2)), off = Math.hypot(a.x + dx * t - spot.x, a.y + dy * t - spot.y);
    if (off < best.off) best = { off, at: gone + long * t };
    gone += long;
  }
  return gone ? best.at / gone : 0;
}
const spotOf = t => ({ x: t.x + t.width * t.parent.grid.size / 2, y: t.y + t.height * t.parent.grid.size / 2 });
const flightOf = (points, size) => Math.max(500, Math.min(1500, lengthOf(points) / size * 110));

/** The start of an ability: the user's own gesture, and whatever fills an area. */
export async function openStage(usage) {
  try {
    const { ability, area, scene, token } = usage, aimed = isAimed(usage), motion = aimed ? "none" : motionOf(ability);
    const rows = rowsAt(ability, "cast", ...area ? ["area", "path"] : []);
    if (!rows.length && motion === "none") return;
    const flying = area?.points && rows.some(r => r.at === "path"), map = flying ? await fromUuid(scene) : null;
    const flight = map ? flightOf(area.points, map.grid.size) : 0;
    if (flying) {
      const at = new Map();
      for (const t of usage.targets) { const doc = t.token && await fromUuid(t.token); at.set(t, doc ? reachedAt(area.points, spotOf(doc)) : 1); }
      usage.targets.sort((a, b) => at.get(a) - at.get(b));
    }
    const land = ability.land || (aimed ? 0 : area ? LAND.area : LAND.cast);
    tell({ kind: "open", scene: sceneId(usage), token, area, rows, motion, land, flight });
    if (flight) clocks.set(usage, { start: performance.now(), flight });
    else await hold(usage, aimed ? LAND.cast : land);
  } catch (error) { warn(error); }
}

/** One blow, throw or blessing reaching one target. Returns when it lands, so numbers appear with it. */
export async function strike(usage, target, still = false) {
  try {
    const { ability } = usage, aimed = isAimed(usage), success = target.success;
    const out = success === null ? (ability.steps.some(s => s.to === "target" && HARM.includes(s.kind)) ? "hit" : "boon")
      : success ? (target.roll?.grade === 2 ? "crit" : "hit") : "miss";
    const [from, to] = await Promise.all([usage.token, target.token].map(id => id ? fromUuid(id) : null));
    const far = from && to ? Math.hypot(spotOf(from).x - spotOf(to).x, spotOf(from).y - spotOf(to).y) / to.parent.grid.size * to.parent.grid.distance : null;
    const rows = rowsAt(ability, "swing", "shot", out === "miss" ? "miss" : "hit"), motion = aimed ? motionOf(ability, far) : "none";
    const shots = rows.some(r => r.at === "shot") ? Math.max(1, Math.min(12, target.share || 1)) : 1;
    const land = !aimed ? 0 : ability.land || (motion === "lunge" ? LAND.lunge : motion === "recoil" || rows.some(r => r.at === "shot") ? LAND.shot : LAND.cast);
    const { start, flight } = clocks.get(usage) ?? {};
    if (flight && to) await hold(usage, start + flight * reachedAt(usage.area.points, spotOf(to)) - performance.now());
    if (!rows.length && motion === "none" && (!to || out === "boon")) return;
    tell({ kind: "strike", scene: sceneId(usage), token: usage.token, target: target.token, rows, motion, land, out, shots, still, word: out === "miss" ? "تفادى" : "", side: Math.random() < 0.5 ? -1 : 1 });
    await hold(usage, land + (shots - 1) * GAP);
  } catch (error) { warn(error); }
}

const sceneId = usage => (usage.scene ?? usage.token)?.match(/^Scene\.(\w+)/)?.[1] ?? null;

function tell(data) {
  play(data);
  for (const user of game.users ?? []) {
    if (user.active && !user.isSelf) user.query?.(QUERY, data, { timeout: 5000 }).catch(() => {});
  }
}

/* ---------------------------------------- */
/*  On every client                         */
/* ---------------------------------------- */

/** Someone at zero health lies on their side until they are healed, and so does whoever was knocked over or put to sleep. */
const isDown = token => {
  const { value, max } = token.actor?.system.resources?.health ?? {};
  return (max > 0 && value <= 0) || FLAT.some(id => token.actor?.statuses.has(id));
};
const FLAT = ["prone", "unconscious", "sleep"];
const LYING = 80;

/** Fall over, or get up again, once health says so. */
function settleDown(actor) {
  if (!canvas.ready) return;
  for (const token of actor.getActiveTokens()) {
    const down = isDown(token);
    if (!token.mesh || token.lying === down) continue;
    const had = !!token.lying, moving = game.settings.get("sard", "stage");
    token.lying = down;
    token.renderFlags.set({ refreshRotation: true, refreshMesh: true });
    // The picture is already where it will end, so the gesture starts from where it was.
    if (had === down || !moving) continue;
    token.sway = { x: 0, y: 0, angle: (token.sway?.angle ?? 0) + (down ? -LYING : LYING) };
    sway(token, [[down ? 420 : 300, 0, 0, 0]]);
  }
}
export const lean = token => token.lying ? LYING : 0;

/** The token whose turn has come stirs, for everyone. */
function stir(combat, changed) {
  if (combat !== game.combat || !combat.started || !("turn" in changed || "round" in changed)) return;
  if (!canvas.ready || !game.settings.get("sard", "stage")) return;
  const token = combat.combatant?.token ? seen(combat.combatant.token.uuid) : null;
  if (token && !token.lying) after(250, () => gesture(token, null, 0, { motion: "hop", land: 0 }));
}

/** A short sound of Foundry's own, as loud as abilities are. */
export const chime = () => { try { sound({ sound: CONFIG.sounds.notification, volume: 0.8 }); } catch (error) { warn(error); } };

export function registerStage() {
  game.settings.register("sard", "stage", { name: "حركة القدرات والرموز", hint: "اندفاع المهاجم وتفادي من نجا وصور القدرات. أطفئها إن كان جهازك بطيئًا؛ القدرات تعمل كما هي.", scope: "client", config: true, type: Boolean, default: true });
  game.settings.register("sard", "stageVolume", { name: "صوت القدرات", hint: "على جهازك وحدك. صفر يكتمها.", scope: "client", config: true, type: new foundry.data.fields.NumberField({ min: 0, max: 1, step: 0.05, initial: 0.7 }), default: 0.7 });
  CONFIG.queries[QUERY] = (data, { user }) => { if (user?.isGM) play(data); return true; };
  Hooks.on("canvasTearDown", clearStage);
  Hooks.on("canvasReady", warmUp);
  Hooks.on("drawToken", token => { token.lying = isDown(token); });
  Hooks.on("updateActor", (actor, changes) => { if (changes.system?.resources?.health) settleDown(actor); });
  for (const did of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(did, effect => { if (effect.parent?.documentName === "Actor") settleDown(effect.parent); });
  Hooks.on("updateCombat", stir);
}

/** Play what happened, on this client only. */
export function play(data) {
  if (typeof canvas === "undefined" || typeof document === "undefined") return;
  Promise.resolve(data).then(perform).catch(warn);
}

function perform(d) {
  // Someone looking at another map should not hear a fight they cannot see.
  if (d.scene && canvas.ready && canvas.scene?.id !== d.scene) return;
  const moving = canvas.ready && !!d.scene && game.settings.get("sard", "stage");
  const from = moving ? seen(d.token) : null, to = moving ? seen(d.target) : null, { land = 0, shots = 1 } = d;
  const heading = from && to && from !== to ? Math.atan2(to.center.y - from.center.y, to.center.x - from.center.x) : d.area?.rotation ?? 0;
  const spot = { from, to, heading, area: d.area, flight: d.flight, out: d.out, side: d.side, land };

  for (const row of d.rows) {
    const late = row.delay + (["hit", "miss"].includes(row.at) ? land : 0), again = row.at === "shot" ? shots : 1;
    for (let i = 0; i < again; i++) {
      if (row.sound) after(late + i * GAP, () => sound(row));
      if (moving && row.img) show(row, spot, late + i * GAP).catch(warn);
    }
    if (moving && row.at === "path" && d.area?.points) trail(d.area.points, d.flight, late);
  }
  if (canvas.ready && d.word && seen(d.target)) after(land, () => float(d.target, d.word));
  if (from) gesture(from, to, heading, d);
  if (to && to !== from && d.out && d.out !== "boon") after(Math.max(0, land - (d.out === "miss" ? 140 : 0)), () => flinch(to, heading, d));
}

/** One word over whoever escaped, where the number would have been. */
function float(uuid, word) {
  const token = seen(uuid), { CENTER, TOP } = CONST.TEXT_ANCHOR_POINTS;
  if (token) canvas.interface.createScrollingText(token.center, word, { anchor: CENTER, direction: TOP, fontSize: 28, fill: "#f3ecdf", stroke: 0x000000, strokeThickness: 4, jitter: 0.1 });
}

const after = (ms, work) => ms > 0 ? setTimeout(() => { try { work(); } catch (error) { warn(error); } }, ms) : work();

/** A token this user may see. Nobody learns where a hidden enemy stands from its animation. */
function seen(uuid) {
  const token = uuid ? canvas.tokens.get(uuid.split(".").at(-1)) : null;
  return token?.visible && token.mesh ? token : null;
}

/* ---------------------------------------- */
/*  Tokens                                  */
/* ---------------------------------------- */

const ease = p => p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
const ticks = new Set();

/** Call back every frame for so long. Measured by the clock, so a slow computer skips frames and never lags behind. */
function tween(ms, frame) {
  return new Promise(done => {
    const start = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - start) / Math.max(1, ms));
      let go = true;
      try { go = frame(p) !== false; } catch (error) { warn(error); go = false; }
      if (p < 1 && go) return;
      canvas.app?.ticker.remove(tick);
      ticks.delete(tick);
      done();
    };
    ticks.add(tick);
    canvas.app.ticker.add(tick);
    tick();
  });
}

/**
 * Move only the picture of a token, from wherever the last gesture left it and back
 * to where it stands. Its place on the map, its light and what it sees never change.
 * @param {[number, number, number, number][]} keys   Milliseconds, x, y and degrees
 */
function sway(token, keys) {
  const { x = 0, y = 0, angle = 0 } = token.sway ?? {}, path = [[0, x, y, angle], ...keys], whole = keys.at(-1)[0], mine = token.swaying = Symbol("sway");
  const put = (nx, ny, na) => {
    token.sway = nx || ny || na ? { x: nx, y: ny, angle: na } : null;
    token._refreshPosition();
    token._refreshRotation();
  };
  tween(whole, p => {
    if (token.destroyed || !token.mesh || token.swaying !== mine) return false;
    const now = p * whole, i = Math.max(1, path.findIndex(k => k[0] >= now)), [a, b] = [path[i - 1], path[i]];
    const t = p >= 1 ? 1 : ease(Math.min(1, (now - a[0]) / Math.max(1, b[0] - a[0])));
    put(...[1, 2, 3].map(n => a[n] + (b[n] - a[n]) * t));
  });
}

/** The user's own movement: into the blow, back from the shot, up, or round. */
function gesture(token, target, heading, { motion, land, shots = 1 }) {
  const { size } = canvas.grid, cos = Math.cos(heading), sin = Math.sin(heading), lean = cos < 0 ? -1 : 1;
  const step = n => [cos * n * size, sin * n * size];
  if (motion === "lunge") {
    const gap = target && target !== token ? Math.hypot(target.center.x - token.center.x, target.center.y - token.center.y) / size : 1.3;
    const reach = Math.max(0.35, Math.min(1.6, gap - 0.65));
    sway(token, [[land * 0.45, ...step(-0.16), -6 * lean], [land, ...step(reach), 7 * lean], [land + 90, ...step(reach * 0.92), 5 * lean], [land + 380, 0, 0, 0]]);
  } else if (motion === "recoil") {
    const keys = [];
    for (let i = 0; i < shots; i++) keys.push([i * GAP + 50, ...step(-0.17), -4 * lean], [i * GAP + GAP - 5, ...step(-0.05), 0]);
    sway(token, [...keys, [shots * GAP + 180, 0, 0, 0]]);
  } else if (motion === "hop") sway(token, [[120, 0, -0.24 * size, 0], [260, 0, 0, 0], [330, 0, -0.06 * size, 0], [400, 0, 0, 0]]);
  else if (motion === "dodge") flinch(token, heading, { out: "miss", side: lean });
  else if (motion === "spin") sway(token, [[land * 0.4, 0, 0, -25], [land + 120, 0, 0, 360], [land + 121, 0, 0, 0]]);
}

/** What the blow does to whoever it was meant for. */
function flinch(token, heading, { out, still, side, shots = 1 }) {
  const { size } = canvas.grid, calm = game.settings.get("core", "photosensitiveMode");
  if (out === "miss") {
    if (still) return;
    // Aside from the line of the blow, leaning away from it.
    const x = -Math.sin(heading) * side * size * 0.5, y = Math.cos(heading) * side * size * 0.5;
    return void sway(token, [[130, x, y, 11 * side], [330 + (shots - 1) * GAP, x * 0.92, y * 0.92, 8 * side], [620 + (shots - 1) * GAP, 0, 0, 0]]);
  }
  const push = (out === "crit" ? 0.34 : 0.18) * size, x = Math.cos(heading) * push, y = Math.sin(heading) * push, tilt = (out === "crit" ? 12 : 6) * side;
  if (calm) return void sway(token, [[80, x, y, 0], [380, 0, 0, 0]]);
  const keys = [[50, x, y, tilt]];
  for (let i = 1; i < shots; i++) keys.push([i * GAP, x * 0.4, y * 0.4, -tilt / 2], [i * GAP + 45, x, y, tilt]);
  const end = keys.at(-1)[0];
  sway(token, [...keys, [end + 70, -x * 0.35, -y * 0.35, -tilt * 0.6], [end + 140, x * 0.2, y * 0.2, tilt * 0.3], [end + 260, 0, 0, 0]]);
}

/* ---------------------------------------- */
/*  Files                                   */
/* ---------------------------------------- */

/** Files that could not be read. Asked for once, then left alone until the page is opened again. */
const missing = new Set();
const isVideo = src => /\.(webm|mp4|m4v)$/i.test(src);

function sound({ sound: src, volume }) {
  const level = volume * game.settings.get("sard", "stageVolume");
  if (!level || missing.has(src) || game.audio?.locked) return;
  Promise.resolve(foundry.audio.AudioHelper.play({ src, volume: Math.min(1, level), channel: "interface", autoplay: true, loop: false }, false)).catch(() => missing.add(src));
}

/** Shots come drawn at several lengths, named "_30ft_1600x400". Take the one closest to the real distance, then its neighbours. */
export function lengths(src, feet) {
  const [, , , tall] = src.match(/_(\d\d)ft_(\d+)x(\d+)(?=\.\w+$)/) ?? [];
  if (!tall) return [src];
  const near = ft => Math.abs(Math.log(ft / Math.max(feet, 1)));
  return [5, 15, 30, 60, 90].sort((a, b) => near(a) - near(b)).map(ft => src.replace(/_\d\dft_\d+x\d+(?=\.\w+$)/, `_${String(ft).padStart(2, "0")}ft_${400 + ft * 40}x${tall}`));
}

async function load(sources) {
  for (const src of sources) {
    if (missing.has(src)) continue;
    const texture = await foundry.canvas.loadTexture(src);
    if (texture?.baseTexture?.valid) return texture;
    missing.add(src);
  }
  return null;
}

let layer = null;
function stage() {
  if (!layer || layer.destroyed || layer.parent !== canvas.interface) {
    layer = canvas.interface.addChild(new PIXI.Container());
    layer.eventMode = "none";
  }
  return layer;
}

function clearStage() {
  for (const tick of ticks) canvas.app?.ticker.remove(tick);
  ticks.clear();
  if (layer && !layer.destroyed) layer.destroy({ children: true });
  layer = null;
}

/** Put a file where its row says it belongs, once, and take it away when it ends. */
async function show(row, spot, wait) {
  const { size } = canvas.grid, asked = performance.now(), map = canvas.scene;
  const anchorOn = row.at === "cast" ? spot.from : spot.to;
  if (["cast", "hit", "miss"].includes(row.at) && !anchorOn) return;
  if (["swing", "shot"].includes(row.at) && !(spot.from && spot.to)) return;
  if (["area", "path"].includes(row.at) && !spot.area) return;
  const gap = spot.from && spot.to ? Math.hypot(spot.to.center.x - spot.from.center.x, spot.to.center.y - spot.from.center.y) : 0;
  const texture = await load(lengths(row.img, gap / size * 5));
  const late = () => performance.now() - asked - wait;
  if (!texture || late() > LATE) return;

  // A video is copied, so two at once do not share one clock.
  const source = isVideo(row.img) ? texture.baseTexture.resource?.source : null;
  const own = source ? await game.video.cloneTexture(source) : texture, video = source ? own.baseTexture.resource.source : null;
  if (late() < 0) await pause(-late());
  if (!canvas.ready || canvas.scene !== map || stage().children.length >= MOST) return void (video && own.destroy(true));
  // One that was slow to open starts from where it should be by now, so it still lands with the blow.
  const missed = video ? Math.max(0, late()) : 0;
  const sprite = new PIXI.Sprite(own), length = video && Number.isFinite(video.duration) ? video.duration * 1000 - row.from - missed : 900;
  // A blow that missed stops short of the flash drawn where it would have landed.
  const cut = row.at === "swing" && spot.out === "miss" ? spot.land + 40 - missed : row.length;
  const life = Math.max(120, cut ? Math.min(cut, length) : length);
  const move = place(sprite, row, spot, size, Math.max(1, anchorOn?.document.width ?? 1));
  sprite.alpha = 0;
  stage().addChild(sprite);
  if (video) {
    Object.assign(video, { muted: true, loop: false });
    video.currentTime = (row.from + missed) / 1000;
    video.play().catch(() => {});
  }
  const fade = Math.min(180, life / 4);
  try {
    await tween(life, p => {
      if (sprite.destroyed) return false;
      const now = p * life;
      sprite.alpha = Math.min(1, now / 60, video && !cut ? 1 : (life - now) / fade);
      move?.(p, now);
    });
  } finally {
    video?.pause();
    if (!sprite.destroyed) sprite.destroy(video ? { texture: true, baseTexture: true } : false);
  }
}

/** Where a file stands, how large, and which way it faces. Drawings of this kind use 200 pixels for a square. */
function place(sprite, { at, scale }, { from, to, heading, area, flight, out, side, land }, size, wide) {
  const { width, height } = sprite.texture, unit = size / 200 * scale;
  sprite.anchor.set(0.5);
  if (at === "path") {
    sprite.scale.set(size * 1.3 * scale / width);
    return (p, now) => {
      const spot = along(area.points, Math.min(1, now / flight));
      sprite.position.set(spot.x, spot.y);
      sprite.rotation = spot.angle;
      if (now > flight) sprite.alpha = 0;
    };
  }
  if (at === "area") {
    const { kind, points } = area, end = points?.at(-1), from = points?.[0] ?? area;
    if (["circle", "burst"].includes(kind)) sprite.scale.set(area.size * 2 / width * scale);
    else {
      const long = end ? Math.hypot(end.x - from.x, end.y - from.y) : area.size;
      sprite.anchor.set(0, 0.5);
      sprite.rotation = end ? Math.atan2(end.y - from.y, end.x - from.x) : area.rotation;
      const tall = kind === "cone" ? 2 * area.size * Math.sin(Math.min(90, area.angle / 2) * Math.PI / 180) : Math.max(size, area.width);
      sprite.scale.set(long / width * scale, tall / height * scale);
    }
    return void sprite.position.set(from.x, from.y);
  }
  if (at === "swing" || at === "shot") {
    const a = from.center, b = { x: to.center.x, y: to.center.y };
    if (out === "miss" && at === "shot") {
      // Past the shoulder of whoever moved the other way.
      b.x += size * (Math.cos(heading) * 1.2 + Math.sin(heading) * side * 0.45);
      b.y += size * (Math.sin(heading) * 1.2 - Math.cos(heading) * side * 0.45);
    }
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    sprite.rotation = Math.atan2(b.y - a.y, b.x - a.x);
    if (at === "swing") {
      const drawn = width / height > 1.2;
      if (drawn) sprite.anchor.set(300 / width, 0.5); else return void sprite.position.set((a.x + b.x) / 2, (a.y + b.y) / 2), sprite.scale.set(unit);
      // A weapon held on the left can hang the right way up.
      sprite.scale.set(Math.max(unit, long / 200 * scale), Math.max(unit, Math.min(long / 200, size / 130) * scale) * (Math.cos(heading) < 0 ? -1 : 1));
      return void sprite.position.set(a.x, a.y);
    }
    if (width / height > 1.2 && width >= 600) {
      sprite.anchor.set(200 / width, 0.5);
      sprite.scale.set(long / (width - 400), unit);
      return void sprite.position.set(a.x, a.y);
    }
    // A single picture, such as an arrow, is carried there.
    sprite.scale.set(size * 0.9 * scale / width);
    return (p, now) => {
      const t = Math.min(1, now / Math.max(1, land));
      sprite.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      if (now > land) sprite.alpha = 0;
    };
  }
  const token = at === "cast" ? from : to, bigger = wide * (out === "crit" && at === "hit" ? 1.35 : 1);
  sprite.scale.set(isVideoSize(width) ? unit * bigger : size * scale * bigger / width);
  sprite.position.set(token.center.x, token.center.y);
  return () => { if (!token.destroyed) sprite.position.set(token.center.x, token.center.y); };
}
const isVideoSize = width => width >= 200;

function along(points, part) {
  let left = lengthOf(points) * part;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], long = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= long || i === points.length - 1) {
      const t = long ? Math.min(1, left / long) : 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    left -= long;
  }
  return { ...points[0], angle: 0 };
}

/** The light left behind by whatever flies along a drawn path. */
function trail(points, flight, wait) {
  after(wait, () => {
    const g = stage().addChild(new PIXI.Graphics()), w = canvas.grid.size;
    tween(flight + 350, p => {
      if (g.destroyed) return false;
      const now = p * (flight + 350), head = Math.min(1, now / flight), tail = Math.max(0, (now - 350) / flight);
      g.clear();
      for (let i = 0; i < 10; i++) {
        const a = along(points, tail + (head - tail) * i / 10), b = along(points, tail + (head - tail) * (i + 1) / 10), t = (i + 1) / 10;
        g.lineStyle({ width: w * 0.2 * t, color: 0xE4A94A, alpha: 0.28 * t, cap: "round" }).moveTo(a.x, a.y).lineTo(b.x, b.y);
        g.lineStyle({ width: w * 0.06 * t, color: 0xFFF3D0, alpha: 0.9 * t, cap: "round" }).moveTo(a.x, a.y).lineTo(b.x, b.y);
      }
    }).then(() => { if (!g.destroyed) g.destroy(); });
  });
}

/** Read the files of the players' own abilities while nothing is happening, so the first blow is not late. */
async function warmUp() {
  if (!game.settings.get("sard", "stage")) return;
  // Every picture kept ready takes memory, so each computer prepares only what its own people will show.
  const map = canvas.scene, files = new Set(), gm = game.user.isGM;
  for (const token of canvas.tokens.placeables) {
    if (!(gm ? token.actor?.hasPlayerOwner : token.actor?.isOwner)) continue;
    for (const item of token.actor.items) for (const row of item.system.shows ?? []) {
      const [span, a, b] = row.img.match(/\[(\d)-(\d)\]/) ?? [];
      for (let n = Number(a ?? 0); n <= Number(b ?? 0); n++) if (row.img) files.add(lengths(span ? row.img.replace(span, n) : row.img, 30)[0]);
    }
  }
  await pause(4000);
  // The first video ever copied is measured for this, which takes a moment.
  await PIXI.utils.detectVideoAlphaMode?.().catch(warn);
  for (const src of [...files].slice(0, 16)) {
    if (canvas.scene !== map || !canvas.ready) return;
    try { await load([src]); } catch (error) { warn(error); }
    await pause(120);
  }
}

/** Try an ability's show from its editor, on this screen only: from the selected token at the targeted one. */
export function rehearse(ability) {
  const from = canvas.ready ? canvas.tokens.controlled[0] : null, to = game.user.targets.first() ?? from;
  if (!from) return void ui.notifications.warn("حدد رمزًا على الخريطة، وصوّب على آخر إن أردت، ثم جرّبها");
  const { size, distance } = canvas.grid, { target } = ability, near = Math.hypot(to.center.x - from.center.x, to.center.y - from.center.y), rotation = Math.atan2(to.center.y - from.center.y, to.center.x - from.center.x);
  const placed = !["single", "multi", "self", "point"].includes(target.kind), long = target.size / distance * size;
  const area = placed ? { kind: target.kind, ...(["circle"].includes(target.kind) ? to.center : from.center), x: (target.kind === "circle" ? to : from).center.x, y: (target.kind === "circle" ? to : from).center.y, size: long, width: target.width / distance * size, angle: target.angle, rotation } : null;
  if (area && ["path", "dash"].includes(target.kind)) area.points = near ? [from.center, to.center] : [from.center, { x: from.center.x + long, y: from.center.y }];
  const usage = { ability, area, token: from.document.uuid, scene: canvas.scene.uuid, targets: [] }, base = { scene: canvas.scene.id, token: usage.token, side: 1 }, aimed = isAimed(usage), far = near / size * distance;
  const rows = rowsAt(ability, "cast", ...area ? ["area", "path"] : []), flight = area?.points ? flightOf(area.points, size) : 0;
  play({ ...base, kind: "open", area, rows, flight, motion: aimed ? "none" : motionOf(ability), land: ability.land || LAND.area });
  if (to === from && ability.target.kind !== "self") return;
  const harm = ability.steps.some(s => s.to === "target" && HARM.includes(s.kind)), motion = aimed ? motionOf(ability, far) : "none";
  play({ ...base, kind: "strike", target: to.document.uuid, rows: rowsAt(ability, "swing", "shot", "hit"), motion, out: harm ? "hit" : "boon", land: (aimed ? ability.land || (motion === "lunge" ? LAND.lunge : LAND.shot) : flight), shots: ability.target.split || 1 });
}
