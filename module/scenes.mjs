/**
 * States of a map: day and night, before the fire and after it. Each state is a
 * Scene of its own copied from the first, so nothing done in one can harm
 * another. The idea and its safeguards come from Sard's older version.
 */
import { fault } from "./common.mjs";

const { DialogV2 } = foundry.applications.api;
const FIRST = "الأصل";
const nameOf = (root, name) => `${root.name} · ${name}`;

/** The state a scene is, if it is a copy whose original still exists. */
const stateOf = scene => {
  const state = scene?.getFlag("sard", "state");
  return state && state.root !== scene.id && game.scenes.has(state.root) ? state : null;
};

/** The first scene and its copies, in the order they were made. */
function family(scene) {
  const root = game.scenes.get(stateOf(scene)?.root) ?? scene;
  const copies = game.scenes.filter(s => stateOf(s)?.root === root.id).sort((a, b) => stateOf(a).order - stateOf(b).order);
  return [{ scene: root, name: FIRST, first: true }, ...copies.map(s => ({ scene: s, name: stateOf(s).name, order: stateOf(s).order }))];
}

async function add(scene, name) {
  const all = family(scene), root = all[0].scene, data = scene.toObject();
  // Copied foes keep the health they have now, apart from the health they will have here.
  for (const t of data.tokens) if (!t.actorLink && t.actorId) t.delta ??= { _id: t._id };
  // What a spell left behind stays with the fight that cast it.
  data.regions = data.regions.filter(r => !r.behaviors.some(b => b.type === "zone"));
  data.walls = data.walls.filter(w => !w.flags?.sard);
  delete data._id;
  delete data._stats;
  foundry.utils.setProperty(data, "flags.sard.state", { root: root.id, name, order: Math.max(0, ...all.map(s => s.order ?? 0)) + 1 });
  const made = await Scene.implementation.create({ ...data, name: nameOf(root, name), navName: "", navigation: false, active: false }, { renderSheet: false });
  await open(scene, made);
}

/** Wait until a scene that is about to open has been drawn. */
export const drawn = to => new Promise(resolve => {
  const hook = Hooks.on("canvasReady", ({ scene }) => { if (scene === to) { Hooks.off("canvasReady", hook); resolve(); } });
  setTimeout(() => { Hooks.off("canvasReady", hook); resolve(); }, 20000);
});

/** Show another state. If the players are on this one, they are taken along, and their heroes with them. */
async function open(from, to) {
  if (from === to) return;
  if (game.settings.get("sard", "statesParty")) await bringParty(from, to);
  const there = drawn(to);
  await (from.active ? to.activate() : to.view());
  await there;
}

async function bringParty(from, to) {
  const moves = [], arrivals = [];
  for (const token of from.tokens.filter(t => t.actorLink && t.actor?.hasPlayerOwner)) {
    const there = to.tokens.find(t => t.actorLink && t.actorId === token.actorId), { x, y, elevation } = token;
    if (there) moves.push({ _id: there.id, x, y, elevation });
    else {
      const { _id, ...data } = token.toObject();
      arrivals.push(data);
    }
  }
  if (moves.length) await to.updateEmbeddedDocuments("Token", moves, { animate: false });
  if (arrivals.length) await to.createEmbeddedDocuments("Token", arrivals);
}

async function askName(scene, old = "") {
  const typed = await DialogV2.prompt({
    classes: ["sard", "sard-dialog"], rejectClose: false, window: { title: old ? "تسمية الحالة" : "حالة جديدة للخريطة" },
    content: `${old ? "" : "<p>نسخة من الخريطة كما هي الآن، تغيّر فيها ما تشاء.</p>"}<label>اسمها <input type="text" name="name" maxlength="60" autofocus placeholder="ليلًا، بعد الحريق…" value="${foundry.utils.escapeHTML(old)}"></label>`,
    ok: { label: old ? "سمّها" : "أنشئها", callback: (event, button) => button.form.elements.name.value.trim() }
  });
  if (!typed || typed === old) return null;
  if (family(scene).some(s => s.name === typed)) throw new Error("توجد حالة بهذا الاسم");
  return typed;
}

async function rename(state) {
  const name = await askName(state.scene, state.name);
  if (name) await state.scene.update({ name: nameOf(family(state.scene)[0].scene, name), "flags.sard.state.name": name });
}

