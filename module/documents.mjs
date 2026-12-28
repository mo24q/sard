import { processTurn, stateData } from "./engine.mjs";
import { lean } from "./stage.mjs";
import { SKILLS, breaks, uses } from "./rules.mjs";
import { sure } from "./common.mjs";
import { lower } from "./vitals.mjs";
import { CONDITIONS } from "./presets.mjs";
import { badge, isMasked, mask } from "./veil.mjs";
import { followAbilities, followFrom, followSkills, followWorld, mentions, renames } from "./names.mjs";

const told = (pairs, count) => count && ui.notifications.info(`تبع الاسم الجديد «${pairs.map(p => p[1]).join("، ")}» ${count === 1 ? "موضع واحد" : `${count} مواضع`}`);
const skillNames = actor => Object.fromEntries(Object.entries(actor.system.skills ?? {}).map(([id, s]) => [id, s.name]));

export class SardActor extends Actor {
  getRollData() {
    return { ...super.getRollData(), init: this.system.init ?? 0 };
  }

  /** The window that makes a new one offers "hero" beside the others. A hero is a character in all but its sheet and its token. */
  static createDocuments(data = [], operation = {}) {
    return super.createDocuments(data.map(d => {
      if (d?.type !== "hero") return d;
      const { type, ...rest } = d.toObject?.() ?? d;
      return { ...rest, type: "character", system: { ...rest.system, role: "hero" }, prototypeToken: { ...tokenOf("hero"), ...rest.prototypeToken } };
    }), operation);
  }

  static getDefaultArtwork(data) {
    const img = "icons/environment/people/group.webp";
    return data?.type === "group" ? { img, texture: { src: img } } : super.getDefaultArtwork(data);
  }

  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    if (this.type !== "character") return;
    // A copy, or one from a compendium, comes with its own.
    if (!Object.keys(data.system?.skills ?? {}).length) {
      this.updateSource({ system: { skills: Object.fromEntries(SKILLS.map(s => [foundry.utils.randomID(), s])) } });
    }
    const { HOSTILE, FRIENDLY } = CONST.TOKEN_DISPOSITIONS, player = user && !user.isGM;
    // Whoever comes without a role is a figure of the story, unless its token was already one of many.
    const role = data.system?.role || (data.prototypeToken?.actorLink === false ? "mob" : "npc");
    if (role !== data.system?.role) this.updateSource({ system: { role } });
    if (player && data.prototypeToken?.sight === undefined) this.updateSource({ prototypeToken: { sight: { enabled: true } } });
    if (data.prototypeToken?.displayBars === undefined) this.updateSource({ prototypeToken: { displayBars: CONST.TOKEN_DISPLAY_MODES.OWNER } });
    if (data.prototypeToken?.disposition === undefined) {
      this.updateSource({ prototypeToken: { actorLink: role !== "mob", disposition: player ? FRIENDLY : HOSTILE } });
    }
  }

  /** Points taken from the token, or from the turn order, are a blow like the ones typed on the sheet: temporary points go first, and losing half leaves its mark. */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    const [, id] = /^resources\.(\w+)(?:\.value)?$/.exec(attribute) ?? [];
    if (this.type !== "character" || !this.system.resources?.[id]) return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
    await lower(this, id, value, isDelta);
    return this;
  }

  /** Abilities call skills by name, so they follow a skill that is renamed. */
  async update(data, operation) {
    if (this.type !== "character") return super.update(data, operation);
    const before = skillNames(this), result = await super.update(data, operation), now = this.isToken ? this.token.actor : this;
    const pairs = renames(before, skillNames(now));
    if (pairs.length) told(pairs, await followFrom(now, followSkills, pairs));
    return result;
  }

  /** Heroes have a sheet of their own, and everyone else a simpler one, unless someone chose otherwise for this character. */
  _getSheetClass() {
    const simple = Object.values(CONFIG.Actor.sheetClasses?.[this.type] ?? {}).find(s => s.id === "sard.NpcSheet")?.cls;
    return simple && this.system.role !== "hero" && !this.getFlag("core", "sheetClass") ? simple : super._getSheetClass();
  }

  /** Another role is another sheet, open or not. */
  async #changeSheet() {
    const old = this._sheet, open = old?.rendered;
    if (!old || old instanceof this._getSheetClass()) return;
    this._sheet = null;
    await old.close();
    if (open) this.sheet.render(true);
  }

  /** Foes that drop to zero are marked defeated in the encounter, and unmarked if healed. */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    if (changed.system?.role !== undefined) this.#changeSheet();
    const health = foundry.utils.getProperty(changed, "system.resources.health.value");
    if (health === undefined || !game.user.isActiveGM) return;
    // A hero at zero is still rolling for their life.
    const defeated = health === 0, hero = this.hasPlayerOwner || this.system.role === "hero";
    if (defeated && hero) return;
    const mine = game.combat?.combatants.filter(c => c.actor?.uuid === this.uuid && c.defeated !== defeated) ?? [];
    if (!mine.length) return;
    for (const combatant of mine) combatant.update({ defeated });
    if (!hero) this.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { overlay: true, active: defeated });
  }
}

