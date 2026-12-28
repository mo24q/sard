/** The window where a spell is woven: a rune, a gesture, a twist and an amount of mana. The Gamemaster decides here who knows what, too. */
import * as R from "./rules.mjs";
import { PARTS, asItem, forgetPart, isPart, knownTo, library, saved, teach } from "./arcana.mjs";
import { clash, compose, hasDark, misfit, mostPower, needed, priceOf, readyAnswers, sameRecipe, suits, typesOf } from "./spells.mjs";
import { useAbility } from "./targeting.mjs";
import { request } from "./engine.mjs";
import { act } from "./sheets.mjs";
import * as V from "./view.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const NONE = { rune: "", gesture: "", inflections: [], power: 1, type: "", dark: false };
/** The most steps the row of mana ever shows. */
const LONGEST = 10;
const open = new Map();
const find = (list, name) => list.find(i => R.same(i.name, name));

class Spellbook extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["sard", "spellbook"], position: { width: 760, height: "auto" }, window: { icon: "fa-solid fa-wand-sparkles", resizable: false },
    actions: {
      pick: act(async function (el) {
        const { type, name } = el.dataset;
        if (this.granting) return this.#grant(type, name);
        if (type !== "inflection") Object.assign(this.recipe, { [type]: name }, type === "rune" ? { type: "", dark: false } : {});
        else await this.#twist(name);
        return this.render();
      }),
      power: act(function (el) { this.recipe.power = Number(el.dataset.power); return this.render(); }),
      kind: act(function (el) { this.recipe.type = el.dataset.kind; return this.render(); }),
      turn: act(function (el) { this.recipe.dark = el.dataset.dark === "1"; return this.render(); }),
      recall: act(function (el) { this.recipe = recipeOf(this.actor.items.get(el.dataset.id)); return this.render(); }),
      keep: act(async function () {
        const { recipe } = this;
        if (kept(this.actor).some(i => sameRecipe(recipeOf(i), recipe))) return void ui.notifications.info("هذه التعويذة محفوظة من قبل");
        const [item] = await this.actor.createEmbeddedDocuments("Item", [await saved(this.actor, recipe)]);
        ui.notifications.info(`حُفظت «${item.name}» مع القدرات. تستطيع أن تغير اسمها.`);
      }),
      master: act(function (el) { const item = this.#own(el.dataset); return item?.update({ "system.mastered": !item.system.mastered }); }),
      grant: act(function () { this.granting = !this.granting; return this.render(); }),
      all: act(async function (el) {
        const { type } = el.dataset, list = (await library())[type], lacking = list.filter(i => !find(this.actor.items.filter(o => o.type === type), i.name));
        if (lacking.length) return teach(this.actor, lacking);
        return this.actor.deleteEmbeddedDocuments("Item", this.actor.items.filter(i => i.type === type).map(i => i.id));
      }),
      // Not wrapped: aiming takes a while, and the window is closed meanwhile.
      cast(event) { return this.#cast(event); }
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/spellbook.hbs", scrollable: [".scroll"] } };

  constructor(actor, item, granting) {
    super({ id: `sard-spellbook-${actor.uuid.replaceAll(".", "-")}` });
    Object.assign(this, { actor, item, granting, recipe: { ...NONE, ...recipeOf(item) } });
  }

  saving = Promise.resolve();
  /** The blow this spell answers, if it was opened for one. */
  reply = null;
  get title() { return this.reply && !this.granting ? this.reply.friend ? `${nameOf(this.actor)} يحمي صاحبه` : `ردة: ${nameOf(this.actor)}` : this.granting ? `ماذا يعرف ${nameOf(this.actor)}؟` : `إلقاء: ${nameOf(this.actor)}`; }

  #own({ type, name }) { return find(this.actor.items.filter(i => i.type === type), name); }
  async #grant(type, name) {
    const own = find(this.actor.items.filter(i => i.type === type), name);
    return own ? forgetPart(this.actor, type, name) : teach(this.actor, [find((await library())[type], name)]);
  }

  /** Each click takes an inflection once more, up to its most, and the next one lets go of it. Whatever cannot stand beside it steps aside. */
  async #twist(name) {
    const { inflection } = await knownTo(this.actor), part = find(inflection, name), { inflections } = this.recipe, times = inflections.filter(n => R.same(n, name)).length;
    if (!part) return;
    const others = inflections.filter(n => !R.same(n, name) && !(find(inflection, n) && clash(find(inflection, n), part)));
    this.recipe.inflections = [...others, ...Array(times < part.system.stack ? times + 1 : 0).fill(part.name)];
  }

  /** Keep the recipe to what this character knows and what still fits together. */
  #settle(known) {
    const r = this.recipe, { friend = false } = this.reply ?? {};
    if (this.reply) {
      // Only what can answer this blow is offered, and it always comes as a reaction.
      const ready = readyAnswers(known, R.purse(this.actor.system), friend), fits = (rune, gesture) => ready.some(a => R.same(a.rune, rune) && R.same(a.gesture, gesture));
      this.ready = { rune: new Set(ready.filter(a => R.same(a.gesture, r.gesture)).map(a => R.key(a.rune))), gesture: new Set(ready.map(a => R.key(a.gesture))) };
      if (!fits(r.rune, r.gesture) && ready.length) {
        const next = ready.find(a => R.same(a.gesture, r.gesture)) ?? ready.find(a => R.same(a.rune, r.rune)) ?? ready[0];
        Object.assign(r, { rune: next.rune, gesture: next.gesture, type: "", dark: false });
        this.ready.rune = new Set(ready.filter(a => R.same(a.gesture, r.gesture)).map(a => R.key(a.rune)));
      }
    }
    for (const type of ["rune", "gesture"]) r[type] = (find(known[type], r[type]) ?? known[type][0])?.name ?? "";
    const parts = { rune: find(known.rune, r.rune), gesture: find(known.gesture, r.gesture) };
    if (!parts.rune || !parts.gesture) return null;
    r.dark &&= hasDark(parts.rune);
    const must = this.reply ? needed(known, parts, friend).filter(Boolean) : [];
    this.locked = new Set(must.map(i => R.key(i.name)));
    parts.inflections = [...must, ...r.inflections.map(n => find(known.inflection, n)).filter(i => i && !must.includes(i))];
    // One may lean on another, so whatever lost its reason goes until all that is left has one.
    for (let idle; (idle = parts.inflections.find(i => !must.includes(i) && misfit(i, parts, r)));) parts.inflections = parts.inflections.filter(i => i !== idle);
    parts.inflections = parts.inflections.filter((i, at, all) => all.slice(0, at).filter(o => o === i).length < i.system.stack);
    r.inflections = parts.inflections.map(i => i.name);
    const kinds = typesOf(parts.rune, r.dark);
    r.type = kinds.length > 1 ? kinds.find(k => R.same(k, r.type)) ?? kinds[0] : "";
    r.power = Math.clamp(r.power, 1, mostPower(parts, R.purse(this.actor.system)));
    return parts;
  }

  async _prepareContext(options) {
    const { actor, recipe } = this, free = !R.uses("mana"), mana = R.purse(actor.system), known = await knownTo(actor), all = this.granting ? await library() : known;
    this.item = actor.items.find(i => i.type === "ability" && i.system.weave.mode === "open") ?? null;
    const parts = this.#settle(known), own = Object.fromEntries(Object.keys(PARTS).map(t => [t, actor.items.filter(i => i.type === t)]));
    const list = type => this.granting ? [...own[type].filter(i => !find(all[type], i.name)), ...all[type].map(i => find(own[type], i.name) ?? i)].sort((a, b) => a.name.localeCompare(b.name, "ar")) : all[type];
    this.tips = {};
    const shelves = Object.entries(PARTS).map(([type, label]) => ({
      type, label, note: type === "inflection" && !this.granting ? "اجمع منها ما شئت" : "",
      list: list(type).map((item, i) => {
        const has = !!find(own[type], item.name), weaving = parts && !this.granting, twist = weaving && type === "inflection";
        const times = twist ? parts.inflections.filter(t => t === item).length : 0, reason = twist && !times ? this.#idle(item, parts) : this.#late(type, item), tile = V.part(item, reason), key = `${type}${i}`;
        this.tips[key] = tile.tip;
        // What it adds to this very spell, not what is written on it.
        const adds = twist && !reason ? this.#adds(item, parts, times) : 0;
        return { ...tile, ...twist && { cost: adds ? V.ltr(V.signed(adds)) : null, times: times > 1 ? times : 0, locked: this.locked.has(R.key(item.name)) }, key, star: this.granting && type === "rune" && has, unfit: !!reason, on: this.granting ? has : type === "inflection" ? recipe.inflections.some(n => R.same(n, item.name)) : R.same(recipe[type], item.name) };
      })
    }));
    const context = Object.assign(await super._prepareContext(options), {
      gm: game.user.isGM, granting: this.granting, shelves, mana, free, who: nameOf(actor), img: actor.img, accent: parts?.rune.system.color ?? "#e4c68d", ready: !!parts && !this.granting,
      saved: this.granting ? [] : kept(actor).map(i => ({ id: i.id, name: i.name, img: i.img, on: sameRecipe(recipeOf(i), recipe) }))
    });
    if (!context.ready) return context;
    const spell = compose(parts, recipe), answering = !!this.reply, item = asItem(actor, this.item?.id ?? "sardspell0000000", spell), blocked = R.blocker(actor.system, item.system, item.id) ?? (answering && !suits(item.system, this.reply.friend) ? "لا تصلح ردة على هذه الضربة" : null), price = priceOf(parts, recipe.power);
    const { most } = parts.gesture.system, reachable = mostPower(parts, mana), top = Math.max(recipe.power, Math.min(most || Math.max(5, reachable), LONGEST)), kinds = typesOf(parts.rune, recipe.dark);
    this.spell = item;
    return Object.assign(context, {
      preview: V.abilityTip(actor, item, blocked, false), blocked, price, answering, left: mana - price, castable: !!this.item, power: recipe.power,
      pips: Array.from({ length: top }, (_, i) => i + 1).map(n => ({ n, on: n <= recipe.power, now: n === recipe.power, far: n > reachable, cost: priceOf(parts, n) })),
      kinds: kinds.length > 1 ? kinds.map(k => ({ name: k, on: R.same(k, recipe.type) })) : null, faces: hasDark(parts.rune), dark: recipe.dark
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.window.title.textContent = this.title;
    V.bindTips(this.element, this.tips);
    // Reading or changing one of them, now that they have no shelf of their own on the sheet.
    if (game.user.isGM) for (const tile of this.element.querySelectorAll("[data-action=pick]")) tile.addEventListener("contextmenu", event => {
      event.preventDefault();
      this.#own(tile.dataset)?.sheet.render(true);
    });
  }

  /** Why this one would do nothing here. A penalty that saves nothing is only a penalty. */
  #idle(item, parts) {
    const more = { ...parts, inflections: [...parts.inflections.filter(i => !clash(i, item)), item] }, reason = misfit(item, more, this.recipe);
    if (reason) return reason;
    const saves = item.system.cost < 0 || item.system.share < 0;
    return saves && !this.#adds(item, parts, 0) ? "لا يوفر شيئًا من هذا الثمن" : "";
  }
  /** What the window cannot offer as an answer to this blow. */
  #late = (type, item) => this.reply && !this.granting && this.ready?.[type] && !this.ready[type].has(R.key(item.name)) ? "لا تصلح ردة على هذه الضربة" : "";
  /** Mana the next click on it adds or saves, or what it already does once it cannot be taken again. */
  #adds(item, parts, times) {
    const { power } = this.recipe, rest = parts.inflections.filter(i => i !== item && !clash(i, item)), at = n => priceOf({ ...parts, inflections: [...rest, ...Array(n).fill(item)] }, power);
    return times ? at(times) - at(0) : at(1) - at(0);
  }

  async #cast(event) {
    const { actor, item, spell, reply } = this, recipe = structuredClone(this.recipe);
    if (!item || !spell) return;
    await this.close();
    if (reply) {
      const { friend, ...where } = reply;
      if (!await request("react", { ...where, item: item.id, recipe })) await openReply(actor, item.id, reply);
      return;
    }
    // What was cast last is ready next time, on every screen of this player.
    if (!sameRecipe(recipeOf(item), recipe)) await item.update({ "system.weave": { mode: "open", ...recipe } }, { render: false });
    if (await useAbility(actor, item.id, event, { recipe, item: spell }) === false) await openCasting(actor, item);
  }

  _onClose(options) {
    super._onClose(options);
    open.delete(this.actor.uuid);
  }
}

