/** The drawers under the map's tools at the left of the GM's screen: drag one onto the map and whoever is in it stands there. Drag tokens onto one and they go in. */
import { act } from "./sheets.mjs";
import { edge, fault, sure, whenReady } from "./common.mjs";
import { arrive, crowdIn, drawers, dropDrawer, fill, fillActors, newDrawer, placeAt, sendBack, setDrawer, spill, stash, stopPlacing, takeOut, waiting } from "./carry.mjs";
import { maskFace } from "./veil.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const WAITING = "waiting", NAMELESS = "nameless", DRAG = "SardDrawer";
const selected = () => canvas.ready ? canvas.tokens.controlled.map(t => t.document) : [];
const chosen = () => { const list = selected(); if (!list.length) throw new Error("حدد رموزًا على الخريطة أولًا"); return list; };
const inside = folder => [...folder.contents, ...folder.children.flatMap(c => inside(c.folder))];
const sceneNow = () => { if (!canvas.ready || !canvas.scene) throw new Error("افتح خريطة أولًا"); return canvas.scene; };

/** Send tokens to wait for the next map. */
export async function sendAway(tokens) {
  await stash(tokens);
  ui.notifications.info(tokens.length === 1 ? `${tokens[0].name} في درج الانتظار` : `${tokens.length} في درج الانتظار`);
}

