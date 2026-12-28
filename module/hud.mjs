/** The play bar: always at the bottom left of the screen, clear of the chat box on the right. */
import { rollBonus } from "./roll.mjs";
import { act, askRest, receive } from "./sheets.mjs";
import { openEffects } from "./effects.mjs";
import { bindPortrait } from "./images.mjs";
import { pending, useAbility } from "./targeting.mjs";
import { vitals, bindVitals } from "./vitals.mjs";
import { ACTIONS } from "./data.mjs";
import { isExtra } from "./rules.mjs";
import { deathOf } from "./trauma.mjs";
import { request } from "./engine.mjs";
import { isMasked, maskName } from "./veil.mjs";
import * as V from "./view.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const path = name => `systems/sard/templates/${name}.hbs`;
const ORDER = ["action", "bonus", "reaction", "free"];

export class SardHud extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-hud", tag: "aside", classes: ["sard"],
    window: { frame: false, positioned: false },
    actions: {
      use(event, el) { return useAbility(this.actor, el.dataset.id, event); },
      sheet: act(function () { this.actor?.sheet.render(true); }),
      drafts: act(function () {
        const { sheet } = this.actor;
        sheet.tab = "drafts";
        return sheet.render({ force: true });
      }),
      openState: act(function (el) {
        if (el.dataset.id.startsWith("hurt-")) { this.actor.sheet.tab = "states"; return this.actor.sheet.render({ force: true }); }
        [...this.actor.allApplicableEffects()].find(e => e.id === el.dataset.id)?.sheet.render(true);
      }),
      release: act(function (el) { return request("release", { actor: this.actor.uuid, hold: el.dataset.hold }); }),
      stat(event, el) { return rollBonus(this.actor, "", el.dataset.stat, event); },
      skill(event, el) {
        const s = V.skillOf(this.actor, el.dataset);
        return rollBonus(this.actor, s.name, s.stat, event);
      },
      tick: act(function (el) { return V.toggleMark(this.actor, el); }),
      skills: act(function () { this.skillsOpen = !this.skillsOpen; return this.render(); }),
      economy: act(function (el) {
        const at = `system.turn.${el.dataset.kind}`;
        return this.actor.update({ [at]: !foundry.utils.getProperty(this.actor, at) });
      }),
      rest: act(function () { return askRest(this.actor); }),
      death: act(function () { return request("death", { actor: this.actor.uuid }); }),
      deathMark: act(function (el) {
        const { kind, n } = el.dataset, at = `system.death.${kind}`, now = this.actor.system.death[kind];
        return this.actor.update({ [at]: now === Number(n) ? now - 1 : Number(n) });
      }),
      effects: act(function () { return openEffects(canvas.ready && canvas.tokens.controlled.length ? null : this.actor); }),
      initiative: act(function () { return game.combat.rollInitiative(this.#combatants().filter(c => c.initiative === null).map(c => c.id)); }),
      endTurn: act(function () { return game.combat.nextTurn(); }),
      macros: act(async function () {
        await game.settings.set("sard", "macros", !game.settings.get("sard", "macros"));
        showMacros();
        return this.render();
      })
    }
  };

  static PARTS = { bar: { template: path("hud"), templates: [path("parts/vitals"), path("parts/guards"), path("parts/death"), path("parts/tick")], scrollable: [".bar-slots"] } };

  saving = Promise.resolve();
  skillsOpen = false;
  #last = null;
  #stale = false;

  /** Whoever is selected, else whose turn it is, else whoever was shown last. */
  get actor() {
    const mine = a => a?.type === "character" && a.isOwner ? a : null;
    const selected = canvas.ready ? mine(canvas.tokens.controlled.at(-1)?.actor) : null;
    const last = this.#last ? mine(fromUuidSync(this.#last)) : null;
    const turn = game.combat?.started ? mine(game.combat.combatant?.actor) : null;
    const own = mine(game.user.character) ?? (game.user.isGM || !canvas.ready ? null : mine(canvas.tokens.placeables.find(t => mine(t.actor))?.actor));
    const actor = selected ?? (game.user.isGM ? turn ?? last : last ?? own) ?? own;
    this.#last = actor?.uuid ?? null;
    return actor;
  }

  #combatants() {
    const { uuid } = this.actor ?? {};
    return game.combat?.combatants.filter(c => uuid && c.actor?.uuid === uuid) ?? [];
  }

  /** The abilities shown, in the order the number keys follow. */
  slots() {
    const { actor } = this;
    if (!actor) return [];
    const usable = V.abilities(actor).filter(a => !a.passive);
    return ORDER.flatMap(kind => usable.filter(a => a.action === kind));
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const { actor } = this, macros = game.settings.get("sard", "macros");
    if (!actor) return Object.assign(context, { macros });
    const { system } = actor;
    const slots = this.slots().map((a, i) => ({ ...a, hotkey: i < 9 ? i + 1 : null })),
      // What a worn ability always does is on the sheet; the bar shows what changes.
      effects = V.brief(actor), held = V.held(actor);
    const mine = this.#combatants(), combat = game.combat;
    this.tips = Object.fromEntries([...slots, ...effects, ...held].map(x => [x.id, x.tip]));
    return Object.assign(context, {
      macros, name: actor.token?.name ?? nameOf(actor), img: actor.img, down: system.resources.health.value === 0,
      guards: V.guards(actor), vitals: vitals(actor), death: deathOf(system), statBlocks: V.statBlocks(actor, this.skillsOpen), effects, held, extra: isExtra(system), skillsOpen: this.skillsOpen && !isExtra(system),
      groups: ORDER.map(id => ({ id, list: slots.filter(a => a.action === id) })).filter(g => g.list.length)
        // Two rows, read left to right like the number keys. Nothing is drawn where there is no ability.
        .map(g => ({ ...g, columns: Math.ceil(g.list.length / 2) })),
      economy: Object.entries(system.turn).map(([id, spent]) => ({ id, spent, label: ACTIONS[id] })),
      combat: !mine.length ? "" : mine.some(c => c.initiative === null) ? "roll" : !combat.started ? "" : mine.includes(combat.combatant) ? "mine" : "other",
      turnName: combat?.combatant?.visible ? isMasked(combat.combatant.token) ? maskName(combat.combatant.token) : combat.combatant.name : "خصم مجهول"
    });
  }

  _insertElement(element) {
    const old = document.getElementById(element.id);
    if (old) return old.replaceWith(element);
    (document.getElementById("interface") ?? document.body).append(element);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { actor } = this;
    // The player list and the macro bar make room for whatever height the bar has now.
    document.body.style.setProperty("--sard-bar", actor ? "150px" : "52px");
    if (!actor) return;
    bindVitals(this.element, actor);
    bindPortrait(this.element.querySelector(".bar-face .arch"), actor);
    V.bindTips(this.element, this.tips);
    this.element.querySelector(".bar-slots")?.addEventListener("wheel", event => {
      if (event.deltaY) event.currentTarget.scrollLeft += event.deltaY;
    }, { passive: true });
    for (const slot of this.element.querySelectorAll(".slot[data-id]")) {
      const item = actor.items.get(slot.dataset.id);
      slot.addEventListener("contextmenu", event => { event.preventDefault(); item.sheet.render(true); });
      slot.classList.toggle("busy", pending.has(item.uuid));
      slot.draggable = true;
      slot.addEventListener("dragstart", event => event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData())));
    }
    const bar = this.element.querySelector(".bar");
    bar.addEventListener("dragover", event => event.preventDefault());
    bar.addEventListener("drop", event => this.#drop(event));
    bar.addEventListener("focusout", () => { if (this.#stale) this.refresh(); });
  }

  /** Drop one slot on another to reorder, or drag something in from a compendium. */
  async #drop(event) {
    event.preventDefault();
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const item = data.type === "Item" ? await fromUuid(data.uuid) : null, { actor } = this;
    if (!item || !actor) return;
    if (item.parent !== actor) return void await receive(actor, item);
    const target = actor.items.get(event.target.closest(".slot[data-id]")?.dataset.id);
    if (!target || target === item) return;
    const siblings = actor.items.filter(i => i !== item && i.type === "ability");
    const moves = foundry.utils.performIntegerSort(item, { target, siblings });
    await actor.updateEmbeddedDocuments("Item", moves.map(m => ({ _id: m.target.id, ...m.update })));
  }

  /** Redraw soon, but never under someone who is typing in a bar. */
  refresh = foundry.utils.debounce(() => {
    this.#stale = this.element?.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
    if (!this.#stale) this.render({ force: true });
  }, 40);
}

const showMacros = () => document.body.classList.toggle("sard-macros", game.settings.get("sard", "macros"));

export function registerHud() {
  CONFIG.ui.sardHud = SardHud;
  game.settings.register("sard", "macros", { scope: "client", config: false, type: Boolean, default: false });
  for (let n = 1; n <= 9; n++) game.keybindings.register("sard", `slot${n}`, {
    name: `شريط اللعب: الخانة ${n}`, editable: [{ key: `Digit${n}` }], precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    // Held with a number, Shift opens the roll window just as it does with a click.
    reservedModifiers: ["Shift", "Control"],
    onDown: ({ event }) => {
      const slot = game.settings.get("sard", "macros") ? null : ui.sardHud.slots()[n - 1];
      if (slot) useAbility(ui.sardHud.actor, slot.id, event);
      return !!slot;
    }
  });

  Hooks.once("ready", () => {
    document.body.classList.add("sard-play");
    showMacros();
    ui.sardHud.render({ force: true });
    const refresh = () => ui.sardHud.refresh();
    const shown = actor => { if (actor && actor.uuid === ui.sardHud.actor?.uuid) refresh(); };
    for (const hook of ["controlToken", "canvasReady", "canvasTearDown", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant", "deleteToken", "deleteActor"]) Hooks.on(hook, refresh);
    Hooks.on("updateUser", (user, changes) => { if (user.isSelf && "character" in changes) refresh(); });
    Hooks.on("updateActor", shown);
    for (const doc of ["Item", "ActiveEffect"]) for (const did of ["create", "update", "delete"]) Hooks.on(did + doc, d => shown(d.parent?.documentName === "Item" ? d.parent.parent : d.parent));
    // What someone keeps going may lie on the map, or on somebody else.
    const kept = hold => { if (hold?.id && hold.by === ui.sardHud.actor?.uuid) refresh(); };
    for (const did of ["create", "delete"]) Hooks.on(`${did}ActiveEffect`, e => kept(e.system?.hold));
    for (const doc of ["Region", "Wall", "Token"]) for (const did of ["create", "update", "delete"]) Hooks.on(did + doc, d => kept(d.flags?.sard?.life?.hold));
  });
  const mark = (item, name, on) => ui.sardHud?.element?.querySelector(`.slot[data-id="${item.id}"]`)?.classList.toggle(name, on);
  Hooks.on("sard.aim", item => mark(item, "aiming", true));
  Hooks.on("sard.aimed", item => mark(item, "aiming", false));
  Hooks.on("sard.pending", item => mark(item, "busy", pending.has(item.uuid)));
}
