/** The turn order: a row of portraits at the top of the screen, whoever is acting first. */
import { percentOf } from "./rules.mjs";
import { act } from "./sheets.mjs";
import { bindInput, whole } from "./vitals.mjs";
import { isMasked, maskFace, maskName } from "./veil.mjs";
import { chime } from "./stage.mjs";
import * as V from "./view.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const escape = text => foundry.utils.escapeHTML(String(text));
/** Foes show players how hurt they look, never the number behind it. */
const LOOKS = [[0, "ساقط"], [25, "يوشك أن يسقط"], [50, "مثخن"], [99, "مجروح"], [Infinity, "سليم"]];
const EFFECTS = 4;

class SardTracker extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-tracker", tag: "aside", classes: ["sard"],
    window: { frame: false, positioned: false },
    actions: {
      focus(event, el) { return this.#focus(this.#of(el), event); },
      start: act(function () { return this.combat.startCombat(); }),
      next: act(function () { return this.combat.nextTurn(); }),
      previous: act(function () { return this.combat.previousTurn(); }),
      roll: act(function (el) {
        const one = this.#of(el);
        const waiting = one ? [one] : this.combat.combatants.filter(c => c.initiative === null && c.isOwner);
        return this.combat.rollInitiative(waiting.map(c => c.id), { updateTurn: false });
      }),
      add: act(function () { return this.add(); }),
      end: act(function () { return this.combat.endCombat(); })
    }
  };

  static PARTS = { row: { template: "systems/sard/templates/tracker.hbs", templates: ["systems/sard/templates/parts/fighter.hbs"], scrollable: [".row"] } };

  #places = new Map();
  #hovered = null;
  #stale = false;

  get combat() { return game.combat; }

  #of(el) { return this.combat?.combatants.get(el.closest("[data-combatant-id]")?.dataset.combatantId); }

  /** Everyone from the current turn to the end of the round, then whoever acts again next round. */
  #order() {
    const { turns, turn, started } = this.combat, at = started ? turn ?? 0 : 0;
    return { now: turns.slice(at), next: turns.slice(0, at) };
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options), { combat } = this, gm = game.user.isGM;
    if (!combat) return Object.assign(context, { gm });
    const { now, next } = this.#order(), current = combat.started ? combat.combatant : null;
    this.tips = {};
    const face = c => this.#face(c, c === current);
    // A hidden combatant leaves no trace for players, except that they are waiting for someone.
    const seen = list => list.filter(c => c.visible || c === current).map(face);
    const everyone = [seen(now), seen(next)];
    return Object.assign(context, {
      gm, fighting: true, started: combat.started, round: combat.round, now: everyone[0], next: everyone[1], nextRound: combat.round + 1,
      crowded: everyone.flat().length > 11, waiting: combat.combatants.some(c => c.initiative === null && c.isOwner), empty: !combat.combatants.size
    });
  }

  #face(c, active) {
    if (!c.visible) return { id: c.id, active, unknown: true, side: "foe" };
    const { actor } = c, masked = isMasked(c.token), name = masked ? maskName(c.token) : c.token || c.name !== actor?.name ? c.name : nameOf(actor), img = masked ? maskFace() : actor?.img ?? c.img, system = actor?.type === "character" ? actor.system : null, own = c.isOwner;
    const health = system?.resources.health, percent = health ? percentOf(health) : 0;
    const known = own || c.hasPlayerOwner, look = LOOKS.find(([most]) => percent <= most)[1];
    const states = actor ? V.brief(actor).filter(e => !e.off) : [];
    if (system) this.tips[c.id] = () => V.fighterTip({ name, img, look, health: known ? health : null, guards: own ? V.guards(actor) : null, states, turn: active });
    const side = c.hasPlayerOwner ? "party" : (c.token?.disposition ?? actor?.prototypeToken?.disposition ?? 0) < 0 ? "foe" : "ally";
    return {
      id: c.id, active, side, own, name, img, initiative: c.initiative, unrolled: c.initiative === null,
      health: !!health, percent: known ? percent : Math.ceil(percent / 25) * 25, low: percent <= 25, temp: known && health?.temp > 0,
      down: c.isDefeated || (health && health.value === 0), hidden: c.hidden,
      states: states.slice(0, EFFECTS), more: Math.max(0, states.length - EFFECTS)
    };
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    const { element } = this, token = event => this.#of(event.target)?.token?.object;
    this._createContextMenu(() => this.#menu(), ".fighter[data-combatant-id]", { fixed: true, hookName: "getSardTrackerOptions", parentClassHooks: false });
    element.addEventListener("dblclick", event => {
      const actor = this.#of(event.target)?.actor;
      if (actor?.testUserPermission(game.user, "OBSERVER") && !event.target.closest("input")) actor.sheet.render(true);
    });
    element.addEventListener("pointerover", event => {
      const t = canvas.ready ? token(event) : null;
      if (t === this.#hovered) return;
      this.#hovered?._onHoverOut(event);
      this.#hovered = t?.isVisible && !t.controlled ? t : null;
      this.#hovered?._onHoverIn(event, { hoverOutOthers: true });
    });
    element.addEventListener("pointerleave", event => { this.#hovered?._onHoverOut(event); this.#hovered = null; });
    element.addEventListener("focusout", () => { if (this.#stale) this.refresh(); });
    element.addEventListener("dragover", event => event.preventDefault());
    element.addEventListener("drop", event => this.#drop(event));
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    document.body.classList.toggle("sard-fight", !!context.fighting);
    V.bindTips(this.element, this.tips ?? {});
    for (const input of this.element.querySelectorAll("input[data-initiative]")) {
      const c = this.#of(input);
      bindInput(input, () => c.initiative ?? "", text => {
        const n = whole(text);
        if (n !== null && n !== c.initiative) return this.combat.setInitiative(c.id, n);
      });
    }
    const row = this.element.querySelector(".row");
    row?.addEventListener("wheel", event => { if (event.deltaY) row.scrollLeft -= event.deltaY; }, { passive: true });
    this.#slide();
  }

  /** Portraits move to their new places instead of jumping. */
  #slide() {
    const before = this.#places, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.#places = new Map();
    for (const el of this.element.querySelectorAll(".fighter[data-combatant-id]")) {
      const { left, width } = el.getBoundingClientRect(), id = el.dataset.combatantId, was = before.get(id);
      this.#places.set(id, left + width / 2);
      const by = was === undefined ? 0 : was - (left + width / 2);
      if (Math.abs(by) > 2 && !still) el.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2, .7, .3, 1)" });
    }
  }

  async #focus(c, event) {
    const token = c?.token?.object;
    if (!canvas.ready || !token) return;
    if (token.isOwner) token.control({ releaseOthers: !event.shiftKey });
    if (token.isVisible || token.isOwner) await canvas.animatePan({ ...token.center, duration: 250 });
  }

  #menu() {
    const gm = () => game.user.isGM, of = li => this.#of(li);
    const item = (label, icon, onClick, visible = gm) => ({ label, icon: `fa-solid fa-${icon}`, visible, onClick: (event, li) => onClick(of(li)) });
    return [
      item("اجعل الدور له", "flag", c => this.combat.update({ turn: this.combat.turns.indexOf(c) }), li => gm() && this.combat.started && of(li) !== this.combat.combatant),
      item("ارم مبادرته من جديد", "dice-d20", c => this.combat.rollInitiative([c.id], { updateTurn: false })),
      item("افتح ورقته", "scroll", c => c.actor?.sheet.render(true), li => !!of(li)?.actor?.testUserPermission(game.user, "OBSERVER")),
      item("أشر إليه للجميع", "bullseye", c => canvas.ping(c.token.object.center), li => canvas.ready && !!of(li)?.token?.object?.isVisible),
      item("أخفه عن اللاعبين", "eye-slash", c => c.update({ hidden: true }), li => gm() && !of(li)?.hidden),
      item("أظهره للاعبين", "eye", c => c.update({ hidden: false }), li => gm() && of(li)?.hidden),
      item("خرج من القتال", "skull", c => c.update({ defeated: true }), li => gm() && !of(li)?.defeated),
      item("عاد إلى القتال", "heart-pulse", c => c.update({ defeated: false }), li => gm() && of(li)?.defeated),
      item("أزله من الترتيب", "trash", c => c.delete())
    ];
  }

  async #drop(event) {
    if (!game.user.isGM) return;
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const actor = data?.type === "Actor" ? await fromUuid(data.uuid) : null;
    if (!actor) return;
    if (actor.pack) return void ui.notifications.warn(`أضف ${actor.name} إلى عالمك أولًا`);
    await join([actor]);
  }

  /** Choose who fights: tokens on the map, and characters who have none. */
  async add() {
    const inside = new Set(this.combat?.combatants.map(c => c.tokenId ?? c.actorId));
    const tokens = canvas.ready ? canvas.tokens.placeables.filter(t => t.actor && !inside.has(t.id)) : [];
    const placed = new Set(tokens.map(t => t.actor.id));
    const absent = game.actors.filter(a => a.type === "character" && !inside.has(a.id) && !placed.has(a.id) && !this.combat?.combatants.some(c => c.actorId === a.id));
    const list = [...tokens.map(t => ({ doc: t.document, name: t.name, img: t.actor.img, on: t.controlled })), ...absent.sort((a, b) => b.hasPlayerOwner - a.hasPlayerOwner).map(a => ({ doc: a, name: nameOf(a), img: a.img, on: false, away: true }))];
    if (!list.length) return void ui.notifications.info("كل الشخصيات في القتال");
    const any = list.some(x => x.on);
    const chosen = await DialogV2.wait({
      classes: ["sard", "sard-dialog", "sard-roster"], rejectClose: false, window: { title: "من يدخل القتال؟", icon: "fa-solid fa-swords" }, position: { width: 620 },
      content: `<p>يمكن القتال بلا خريطة: من ليس له رمز يدخل باسمه وصورته.</p><div class="roster fighters">${list.map((x, i) =>
        `<label><input type="checkbox" name="on${i}"${x.on || (!any && x.doc.hasPlayerOwner) ? " checked" : ""}><img src="${escape(x.img)}" alt="" loading="lazy"><span>${escape(x.name)}${x.away ? " <small>بلا رمز</small>" : ""}</span></label>`).join("")}</div>`,
      buttons: [{ action: "ok", label: "أدخلهم", default: true, callback: (event, { form: { elements: f } }) => list.filter((_, i) => f[`on${i}`].checked).map(x => x.doc) }]
    });
    if (Array.isArray(chosen) && chosen.length) await join(chosen);
  }

  /** Redraw soon, but never under someone who is typing a number. */
  refresh = foundry.utils.debounce(() => {
    this.#stale = this.element?.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
    if (!this.#stale) this.render({ force: true });
  }, 40);
}

/** Bring tokens or characters into the fight, starting one that is not tied to a map if there is none. */
async function join(docs) {
  const combat = game.combat ?? await getDocumentClass("Combat").create({ active: true });
  await combat.createEmbeddedDocuments("Combatant", docs.map(d => d.documentName === "Token"
    ? { tokenId: d.id, sceneId: d.parent.id, actorId: d.actorId, hidden: d.hidden } : { actorId: d.id }));
}

/** A short word to a player whose turn has come. */
function announce(combat) {
  const c = combat.combatant;
  document.querySelector(".sard-turn")?.remove();
  if (!combat.started || game.user.isGM || !c?.isOwner) return;
  const banner = Object.assign(document.createElement("div"), { className: "sard sard-turn", dir: "rtl", textContent: `دور ${c.name}` });
  banner.addEventListener("animationend", () => banner.remove());
  document.body.append(banner);
  chime();
}

export function registerTracker() {
  CONFIG.ui.sardTracker = SardTracker;
  Hooks.once("ready", () => {
    const refresh = () => ui.sardTracker.refresh(), of = actor => game.combat?.combatants.some(c => c.actor?.uuid === actor?.uuid);
    ui.sardTracker.render({ force: true });
    for (const hook of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant", "canvasReady", "canvasTearDown", "renderCombatTracker"]) Hooks.on(hook, refresh);
    Hooks.on("updateActor", actor => { if (of(actor)) refresh(); });
    // Where a token stands says nothing here, and it changes with every step.
    Hooks.on("updateToken", (token, changes) => { if (token.combatant && ["name", "hidden", "disposition", "delta", "actorId", "actorLink"].some(k => k in changes)) refresh(); });
    for (const did of ["create", "update", "delete"]) Hooks.on(`${did}ActiveEffect`, e => { if (of(e.parent?.documentName === "Item" ? e.parent.parent : e.parent)) refresh(); });
    Hooks.on("updateCombat", (combat, changed) => { if (combat === game.combat && ("turn" in changed || "round" in changed)) announce(combat); });
  });
}