/** What starts an ability by name, or applies an effect by name, follows it to a new one. */
export class SardItem extends Item {
  async update(data, operation) {
    const { actor, type } = this, old = this.name, result = await super.update(data, operation), { name } = this;
    if (old === name || this.pack) return result;
    const others = [...actor?.items ?? game.items].filter(i => i.id !== this.id && i.type === type);
    const pairs = renames({ it: old }, { it: name, ...Object.fromEntries(others.map(i => [i.id, i.name])) });
    if (!pairs.length) return result;
    if (type === "ability" && actor) told(pairs, await followFrom(actor, followAbilities, pairs));
    // The same word may mean something else in another corner of the world, so its GM decides.
    else if (type === "effect" && !actor && game.user.isGM) {
      const count = mentions(pairs), { escapeHTML } = foundry.utils;
      if (count && await sure(name, `${count === 1 ? "موضع واحد في عالمك يذكر" : `${count} مواضع في عالمك تذكر`} «${escapeHTML(old)}». هل تتبع الاسم الجديد «${escapeHTML(name)}»؟`)) told(pairs, await followWorld(pairs));
    }
    return result;
  }
}

/** What a role means for the tokens of a character. Whose side it is on stays as it was, except for the players' own. */
export const tokenOf = role => ({ actorLink: role !== "mob", ...(role === "hero" ? { disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY, sight: { enabled: true } } : {}) });

/** An ability that can be switched off lends its effects only while it is on. */
export class SardActiveEffect extends ActiveEffect {
  prepareBaseData() {
    super.prepareBaseData();
    if (this.system.status) this.statuses.add(this.system.status);
  }

  /** A condition switched on from Foundry's own menus counts its rounds like any other. */
  static async _fromStatusEffect(statusId, data, options) {
    return super._fromStatusEffect(statusId, data.type === "state" ? { ...data, ...stateData(data) } : data, options);
  }

  /** A new length starts counting from the full amount. */
  async _preUpdate(changes, options, user) {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    const { system } = changes;
    if (this.type !== "state" || !system) return;
    if (system.rounds !== undefined) system.left ??= system.rounds;
    if (system.hits !== undefined) system.hitsLeft ??= system.hits;
  }

  get isSuppressed() {
    const item = this.parent;
    return super.isSuppressed || (item?.type === "ability" && ((item.system.toggle && !item.system.equipped) || !!breaks([...item.actor?.effects ?? []].filter(e => e.type === "state" && !e.disabled), item.id)));
  }
}

/** Someone whose effects let them feel others sees them through walls as well. */
export class SardTokenDocument extends TokenDocument {
  prepareDerivedData() {
    super.prepareDerivedData();
    // Most tokens on a map see nothing, so nothing is asked about them.
    if (!this.sight.enabled) return;
    const reach = Math.max(0, ...(this.actor?.system.states ?? []).map(e => e.system.look.sense));
    if (reach) this.detectionModes[SENSE] = { enabled: true, range: reach };
  }

  /** A counter this world does without has no bar, even on a token that was given one before. */
  getBarAttribute(barName, options) {
    const bar = super.getBarAttribute(barName, options), [, id] = /^resources\.(\w+)/.exec(bar?.attribute ?? "") ?? [];
    return id && !uses(id) ? null : bar;
  }