async function remove(state) {
  const sure = await DialogV2.confirm({
    classes: ["sard", "sard-dialog"], rejectClose: false, window: { title: "حذف الحالة" },
    content: `<p>حذف «${foundry.utils.escapeHTML(state.name)}» بكل ما فيها؟ تبقى الخريطة الأصلية وبقية الحالات.</p>`, yes: { label: "احذف" }, no: { label: "أبقها" }
  });
  if (!sure) return;
  const { scene } = state;
  if (game.combats.some(c => c.scene === scene)) throw new Error("أنهِ المواجهة الدائرة في هذه الحالة أولًا");
  const root = family(scene)[0].scene;
  if (scene.active && canvas.scene !== scene) await root.activate();
  else if (canvas.scene === scene) await open(scene, root);
  await scene.delete();
}

/* ---------------------------------------- */
/*  The strip beside the scene's name       */
/* ---------------------------------------- */

let busy = false;

function draw() {
  if (!game.user.isGM) return;
  const nav = document.getElementById("scene-navigation");
  nav?.querySelector(".sard-states")?.remove();
  const { scene } = canvas, anchor = nav?.querySelector("#scene-navigation-levels") ?? nav?.querySelector("#scene-navigation-viewed");
  if (!anchor || !scene) return;
  const strip = Object.assign(document.createElement("div"), { className: "sard-states", dir: "rtl", inert: busy });
  strip.style.top = `${anchor.offsetTop}px`;
  const run = async task => {
    if (busy) return;
    busy = strip.inert = true;
    try { await task(); } catch (error) {
      fault(error);
    } finally { busy = false; draw(); }
  };
  const button = (text, label, click) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "ui-control", textContent: text, ariaLabel: label });
    b.dataset.tooltip = label;
    b.addEventListener("click", event => { event.stopPropagation(); run(click); });
    return b;
  };
  const states = family(scene);
  for (const state of states.length > 1 ? states : []) {
    const pair = document.createElement("span"), b = button(state.name, state.first ? "الخريطة الأصلية" : "انقر للانتقال، وباليمين لتغيير الاسم", () => open(scene, state.scene));
    b.setAttribute("aria-pressed", state.scene === scene);
    pair.append(b);
    if (!state.first) {
      b.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); run(() => rename(state)); });
      const x = button("×", `حذف ${state.name}`, () => remove(state));
      x.classList.add("drop");
      pair.append(x);
    }
    strip.append(pair);
  }
  strip.append(button(states.length > 1 ? "+" : "+ حالة", "حالة جديدة من هذه الخريطة", async () => {
    const name = await askName(scene);
    if (name) await add(scene, name);
  }));
  anchor.after(strip);
  strip.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function registerStates() {
  game.settings.register("sard", "statesParty", {
    name: "الأبطال ينتقلون مع حالة الخريطة", hint: "عند تبديل حالة الخريطة تظهر رموز شخصيات اللاعبين في المكان نفسه الذي كانت فيه.",
    scope: "world", config: true, type: Boolean, default: true
  });
  // Copies are reached from the strip, so the lists show each map once.
  Hooks.on("renderSceneDirectory", (app, html) => {
    for (const row of html.querySelectorAll(".directory-item[data-entry-id]")) if (stateOf(game.scenes.get(row.dataset.entryId))) row.remove();
  });
  Hooks.on("renderSceneNavigation", (app, html) => {
    const shown = new Set();
    for (const row of html.querySelectorAll('[data-action="viewScene"]')) {
      const scene = game.scenes.get(row.dataset.sceneId), root = game.scenes.get(stateOf(scene)?.root);
      if (!scene) continue;
      const { id } = root ?? scene;
      if (shown.has(id)) { row.remove(); continue; }
      shown.add(id);
      const label = row.querySelector(".ellipsis");
      if (root && label) label.textContent = root.navName || root.name;
    }
  });
  // A foe added while its map has states must have its own record from the start, or copies would share it.
  Hooks.on("preCreateToken", token => {
    if (!token.actorLink && token.actorId && !token._source.delta && family(token.parent).length > 1) token.updateSource({ delta: {} });
  });
  for (const hook of ["renderSceneNavigation", "canvasReady", "createScene", "updateScene", "deleteScene"]) Hooks.on(hook, draw);
}
