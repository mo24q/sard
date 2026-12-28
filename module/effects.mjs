/** The panel of effects: every condition ready to switch on or off, and numbers or dice made on the spot, for whoever is selected. */
import * as R from "./rules.mjs";
import { CONDITIONS, FOES, GROUPS, labelOf, quick } from "./presets.mjs";
import { request, stateData } from "./engine.mjs";
import { act } from "./sheets.mjs";
import * as V from "./view.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const LENGTHS = [[0, "حتى أزيله"], [1, "دور"], [2, "دوران"], [3, "٣ أدوار"], [5, "٥ أدوار"], [10, "١٠ أدوار"]];
const AMOUNTS = [-4, -3, -2, -1, 1, 2, 3, 4], DICE = [-2, -1, 1, 2];
/** Made here for the same thing, whatever its size. */
const quickOnes = (key, dice) => (dice ? DICE : AMOUNTS).map(value => quick({ key, value, dice }).name);
const mine = actor => actor.effects.filter(e => e.type === "state");
const wearing = (actor, name) => mine(actor).find(e => R.same(e.name, name));

class EffectsPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-effects", classes: ["sard", "effects-panel"], position: { width: 470, height: "auto" },
    window: { title: "التأثيرات", icon: "fa-solid fa-person-rays", resizable: false },
    actions: {
      toggle(event, el) {
        const picked = this.ready[el.dataset.index];
        return this.#next(() => this.#raise(picked));
      },
      drop: act(function (el) { return fromUuidSync(el.dataset.uuid)?.delete(); }),
      less: act(function (el) { const effect = fromUuidSync(el.dataset.uuid); return effect && V.climb(effect, -1); }),
      more: act(function (el) { const effect = fromUuidSync(el.dataset.uuid); return effect && V.climb(effect, 1); }),
      open: act(function (el) { fromUuidSync(el.dataset.uuid)?.sheet.render(true); }),
      quick: act(async function (el) {
        const { key, rounds } = this.choice, dice = el.dataset.dice === "1", made = quick({ key, rounds: Number(rounds), value: Number(el.dataset.value), dice, name: this.choice.name });
        const names = this.choice.name.trim() ? [made.name] : quickOnes(key, dice);
        // The new one stands instead of the last, so one and then two are two, not three.
        for (const e of this.actors.flatMap(mine)) if (!e.system.status && e.system.mods.length === 1 && names.some(n => R.same(n, e.name))) await e.delete();
        await this.#give(made);
        this.choice.name = "";
        return this.render();
      }),
      custom: act(async function () {
        const [actor] = this.actors;
        if (!actor) return;
        const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [stateData({ name: "تأثير جديد", system: { rounds: 0 } })]);
        effect.sheet.render(true);
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/effects.hbs", scrollable: [".conditions"] } };

  /** Someone the panel was opened for, whoever is selected. */
  only = null;
  last = [];
  saving = Promise.resolve();
  /** What was chosen for the next one stays chosen, but for its name. */
  choice = { key: "", rounds: "0", name: "" };

  /** Whoever is selected on the map, else whoever the panel last spoke of. */
  get actors() {
    if (this.only) return [this.only].filter(a => a.isOwner);
    const chosen = canvas.ready ? canvas.tokens.controlled.map(t => t.actor) : [];
    if (chosen.length) this.last = chosen;
    return [...new Set(this.last)].filter(a => a?.type === "character" && a.isOwner);
  }

  /** One click after the other: quick ones wait their turn instead of being lost. */
  #next(job) {
    return this.#line = this.#line.then(job).catch(error => {
      console.error("سرد |", error);
      ui.notifications.error(error.message);
    });
  }
  #line = Promise.resolve();

  /** Give a condition to whoever lacks it, or a level more of it to whoever has it. */
  async #raise({ name, img, system }) {
    const { actors } = this, { stack = 1 } = system, on = actors.filter(a => wearing(a, name));
    if (on.length < actors.length || !on.length) return this.#give({ name, img, system }, actors.filter(a => !on.includes(a)));
    // What has no levels is switched off by the same click.
    if (stack === 1) { for (const a of on) await wearing(a, name).delete(); return; }
    const low = on.filter(a => wearing(a, name).system.count < stack);
    if (!low.length) ui.notifications.info(`${name}: بلغ أعلى درجة. يمين الفأرة يحذفه`);
    for (const a of low) {
      const worn = wearing(a, name);
      // One of the same name with rules of its own takes the rules everyone knows.
      if (worn.system.stack < stack) await this.#give({ name, img, system }, [a]); else await V.climb(worn, 1);
    }
  }

  #give(effect, actors = this.actors) {
    if (!actors.length) throw new Error("اختر رمزًا أولًا");
    return request("apply", { actors: actors.map(a => a.uuid), effect });
  }

  async _prepareContext(options) {
    const { actors } = this, own = game.items.filter(i => i.type === "effect" && i.visible);
    this.ready = [...CONDITIONS.filter(c => !R.pointless(c.system)), ...own.map(i => ({ group: "own", name: i.name, img: i.img, system: i.system.toObject() }))];
    this.tips = {};
    const rows = this.ready.map((c, index) => {
      const worn = actors.map(a => wearing(a, c.name)).filter(Boolean), count = worn.length, level = Math.max(0, ...worn.map(e => e.system.count));
      this.tips[`c${index}`] = level ? V.effectTip(worn.find(e => e.system.count === level)) : V.effectTip(c);
      return { ...c, index, on: count === actors.length && count > 0, some: count > 0 && count < actors.length, level: c.system.stack > 1 && level ? level : null };
    });
    const skills = [...new Map([...R.SKILLS, ...actors.flatMap(a => Object.values(a.system.skills))].map(s => [R.key(s.name), s.name])).values()].filter(Boolean);
    return Object.assign(await super._prepareContext(options), {
      who: actors.map(a => ({ name: a.token?.name ?? nameOf(a), img: a.img })), many: actors.length > 1,
      now: actors.flatMap(a => mine(a).map(e => {
        this.tips[e.uuid] = V.effectTip(e, e.system.left);
        return { uuid: e.uuid, name: labelOf(e.name, e.system.count), img: e.img, of: actors.length > 1 ? a.token?.name ?? nameOf(a) : "", left: e.system.rounds ? e.system.left : null, levels: e.system.stack > 1, top: e.system.count >= e.system.stack };
      })),
      groups: Object.entries({ ...GROUPS, own: "تأثيراتك في العالم" }).map(([id, label]) => ({ label, list: rows.filter(r => r.group === id) })).filter(g => g.list.length),
      reach: [{ label: "عام", list: [["", "كل الرميات"], [R.ATTACK, "الهجوم"], [R.SAVE, "الدفاعات كلها"], [FOES, FOES]] }, { label: "الدفاعات", list: Object.values(R.SAVES).map(n => [n, n]) }, { label: "المهارات", list: skills.map(n => [n, n]) }]
        .map(g => ({ ...g, list: g.list.map(([id, label]) => ({ id, label, on: id === this.choice.key })) })),
      lengths: LENGTHS.map(([id, label]) => ({ id, label, on: String(id) === this.choice.rounds })),
      amounts: AMOUNTS.map(n => ({ n, text: V.signed(n), side: Math.sign(n) })), dice: DICE.map(n => ({ n, text: R.edgeWord(n), side: Math.sign(n) })), named: this.choice.name
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    V.bindTips(this.element, this.tips);
    // The right button takes away, whatever the level.
    for (const el of this.element.querySelectorAll(".condition, .worn")) el.addEventListener("contextmenu", event => {
      event.preventDefault();
      const { name } = this.ready[el.dataset.index] ?? {}, { tip } = el.dataset;
      this.#next(async () => {
        const worn = name ? this.actors.map(a => wearing(a, name)) : [fromUuidSync(tip)];
        for (const effect of worn.filter(Boolean)) await effect.delete();
      });
    });
    for (const field of this.element.querySelectorAll(".quick :is(select, input)")) field.addEventListener("input", () => { this.choice[field.name] = field.value; });
  }

  _onClose(options) {
    super._onClose(options);
    this.only = null;
  }

  refresh = foundry.utils.debounce(() => { if (this.rendered) this.render(); }, 50);
}

