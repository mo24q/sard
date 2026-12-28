/** The ways into the GM's tools for tokens: the bar of the map, the menu of a token, and the keyboard. The tools themselves are fetched when first used. */
import { fault } from "./common.mjs";
import { isBlank, isNobody, setVeil, veilOf } from "./veil.mjs";

const tools = run => import("./crowd.mjs").then(run).catch(fault);
const selected = () => canvas.ready ? canvas.tokens.controlled.map(t => t.document) : [];

const faces = tokens => import("./faces.mjs").then(m => m.openFaces(tokens)).catch(fault);
const away = tokens => import("./dock.mjs").then(m => m.sendAway(tokens)).catch(fault);

/** The one button of the veil: whoever has a face is shown or veiled, and of the nameless it asks who they are. */
function flip(tokens) {
  const known = tokens.filter(t => !isBlank(t)), blank = tokens.filter(isBlank);
  if (known.length) setVeil(known, !known.some(veilOf)).catch(fault);
  else if (blank.length) faces(blank);
}

function onTokenHud(app, element) {
  const column = element.querySelector(".col.right");
  if (!game.user.isGM || !column) return;
  const token = app.document, all = () => { const list = selected(); return list.includes(token) ? list : [token]; };
  column.querySelectorAll(".sard-crowd").forEach(b => b.remove());
  const add = (icon, label, on, click) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: `control-icon sard-crowd${on ? " active" : ""}`, ariaLabel: label });
    button.dataset.tooltip = label;
    button.append(Object.assign(document.createElement("i"), { className: `fa-solid ${icon}`, inert: true }));
    button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); click(); });
    column.append(button);
  };
  const veiled = !!veilOf(token);
  if (!isBlank(token)) add("fa-masks-theater", veiled ? "اكشفه للاعبين" : "احجبه، فيصير مثل المجهولين", veiled, () => { setVeil(all(), !veiled).catch(fault); app.close(); });
  if (isNobody(token)) add("fa-user-tag", "من هو؟ اختر شخصيته", false, () => { const list = all(); app.close(); faces(list); });
  add("fa-comments", "اكتب له حوارًا", false, () => { if (!selected().includes(token)) token.object?.control({ releaseOthers: true }); app.close(); tools(m => m.openTalk()); });
  add("fa-person-walking-luggage", "انتقال: إلى درج الانتظار", false, () => { const list = all(); app.close(); away(list); });
}

export function registerCrowdBar() {
  const changed = () => Hooks.callAll("sard.drawers");
  game.settings.register("sard", "drawers", { scope: "world", config: false, type: Array, default: [], onChange: changed });
  game.settings.register("sard", "waiting", { scope: "world", config: false, type: Object, default: {}, onChange: changed });
  game.settings.register("sard", "dockFolded", { scope: "client", config: false, type: Boolean, default: false });
  Hooks.on("getSceneControlButtons", controls => {
    const group = controls.tokens?.tools;
    if (group) group.sardCrowd = { name: "sardCrowd", title: "رموز الخريطة", icon: "fa-solid fa-people-roof", order: 90, button: true, visible: game.user.isGM, onChange: () => tools(m => m.openCrowd()) };
  });
  Hooks.on("renderTokenHUD", onTokenHud);
  const gm = { restricted: true, precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY };
  game.keybindings.register("sard", "crowd", { ...gm, name: "نافذة رموز الخريطة", editable: [{ key: "KeyG" }], onDown: () => { tools(m => m.openCrowd()); return true; } });
  game.keybindings.register("sard", "veil", { ...gm, name: "احجب المحدد أو اكشفه، أو اختر من هو المجهول", editable: [{ key: "KeyG", modifiers: ["Shift"] }], onDown: () => { flip(selected()); return true; } });
  game.keybindings.register("sard", "away", { ...gm, name: "انتقال: المحدد إلى درج الانتظار", editable: [{ key: "KeyB", modifiers: ["Shift"] }], onDown: () => { const list = selected(); if (list.length) away(list); return true; } });
}