class Dock extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-dock", tag: "aside", classes: ["sard"], window: { frame: false, positioned: false },
    actions: {
      fold: act(async function () { await game.settings.set("sard", "dockFolded", !game.settings.get("sard", "dockFolded")); this.open = null; stopPlacing(); return this.render(); }),
      open: act(function (el) { const { drawer } = el.dataset; this.open = this.open === drawer ? null : drawer; return this.render(); }),
      nameless: act(function () { this.#put(NAMELESS, `${this.count === 1 ? "مجهول" : `${this.count} مجهولين`}`); }),
      make: act(async function () { this.open = await newDrawer(`مجموعة ${drawers().length + 1}`, selected()); this.naming = true; return this.render(); }),
      wait: act(function () { return sendAway(chosen()); }),
      fill: act(function () { return fill(this.open, chosen()); }),
      veil: act(function () { return setDrawer(this.open, { veil: !drawers().find(d => d.id === this.open).veil }); }),
      put: act(function () { this.#put(this.open, this.element.querySelector(".dock-open").dataset.name); }),
      one: act(function (el) { this.#put(this.open, el.textContent.trim(), el.closest("[data-key]").dataset.key); }),
      out: act(function (el) { return takeOut(this.open, el.closest("[data-key]").dataset.key); }),
      back: act(function (el) { const { key } = el.closest("[data-key]")?.dataset ?? {}; return sendBack(key ? [key] : null); }),
      drop: act(async function () {
        const one = drawers().find(d => d.id === this.open);
        if (!one.list.length || await sure("حذف الدرج", `حذف «${foundry.utils.escapeHTML(one.name)}» بما فيه؟ من على الخرائط يبقون.`)) { this.open = null; await dropDrawer(one.id); }
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/dock.hbs", scrollable: [".dock-strip", ".dock-tiles"] } };

  open = null;
  naming = false;
  /** Which button is putting someone down now. */
  placing = null;
  /** How many nameless ones a click puts down. */
  count = 1;
  saving = Promise.resolve();
  high = 0;

  /** The next click on the map puts them there, and the nameless with every click. The same button again gives up. */
  #put(drawer, name, key = null) {
    const mine = `${drawer} ${key ?? ""}`, light = () => { this.element?.querySelectorAll("[data-put]").forEach(el => el.classList.toggle("placing", el.dataset.put === this.placing)); };
    if (this.placing === mine) return stopPlacing();
    const scene = sceneNow(), over = placeAt(name, at => land(scene, at, drawer, key), { many: drawer === NAMELESS });
    this.placing = mine;
    light();
    over.then(() => { if (this.placing === mine) { this.placing = null; light(); } });
  }

  async _prepareContext(options) {
    const face = e => ({ key: e.key, name: e.data.name, img: e.data.texture?.src, from: game.scenes.get(e.scene)?.name ?? "", put: `${this.open} ${e.key}` }), wait = waiting().list.map(face);
    const all = drawers().map(d => ({ id: d.id, name: d.name, veil: d.veil, list: d.list.map(face), on: d.id === this.open }));
    const open = this.open === WAITING ? { waiting: true, name: "الانتظار", list: wait } : all.find(d => d.on) ?? null;
    if (!open) this.open = null;
    return Object.assign(await super._prepareContext(options), {
      folded: game.settings.get("sard", "dockFolded"), blank: maskFace(), count: this.count, wait: wait.length, waitOn: this.open === WAITING, open, put: `${this.open} `,
      drawers: all.map(d => ({ ...d, img: d.list[0]?.img, size: d.list.length }))
    });
  }

  _insertElement(element) {
    const old = document.getElementById(element.id);
    if (old) return old.replaceWith(element);
    edge(element);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { element } = this;
    document.body.classList.add("sard-docked");
    // The map's tools share the column, so they count again how many of them fit under one another.
    const high = element.offsetHeight;
    if (high !== this.high && ui.controls?.rendered) ui.controls.setPosition();
    this.high = high;
    for (const el of element.querySelectorAll("[data-put]")) el.classList.toggle("placing", el.dataset.put === this.placing);
    element.querySelector("[name=count]")?.addEventListener("change", event => { this.count = Math.max(1, Math.min(60, Math.round(Number(event.target.value)) || 1)); event.target.value = this.count; stopPlacing(); });
    const name = element.querySelector("[name=name]");
    name?.addEventListener("change", () => { if (name.value.trim()) setDrawer(this.open, { name: name.value.trim() }).catch(fault); });
    name?.addEventListener("keydown", event => { if (event.key === "Enter") name.blur(); });
    name?.addEventListener("blur", () => this.refresh());
    if (this.naming) { this.naming = false; name?.select(); }
    for (const el of element.querySelectorAll("[draggable=true]")) el.addEventListener("dragstart", event => {
      event.stopPropagation();
      event.dataTransfer.setData("text/plain", JSON.stringify({ type: DRAG, drawer: el.dataset.drag, key: el.dataset.key ?? null }));
    });
    // Characters, folders and groups may be dragged in from the sidebar.
    for (const el of element.querySelectorAll("[data-drawer], .dock-open")) {
      const id = el.dataset.drawer ?? this.open;
      el.addEventListener("dragover", event => { event.preventDefault(); el.classList.add("catch"); });
      el.addEventListener("dragleave", () => el.classList.remove("catch"));
      el.addEventListener("drop", event => { event.preventDefault(); event.stopPropagation(); el.classList.remove("catch"); this.#receive(event, id).catch(fault); });
    }
  }

  async #receive(event, id) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (!["Actor", "Folder"].includes(data.type)) return;
    if (id === WAITING) throw new Error("الانتظار لمن على الخرائط. ضع الشخصيات في درج من أدراجك");
    const doc = await fromUuid(data.uuid), actors = data.type === "Folder" ? doc.type === "Actor" ? inside(doc) : [] : [doc];
    if (actors.some(a => a?.pack)) throw new Error("انسخها إلى عالمك أولًا");
    await fillActors(id, actors.filter(Boolean));
  }

  refresh = foundry.utils.debounce(() => { if (this.rendered && !(document.activeElement?.tagName === "INPUT" && this.element.contains(document.activeElement))) this.render(); }, 40);
}

let dock = null;

/** Put down what was dragged, or chosen and clicked. */
async function land(scene, at, drawer, key = null) {
  if (drawer === NAMELESS) return crowdIn(scene, at, dock.count);
  if (drawer === WAITING) return arrive(scene, at, key ? [key] : null);
  return spill(drawer, scene, at, key);
}

/* ---------------------------------------- */
/*  Tokens dragged off the map              */
/* ---------------------------------------- */

/** Tokens let go over a drawer go into it, and the map must not move them under it. */
let caught = new Set();
const under = event => document.elementFromPoint(event.clientX, event.clientY)?.closest?.("#sard-dock [data-drawer], #sard-dock .dock-open");
const dragging = () => canvas.ready && canvas.tokens.preview?.children.length > 0;

function watch() {
  let lit = null;
  const light = el => { if (el === lit) return; lit?.classList.remove("catch"); lit = el; lit?.classList.add("catch"); };
  window.addEventListener("pointermove", event => {
    if (!(event.buttons & 1 && dragging())) { if (lit) light(null); return; }
    const el = under(event);
    light(el);
    // Near the edge of the screen the map would slide away under whoever is dragging to a drawer.
    if (el) event.stopPropagation();
  }, true);
  window.addEventListener("pointerup", event => {
    light(null);
    if (event.button !== 0 || !dragging()) return;
    const el = under(event);
    if (!el) return;
    const id = el.dataset.drawer ?? dock.open, list = selected();
    if (!list.length) return;
    caught = new Set(list.map(t => t.id));
    // The map finishes with its own drag first.
    setTimeout(() => {
      caught = new Set();
      (id === WAITING ? sendAway(list) : fill(id, list)).catch(error => fault(error));
    }, 250);
  }, true);
  const stay = token => caught.has(token.id) ? false : undefined;
  Hooks.on("preMoveToken", stay);
  Hooks.on("preUpdateToken", (token, changes) => "x" in changes || "y" in changes ? stay(token) : undefined);
}

export function registerDock() {
  Hooks.on("dropCanvasData", (_, data) => {
    if (data.type !== DRAG) return;
    land(canvas.scene, { x: data.x, y: data.y }, data.drawer, data.key).catch(fault);
    return false;
  });
  Hooks.on("sard.drawers", () => dock?.refresh());
  whenReady(() => {
    dock = new Dock();
    dock.render({ force: true });
    watch();
  });
}