  /** The veil comes last, over whatever effects made of the token. */
  prepareData() {
    super.prepareData();
    mask(this);
  }

  applyActiveEffects(phase) {
    super.applyActiveEffects(phase);
    mask(this);
  }
}
const SENSE = "sardSense";

/** A feeling that no wall, dark or invisibility stops. */
export function registerSense() {
  const { DetectionMode } = foundry.canvas.perception;
  class Sense extends DetectionMode {
    static getDetectionFilter() {
      return this._detectionFilter ??= (foundry.canvas.rendering?.filters?.OutlineOverlayFilter ?? globalThis.OutlineOverlayFilter).create({ outlineColor: [0.89, 0.78, 0.55, 1], knockout: true, wave: true });
    }
    _canDetect(visionSource, target) { return target instanceof foundry.canvas.placeables.Token; }
  }
  CONFIG.Canvas.detectionModes[SENSE] = new Sense({ id: SENSE, label: "إحساس بالسحر", type: DetectionMode.DETECTION_TYPES.OTHER, walls: false, angle: false });
  const look = effect => {
    const actor = effect.parent?.documentName === "Item" ? effect.parent.parent : effect.parent;
    if (!effect.system?.look?.sense || !canvas.ready || !actor?.getActiveTokens) return;
    for (const token of actor.getActiveTokens()) { token.document.reset(); token.initializeVisionSource(); }
  };
  for (const did of ["create", "update", "delete"]) Hooks.on(`${did}ActiveEffect`, look);
}

const BARS = [
  { color: 0x2F9A53, light: 0x86DE9C, tall: 9 },
  { color: 0x2F6FC4, light: 0x6FA5E8, tall: 5 }
];

/** Token bars in the style of the sheet: both at the foot, temporary points in gold at the end. */
export class SardToken extends foundry.canvas.placeables.Token {
  /** The colour of its border would tell friend from foe. */
  _getBorderColor() {
    return isMasked(this.document) ? CONFIG.Canvas.dispositionColors.NEUTRAL : super._getBorderColor();
  }

  async _draw(options) {
    await super._draw(options);
    badge(this);
  }

  /** A gesture moves the picture alone, on top of wherever Foundry has just put it. */
  _refreshPosition() {
    super._refreshPosition();
    if (this.sway) this.mesh.position.set(this.mesh.position.x + this.sway.x, this.mesh.position.y + this.sway.y);
  }

  _refreshRotation() {
    super._refreshRotation();
    this.mesh.angle += lean(this) + (this.sway?.angle ?? 0);
  }

  _refreshMesh() {
    super._refreshMesh();
    if (this.lying) this.mesh.tint = 0x9A8F96;
  }

  /** What lies on someone, in a row above the head instead of over the face. */
  _refreshEffects() {
    const s = canvas.dimensions.uiScale * (this.document.height >= 2 ? 1.4 : 1), size = 22 * s, gap = 3 * s, { width, height } = this.document.getSize();
    const { bg, overlay } = this.effects, icons = this.effects.children.filter(e => e !== bg && e !== overlay), across = Math.max(1, Math.floor((width + gap) / (size + gap)));
    const worn = [...this.actor?.temporaryEffects ?? []];
    bg.clear();
    if (overlay) {
      overlay.width = overlay.height = Math.min(width, height) * 0.6;
      overlay.anchor.set(0.5);
      overlay.position.set(width / 2, height / 2);
    }
    for (const [i, icon] of icons.entries()) {
      const line = Math.floor(i / across), here = Math.min(across, icons.length - line * across);
      icon.width = icon.height = size;
      icon.x = (width - here * size - (here - 1) * gap) / 2 + (i % across) * (size + gap);
      icon.y = -(size + gap) * (line + 1);
      this.#level(icon, worn[icon.zIndex]?.img === icon.sardImg ? worn[icon.zIndex] : worn.find(e => e.img === icon.sardImg));
      bg.lineStyle(1.5 * s, 0xB08D4F, 1).beginFill(0x120D10, 0.9).drawRoundedRect(icon.x - s, icon.y - s, size + 2 * s, size + 2 * s, 4 * s).endFill();
    }
  }

