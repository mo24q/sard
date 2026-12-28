/** What the table waits for from you, in front of you: a roll for your life, or a blow you may still answer or escape. The chat holds the same buttons. */
import { openAsks } from "./engine.mjs";
import { answer, wordsOf } from "./roll.mjs";
import { maskCard } from "./veil.mjs";

/** How far back a card may be and still ask for something. */
const RECENT = 40;
/** Blows whose owner said they will not answer, on this screen. */
const ignored = new Set();

/** Whoever would answer: the one who was hurt, or a friend beside them. */
const answerer = ({ target, helper = null }) => helper === null ? target : target.helpers[helper];
/** In a fight one reaction a round is the custom, so the panel stops asking after it. The card still allows more. */
const spent = ask => !!game.combat?.started && !!fromUuidSync(answerer(ask).actor)?.system.turn.reaction;
const idOf = ({ message, index, counter = false, gain = false, helper = null }) => `${message.id} ${index} ${counter} ${gain} ${helper}`;

function row(ask) {
  const { message, index, target, state, reply, theirs, reactions = target.reactions, dodges = [], counter = false, gain = false, helper = null } = ask, friend = helper !== null, me = answerer(ask);
  const el = document.createElement("article"), text = document.createElement("div"), tools = document.createElement("span");
  el.className = `ask ${gain ? "gain" : reply ? "reply" : "roll"}${theirs ? " theirs" : ""}`;
  const say = (tag, textContent) => text.append(Object.assign(document.createElement(tag), { textContent }));
  if (gain) say("b", theirs ? `حاسم لـ ${state.actorName}` : "نجاح حاسم! اختر ما يفعله");
  else if (state.kind === "death") say("b", theirs ? `${target.name} بين الحياة والموت` : "ارم رمية الموت");
  else if (counter) say("b", theirs ? `${target.name} يستطيع الرد على السحر` : `${state.actorName} يلقي ${state.name}`);
  else if (friend) say("b", theirs ? `${me.name} يستطيع أن يحمي ${target.name}` : `${target.name} أُصيب${target.dealt ? ` بـ ${target.dealt}` : ""}`);
  else if (reply) say("b", theirs ? `${target.name} يستطيع الرد` : `${target.roll?.success === false ? "أخطأتك" : "أصابتك"} «${state.name}»${target.dealt ? ` بـ ${target.dealt}` : ""}`);
  say("small", gain ? `${state.name}${target.name && target !== state ? ` على ${target.name}` : ""}` : state.kind === "death" ? state.notes.join(" · ") : counter ? theirs ? `ألقى ${state.actorName} «${state.name}»` : "هل ترد عليها؟" : friend ? theirs ? `أصابته «${state.name}» بـ ${target.dealt}` : `«${state.name}» من ${state.actorName}. هل تحميه؟` : reply ? theirs ? `أصابته «${state.name}» بـ ${target.dealt}` : dodges.length ? `رمى ${state.actorName} ${target.roll.total}، ودفاعك ${target.roll.dc}` : "هل ترد عليها؟" : "");
  const add = (label, data, img = null, tip = "") => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "primary" });
    if (img) button.append(Object.assign(document.createElement("img"), { src: img, alt: "" }));
    button.append(label);
    if (tip) button.dataset.tooltip = tip;
    button.addEventListener("click", () => answer(button, message, { index, ...data }));
    tools.append(button);
  };
  if (gain) for (const g of target.gains) add(g.label, { action: "gain", item: g.id }, null, g.tip);
  else if (reply) {
    for (const r of reactions) add(r.name, { action: counter ? "counter" : "react", item: r.id, helper, open: r.open, who: me.actor }, r.img);
    for (const { cost, grade } of dodges) add(`${cost} حظ ${wordsOf(grade, true)}`, { action: "dodge", grade });
  }
  else add(theirs ? "ارم عنه" : "ارم", { action: "roll" });
  if (reply || gain) {
    const close = Object.assign(document.createElement("button"), { type: "button", className: "glyph", ariaLabel: "تجاهل" });
    close.append(Object.assign(document.createElement("i"), { className: "fa-solid fa-xmark" }));
    close.addEventListener("click", () => { ignored.add(idOf(ask)); draw(); });
    tools.append(close);
  }
  el.append(Object.assign(document.createElement("img"), { src: state.img, alt: "" }), text, tools);
  maskCard(message, el);
  return el;
}

function draw() {
  let panel = document.getElementById("sard-asks");
  const asks = openAsks(game.messages.contents.slice(-RECENT), game.user).filter(a => !ignored.has(idOf(a)) && !(a.reply && spent(a) && !a.dodges?.length))
    .map(a => a.dodges && spent(a) ? { ...a, reactions: [] } : a);
  if (!asks.length) return void panel?.remove();
  if (!panel) {
    panel = Object.assign(document.createElement("aside"), { id: "sard-asks", className: "sard", dir: "rtl" });
    (document.getElementById("interface") ?? document.body).append(panel);
  }
  panel.replaceChildren(...asks.slice(-5).map(row));
}

export function registerPrompts() {
  const refresh = foundry.utils.debounce(draw, 60);
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage", "updateCombat", "deleteCombat"]) Hooks.on(hook, refresh);
  // Of all that changes about someone, only a reaction they spent matters here.
  Hooks.on("updateActor", (actor, changes) => { if (changes.system?.turn) refresh(); });
  Hooks.once("ready", refresh);
}
