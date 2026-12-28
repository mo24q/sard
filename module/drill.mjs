/** The window where a technique is put together: an art, the weapon in hand, a technique, knacks and an amount of mana. The Gamemaster decides here who knows what, too. */
import * as R from "./rules.mjs";
import { asItem } from "./arcana.mjs";
import { ARMS, armTrouble, armory, armsOf, drillOf, isArm, savedForm, train } from "./dojo.mjs";
import { clash, costOf, dues, forge, infusers, infuses, isFar, misfit, mostPower, needed, readyArms, rolledWith, sameArms, unsuited, weaponIn, weaponsFor } from "./arms.mjs";
import { typesOf } from "./spells.mjs";
import { useAbility } from "./targeting.mjs";
import { request } from "./engine.mjs";
import { act } from "./sheets.mjs";
import * as V from "./view.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const FIELDS = ["art", "technique", "arm", "grip", "rune", "power", "type"];
const LONGEST = 10;
const open = new Map();
const find = (list, name) => list.find(i => R.same(i.name, name));
const recipeOf = item => { const w = item?.system.weave; return { art: "", technique: "", arm: "", grip: "", rune: "", power: 1, type: "", ...w && Object.fromEntries(FIELDS.map(k => [k, w[k]])), inflections: [...w?.inflections ?? []] }; };
const kept = actor => actor.items.filter(i => i.type === "ability" && i.system.weave.mode === "form").sort((a, b) => a.sort - b.sort);

