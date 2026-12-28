/** The window of a chase. The GM lays out the places, joins them and drags everyone between them; players watch the same map once it is shown to them. */
import { act } from "./sheets.mjs";
import { fault, sure } from "./common.mjs";
import { membersOf } from "./party.mjs";
import { isMasked, maskFace, maskName, veilOf } from "./veil.mjs";
import { addPlace, asSeen, blankChase, chaseNow, dropPlace, join, KINDS, layout, linkOf, move, placeOf, put, SIGNS } from "./chase.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const DRAG = "SardChase";
/** Empty sheet around the places, for the GM to move them into, and what a player gets. */
const SPARE = 420, EDGE = 24, LEAST = 0.4;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n)), snap = n => Math.round(n / 10) * 10;
const inside = folder => [...folder.contents, ...folder.children.flatMap(c => inside(c.folder))];
const isPicture = src => !!src && !src.includes("*") && !/\.(webm|mp4|m4v)$/i.test(src);

/** What is kept of a token or a sheet. The token is asked again whenever it is drawn, and this stands in for it once it is gone. */
const ofToken = t => ({ token: t.uuid, actor: t.actorId, name: t.name, img: isPicture(t.texture.src) ? t.texture.src : t.actor?.img ?? "", veil: veilOf(t), hidden: t.hidden, single: t.actorLink });
function ofActor(actor) {
  const { actorLink, name, texture } = actor.prototypeToken;
  // Someone who stands veiled on this map comes with the veil.
  const veiled = actorLink && canvas.ready && canvas.scene?.tokens.find(t => t.actorId === actor.id && veilOf(t));
  return veiled ? ofToken(veiled) : { token: null, actor: actor.id, name: name || actor.name, img: isPicture(texture.src) ? texture.src : actor.img, veil: null, hidden: false, single: actorLink };
}

/** Someone of the chase as this computer may see them. */
function face(one, picked) {
  const token = one.token && fromUuidSync(one.token), actor = game.actors.get(one.actor), stored = { actorId: one.actor, flags: { sard: { veil: one.veil } } };
  const now = token ? ofToken(token) : one, masked = isMasked(token || stored);
  return {
    id: one.id, hidden: one.hidden, on: one.id === picked, name: masked ? maskName(token || stored) : now.name, img: masked ? maskFace() : now.img,
    side: masked ? "" : actor?.hasPlayerOwner ? "party" : "foe", veiled: !masked && !!veilOf(token || stored)
  };
}