const recipeOf = item => { const { rune, gesture, inflections, power, type, dark } = item?.system.weave ?? NONE; return { rune, gesture, inflections: [...inflections], power, type, dark }; };
const kept = actor => actor.items.filter(i => i.type === "ability" && i.system.weave.mode === "spell").sort((a, b) => a.sort - b.sort);

/** Open the window for someone, or bring it forward. */
export async function openCasting(actor, item = null, granting = false, reply = null) {
  let app = open.get(actor.uuid);
  if (app) Object.assign(app, { granting, reply }, item ? { item } : {});
  else open.set(actor.uuid, app = Object.assign(new Spellbook(actor, item ?? actor.items.find(i => i.system.weave?.mode === "open"), granting), { reply }));
  await app.render({ force: true });
  return app;
}

/** The same window, to answer a blow that has just landed on its caster or on a friend. */
export async function openReply(actor, id, { friend, helper = null, ...where }) {
  const item = actor?.items.get(id), reply = { ...where, helper, friend: friend ?? helper !== null };
  return item?.system.weave.mode === "drill" ? (await import("./drill.mjs")).openDrill(actor, item, false, reply) : openCasting(actor, item, false, reply);
}

export function registerSpellbook() {
  const again = foundry.utils.debounce(actor => open.get(actor.uuid)?.render(), 60);
  for (const did of ["create", "update", "delete"]) Hooks.on(`${did}Item`, item => {
    if (item.actor) again(item.actor);
    else if (isPart(item)) for (const app of open.values()) app.render();
  });
  Hooks.on("updateActor", again);
  // Combat turns decide whether there is still an action to spend.
  Hooks.on("updateCombat", () => { for (const app of open.values()) app.render(); });
}