let panel = null;

/** Open it for whoever is selected, or for one character only. */
export function openEffects(actor = null, position = {}) {
  panel ??= new EffectsPanel();
  panel.only = actor;
  return panel.render({ force: true, position });
}

/** Foundry's grid of icons on the token gives way to the panel, which stays open while others are selected. */
function onTokenHud(app, element) {
  const button = element.querySelector('[data-action="togglePalette"][data-palette="effects"]'), { actor } = app.document;
  if (!button || actor?.type !== "character" || !app.document.isOwner) return;
  const ours = button.cloneNode(true);
  delete ours.dataset.action;
  ours.dataset.tooltip = "التأثيرات";
  ours.classList.toggle("active", mine(actor).length > 0);
  ours.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    const { right, top } = ours.getBoundingClientRect();
    openEffects(null, { left: Math.max(10, Math.min(innerWidth - 490, right + 30)), top: Math.max(60, Math.min(innerHeight - 640, top - 160)) });
    app.close();
  });
  button.replaceWith(ours);
  element.querySelector(".palette.status-effects")?.remove();
}

export function registerEffects() {
  Hooks.on("renderTokenHUD", onTokenHud);
  const refresh = () => panel?.refresh();
  // The level is written on the icon of a token, which Foundry draws anew only for effects that come and go.
  Hooks.on("updateActiveEffect", (effect, changes) => {
    if (changes.system?.count !== undefined && canvas.ready) for (const token of effect.actor?.getActiveTokens?.() ?? effect.parent?.getActiveTokens?.() ?? []) token.renderFlags.set({ redrawEffects: true });
  });
  for (const hook of ["controlToken", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "createItem", "updateItem", "deleteItem"]) Hooks.on(hook, refresh);
}