class Chase extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-chase", classes: ["sard", "chase-window"], position: { width: 960, height: 640 },
    window: { title: "المطاردة", icon: "fa-solid fa-person-running", resizable: true },
    actions: {
      place: act(async function (el) {
        const { cell: id } = el.closest("[data-cell]").dataset, one = this.#person();
        if (this.joining) {
          const from = this.joining;
          if (from === id) { this.joining = null; return this.render(); }
          return this.#change(c => join(c, from, id));
        }
        if (one) { this.picked = null; return one.cell === id ? this.render() : this.#change(c => move(c, one.id, id)); }
        return this.#pick(id);
      }),
      person: act(function (el) { return this.#pick(el.dataset.id); }),
      link: act(function (el) { return this.#pick(el.dataset.link); }),
      done: act(function () { this.picked = this.joining = null; return this.render(); }),
      add: act(async function () { const { picked } = this; await this.#change(c => { this.picked = addPlace(c, { from: placeOf(c, picked)?.id }); }); this.naming = true; }),
      drop: act(function () { const { picked } = this; return this.#change(c => { dropPlace(c, picked); this.picked = null; }); }),
      kind: act(function (el) { const { picked } = this; return this.#change(c => { placeOf(c, picked).kind = el.dataset.kind; }); }),
      connect: act(function () { this.joining = this.picked; return this.render(); }),
      conceal: act(function () { const { picked } = this; return this.#change(c => { const p = placeOf(c, picked); p.hidden = !p.hidden; }); }),
      turn: act(function () { const { picked } = this; return this.#change(c => { const l = linkOf(c, picked); [l.from, l.to] = [l.to, l.from]; }); }),
      both: act(function () { const { picked } = this; return this.#change(c => { const l = linkOf(c, picked); l.both = !l.both; }); }),
      unlink: act(function () { const { picked } = this; return this.#change(c => { c.links = c.links.filter(l => l.id !== picked); this.picked = null; }); }),
      selected: act(function () {
        const list = canvas.ready ? canvas.tokens.controlled.map(t => t.document).filter(t => t.actor?.type !== "group") : [];
        if (!list.length) throw new Error("حدد رموزًا على الخريطة أولًا، أو اسحب شخصيات من القائمة الجانبية");
        return this.#change(c => put(c, list.map(ofToken)));
      }),
      hide: act(function () { const { picked } = this; return this.#change(c => { const one = c.cast.find(p => p.id === picked); one.hidden = !one.hidden; }); }),
      out: act(function () { const { picked } = this; return this.#change(c => { c.cast = c.cast.filter(p => p.id !== picked); this.picked = null; }); }),
      sheet: act(function () { const one = this.#person(); return (fromUuidSync(one.token ?? "")?.actor ?? game.actors.get(one.actor))?.sheet.render({ force: true }); }),
      show: act(function () { return this.#change(c => { c.shown = !c.shown; }); }),
      fit() { this.#fit(); },
      closer() { this.#zoomTo(this.#zoom * 1.2); },
      farther() { this.#zoomTo(this.#zoom / 1.2); },
      fresh: act(async function () {
        if (!await sure("مطاردة جديدة", "تمسح الأماكن الحالية ومن عليها وتبدأ من جديد؟")) return;
        this.picked = this.joining = null;
        this.#origin = null;
        await this.#change(c => Object.assign(c, blankChase()));
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/chase.hbs", scrollable: [".chase-board"] } };

  /** The place, arrow or person whose tools are open at the bottom, and the place that new arrows leave from. */
  picked = null;
  joining = null;
  naming = false;
  saving = Promise.resolve();
  #hooks = [];
  /** While a button of the mouse is down nothing is redrawn under it. */
  #held = false;
  #late = false;
  #zoom = 1;
  /** Where the middle of the map was drawn last. It moves when a place goes further out than the rest, and the view must not move with it. */
  #origin = null;
  #watch = null;

  #person() { return chaseNow()?.cast.find(c => c.id === this.picked) ?? null; }
  #pick(id) { this.joining = null; this.picked = this.picked === id ? null : id; return this.render(); }
  get #board() { return this.element.querySelector(".chase-board"); }

  /** Changes follow one another, each from what the one before it left. */
  #change(work) {
    const run = this.saving.then(async () => {
      const chase = chaseNow() ?? blankChase();
      work(chase);
      await game.settings.set("sard", "chase", chase);
      this.refresh();
    });
    this.saving = run.catch(() => {});
    return run;
  }

  async _prepareContext(options) {
    const gm = game.user.isGM, kept = chaseNow() ?? blankChase(), chase = gm ? kept : asSeen(kept), at = placeOf(chase, this.picked), link = linkOf(chase, this.picked);
    const one = chase.cast.find(c => c.id === this.picked), { boxes, links, ...drawn } = layout(chase, gm ? SPARE : EDGE);
    if (!at && !one && !link) this.picked = null;
    if (!placeOf(chase, this.joining)) this.joining = null;
    const { joining } = this, called = p => p.name || `مكان ${chase.places.indexOf(p) + 1}`;
    return Object.assign(await super._prepareContext(options), {
      gm, shown: chase.shown, joining: !!joining, ...drawn,
      links: links.map(l => ({ ...l, on: l.id === this.picked })),
      boxes: boxes.map((b, i) => ({ ...b, sign: SIGNS[b.kind], number: i + 1, on: b.id === this.picked || b.id === joining, label: b.name || `مكان ${i + 1}`, people: b.people.map(p => face(p, this.picked)) })),
      bench: gm ? chase.cast.filter(c => !c.cell).map(p => face(p, this.picked)) : [],
      place: gm && at && !joining ? { name: at.name, hidden: at.hidden, kinds: Object.entries(KINDS).map(([id, label]) => ({ id, label, on: id === at.kind })) } : null,
      arrow: gm && link && !joining ? { from: called(placeOf(chase, link.from)), to: called(placeOf(chase, link.to)), both: link.both } : null,
      person: gm && one && !joining ? face(one) : null
    });
  }

  /** Where everyone stood on the screen, so they can be seen to run from there. */
  #stood = new Map();
  async _preRender(context, options) {
    await super._preRender(context, options);
    this.#stood = new Map([...this.element?.querySelectorAll?.("[data-person]") ?? []].map(el => [el.dataset.person, { cell: el.closest("[data-cell]")?.dataset.cell, box: el.getBoundingClientRect() }]));
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { element } = this, board = this.#board, { origin } = context, was = this.#origin;
    this.#origin = origin;
    if (!was || !context.gm) this.#fit(); else {
      this.#scale();
      board.scrollLeft += (origin.x - was.x) * this.#zoom;
      board.scrollTop += (origin.y - was.y) * this.#zoom;
    }
    this.#watch?.disconnect();
    if (!context.gm) (this.#watch = new ResizeObserver(() => this.#fit())).observe(board);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) for (const el of element.querySelectorAll("[data-person]")) {
      const { cell, box: from } = this.#stood.get(el.dataset.person) ?? {}, to = el.getBoundingClientRect();
      if (from?.width && cell !== el.closest("[data-cell]")?.dataset.cell) el.animate([{ translate: `${(from.x - to.x) / this.#zoom}px ${(from.y - to.y) / this.#zoom}px`, zIndex: 5 }, { translate: "0 0", zIndex: 5 }], { duration: 420, easing: "ease-in-out" });
    }
    if (!context.gm) return;
    this.#lay(board);
    const name = element.querySelector("[name=name]"), { picked } = this;
    name?.addEventListener("change", () => this.#change(c => { const at = placeOf(c, picked); if (at) at.name = name.value.trim(); }).catch(fault));
    name?.addEventListener("keydown", event => { if (event.key === "Enter") name.blur(); });
    name?.addEventListener("blur", () => this.refresh());
    if (this.naming && name) { this.naming = false; name.focus(); }
    for (const el of element.querySelectorAll("[data-person]")) el.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/plain", JSON.stringify({ type: DRAG, id: el.dataset.person }));
      event.dataTransfer.effectAllowed = "move";
    });
    for (const el of element.querySelectorAll("[data-cell], .chase-bench")) {
      el.addEventListener("dragover", event => { event.preventDefault(); el.classList.add("catch"); });
      el.addEventListener("dragleave", event => { if (!el.contains(event.relatedTarget)) el.classList.remove("catch"); });
      el.addEventListener("drop", event => {
        event.preventDefault();
        event.stopPropagation();
        el.classList.remove("catch");
        this.#receive(event, el.dataset.cell ?? null).catch(fault);
      });
    }
  }

  /* ---------------------------------------- */
  /*  The view                                */
  /* ---------------------------------------- */

  #scale() { this.#board.querySelector(".chase-map").style.zoom = this.#zoom; }

  /** As large as shows every place, and never larger than life. */
  #fit() {
    const board = this.#board, map = board?.querySelector(".chase-map"), spare = game.user.isGM ? SPARE - EDGE : 0;
    if (!map) return;
    const wide = Number(map.dataset.width) - spare * 2, high = Number(map.dataset.height) - spare * 2;
    this.#zoom = clamp(Math.min(board.clientWidth / wide, board.clientHeight / high), LEAST, 1);
    this.#scale();
    board.scrollLeft = (Number(map.dataset.width) * this.#zoom - board.clientWidth) / 2;
    board.scrollTop = (Number(map.dataset.height) * this.#zoom - board.clientHeight) / 2;
  }

  /** Nearer or farther, keeping what is under the mouse, or in the middle, where it is. */
  #zoomTo(zoom, event = null) {
    const board = this.#board, box = board.getBoundingClientRect(), x = event ? event.clientX - box.left : box.width / 2, y = event ? event.clientY - box.top : box.height / 2, old = this.#zoom;
    this.#zoom = clamp(zoom, LEAST, 1.6);
    const by = this.#zoom / old, left = (board.scrollLeft + x) * by - x, top = (board.scrollTop + y) * by - y;
    this.#scale();
    board.scrollLeft = left;
    board.scrollTop = top;
  }

  /** The spot on the map under the mouse, as places are kept. */
  #spot(event) {
    const box = this.#board.querySelector(".chase-map").getBoundingClientRect();
    return { x: (event.clientX - box.left) / this.#zoom - this.#origin.x, y: (event.clientY - box.top) / this.#zoom - this.#origin.y };
  }

  /* ---------------------------------------- */
  /*  Laying out the places                   */
  /* ---------------------------------------- */

  /** Drag a place to move it, its dot to draw an arrow from it, and the empty sheet to look elsewhere. Two clicks on the sheet make a place there. */
  #lay(board) {
    let dragged = false;
    // The click that ends a drag is not a click.
    board.addEventListener("click", event => { if (dragged) { dragged = false; event.stopPropagation(); event.preventDefault(); } }, true);
    board.addEventListener("wheel", event => { event.preventDefault(); this.#zoomTo(this.#zoom * Math.exp(-clamp(event.deltaY, -120, 120) / 600), event); }, { passive: false });
    board.addEventListener("dblclick", event => {
      if (event.target.closest("[data-cell], [data-link], .chase-view")) return;
      const at = this.#spot(event);
      this.#change(c => { this.picked = addPlace(c, { at: { x: snap(at.x), y: snap(at.y) } }); this.naming = true; }).catch(fault);
    });
    board.addEventListener("pointerdown", event => {
      dragged = false;
      if (event.button !== 0 || event.target.closest("[data-person], [data-link], .chase-view")) return;
      const box = event.target.closest("[data-cell]"), dot = event.target.closest(".chase-dot");
      const begin = { x: event.clientX, y: event.clientY, left: board.scrollLeft, top: board.scrollTop }, chase = chaseNow(), id = box?.dataset.cell, kept = id && placeOf(chase, id);
      if (box && !kept) return;
      const line = board.querySelector(".chase-draw"), first = kept && { x: kept.x, y: kept.y };
      const go = e => {
        const dx = e.clientX - begin.x, dy = e.clientY - begin.y;
        if (!dragged && Math.hypot(dx, dy) < 5) return;
        dragged = true;
        if (dot) {
          const to = this.#spot(e), { x, y } = this.#origin;
          line.setAttribute("d", `M${first.x + x} ${first.y + y}L${to.x + x} ${to.y + y}`);
          const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-cell]");
          for (const el of board.querySelectorAll("[data-cell]")) el.classList.toggle("catch", el === over && el !== box);
        } else if (box) {
          Object.assign(kept, { x: snap(first.x + dx / this.#zoom), y: snap(first.y + dy / this.#zoom) });
          this.#redraw(chase);
        } else { board.scrollLeft = begin.left - dx; board.scrollTop = begin.top - dy; }
      };
      const end = e => {
        for (const [name, run] of [["pointermove", go], ["pointerup", end], ["pointercancel", end]]) window.removeEventListener(name, run);
        // No click follows when the mouse was let go elsewhere.
        setTimeout(() => { dragged = false; }, 50);
        line.setAttribute("d", "");
        for (const el of board.querySelectorAll(".catch")) el.classList.remove("catch");
        if (!dragged || !box) return;
        if (e.type === "pointercancel") return void this.render();
        if (!dot) return void this.#change(c => { const p = placeOf(c, id); if (p) Object.assign(p, { x: kept.x, y: kept.y }); }).catch(fault);
        const over = document.elementFromPoint(e.clientX, e.clientY), to = over?.closest("[data-cell]")?.dataset.cell, at = this.#spot(e);
        if (to === id || !board.contains(over)) return;
        this.#change(c => {
          if (to) return void join(c, id, to);
          this.picked = addPlace(c, { at: { x: snap(at.x), y: snap(at.y) } });
          this.naming = true;
          join(c, id, this.picked);
        }).catch(fault);
      };
      for (const [name, run] of [["pointermove", go], ["pointerup", end], ["pointercancel", end]]) window.addEventListener(name, run);
    });
  }

  /** Follow a place that is being dragged, without drawing the window again. */
  #redraw(chase) {
    const { origin, boxes, links } = layout(chase, SPARE), x = this.#origin.x - origin.x, y = this.#origin.y - origin.y, map = this.#board.querySelector(".chase-map");
    for (const b of boxes) Object.assign(map.querySelector(`[data-cell="${b.id}"]`)?.style ?? {}, { left: `${b.x + x}px`, top: `${b.y + y}px` });
    for (const l of links) for (const el of map.querySelectorAll(`[data-link="${l.id}"] path`)) el.setAttribute("d", l.d);
    map.querySelector(".chase-links").setAttribute("transform", `translate(${x} ${y})`);
  }

  /** Someone of the chase let go over a place, or characters brought in from the sidebar. */
  async #receive(event, cell) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data.type === DRAG) return this.#change(c => move(c, data.id, cell));
    if (!["Actor", "Folder"].includes(data.type)) return;
    const doc = await fromUuid(data.uuid), docs = data.type === "Folder" ? doc?.type === "Actor" ? inside(doc) : [] : [doc];
    if (docs.some(a => a?.pack)) throw new Error("انسخها إلى عالمك أولًا");
    const actors = docs.filter(Boolean).flatMap(a => a.type === "group" ? membersOf(a).flatMap(m => Array(m.actor.prototypeToken.actorLink ? 1 : m.count).fill(m.actor)) : [a]);
    if (actors.length) await this.#change(c => put(c, actors.map(ofActor), cell));
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const on = (name, run) => this.#hooks.push([name, Hooks.on(name, run)]), again = () => this.refresh();
    on("sard.chase", () => { if (!game.user.isGM && !chaseNow()?.shown) this.close(); else again(); });
    on("updateToken", (token, changes) => { if (["name", "flags", "texture"].some(k => k in changes) && chaseNow()?.cast.some(c => c.token === token.uuid)) again(); });
    this.element.addEventListener("pointerdown", () => { this.#held = true; });
    for (const name of ["pointerup", "dragend"]) window.addEventListener(name, this.#release, true);
  }

  // The click that follows is answered first.
  #release = () => { if (this.#held) setTimeout(() => { this.#held = false; if (this.#late) { this.#late = false; this.refresh(); } }); };

  _onClose(options) {
    super._onClose(options);
    this.#watch?.disconnect();
    this.#origin = null;
    for (const [name, id] of this.#hooks.splice(0)) Hooks.off(name, id);
    for (const name of ["pointerup", "dragend"]) window.removeEventListener(name, this.#release, true);
    this.picked = this.joining = null;
    this.#held = this.#late = false;
  }

  /** Redraw soon, but not under someone who is writing or dragging. */
  refresh = foundry.utils.debounce(() => {
    if (!this.rendered) return;
    if (this.#held) { this.#late = true; return; }
    const typing = this.element.querySelector("[name=name]");
    if (typing && typing === document.activeElement && placeOf(chaseNow() ?? blankChase(), this.picked)) return;
    this.render();
  }, 40);
}

let window_ = null;
export async function openChase() {
  // The first map is kept at once, so its places are the same ones the next time they are read. One from 3.9 is kept as it was turned into a map.
  if (game.user.isGM && !game.settings.get("sard", "chase").places) await game.settings.set("sard", "chase", chaseNow() ?? blankChase());
  window_ ??= new Chase({ position: { width: Math.min(960, innerWidth - 40), height: Math.min(640, innerHeight - 80) } });
  return window_.render({ force: true });
}
