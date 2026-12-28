/**
 * A token that stands on the map while its face and name are kept from the players, until the GM lifts the veil.
 * The token itself is not changed: each player's own computer draws the veil instead, so the GM goes on seeing who it is
 * and nothing has to be put back. It hides from the screen, not from someone who digs in the browser's console.
 */
import { fault } from "./common.mjs";
import { nameOf } from "./cards.mjs";

const FACE = "icons/svg/mystery-man.svg";
export const NOBODY = "مجهول";

/** Tokens are prepared while the world is still loading, before anyone is asked who they are. */
const isGM = () => game.user?.isGM ?? game.data?.users?.find(u => u._id === game.userId)?.role >= 3;
const veilFace = () => { try { return game.settings.get("sard", "veilFace") || FACE; } catch { return FACE; } };

/** The veil on a token, whoever is looking. */
export const veilOf = token => token?.flags?.sard?.veil ?? null;
/** One of the nameless, whom nobody has given a face yet. */
export const isBlank = token => !!token?.flags?.sard?.blank;
/** The same, and also whoever got a picture but is still no one in particular. */
export const isNobody = token => isBlank(token) || !!game.actors?.get(token?.actorId)?.flags?.sard?.blank;
/** Whether whoever sits at this computer sees the veil and not the face. Someone's own token is never veiled from them. */
export const isMasked = token => !!veilOf(token) && !isGM() && !game.actors?.get(token.actorId)?.isOwner;
/** What a masked token is called. */
export const maskName = token => veilOf(token)?.name || NOBODY;
export const maskFace = () => veilFace();

/** Put the veil on what a token shows. Only on what was prepared from it: what is stored stays as it is. */
export function mask(token) {
  if (!isMasked(token)) return;
  token.name = maskName(token);
  token.texture.src = veilFace();
  // Nothing about its look may tell it from the nameless ones around it.
  Object.assign(token.texture, { scaleX: 1, scaleY: 1, tint: foundry.utils.Color?.from("#ffffff") ?? token.texture.tint });
  if (token.ring) { token.ring.enabled = false; if (token.ring.subject) token.ring.subject.texture = null; }
  const { NONE, HOVER } = CONST.TOKEN_DISPLAY_MODES ?? {};
  Object.assign(token, { alpha: 1, lockRotation: true, displayBars: NONE, displayName: veilOf(token).name ? HOVER : NONE });
}

/** Veil these tokens, or show them. A name given is what players read under them. */
export async function setVeil(tokens, on, name = undefined) {
  const byScene = Map.groupBy(tokens, t => t.parent);
  for (const [scene, list] of byScene) {
    await scene.updateEmbeddedDocuments("Token", list.map(t => ({ _id: t.id, "flags.sard.veil": on ? { name: name ?? veilOf(t)?.name ?? "" } : _del })));
  }
}

/* ---------------------------------------- */
/*  Cards in the chat                       */
/* ---------------------------------------- */

/** The tokens a card speaks of. */
function tokensOf(message) {
  const state = message.system?.state ?? message.flags?.sard?.check ?? {}, { scene, token } = message.speaker ?? {};
  const uuids = [state.token, state.actor, ...[...state.targets ?? [], ...state.counters ?? [], ...(state.targets ?? []).flatMap(t => t.helpers ?? [])].flatMap(t => [t.token, t.actor])];
  if (scene && token) uuids.push(`Scene.${scene}.Token.${token}`);
  const named = uuids.filter(Boolean).map(u => /^Scene\.[^.]+\.Token\.[^.]+/.exec(u)?.[0]).filter(Boolean).map(u => fromUuidSync(u));
  // Someone with one sheet is written down by it, wherever their token stands.
  const sheets = new Set(uuids.filter(u => /^Actor\.[^.]+$/.test(u ?? "")).map(u => u.slice(6)));
  const linked = sheets.size && canvas.scene ? canvas.scene.tokens.filter(t => t.actorLink && sheets.has(t.actorId)) : [];
  return [...new Set([...named, ...linked])].filter(Boolean);
}

/** What the names in a text become. Longer names go first, so «حارس البوابة» is not left as half a name. */
export function hideNames(text, pairs) {
  return [...pairs].sort((a, b) => b[0].length - a[0].length).reduce((t, [real, shown]) => t.replaceAll(real, shown), text);
}

