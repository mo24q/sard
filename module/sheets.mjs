import * as R from "./rules.mjs";
import * as D from "./data.mjs";
import { deathOf } from "./trauma.mjs";
import { request, stateData } from "./engine.mjs";
import { characters, fault, sure } from "./common.mjs";
import { tokenOf } from "./documents.mjs";
import { openEffects } from "./effects.mjs";
import { PRESETS, EFFECTS, CONDITIONS } from "./presets.mjs";
import { rehearse } from "./stage.mjs";
import { bindDrafts, draftActions, prepareDrafts } from "./drafts.mjs";
import { bindImageDrop, bindPortrait, openGallery } from "./images.mjs";
import { rollBonus } from "./roll.mjs";
import { useAbility } from "./targeting.mjs";
import { castAbility, isPart, teach } from "./arcana.mjs";
import { openCasting } from "./spellbook.mjs";
import { drillAbility, isArm, train } from "./dojo.mjs";
import { openDrill } from "./drill.mjs";
import * as V from "./view.mjs";
import { bindVitals, vitals, barsOf } from "./vitals.mjs";
import { baseName, nameOf } from "./cards.mjs";

const { HandlebarsApplicationMixin, DocumentSheetV2, DialogV2 } = foundry.applications.api;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const { getProperty, setProperty, randomID } = foundry.utils;
const path = name => `systems/sard/templates/${name}.hbs`;

/**
 * Write one field. Foundry replaces arrays as a whole, so a path such as
 * "system.steps.2.amount" becomes an update of the full "system.steps" array.
 */
function updateField(doc, name, value) {
  const parts = name.split(".");
  const at = parts.findIndex((_, i) => i && Array.isArray(getProperty(doc._source, parts.slice(0, i).join("."))));
  if (at < 0) return doc.update({ [name]: value });
  const root = parts.slice(0, at).join(".");
  const list = foundry.utils.deepClone(getProperty(doc._source, root));
  setProperty({ list }, ["list", ...parts.slice(at)].join("."), value);
  return doc.update({ [root]: list });
}

/** Read a control. Number boxes accept Arabic digits, and +5 / -3 where marked. */
function readControl(control, current) {
  if (control.type === "checkbox") return control.checked;
  if (!control.classList.contains("num")) return control.value;
  const text = R.digits(control.value).replace(/\s/g, "").replace("−", "-");
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return text === "" ? 0 : current;
  const n = Number(text);
  const next = "relative" in control.dataset && /^[+-]/.test(text) ? current + n : n;
  return control.dataset.min === undefined ? next : Math.max(Number(control.dataset.min), next);
}