  /** The level of an effect, on the corner of its icon. */
  #level(icon, effect) {
    const level = effect?.type === "state" ? effect.system.count : 1;
    // Writing is costly to draw, so the same number stays as it is.
    if (icon.sardLevel && !icon.sardLevel.destroyed && icon.sardLevel.text === String(level)) return;
    icon.sardLevel?.destroy();
    icon.sardLevel = null;
    if (!(level > 1) || !icon.texture?.width) return;
    const text = icon.sardLevel = icon.addChild(new PIXI.Text(String(level), { fontFamily: "Signika, sans-serif", fontSize: 64, fontWeight: "700", fill: 0xFFE9BD, stroke: 0x120D10, strokeThickness: 14 }));
    // Its icon is scaled as a whole, so it is measured against the picture.
    text.scale.set(icon.texture.width * 0.62 / 64);
    text.anchor.set(1, 1);
    text.position.set(icon.texture.width * 1.1, icon.texture.height * 1.12);
  }

  /** Remember whose icon this is, so a level is never written on another. */
  async _drawEffect(src, tint) {
    const icon = await super._drawEffect(src, tint);
    if (icon) icon.sardImg = src;
    return icon;
  }

  _drawBar(index, bar, data) {
    const s = canvas.dimensions.uiScale * (this.document.height >= 2 ? 1.5 : 1);
    const { width, height } = this.document.getSize();
    const { color, light, tall } = BARS[index], h = tall * s, w = width - 4 * s;
    // Temporary points stretch the scale, so they always have room at the end.
    const temp = Number(foundry.utils.getProperty(this.actor.system, data.attribute)?.temp ?? 0);
    const whole = Math.max(data.max, data.value) + temp, room = w - 2 * s;
    const part = Math.clamp(Number(data.value) / whole, 0, 1);
    bar.clear();
    bar.lineStyle(1.5 * s, 0xB08D4F, 1).beginFill(0x120D10, 0.85).drawRoundedRect(0, 0, w, h, 2.5 * s).endFill().lineStyle(0);
    if (part > 0) {
      bar.beginFill(color).drawRoundedRect(s, s, room * part, h - 2 * s, 1.5 * s).endFill();
      bar.beginFill(light, 0.55).drawRect(s, s, room * part, (h - 2 * s) * 0.35).endFill();
    }
    if (temp > 0) bar.beginFill(0xF0D492, 0.9).drawRect(s + room * part, s, room * temp / whole, h - 2 * s).endFill();
    bar.position.set(2 * s, height - 2 * s - (index === 0 ? h : BARS[0].tall * s + h + 2 * s));
  }
}

/** Foundry's ruler, turning red past the character's speed. */
export class SardTokenRuler extends foundry.canvas.placeables.tokens.TokenRuler {
  _getSegmentStyle(waypoint) {
    return this.#warn(waypoint, super._getSegmentStyle(waypoint));
  }

  _getGridHighlightStyle(waypoint, offset) {
    return this.#warn(waypoint, super._getGridHighlightStyle(waypoint, offset));
  }

  #warn(waypoint, style) {
    const pace = this.token.actor?.system.pace;
    if (pace !== undefined && waypoint.measurement.cost > pace + 0.1) style.color = 0xE11D48;
    return style;
  }
}

/** Foundry calls these on one designated GM only, so nothing runs twice. */
export class SardCombat extends Combat {
  async _onStartTurn(combatant, context) {
    await super._onStartTurn(combatant, context);
    if (combatant.actor) await processTurn(combatant.actor, "start", turnKey(this, context));
  }

  async _onEndTurn(combatant, context) {
    await super._onEndTurn(combatant, context);
    if (combatant.actor) await processTurn(combatant.actor, "end", turnKey(this, context));
  }
}

const turnKey = (combat, { round, turn }) => `${combat.id}.${round}.${turn}`;

/** The turn being played now, as a key comparable with the ones above. */
export function currentTurn() {
  const c = game.combat;
  return c?.started ? turnKey(c, c) : "";
}

/** Foundry's list of conditions becomes ours, so a condition means the same wherever it is switched on. */
export function registerConditions() {
  const { dead } = CONFIG.statusEffects;
  CONFIG.statusEffects = { dead: { ...dead, name: "ساقط" }, ...Object.fromEntries(CONDITIONS.map(({ group, ...c }, order) => [c.id, { ...c, type: "state", order }])) };
}