class DrillBook extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["sard", "spellbook", "drillbook"], position: { width: 860, height: "auto" }, window: { icon: "fa-solid fa-khanda", resizable: false },
    actions: {
      pick: act(async function (el) {
        const { type, name } = el.dataset;
        if (this.granting) return this.#grant(type, name);
        if (type === "knack") this.#twist(name);
        else Object.assign(this.recipe, { [type]: name }, type === "art" ? { arm: "", grip: "" } : {});
        return this.render();
      }),
      arm: act(function (el) { Object.assign(this.recipe, { arm: el.dataset.arm, grip: el.dataset.grip }); return this.render(); }),
      rune: act(function (el) { Object.assign(this.recipe, { rune: el.dataset.rune, type: "" }); return this.render(); }),
      power: act(function (el) { this.recipe.power = Number(el.dataset.power); return this.render(); }),
      kind: act(function (el) { this.recipe.type = el.dataset.kind; return this.render(); }),
      recall: act(function (el) { this.recipe = recipeOf(this.actor.items.get(el.dataset.id)); return this.render(); }),
      keep: act(async function () {
        const { recipe } = this;
        if (kept(this.actor).some(i => sameArms(recipeOf(i), recipe))) return void ui.notifications.info("هذه التقنية محفوظة من قبل");
        const [item] = await this.actor.createEmbeddedDocuments("Item", [savedForm(this.actor, recipe)]);
        ui.notifications.info(`حُفظت «${item.name}» مع القدرات. تستطيع أن تغير اسمها.`);
      }),
      master: act(function (el) { const item = this.#own(el.dataset); return item?.update({ "system.mastered": !item.system.mastered }); }),
      grant: act(function () { this.granting = !this.granting; return this.render(); }),
      all: act(async function (el) {
        const { type } = el.dataset, lacking = (await armory())[type].filter(i => !find(this.actor.items.filter(o => o.type === type), i.name));
        if (lacking.length) return train(this.actor, lacking);
        return this.actor.deleteEmbeddedDocuments("Item", this.actor.items.filter(i => i.type === type).map(i => i.id));
      }),
      // Not wrapped: aiming takes a while, and the window is closed meanwhile.
      cast(event) { return this.#cast(event); }
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/drill.hbs", scrollable: [".scroll"] } };

  constructor(actor, item, granting) {
    super({ id: `sard-drill-${actor.uuid.replaceAll(".", "-")}` });
    Object.assign(this, { actor, item, granting, recipe: recipeOf(item) });
  }

  saving = Promise.resolve();
  /** The blow this technique answers, if it was opened for one. */
  reply = null;
  get title() { const who = nameOf(this.actor); return this.granting ? `ماذا تعلّم ${who}؟` : this.reply ? this.reply.friend ? `${who} يحمي صاحبه` : `ردة: ${who}` : `فنون: ${who}`; }

  #own({ type, name }) { return find(this.actor.items.filter(i => i.type === type), name); }
  async #grant(type, name) {
    const own = find(this.actor.items.filter(i => i.type === type), name);
    return own ? own.delete() : train(this.actor, [find((await armory())[type], name)]);
  }

  /** Each click takes a knack once more, up to its most, and the next one lets go of it. Whatever cannot stand beside it steps aside. */
  #twist(name) {
    const { knack } = armsOf(this.actor), part = find(knack, name), { inflections } = this.recipe, times = inflections.filter(n => R.same(n, name)).length;
    if (!part) return;
    const others = inflections.filter(n => !R.same(n, name) && !(find(knack, n) && clash(find(knack, n), part)));
    this.recipe.inflections = [...others, ...Array(times < part.system.stack ? times + 1 : 0).fill(part.name)];
  }

  /** Keep the recipe to what this character knows and carries, and to what still fits together. */
  #settle(known) {
    const r = this.recipe, { friend = false } = this.reply ?? {};
    this.ready = null;
    if (this.reply) {
      // Only what can answer this blow is offered, and it always comes as a reaction.
      const ready = this.ready = readyArms(known, R.purse(this.actor.system), friend), now = ready.find(a => R.same(a.art, r.art) && R.same(a.technique, r.technique)) ?? ready.find(a => R.same(a.art, r.art)) ?? ready[0];
      if (now && !(R.same(now.art, r.art) && R.same(now.technique, r.technique))) Object.assign(r, { art: now.art, technique: now.technique, arm: now.arm, grip: now.grip });
    }
    const art = find(known.art, r.art) ?? known.art[0];
    if (!art) return null;
    const weapon = weaponIn(art, known.weapons, r), fits = known.technique.filter(t => !unsuited(t, art, weapon)), technique = find(fits, r.technique) ?? fits.find(t => t.system.form === "strike") ?? fits[0];
    if (!technique) return null;
    Object.assign(r, { art: art.name, technique: technique.name, arm: weapon.name, grip: weapon.grip });
    const runes = infusers(known.rune), parts = { art, weapon, technique, rune: find(runes, r.rune) ?? runes[0] ?? null };
    const must = this.reply ? needed(known, parts, friend).filter(Boolean) : [];
    this.locked = new Set(must.map(i => R.key(i.name)));
    parts.knacks = [...must, ...r.inflections.map(n => find(known.knack, n)).filter(k => k && !must.includes(k))];
    // One may lean on another, so whatever lost its reason goes until all that is left has one.
    for (let idle; (idle = parts.knacks.find(k => !must.includes(k) && misfit(k, parts)));) parts.knacks = parts.knacks.filter(k => k !== idle);
    parts.knacks = parts.knacks.filter((k, at, all) => all.slice(0, at).filter(o => o === k).length < k.system.stack);
    r.inflections = parts.knacks.map(k => k.name);
    const infused = infuses(parts.knacks), kinds = infused ? typesOf(parts.rune) : [];
    r.rune = infused ? parts.rune.name : "";
    r.type = kinds.length > 1 ? kinds.find(k => R.same(k, r.type)) ?? kinds[0] : "";
    r.power = Math.clamp(r.power, 1, mostPower(parts, R.purse(this.actor.system)));
    return parts;
  }

  async _prepareContext(options) {
    const { actor, recipe } = this, free = !R.uses("mana"), mana = R.purse(actor.system), known = armsOf(actor), all = this.granting ? await armory() : known;
    this.item = drillOf(actor);
    const parts = this.#settle(known), own = type => actor.items.filter(i => i.type === type), weaving = parts && !this.granting;
    const list = type => this.granting ? [...own(type).filter(i => !find(all[type], i.name)), ...all[type].map(i => find(own(type), i.name) ?? i)] : all[type];
    this.tips = {};
    const shelves = Object.entries(ARMS).map(([type, label]) => ({
      type, label, look: type === "knack" ? "knack inflection" : type, note: type === "knack" && !this.granting ? "اجمع منها ما شئت" : "", arms: type === "art" && weaving ? this.#arms(parts, known) : null,
      list: list(type).map((item, i) => {
        const twist = weaving && type === "knack", times = twist ? parts.knacks.filter(k => k === item).length : 0;
        const reason = !weaving ? "" : twist && !times ? this.#idle(item, parts) : this.#late(type, item, parts), tile = V.part(item, reason), key = `${type}${i}`;
        this.tips[key] = tile.tip;
        const adds = twist && !reason ? this.#adds(item, parts, times) : 0;
        return { ...tile, ...twist && { cost: adds ? V.ltr(V.signed(adds)) : null, times: times > 1 ? times : 0, locked: this.locked.has(R.key(item.name)) }, key, star: this.granting && type === "art" && !!find(own(type), item.name), unfit: !!reason, on: this.granting ? !!find(own(type), item.name) : type === "knack" ? recipe.inflections.some(n => R.same(n, item.name)) : R.same(recipe[type], item.name) };
      })
    }));
    const context = Object.assign(await super._prepareContext(options), {
      gm: game.user.isGM, granting: this.granting, shelves, mana, free, who: nameOf(actor), accent: parts?.art.system.color ?? "#e4c68d", ready: !!weaving,
      saved: this.granting ? [] : kept(actor).map(i => ({ id: i.id, name: i.name, img: i.img, on: sameArms(recipeOf(i), recipe) }))
    });
    if (!weaving) return context;
    const form = forge(parts, recipe), item = asItem(actor, this.item?.id ?? "sarddrill0000000", form), answering = !!this.reply, due = dues(parts, recipe.power), { health } = actor.system.resources;
    const late = answering && !(form.system.action === "reaction" && (this.reply.friend ? form.system.trigger === "ally" : ["hurt", "ally"].includes(form.system.trigger)));
    const blocked = R.blocker(actor.system, item.system, item.id) ?? armTrouble(actor, form.system.weave) ?? (due.health && health.value <= due.health ? "دمه لا يكفي هذا الثمن" : null) ?? (late ? "لا تصلح ردة على هذه الضربة" : null);
    const { most } = parts.technique.system, reachable = mostPower(parts, mana), top = Math.max(recipe.power, Math.min(most || Math.max(5, reachable), LONGEST)), infused = infuses(parts.knacks), kinds = infused ? typesOf(parts.rune) : [];
    this.made = item;
    return Object.assign(context, {
      preview: V.abilityTip(actor, item, blocked, false), blocked, due, answering, left: mana - due.mana, castable: !!this.item,
      pips: Array.from({ length: top }, (_, i) => i + 1).map(n => ({ n, on: n <= recipe.power, now: n === recipe.power, far: n > reachable, cost: costOf(parts, n) })),
      runes: infused ? infusers(known.rune).map(r => ({ name: r.name, img: r.img, on: r === parts.rune })) : null, kinds: kinds.length > 1 ? kinds.map(k => ({ name: k, on: R.same(k, recipe.type) })) : null
    });
  }

  /** What is in hand, and what else this art could fight with. */
  #arms({ art, weapon }, known) {
    const all = weaponsFor(art, known.weapons), told = w => ({ arm: w.name, grip: w.grip, img: w.img, name: w.grip ? `${w.name}: ${w.grip}` : w.name, dice: w.dice.replace(/[[\]]/g, ""), type: w.type, far: isFar(w) });
    return all.length ? all.map(w => ({ ...told(w), on: w === weapon })) : [{ ...told(weapon), name: "بلا سلاح مسجل، بنرد الفن", none: true, on: true, tip: `أضف سلاحًا في القدرات فيه إحدى هذه الكلمات اسمًا أو وسمًا: ${art.system.weapons}. أو سلاحًا يُرمى بـ ${rolledWith(art)}.` }];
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
    const more = { ...parts, knacks: [...parts.knacks.filter(i => !clash(i, item)), item] }, reason = misfit(item, more);
    if (reason) return reason;
    if ((item.system.cost < 0 || item.system.share < 0) && !this.#adds(item, parts, 0)) return "لا يوفر شيئًا من هذا الثمن";
    return item.system.changes.some(c => c.kind === "blood") && !dues(more, this.recipe.power).health ? "الثمن أقل من أن يُقسم" : "";
  }
  /** What the weapon in hand, or the blow being answered, leaves no room for. */
  #late(type, item, parts) {
    if (type === "technique") { const reason = unsuited(item, parts.art, parts.weapon); if (reason) return reason; }
    if (!this.ready || type === "knack") return "";
    return this.ready.some(a => R.same(a[type], item.name) && (type === "art" || R.same(a.art, parts.art.name))) ? "" : "لا تصلح ردة على هذه الضربة";
  }
  /** Mana the next click on it adds or saves, or what it already does once it is taken. */
  #adds(item, parts, times) {
    const rest = parts.knacks.filter(i => i !== item && !clash(i, item)), at = n => dues({ ...parts, knacks: [...rest, ...Array(n).fill(item)] }, this.recipe.power).mana;
    return times ? at(times) - at(0) : at(1) - at(0);
  }

  async #cast(event) {
    const { actor, item, made, reply } = this, recipe = structuredClone(this.recipe);
    if (!item || !made) return;
    await this.close();
    if (reply) {
      const { friend, ...where } = reply;
      if (!await request("react", { ...where, item: item.id, recipe })) await openDrill(actor, item, false, reply);
      return;
    }
    // What was done last is ready next time, on every screen of this player.
    if (!sameArms(recipeOf(item), recipe)) await item.update({ "system.weave": { mode: "drill", ...recipe } }, { render: false });
    if (await useAbility(actor, item.id, event, { recipe, item: made }) === false) await openDrill(actor, item);
  }

  _onClose(options) {
    super._onClose(options);
    open.delete(this.actor.uuid);
  }
}

/** Open the window for someone, or bring it forward. */
export async function openDrill(actor, item = null, granting = false, reply = null) {
  let app = open.get(actor.uuid);
  if (app) Object.assign(app, { granting, reply }, item ? { item } : {});
  else open.set(actor.uuid, app = Object.assign(new DrillBook(actor, item ?? drillOf(actor), granting), { reply }));
  await app.render({ force: true });
  return app;
}

export function registerDrill() {
  const again = foundry.utils.debounce(actor => open.get(actor.uuid)?.render(), 60);
  for (const did of ["create", "update", "delete"]) Hooks.on(`${did}Item`, item => {
    if (item.actor) again(item.actor);
    else if (isArm(item)) for (const app of open.values()) app.render();
  });
  Hooks.on("updateActor", again);
  Hooks.on("updateCombat", () => { for (const app of open.values()) app.render(); });
}
