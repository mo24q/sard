/** The ways into a chase, for the GM and the players. The window itself is fetched when there is something to show. */
import { edge, fault, whenReady } from "./common.mjs";

const open = () => import("./chasewindow.mjs").then(m => m.openChase()).catch(fault);
const shown = () => !!game.settings.get("sard", "chase").shown;
const mayOpen = () => game.user.isGM || shown();
let was = false;

/** A tab at the edge of a player's screen, so a window they closed can be found again. */
function tab() {
  const old = document.getElementById("sard-chase-tab");
  if (game.user.isGM || !shown()) return void old?.remove();
  if (old) return;
  const button = Object.assign(document.createElement("button"), { id: "sard-chase-tab", type: "button", textContent: "المطاردة" });
  button.prepend(Object.assign(document.createElement("i"), { className: "fa-solid fa-person-running", inert: true }));
  button.addEventListener("click", open);
  edge(button);
}

function changed() {
  Hooks.callAll("sard.chase");
  tab();
  // Players see it the moment it is shown, and what they closed after that stays closed.
  if (shown() && !was && !game.user.isGM) open();
  was = shown();
}

export function registerChase() {
  game.settings.register("sard", "chase", { scope: "world", config: false, type: Object, default: {}, onChange: () => { if (game.ready) changed(); } });
  Hooks.on("getSceneControlButtons", controls => {
    const group = controls.tokens?.tools;
    if (group) group.sardChase = { name: "sardChase", title: "المطاردة", icon: "fa-solid fa-person-running", order: 91, button: true, visible: game.user.isGM, onChange: open };
  });
  game.keybindings.register("sard", "chase", { name: "نافذة المطاردة", editable: [{ key: "KeyJ" }], precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY, onDown: () => { if (!mayOpen()) return false; open(); return true; } });
  whenReady(changed);
}