/** Behaviour shared by every Sard window: each field saves itself when changed. */
export const SardSheet = Base => class extends HandlebarsApplicationMixin(Base) {
  static DEFAULT_OPTIONS = {
    classes: ["sard"],
    window: { resizable: true },
    form: { submitOnChange: false, closeOnSubmit: false },
    actions: {
      image: act(async function () {
        const Picker = foundry.applications.apps.FilePicker.implementation;
        new Picker({ type: "image", current: this.document.img, callback: img => this.document.update({ img }) }).render(true);
      }),
      pickImage: act(async function (el) {
        const Picker = foundry.applications.apps.FilePicker.implementation, at = el.dataset.path;
        const [doc, name] = this.#locate(at);
        new Picker({ type: "imagevideo", current: getProperty(doc._source, name), callback: src => updateField(doc, name, src) }).render(true);
      }),
      pickFile: act(function (el) {
        const { path: at, index, field } = el.dataset, row = foundry.utils.getProperty(this.document, at)[index];
        return new foundry.applications.apps.FilePicker.implementation({
          type: field === "sound" ? "audio" : "imagevideo", current: row[field],
          callback: src => { const list = this.document.system.toObject().shows; list[index][field] = src; this.document.update({ "system.shows": list }); }
        }).render({ force: true });
      }),
      effectPreset: act(function (el) { return this.#preset(el.dataset.path, EFFECTS[el.dataset.index]); }),
      addRow: act(function (el) {
        const { path: at, row } = el.dataset;
        return this.#array(at, list => list.push(row ? JSON.parse(row) : {}));
      }),
      dropRow: act(function (el) {
        return this.#array(el.dataset.path, list => list.splice(Number(el.dataset.index), 1));
      }),
      copyRow: act(function (el) {
        const i = Number(el.dataset.index);
        return this.#array(el.dataset.path, list => list.splice(i, 0, foundry.utils.deepClone(list[i])));
      }),
      moveRow: act(function (el) {
        const i = Number(el.dataset.index), to = i + Number(el.dataset.by);
        return this.#array(el.dataset.path, list => {
          if (to >= 0 && to < list.length) list.splice(to, 0, ...list.splice(i, 1));
        });
      })
    }
  };

  /** The last save, awaited before any button acts so nothing typed is lost. */
  saving = Promise.resolve();

  /** A path may lead into an effect the document carries: "effects.<id>.system.mods". */
  #locate(name) {
    const [, id, rest] = /^effects\.(\w+)\.(.+)$/.exec(name) ?? [];
    return id ? [this.document.effects.get(id), rest] : [this.document, name];
  }

  /** Edit one array, even one nested in another array. */
  #array(name, edit) {
    const [doc, at] = this.#locate(name);
    const root = at.split(".").slice(0, 2).join(".");
    const copy = { root: foundry.utils.deepClone(getProperty(doc._source, root)) };
    edit(getProperty(copy, ["root", ...at.split(".").slice(2)].join(".")));
    return doc.update({ [root]: copy.root });
  }

  /** Fill an effect from a template, wherever it lives: a document of its own, or inside a step. */
  #preset(name, { name: title, img, system }) {
    const [doc, at] = this.#locate(name), whole = foundry.utils.deepClone(system);
    if (at === "system") return doc.update({ system: whole, ...(doc.type === "ability" || /جديد|^$/.test(doc.name) ? { name: title, img } : {}) });
    const before = getProperty(doc._source, at);
    return updateField(doc, at, foundry.utils.mergeObject(before, { ...whole, name: before.name || title, img: before.img || img }, { inplace: false }));
  }

  /** Folded sections stay as the user left them when the window is drawn again. */
  #folds = new Map();
  async _onRender(context, options) {
    await super._onRender(context, options);
    for (const fold of this.element.querySelectorAll("details[data-fold]")) {
      const at = fold.dataset.fold;
      if (this.#folds.has(at)) fold.open = this.#folds.get(at);
      fold.querySelector("summary").addEventListener("click", () => this.#folds.set(at, !fold.open));
    }
  }

  _onChangeForm(config, event) {
    const control = event.target;
    if (!control.name || !this.isEditable) return;
    const [doc, name] = this.#locate(control.name);
    const current = getProperty(doc._source, name);
    const value = readControl(control, current);
    if (value === current) { if (control.classList.contains("num")) control.value = current; return; }
    this.saving = this.saving
      .then(() => updateField(doc, name, value))
      .catch(error => {
        fault(error, "لم تُحفظ القيمة لأنها غير صالحة");
        this.render();
      });
  }

  async _onSubmitForm(config, event) {
    event.preventDefault();
    document.activeElement?.blur();
  }

  /** Another player's change may redraw the window; keep what is being typed. */
  _preSyncPartState(partId, next, prior, state) {
    super._preSyncPartState(partId, next, prior, state);
    const el = prior.contains(document.activeElement) ? document.activeElement : null;
    if (el?.name && "value" in el && el.type !== "checkbox" && el.value !== el.defaultValue && el.tagName !== "SELECT") {
      state.typing = { name: el.name, value: el.value };
    }
  }

  _syncPartState(partId, next, prior, state) {
    super._syncPartState(partId, next, prior, state);
    if (!state.typing) return;
    const el = next.querySelector(`[name="${CSS.escape(state.typing.name)}"]`);
    if (el) el.value = state.typing.value;
  }

  async _prepareContext(options) {
    const doc = this.document;
    return Object.assign(await super._prepareContext(options), {
      doc, name: doc.name, img: doc.img, system: doc.system._source ?? doc.system,
      editable: this.isEditable, gm: game.user.isGM, uid: this.id, stats: R.STATS, saves: R.SAVES, resourceNames: Object.fromEntries(Object.entries(R.RESOURCES).map(([id, name]) => [id, R.uses(id) ? name : `${name} (مطفأ)`])), D
    });
  }
};

/** Wrap an action: wait for pending saves, then report errors in Arabic. */
export function act(fn) {
  return async function (event, el) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.saving;
      await fn.call(this, el, event);
    } catch (error) {
      console.error("سرد |", error);
      ui.notifications.warn(error.message);
    } finally {
      this.busy = false;
    }
  };
}

/* ---------------------------------------- */
/*  Character                               */
/* ---------------------------------------- */

const TABS = { powers: "القدرات", states: "التأثيرات", drafts: "المسودات" };
/** The abilities that open a window of their own: what the Gamemaster gives someone who has none, and the window where it is chosen what they know. */
const CRAFTS = { open: { label: "إلقاء", make: castAbility, open: openCasting }, drill: { label: "فنون القتال", make: drillAbility, open: openDrill } };
const GROUPS = [["action", "أفعال"], ["bonus", "أنفال"], ["reaction", "ردود"], ["free", "حرة"], ["passive", "خصائص دائمة"]];