export function maskCard(message, html) {
  if (isGM()) return;
  const pairs = [], faces = new Set();
  for (const token of tokensOf(message).filter(isMasked)) {
    const actor = game.actors.get(token.actorId), shown = maskName(token);
    for (const real of new Set([token._source?.name, token.actor?.name, actor?.name, nameOf(actor)])) if (real) pairs.push([real, shown]);
    for (const src of [token._source?.texture?.src, token.actor?.img, actor?.img]) if (src) faces.add(src);
  }
  if (!pairs.length) return;
  const walk = document.createTreeWalker(html, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = hideNames(walk.currentNode.data, pairs);
    if (text !== walk.currentNode.data) walk.currentNode.data = text;
  }
  for (const img of html.querySelectorAll("img")) if (faces.has(img.getAttribute("src"))) img.src = veilFace();
}

/* ---------------------------------------- */
/*  On the map                              */
/* ---------------------------------------- */

/** A mark that only the GM sees, on whoever is veiled from the players. */
export function badge(token) {
  if (token.sardVeil && !token.sardVeil.destroyed) token.sardVeil.destroy();
  token.sardVeil = null;
  if (!veilOf(token.document) || isBlank(token.document) || !isGM()) return;
  const { width } = token.document.getSize(), size = Math.max(18, Math.min(width, canvas.dimensions.size) * 0.34);
  const mark = token.sardVeil = token.addChild(new PIXI.Graphics()), r = size / 2;
  // An eye with a line through it. Lines cost nothing to draw, where a letter would need a picture of its own on every token.
  mark.lineStyle(size * 0.07, 0xE4C68D, 1).beginFill(0x120D10, 0.92).drawCircle(r, r, r).endFill();
  mark.drawEllipse(r, r, r * 0.6, r * 0.36).beginFill(0xE4C68D, 1).drawCircle(r, r, r * 0.14).endFill().moveTo(r * 0.5, r * 1.5).lineTo(r * 1.5, r * 0.5);
  mark.eventMode = "none";
  mark.position.set(width - size * 0.8, -size * 0.2);
}

/** The veil went on or off: draw the token again, and whatever else spoke of it. */
function changed(token, changes) {
  if (!("flags" in changes)) return;
  const veil = veilOf(token), now = veil ? `v${veil.name}` : "";
  if (shown.get(token.uuid) === now || (!now && !shown.has(token.uuid))) return;
  if (now) shown.set(token.uuid, now); else shown.delete(token.uuid);
  // What the veil wrote over the token goes with it, before anyone draws it again.
  token.reset?.();
  token.object?.renderFlags.set({ redraw: true });
  for (const c of game.combat?.combatants ?? []) if (c.tokenId === token.id) c.reset?.();
  ui.sardTracker?.refresh();
  if (isGM()) return;
  for (const message of game.messages.contents.slice(-40)) if (tokensOf(message).includes(token)) ui.chat?.updateMessage?.(message);
}
/** What each veil was when it was last drawn, so that other changes to a token never redraw it. */
const shown = new Map();
const remember = scene => { for (const t of scene?.tokens ?? []) { const veil = veilOf(t); if (veil) shown.set(t.uuid, `v${veil.name}`); } };

export function registerVeil() {
  game.settings.register("sard", "veilFace", {
    name: "صورة الرمز المحجوب", hint: "ما يراه اللاعبون مكان صورة الرمز الذي حجبته. اتركه فارغًا لصورة سرد.",
    scope: "world", config: true, type: String, default: "", filePicker: "image",
    onChange: () => { for (const t of canvas.ready ? canvas.tokens.placeables : []) if (veilOf(t.document)) { t.document.reset(); t.renderFlags.set({ redraw: true }); } }
  });
  Hooks.on("updateToken", changed);
  Hooks.on("createToken", token => { if (veilOf(token)) shown.set(token.uuid, `v${veilOf(token).name}`); });
  Hooks.on("canvasReady", ({ scene }) => remember(scene));
  Hooks.on("renderChatMessageHTML", (message, html) => { try { maskCard(message, html); } catch (error) { fault(error, null); } });
}