export class CharacterSheet extends SardSheet(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["character"],
    position: { width: 960, height: 760 },
    actions: {
      // Foundry keeps the action name "tab" for its own tab groups.
      page: act(function (el) { this.tab = el.dataset.page; return this.render(); }),
      gallery: act(function () { return openGallery(this.actor); }),
      draftAdd: act(draftActions.add), draftOpen: act(draftActions.open), draftPin: act(draftActions.pin), draftColor: act(draftActions.color), draftShare: act(draftActions.share),
      draftDrop: act(async function () {
        const { title } = this.actor.system.drafts[this.draft];
        if (await ask(`حذف مسودة «${title.trim() || "بلا عنوان"}»؟`)) await this.actor.update({ [`system.drafts.${this.draft}`]: _del });
      }),
      edit: act(function () { this.editing = !this.editing; return this.render(); }),
      effects: act(function () { return openEffects(this.actor); }),
      // Not wrapped, like "use" below: a roll window may stay open while the sheet is used.
      stat(event, el) { return rollBonus(this.actor, "", el.dataset.stat, event); },
      skill(event, el) {
        const s = V.skillOf(this.actor, el.dataset);
        return rollBonus(this.actor, s.name, s.stat, event);
      },
      tag: act(function (el) { this.tag = this.tag === el.dataset.tag ? "" : el.dataset.tag; return this.render(); }),
      // Not wrapped: aiming takes a while, and the window stays usable meanwhile.
      async use(event, el) { await this.saving; await useAbility(this.actor, idOf(el), event); },
      equip: act(function (el) { const item = this.#find(el); return item.update({ "system.equipped": !item.system.equipped }); }),
      rest: act(function () { return askRest(this.actor); }),
      reload: act(function (el) { return request("reload", { actor: this.actor.uuid, item: idOf(el) }); }),
      open: act(function (el) { this.#find(el).sheet.render(true); }),
      remove: act(async function (el) {
        const doc = this.#find(el);
        if (await ask(`حذف «${doc.name}»؟`)) await doc.delete();
      }),
      death: act(function () { return request("death", { actor: this.actor.uuid }); }),
      deathMark: act(function (el) {
        const { kind, n } = el.dataset, at = `system.death.${kind}`, now = this.actor.system.death[kind];
        return this.actor.update({ [at]: now === Number(n) ? now - 1 : Number(n) });
      }),
      treat: act(function (el) { return request("treat", { effect: this.#find(el).uuid, how: el.dataset.how }); }),
      less: act(function (el) { return V.climb(this.#find(el), -1); }),
      more: act(function (el) { return V.climb(this.#find(el), 1); }),
      toggle: act(function (el) { const e = this.#find(el); return e.update({ disabled: !e.disabled }); }),
      newAbility: act(async function (el) {
        const [item] = await this.actor.createEmbeddedDocuments("Item", [{
          name: "قدرة جديدة", type: "ability", img: "icons/svg/lightning.svg", system: { action: el.dataset.kind ?? "action", tags: this.tag }
        }]);
        item.sheet.render(true);
      }),
      newState: act(async function () {
        const [effect] = await this.actor.createEmbeddedDocuments("ActiveEffect", [stateData({ name: "تأثير جديد", system: { rounds: 0 } })]);
        effect.sheet.render(true);
      }),
      addEntry: act(function (el) {
        const { table, stat = "body" } = el.dataset;
        return this.actor.update({ [`system.${table}.${randomID()}`]: table === "skills" ? { name: "مهارة جديدة", stat } : { name: "نار", value: 1 } });
      }),
      dropEntry: act(function (el) { return this.actor.update({ [`system.${el.dataset.table}.${el.dataset.id}`]: _del }); }),
      tick: act(function (el) { return V.toggleMark(this.actor, el); }),
      knows: act(function (el) { const item = this.#find(el); return CRAFTS[item.system.weave.mode].open(this.actor, item, true); }),
      craft: act(async function (el) {
        const { make, open } = CRAFTS[el.dataset.mode], [item] = await this.actor.createEmbeddedDocuments("Item", [await make()]);
        await open(this.actor, item, true);
      }),
      clearTicks: act(async function () {
        const { skills, marks } = this.actor.system, list = this.actor.items.filter(i => i.system.marked);
        if (!await ask("إزالة كل علامات النجاح عن المهارات والقدرات؟")) return;
        await this.actor.update(Object.fromEntries([
          ...Object.keys(marks).map(k => [`system.marks.${k}`, false]), ...Object.keys(skills).map(id => [`system.skills.${id}.marked`, false])
        ]));
        await this.actor.updateEmbeddedDocuments("Item", list.map(i => ({ _id: i.id, "system.marked": false })));
      }),
      cleanSkills: act(async function () {
        const zero = Object.entries(this.actor.system.skills).filter(([, s]) => !s.points && !s.marked);
        if (!zero.length) return void ui.notifications.info("لا توجد مهارات بلا نقاط");
        if (!await ask(`إزالة ${zero.length} من المهارات التي لم تستثمر فيها؟ تبقى رمية السمة متاحة.`)) return;
        await this.actor.update(Object.fromEntries(zero.map(([id]) => [`system.skills.${id}`, _del])));
      })
    }
  };

  static PARTS = {
    body: { template: path("character"), templates: ["vitals", "guards", "death", "tick", "row", "drafts"].map(p => path(`parts/${p}`)), scrollable: [".scroll", ".draft-list", ".draft textarea"] }
  };

  tab = "powers";
  /** The draft being read, and what is searched for among them. */
  draft = "";
  query = "";
  /** The tag whose abilities are shown, or none for all of them. */
  tag = "";
  /** Fields and delete buttons appear only while editing, so play stays clean. */
  editing = false;

  #find(el) { return findOn(this.actor, idOf(el)); }

  async _prepareContext(options) {
    const { system } = this.actor;
    const all = V.abilities(this.actor), effects = V.states(this.actor);
    const editing = this.editing && this.isEditable;
    const counts = new Map();
    for (const tag of all.flatMap(a => a.tags)) counts.set(R.key(tag), { tag, count: (counts.get(R.key(tag))?.count ?? 0) + 1 });
    if (!counts.has(R.key(this.tag))) this.tag = "";
    const shown = this.tag ? all.filter(a => a.tags.some(t => R.same(t, this.tag))) : all;
    this.tips = Object.fromEntries([...all, ...effects].map(x => [x.id, x.tip]));
    return Object.assign(await super._prepareContext(options), {
      role: system.role || "npc", hero: system.role === "hero", many: system.role === "mob", editing, isToken: this.actor.isToken, pace: system.pace, slowed: system.pace !== system.speed,
      vitals: vitals(this.actor), guards: V.guards(this.actor), death: deathOf(this.actor.system), statBlocks: V.statBlocks(this.actor), arranged: V.arranged(this.actor),
      resistances: Object.entries(system.resistances).map(([id, r]) => ({ id, ...r })),
      crafts: editing && game.user.isGM ? Object.entries(CRAFTS).filter(([mode]) => !all.some(a => a.opens === mode)).map(([mode, { label }]) => ({ mode, label })) : [],
      tab: this.tab, tabs: Object.entries(TABS).map(([id, label]) => ({
        id, label, active: id === this.tab, count: { powers: all.length, states: effects.length, drafts: Object.keys(system.drafts).length }[id]
      })),
      drafts: this.tab === "drafts" ? prepareDrafts(this) : null,
      tags: [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ar")).map(t => ({ ...t, active: R.same(t.tag, this.tag) })),
      groups: GROUPS.map(([id, title]) => ({ id, title, list: shown.filter(a => a.action === id) })).filter(g => g.list.length || editing)
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    bindVitals(this.element, this.actor);
    if (this.tab === "drafts") bindDrafts(this, this.element);
    if (this.isEditable) bindImageDrop(this.element.querySelector("[data-image-drop]"), this.actor, src => this.actor.update({ img: src }));
    bindPortrait(this.element.querySelector(".hero-art .arch"), this.actor);
    this.element.querySelector("[data-role]")?.addEventListener("change", event => {
      event.stopPropagation();
      changeRole(this.actor, event.target.value).catch(fault);
    });
    V.bindTips(this.element, this.tips);
    for (const row of this.element.querySelectorAll(".entry[data-id]")) row.addEventListener("contextmenu", event => {
      event.preventDefault();
      findOn(this.actor, row.dataset.id)?.sheet.render(true);
    });
  }

  async _onDropItem(event, item) {
    if (!this.actor.isOwner) return null;
    // Its own parts and abilities are only being put in another order.
    if (item.type === "ability" || item.parent === this.actor) return super._onDropItem(event, item);
    await receive(this.actor, item);
    return null;
  }
}

/** For everyone who is not a hero: three stats to click, the bars it needs, and what it can do. */
export class NpcSheet extends CharacterSheet {
  static DEFAULT_OPTIONS = {
    classes: ["npc"], position: { width: 660, height: 720 },
    actions: {
      // One of many, or a figure of its own again.
      many: act(function () { return changeRole(this.actor, this.actor.system.role === "mob" ? "npc" : "mob"); }),
      turnRolls: act(function () { return this.actor.update({ "system.rolls": R.isPlain(this.actor.system) ? "half" : "full" }); }),
      bar: act(function (el) {
        const { id } = el.dataset, { bars } = this.actor.system;
        return this.actor.update({ "system.bars": bars.includes(id) ? bars.filter(b => b !== id) : [...bars, id] });
      }),
      addCounter: act(function () { this.editing = true; return this.actor.update({ [`system.counters.${randomID()}`]: { name: "عداد", value: 0, max: 0 } }); }),
      count: act(function (el) {
        const { id } = el.closest("[data-counter]").dataset, { value, max } = this.actor.system.counters[id], next = value + Number(el.dataset.by);
        return this.actor.update({ [`system.counters.${id}.value`]: Math.max(0, max ? Math.min(max, next) : next) });
      })
    }
  };
  static PARTS = { body: { template: path("npc"), templates: ["vitals", "guards", "death", "tick", "row", "drafts"].map(p => path(`parts/${p}`)), scrollable: [".scroll", ".draft-list", ".draft textarea"] } };

  async _prepareContext(options) {
    const context = await super._prepareContext(options), { system } = this.actor, shown = barsOf(this.actor);
    return Object.assign(context, {
      longName: this.actor.name.length > 26, plain: R.isPlain(system), uploads: game.user.can("FILES_UPLOAD"), linked: this.actor.flags.sard?.madar && baseName(this.actor.flags.sard.madar.file),
      tabs: context.tabs.map(t => t.id === "drafts" ? { ...t, label: "ملاحظات" } : t),
      counters: Object.entries(system.counters).map(([id, c]) => ({ id, ...c })),
      more: Object.entries(R.inUse()).filter(([id]) => id !== "health").map(([id, label]) => ({ id, label, on: shown.includes(id), needed: shown.includes(id) && !system.bars.includes(id) })),
      card: Object.entries(D.CARD).map(([id, list]) => ({
        id, label: D.CARD_NAMES[id], value: system.card[id], free: !list, races: id === "race" ? D.RACES : null,
        options: list && Object.fromEntries([["", `${D.CARD_NAMES[id]}…`], ...list.map(t => [t, t])])
      }))
    });
  }
}

const idOf = el => el.closest("[data-id]")?.dataset.id;
/** Abilities, and effects whether on the character or lent by an ability. */
const findOn = (actor, id) => actor.items.get(id) ?? [...actor.allApplicableEffects()].find(e => e.id === id);

/** Give a character something dropped on its sheet or on the play bar. */
export async function receive(actor, item) {
  if (item.type === "skillPack") {
    const added = R.missingSkills(actor.system.skills, item.system.skills);
    if (added.length) await actor.update(Object.fromEntries(added.map(s => [`system.skills.${randomID()}`, s])));
    ui.notifications.info(added.length ? `أُضيفت ${added.length} مهارات من «${item.name}»` : "كل مهارات الحزمة موجودة عندك");
  } else if (item.type === "effect") {
    await request("apply", { actor: actor.uuid, effect: { name: item.name, img: item.img, system: item.system.toObject() } });
  } else if (isPart(item)) {
    if (actor.items.some(i => i.type === item.type && R.same(i.name, item.name))) return void ui.notifications.info(`${nameOf(actor)} يعرف «${item.name}» من قبل`);
    await teach(actor, [item]);
  } else if (isArm(item)) {
    if (actor.items.some(i => i.type === item.type && R.same(i.name, item.name))) return void ui.notifications.info(`${nameOf(actor)} يعرف «${item.name}» من قبل`);
    await train(actor, [item]);
  } else await actor.createEmbeddedDocuments("Item", [item.toObject()]);
}

/** Turn a character into another kind, along with the tokens it already has on the maps. */
async function changeRole(actor, role) {
  if (role === "hero" && !actor.hasPlayerOwner) {
    const players = game.users.filter(u => !u.isGM);
    const id = players.length ? await DialogV2.wait({
      classes: ["sard", "sard-dialog"], window: { title: `بطل من؟` }, rejectClose: false, content: `<p>البطل للاعب. من يلعب ${foundry.utils.escapeHTML(nameOf(actor))}؟</p>`,
      buttons: [...players.map(u => ({ action: u.id, label: foundry.utils.escapeHTML(u.name), callback: () => u.id })), { action: "later", label: "لاحقًا", callback: () => "later" }]
    }) : "later";
    if (!id) return void actor.sheet.render();
    const player = game.users.get(id);
    if (player) {
      await actor.update({ [`ownership.${id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
      if (!player.character) await player.update({ character: actor.id });
    }
  }
  const token = tokenOf(role);
  await actor.update({ system: { role }, prototypeToken: token });
  const placed = game.scenes.contents.map(s => [s, s.tokens.filter(t => t.actorId === actor.id && t.actorLink !== token.actorLink)]).filter(([, list]) => list.length);
  const count = placed.reduce((n, [, list]) => n + list.length, 0);
  if (count && await ask(`له ${count === 1 ? "رمز" : `${count} رموز`} على الخرائط من النوع السابق. هل تتبع النوع الجديد؟`)) {
    for (const [scene, list] of placed) await scene.updateEmbeddedDocuments("Token", list.map(t => ({ _id: t.id, actorLink: token.actorLink })));
  }
}

export async function askRest(actor) {
  const long = await DialogV2.wait({
    classes: ["sard", "sard-dialog"], window: { title: `راحة ${nameOf(actor)}` }, rejectClose: false,
    content: "<p>الراحة الطويلة تعيد الموارد كلها. القصيرة تجدد ما وُسم لها فقط.</p>",
    buttons: [{ action: "short", label: "قصيرة", callback: () => "short" }, { action: "long", label: "طويلة", callback: () => "long" }]
  });
  if (long === "short" || long === "long") await request("rest", { actor: actor.uuid, long: long === "long" });
}

const ask = question => sure("سرد", foundry.utils.escapeHTML(question));

/* ---------------------------------------- */
/*  Items and effects                       */
/* ---------------------------------------- */

const effectParts = ["effect-fields", "options"].map(p => path(`parts/${p}`));

/** Everything an effect may start from. */
const IDEAS = [...CONDITIONS, ...EFFECTS];
const EDITOR_TABS = { what: "ما هي؟", how: "كيف تُستخدم؟", steps: "ماذا يحدث؟", show: "الحركة والصوت", lasting: "أثرها الدائم" };

/** An effect an ability lends to whoever has it, for as long as they have it. */
const lasting = ({ name, img, mods }) => ({
  ...stateData({ name, img, system: { rounds: 0, mods } }), transfer: true, showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER
});

/** Tags already in use, offered while typing a new one. */
function knownTags(actor) {
  const used = [...game.items, ...game.actors.contents.flatMap(a => [...a.items]), ...(actor?.items ?? [])];
  return R.tagsOf(["سلاح", "درع", "غرض", "مستهلك", "سحر", "شفاء", "حركة", ...used.map(i => i.system.tags ?? "")].join("،"));
}

/** Suggestions while typing, so a name is picked instead of remembered. */
function lists(doc) {
  const actor = doc.actor ?? (doc.parent?.documentName === "Actor" ? doc.parent : doc.parent?.actor) ?? null;
  const indexed = type => game.packs.filter(p => p.documentName === (type === "table" ? "RollTable" : "Item")).flatMap(p => [...p.index].filter(e => type === "table" || e.type === type).map(e => e.name));
  const unique = (...names) => [...new Map(names.flat().filter(Boolean).map(n => [R.key(n), n])).values()];
  const tags = knownTags(actor), skills = unique(Object.values(R.SAVES), game.items.filter(i => i.type === "skillPack").flatMap(i => i.system.skills.map(s => s.name)), Object.values(actor?.system.skills ?? {}).map(s => s.name));
  return {
    tags, skills, types: D.DAMAGE_TYPES, stats: Object.values(R.STATS), resources: Object.values(R.RESOURCES),
    strikes: unique(D.DAMAGE_TYPES, tags), rolls: unique(R.ATTACK, R.SAVE, skills, tags), uses: unique(Object.values(D.ACTIONS), tags),
    effects: unique(game.items.filter(i => i.type === "effect").map(i => i.name), indexed("effect")),
    creatures: unique(characters().map(nameOf), game.packs.filter(p => p.documentName === "Actor").flatMap(p => [...p.index].map(e => e.name))),
    runes: unique(game.items.filter(i => i.type === "rune").map(i => i.name), indexed("rune")),
    abilities: unique((actor?.items ?? game.items).filter(i => i.type === "ability" && i !== doc).map(i => i.name)),
    tables: unique(game.tables.map(t => t.name), indexed("table"))
  };
}

/** Which measures of a target mean anything for its kind. */
const targetFields = kind => ({
  range: ["single", "multi", "circle", "path", "point"].includes(kind), size: ["circle", "burst", "cone", "line", "dash", "path"].includes(kind),
  round: ["circle", "burst"].includes(kind), angle: kind === "cone", width: ["line", "dash", "path"].includes(kind), count: kind === "multi",
  spare: ["circle", "burst", "cone", "line", "dash", "path"].includes(kind)
});

export class AbilitySheet extends SardSheet(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["editor", "ability"], position: { width: 940, height: 720 },
    actions: {
      page: act(function (el) { this.tab = el.dataset.page; return this.render(); }),
      dropTag: act(function (el) { return this.item.update({ "system.tags": R.joinTags(R.tagsOf(this.item.system.tags).filter(t => t !== el.dataset.tag)) }); }),
      preset: act(async function (el) {
        const { name, img, system, passive } = PRESETS[el.dataset.index];
        const fresh = this.item.name === "قدرة جديدة";
        await this.item.update({ img, ...(fresh ? { name } : {}), system: { ...system, tags: R.joinTags([...R.tagsOf(system.tags), ...R.tagsOf(this.item.system.tags)]) } });
        if (passive) await this.item.createEmbeddedDocuments("ActiveEffect", [lasting({ name, img, mods: passive })]);
      }),
      addPassive: act(async function () {
        const { name, img } = this.item;
        await this.item.createEmbeddedDocuments("ActiveEffect", [lasting({ name, img, mods: [{ kind: "resist", value: 1 }] })]);
      }),
      unweave: act(function () { return this.item.update({ "system.weave.mode": "none" }); }),
      rehearse: act(function () { return rehearse(this.item.system.toObject()); }),
      dropPassive: act(function (el) { return this.item.effects.get(el.dataset.id).delete(); })
    }
  };
  static PARTS = { body: { template: path("ability"), templates: [...effectParts, path("parts/shows")], scrollable: [".scroll"] } };

  tab = "what";

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const s = this.item.system, { kind } = s.target;
    return Object.assign(context, {
      opens: s.weave.mode === "open", drills: s.weave.mode === "drill",
      preview: V.abilityTip(this.item.actor, this.item, null, false), tab: this.tab,
      tabs: Object.entries(EDITOR_TABS).map(([id, label]) => ({ id, label, active: id === this.tab, count: { steps: s.steps.length, show: s.shows.length, lasting: this.item.effects.size }[id] })),
      tags: R.tagsOf(s.tags), lists: lists(this.item), effectPresets: IDEAS,
      presets: this.isEditable && !["open", "drill"].includes(s.weave.mode) && !s.steps.length && !this.item.effects.size ? PRESETS : null,
      show: {
        ...targetFields(kind), distance: ["dash", "path"].includes(kind),
        reaction: s.action === "reaction", times: s.check.kind === "attack",
        check: s.check.kind !== "none", strikes: s.check.kind === "none" && this.document.actor && R.isExtra(this.document.actor.system) && s.steps.some(x => x.kind === "damage" && x.to !== "self"), against: s.check.kind === "attack" && !s.check.fixed,
        dc: s.check.kind === "test" || (s.check.kind === "attack" && s.check.fixed), fixable: s.check.kind === "attack"
      },
      passives: this.item.effects.map(e => ({ id: e.id, name: e.name, effect: e.system._source ?? e.system, prefix: `effects.${e.id}.system` })),
      optionChoices: Object.fromEntries([["", "كل الخيارات"], ...s.options.filter(o => o.name).map(o => [o.name, o.name])]),
      steps: context.system.steps.map((step, index) => ({
        ...step, index, prefix: `system.steps.${index}`, number: index + 1,
        needs: {
          amount: ["damage", "heal", "gain", "lose", "temp", "push", "pull", "summon"].includes(step.kind), type: ["damage", "summon"].includes(step.kind), pierce: step.kind === "damage", skilled: ["damage", "heal", "temp"].includes(step.kind) && s.check.kind !== "none",
          resource: ["damage", "gain", "lose", "temp"].includes(step.kind), effect: ["effect", "zone", "summon"].includes(step.kind), rounds: step.kind === "wall", name: ["remove", "chain", "note", "table", "summon"].includes(step.kind)
        },
        nameLabel: { remove: "اسم التأثير", chain: "اسم القدرة", note: "النص", table: "اسم الجدول", summon: "الكائن" }[step.kind],
        nameList: { remove: "effects", chain: "abilities", table: "tables", summon: "creatures" }[step.kind],
        many: step.conditions.length > 1, follows: step.kind === "zone" && kind === "burst",
        conditions: step.conditions.map((c, i) => ({ ...c, index: i, prefix: `system.steps.${index}.conditions.${i}`, named: ["has", "lacks"].includes(c.test) }))
      }))
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.querySelector("[data-new-tag]")?.addEventListener("change", event => {
      event.stopPropagation();
      this.item.update({ "system.tags": R.joinTags([...R.tagsOf(this.item.system.tags), event.target.value]) });
    });
    this.element.querySelector("[data-weave]")?.addEventListener("change", event => {
      event.stopPropagation();
      this.item.update({ "system.weave.mode": event.target.checked ? "open" : "none" });
    });
    const zone = this.element.querySelector("[data-drop]");
    zone?.addEventListener("dragover", event => event.preventDefault());
    zone?.addEventListener("drop", this.#onDropEffect.bind(this));
  }

  /** Dropping an effect item adds a step that applies a copy of it. */
  async #onDropEffect(event) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (!this.isEditable) return;
    if (data.type === "RollTable") {
      const table = await fromUuid(data.uuid);
      return void await this.item.update({ "system.steps": [...this.item.system.toObject().steps, { kind: "table", name: data.uuid.startsWith("Compendium") ? data.uuid : table.name }] });
    }
    if (data.type !== "Item") return;
    const effect = await fromUuid(data.uuid);
    if (effect?.type !== "effect") return void ui.notifications.warn("اسحب إلى هنا عنصرًا من نوع تأثير");
    const steps = this.item.system.toObject().steps;
    steps.push({ kind: "effect", effect: { name: effect.name, img: effect.img, ...effect.system.toObject() } });
    await this.item.update({ "system.steps": steps });
  }
}

const effectContext = (context, doc) => Object.assign(context, { effect: context.system, prefix: "system", lists: lists(doc), effectPresets: IDEAS });

export class EffectSheet extends SardSheet(ItemSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["editor"], position: { width: 660, height: 700 } };
  static PARTS = { body: { template: path("effect"), templates: effectParts, scrollable: [".scroll"] } };
  async _prepareContext(options) { return effectContext(await super._prepareContext(options), this.item); }
}

export class StateSheet extends SardSheet(DocumentSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["editor"], position: { width: 660, height: 700 } };
  static PARTS = { body: { template: path("effect"), templates: effectParts, scrollable: [".scroll"] } };
  async _prepareContext(options) {
    return Object.assign(effectContext(await super._prepareContext(options), this.document), { applied: true, passive: this.document.parent?.documentName === "Item" });
  }
}

const PART_NAMES = { rune: "غائرة", gesture: "إيماءة", inflection: "متغير", art: "فن", technique: "تقنية", knack: "متغير" }, ART_TABS = { what: "ما هو؟", deep: "ما يفعله", show: "الحركة والصوت" }, TECHNIQUE_TABS = { what: "ما هي؟", deep: "ما تتركه", show: "الحركة والصوت" }, RUNE_TABS = { what: "ما هي؟", deep: "خصائصها المتقدمة", show: "الحركة والصوت" };
/** What the plain number of a gesture means in each form. */
const VALUES = { aspect: "مقاومة الضرر وزيادته", ward: "ما تصده من كل ضربة", sense: "مداها بالأقدام", summon: "ضرر الكائن الإضافي", wall: "طول الجدار بالأقدام", blink: "المدى بالأقدام" };

/** The pages of each, for those that need more than one. */
const PART_TABS = { rune: RUNE_TABS, art: ART_TABS, technique: TECHNIQUE_TABS };
/** One editor for the three things a spell is woven from, and the three of a technique. */
export class PartSheet extends SardSheet(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["editor", "part"], position: { width: 900, height: 680 },
    actions: { page: act(function (el) { this.tab = el.dataset.page; return this.render(); }) }
  };
  static PARTS = { body: { template: path("part"), templates: [...effectParts, path("parts/shows")], scrollable: [".scroll"] } };

  tab = "what";

  async _prepareContext(options) {
    const context = await super._prepareContext(options), { type, system: s } = this.item, { form } = s;
    return Object.assign(context, {
      kindName: PART_NAMES[type], preview: V.part(this.item).tip, accent: s.color ?? "var(--gold)", lists: lists(this.item), effectPresets: IDEAS, woven: true, tab: PART_TABS[type] ? this.tab : "",
      tabs: PART_TABS[type] ? Object.entries(PART_TABS[type]).map(([id, label]) => ({ id, label, active: id === this.tab, count: id === "show" ? s.shows.length : 0 })) : null,
      ...type === "gesture" && {
        valueName: VALUES[form], show: {
          check: form === "now", foes: ["now", "control"].includes(form), creature: form === "summon", rounds: ["aspect", "ward", "aura", "wall", "weapon", "sense", "summon"].includes(form), upkeep: ["control", "aspect", "ward", "aura", "wall", "sense", "summon"].includes(form), move: form === "now", target: !["aspect", "ward", "weapon", "sense"].includes(form),
          dice: !["sense", "control", "blink"].includes(form), bonus: !["aspect", "sense", "aura", "summon", "control", "wall", "blink"].includes(form), value: form in VALUES, ...targetFields(s.target.kind), ...form === "wall" && { size: false }, ...form === "blink" && { range: false }
        }
      },
      ...["art", "technique"].includes(type) && { marks: [{ title: type === "art" ? "أثر الحسم" : form === "stance" ? "ما تلبسه في الوقفة" : "ما تتركه على من تصيبه", path: "system.mark", effect: context.system.mark }] },
      ...type === "technique" && { show: { strike: form === "strike", rolls: ["strike", "tactic"].includes(form), tactic: form === "tactic", plain: ["guard", "stance", "step", "tactic"].includes(form), rounds: form === "stance", upkeep: ["stance", "tactic"].includes(form), target: ["strike", "step", "tactic"].includes(form), ...targetFields(s.target.kind) } },
      ...type === "rune" && {
        show: { dark: s.way === "heal" },
        marks: [["boon", "نعمتها على من يلبسها"], ...s.way === "heal" ? [] : [["haze", "ما تتركه هالتها على الخصوم وهم فيها"]], ["mark", s.way === "heal" ? "أثر الحسم على من تشفيه، وأثر القبضة" : "أثر الحسم، وأثر القبضة"], ...s.way === "heal" ? [["darkMark", "أثر الحسم والقبضة إذا قُلبت"]] : []].map(([id, title]) => ({ title, path: `system.${id}`, effect: context.system[id] }))
      }
    });
  }
}

export class SkillPackSheet extends SardSheet(ItemSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["editor"], position: { width: 460, height: 560 } };
  static PARTS = { body: { template: path("pack"), templates: effectParts, scrollable: [".scroll"] } };
}
