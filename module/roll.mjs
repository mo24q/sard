/** The roll window, and the chat card of a plain stat or skill roll. */
import * as R from "./rules.mjs";
import { VICTIMS, choices, isGrave } from "./trauma.mjs";
import { contest, ownBonus, paidHurts, diceOf, chances, dodges, request } from "./engine.mjs";
import { tumble } from "./dice.mjs";
import { nameOf } from "./cards.mjs";

const { DialogV2 } = foundry.applications.api;
const path = name => `systems/sard/templates/${name}.hbs`;
const render = (name, data) => foundry.applications.handlebars.renderTemplate(path(name), data);
const { signed } = R;

const LEVELS = [4, 3, 2, 1, 0, -1, -2, -3, -4];
const EASE = [[10, "سهلة"], [15, "متوسطة"], [20, "صعبة"], [25, "شاقة"]];
const MODES = { public: ["للجميع", "fa-globe"], gm: ["للراوي", "fa-user-secret"], blind: ["للراوي وحده، ولا أراها", "fa-eye-slash"], self: ["لي وحدي", "fa-user"] };
const ASK = { skills: "تظهر قبل المهارات والسمات", all: "تظهر قبل كل رمية", never: "تظهر مع Shift فقط" };

export function registerRolls() {
  game.settings.register("sard", "trauma", {
    name: "الجروح والجنون والشروخ والنحس", hint: "من يصيبه ذلك حين يفقد نصف مورده دفعة واحدة. ورميات الموت للأبطال وحدهم.",
    scope: "world", config: true, type: String, choices: VICTIMS, default: "hero"
  });
  game.settings.register("sard", "traumaPaid", {
    name: "الدفع يشق صاحبه", hint: "من يدفع نصف ماناه أو حظه أو غيرهما في مرة واحدة يصيبه ما يصيب من فقدها. أوقفها ليبقى ذلك لما يُؤخذ منه غصبًا.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register("sard", "askRolls", {
    name: "نافذة الرمية", hint: "Shift مع أي ضغطة يفتح النافذة دائمًا، وCtrl يرمي فورًا بلا نافذة.",
    scope: "client", config: true, type: String, choices: ASK, default: "skills"
  });
  foundry.applications.handlebars.loadTemplates(["check", "line", "gains"].map(name => path(`parts/${name}`)));
  // Luck spent on one card changes what the others can still afford.
  Hooks.on("updateActor", (actor, changes) => {
    if (!foundry.utils.hasProperty(changes, "system.resources.luck")) return;
    for (const offer of document.querySelectorAll(`.sard .offer[data-payer="${actor.uuid}"]`)) afford(offer, actor);
  });
}

/** Shift always asks and Ctrl never does. Otherwise it is up to the setting. */
const wanted = (kind, event) => {
  if (event?.shiftKey) return true;
  if (event?.ctrlKey || event?.metaKey) return false;
  const setting = game.settings.get("sard", "askRolls");
  return setting === "all" || setting === kind;
};

/**
 * Ask how to roll.
 * @param {object} o
 * @param {{id: string, label: string, value: number, edge: number, parts: object[]}[]} o.choices  Bonuses to roll with; the first is the usual one
 * @param {number} [o.dc]     A difficulty already decided by the rules
 * @param {string} [o.shifts]    What raised or lowered that difficulty
 * @param {string} [o.hint]     Said under the parts
 * @param {boolean} [o.free]  The roller may set a difficulty and who sees the roll
 * @returns {Promise<{edge: number, extra: string, off: string[], choice: string, dc: number|null, mode: string}|null>}
 */
async function ask({ title, actor, note = "", choices, dc = null, vs = "", free = false, legend = "", shifts = "", hint = "" }) {
  const mode = game.settings.get("core", "messageMode");
  const content = await render("roll", {
    title, note, legend, shifts, hint, img: actor.img, dc, vs, free, ease: EASE.map(([n, label]) => ({ n, label })),
    choices: choices.map((c, i) => ({ ...c, bonus: signed(c.value), first: !i })), several: choices.length > 1,
    levels: LEVELS.map(n => ({ n, text: n ? signed(n) : "0", side: Math.sign(n), size: Math.abs(n) })),
    modes: Object.entries(MODES).map(([id, [label, icon]]) => ({ id, label, icon, on: id === mode || (id === "public" && !(mode in MODES)) }))
  });
  const read = form => {
    const { edge, extra, choice, dc: typed, mode: seen } = Object.fromEntries(new FormData(form));
    const n = Number.parseInt(R.digits(typed ?? ""));
    return { ...R.adjustment({ edge, extra, off: [...form.querySelectorAll("[data-part]:not(:checked)")].map(p => p.dataset.part) }), choice: choice ?? choices[0].id, dc: dc ?? (n > 0 ? n : null), mode: seen };
  };
  return DialogV2.wait({
    classes: ["sard", "sard-dialog", "sard-roll"], window: { title: "رمية" }, position: { width: 440 }, content, rejectClose: false,
    render: (event, dialog) => bind(dialog.element.querySelector("form") ?? dialog.element, choices, read),
    buttons: [{
      action: "roll", label: "ارمِ النرد", icon: "fa-solid fa-dice-d20", default: true,
      callback: (event, button) => read(button.form)
    }]
  });
}

/** Every number of the roll with its name. What they are is fixed, and anything else can be left out when it does not count this time. */
function listParts(box, parts, off = []) {
  const make = (tag, props, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
  box.replaceChildren(...parts.map(part => {
    const { kind, label, value } = part, fixed = kind === "base", id = R.partId(part), number = make("b", { dir: kind === "edge" ? "rtl" : "ltr", textContent: kind === "edge" ? R.edgeWord(value) : signed(value) });
    const chip = make(fixed ? "div" : "label", { className: `part ${kind}` });
    if (!fixed) {
      chip.dataset.tone = value < 0 ? "bad" : "good";
      chip.dataset.tooltip = "اضغط لتستثنيه من هذه الرمية";
      const input = make("input", { type: "checkbox", checked: !off.includes(id) });
      input.dataset.part = id;
      chip.append(input);
    }
    chip.append(make("span", {}, make("i", { className: kind === "edge" ? "fa-solid fa-dice-d20" : "" }), make("em", { textContent: label }), number));
    return chip;
  }));
}

/** Keep the formula and the odds in step with what is chosen. */
function bind(form, choices, read) {
  const $ = name => form.querySelector(`[data-show="${name}"]`);
  let listed = null;
  const extra = form.elements.extra, dc = form.elements.dc;
  const refresh = () => {
    let now;
    try { now = read(form); extra.setCustomValidity(""); } catch (error) { extra.setCustomValidity(error.message); }
    extra.classList.toggle("wrong", !now);
    if (!now) return;
    const choice = choices.find(c => c.id === now.choice);
    if (listed !== choice) listParts($("parts"), (listed = choice).parts, now.off);
    const { value, edge: own } = R.without(choice, now.off), edge = R.clampEdge(own + now.edge);
    $("bonus").textContent = signed(value);
    $("formula").textContent = R.d20Formula(value, edge, now.extra);
    const odds = $("odds");
    odds.hidden = !now.dc;
    if (!now.dc) return;
    const [low, high] = now.extra ? R.span(now.extra.replace(/^-/, "")).map(n => now.extra[0] === "-" ? -n : n) : [0, 0];
    const p = Math.round(R.chance(value + Math.floor((low + high) / 2), now.dc, edge) * 100);
    odds.style.setProperty("--p", p);
    odds.dataset.tone = p >= 60 ? "good" : p >= 35 ? "warn" : "bad";
    odds.querySelector("b").textContent = `${p}٪`;
    for (const chip of form.querySelectorAll("[data-dc]")) chip.classList.toggle("on", Number(chip.dataset.dc) === now.dc);
  };
  form.addEventListener("input", refresh);
  form.addEventListener("change", refresh);
  for (const b of form.querySelectorAll("[data-add]")) b.addEventListener("click", () => {
    const n = Number(R.digits(extra.value).replace("−", "-"));
    extra.value = String((Number.isFinite(n) ? n : 0) + Number(b.dataset.add));
    refresh();
  });
  for (const chip of form.querySelectorAll("[data-dc]")) chip.addEventListener("click", () => {
    dc.value = dc.value === chip.dataset.dc ? "" : chip.dataset.dc;
    refresh();
    if (!dc.value) chip.classList.remove("on");
  });
  refresh();
}

/* ---------------------------------------- */
/*  Plain rolls                             */
/* ---------------------------------------- */

/** Roll a stat or a skill, made by whoever clicked it. */
export async function rollBonus(actor, skill, stat, event = null) {
  const { system } = actor;
  if (R.isExtra(system) && !skill && !event?.shiftKey) return plainRoll(actor, system.statRoll(stat));
  const save = R.same(skill, R.SAVES[stat]), full = system.bonus("", stat);
  // A bare stat is an untrained try unless the roller says otherwise.
  const raw = [{ ...R.halved(full), id: "half", label: "غير متقن" }, { ...full, id: "full", label: "متقن" }];
  const usual = !skill ? { ...raw[0], label: full.label } : save ? system.save(stat) : system.bonus(skill, stat);
  let how = { edge: 0, extra: "", choice: "", dc: null, mode: undefined }, chosen = usual;
  if (!skill) chosen = { ...usual, label: `${usual.label} (${raw[0].label})` };
  if (wanted("skills", event)) {
    const home = save ? stat : Object.values(system.skills).find(s => R.same(s.name, skill))?.stat ?? stat;
    // A skill may be rolled with another stat when the scene calls for it.
    // It takes half of whichever stat it is rolled with, and a save takes all of it.
    const part = s => save ? R.statValue(system, s, system.mods) : R.half(R.statValue(system, s, system.mods));
    const others = Object.keys(R.STATS).filter(s => s !== home)
      .map(s => ({ ...usual, id: s, label: R.STATS[s], value: usual.value + part(s) - part(home), parts: [{ kind: "base", label: save ? R.STATS[s] : `نصف ${R.STATS[s]}`, value: part(s) }, ...usual.parts.slice(1)] }));
    const choices = !skill ? raw : [{ ...usual, id: home, label: R.STATS[home] }, ...others];
    how = await ask({ title: usual.label, actor, note: actor.token?.name ?? nameOf(actor), choices, free: true, legend: skill ? "بأي سمة؟" : "هل يتقن ما يحاوله؟" });
    if (!how) return null;
    chosen = { ...usual, ...choices.find(c => c.id === how.choice), label: usual.label };
    if (!skill) chosen.label += ` (${raw.find(c => c.id === how.choice).label})`;
    else if (how.choice !== home) chosen.label += ` (${R.STATS[how.choice]})`;
  }
  const { value, edge, parts } = R.joined(R.without(chosen, how.off), [{ kind: "edge", label: "في النافذة", value: how.edge }]);
  const check = {
    actor: actor.uuid, name: actor.token?.name ?? nameOf(actor), img: actor.img, label: chosen.label, dc: how.dc,
    value, edge: R.clampEdge(edge), parts, slip: chosen.slip, extra: how.extra, mark: R.markPath(system, skill), save
  };
  return throwOut(actor, check, how.mode);
}

/** Whoever is not a hero throws a stat at once, with nothing asked. Shift asks as usual. */
export const plainRoll = (actor, { label, value, edge, slip, parts }) => throwOut(actor, { actor: actor.uuid, name: actor.token?.name ?? nameOf(actor), img: actor.img, label, dc: null, value, edge: R.clampEdge(edge), slip, parts, extra: "", mark: null, save: false });

async function throwOut(actor, check, mode) {
  const { roll, content, success } = await throwCheck(check);
  const message = await ChatMessage.implementation.create({
    rolls: [roll], content, sound: CONFIG.sounds.dice, flags: { sard: { check } },
    speaker: ChatMessage.implementation.getSpeaker({ actor, alias: actor.token?.name ?? nameOf(actor) })
  }, { messageMode: mode ?? game.settings.get("core", "messageMode") });
  if (success) {
    // The tick would tell the result before the dice do.
    await Promise.race([game.dice3d?.waitFor3DAnimationByMessageID?.(message?.id), new Promise(done => setTimeout(done, game.dice3d ? 5000 : 0))]);
    await mark(actor, check.mark);
  }
  return message;
}

/** Tick a skill or a save that succeeded. */
async function mark(actor, path) {
  if (path && actor.isOwner && foundry.utils.getProperty(actor, path) === false) await actor.update({ [path]: true });
}

async function throwCheck(check) {
  const roll = await new Roll(R.d20Formula(check.value, check.edge, check.extra)).evaluate();
  const { roll: before } = check;
  check.roll = { ...diceOf(roll, { label: check.label, bonus: check.value, edge: check.edge, slip: check.slip, parts: check.parts }), dc: check.dc, by: game.user.id };
  if (before) Object.assign(check.roll, { pushed: true, first: before.total });
  // Without a difficulty only a 20 or a 1 speaks for itself; the table judges the rest.
  if (check.dc || check.roll.best || check.roll.worst) R.judge(check.roll, check.dc);
  return { roll, success: !!check.roll.success, content: await face(check) };
}

const face = check => render("check", { ...check, check: check.roll, canMark: !check.roll.judged && !!check.mark });

/** Throw a skill once more, as a pushed roll: the new result stands, and failing it is a critical failure. */
async function pushCheck(message) {
  const check = foundry.utils.deepClone(message.flags.sard.check), actor = await fromUuid(check.actor);
  const { roll, content, success } = await throwCheck(check);
  await tumble([roll], { actor, like: message });
  await message.update({ rolls: [roll], content, "flags.sard.check": check });
  if (success) await mark(actor, check.mark);
}

/** Pay luck for exactly what is missing. */
async function luckCheck(message, { grade, cost }) {
  const check = foundry.utils.deepClone(message.flags.sard.check), actor = await fromUuid(check.actor);
  const { value } = actor.system.resources.luck;
  if (value < cost) throw new Error(`حظ ${nameOf(actor)} ${value}، والمطلوب ${cost}`);
  await actor.update({ "system.resources.luck.value": value - cost }, { sard: { numbers: { luck: -cost } } });
  if (paidHurts() && isGrave(value, actor.system.resources.luck)) await request("strain", { actor: actor.uuid, resource: "luck", before: value });
  R.lucky(check.roll, cost);
  await message.update({ content: await face(check), "flags.sard.check": check });
  if (check.roll.success) await mark(actor, check.mark);
}

/** Whoever threw the dice is offered to change them, and the GM sees every offer. A throw nobody asked for belongs to the player of the character. */
const threw = (roll, actor) => game.user.isGM || (roll.by ? roll.by === game.user.id : !!actor?.isOwner);

/** What an amount of luck buys whoever rolled, or whoever was hit. */
export const wordsOf = (grade, escape) => escape ? { 1: "لتخفيفها إلى إصابة عادية", 0: "لتخطئك", "-1": "لنجاح حاسم، فلا ضرر" }[grade] : grade > 1 ? "لنجاح حاسم" : "لتنجح";

/** Say whether the character has the luck this offer costs. */
function afford(offer, actor) {
  const { value } = actor.system.resources.luck, short = value < Number(offer.dataset.cost);
  offer.classList.toggle("poor", short);
  offer.setAttribute("aria-disabled", short);
  offer.dataset.tooltip = short ? `لا يكفي حظك، ومعك ${value}` : `يبقى من حظك ${value - Number(offer.dataset.cost)}`;
}

/**
 * Put under a check what its roller may still do about it.
 * @param {HTMLElement} check
 * @param {object} o
 * @param {Actor} o.actor                                  Who pays
 * @param {{grade: number, cost: number}[]} o.offers      What luck can buy
 * @param {(offer: object) => Promise} o.pay
 * @param {boolean} [o.escape]                            It is whoever was hit who pays, to be missed
 * @param {(() => Promise)|null} [o.push]                Throw again, when that is allowed
 */
function offerUnder(check, { actor, offers, pay, push = null, escape = false }) {
  // Someone who never had luck is not teased with its price.
  if (!actor.system.resources.luck.max && !actor.system.resources.luck.value) offers = [];
  if (!check || (!offers.length && !push)) return;
  const row = document.createElement("div");
  row.className = "offers";
  // The GM looks over the shoulder of a player, so the offer says whose it is.
  if (escape || game.user.isGM && actor.hasPlayerOwner) row.append(Object.assign(document.createElement("small"), { className: "whose", textContent: escape ? `${nameOf(actor)} يستطيع الإفلات` : `يظهر لـ ${nameOf(actor)}` }));
  const add = (html, run) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "offer", innerHTML: html });
    button.addEventListener("click", async () => {
      if (button.classList.contains("poor")) return void ui.notifications.warn(button.dataset.tooltip);
      for (const b of row.children) b.disabled = true;
      try { await run(); } catch (error) { ui.notifications.warn(error.message); }
      for (const b of row.children) b.disabled = false;
    });
    row.append(button);
    return button;
  };
  for (const offer of offers) {
    const button = add(`<i class="fa-solid fa-clover"></i>ادفع <b>${offer.cost}</b><span>${wordsOf(offer.grade, escape)}</span>`, () => pay(offer));
    button.setAttribute("aria-label", `ادفع ${offer.cost} من الحظ ${wordsOf(offer.grade, escape)}`);
    Object.assign(button.dataset, { cost: offer.cost, payer: actor.uuid });
    button.classList.toggle("crit", offer.grade > 1);
    afford(button, actor);
  }
  if (push) {
    const button = add('<i class="fa-solid fa-dice-d20"></i><span>أعد الرمي</span><small>والفشل حرج</small>', push);
    button.classList.add("push");
    button.dataset.tooltip = "مرة واحدة. تُعتمد الرمية الجديدة، وإن فشلت فهي إخفاق حرج";
  }
  check.after(row);
}

/** The same offers on the card of an ability, or of an effect someone tries to shake off. */
export function bindUsage(message, html) {
  const { state } = message.system, sections = html.querySelectorAll(".sard-card > section");
  for (const { index, payer, roll, offers, push } of chances(state)) {
    const actor = fromUuidSync(payer);
    if (!actor || !threw(roll, actor)) continue;
    const check = index === null ? html.querySelector(".sard-card > .check") : sections[index]?.querySelector(".check");
    const ask = (action, more) => request(action, { message: message.id, index, ...more });
    offerUnder(check, { actor, offers, pay: ({ grade }) => ask("luck", { grade }), push: push ? () => ask("push") : null });
  }
  // Whoever was hit has the last word, for as much luck as it takes.
  for (const { index, payer, offers } of dodges(state)) {
    const actor = fromUuidSync(payer);
    if (actor?.isOwner) offerUnder(sections[index]?.querySelector(".check"), { actor, offers, escape: true, pay: ({ grade }) => request("dodge", { message: message.id, index, grade }) });
  }
}

export function bindCheck(message, html) {
  const tick = html.querySelector("[data-sard-mark]");
  const { check } = message.flags.sard, actor = fromUuidSync(check.actor);
  if (tick) {
    if (!actor?.isOwner || foundry.utils.getProperty(actor, check.mark) !== false) tick.remove();
    else tick.addEventListener("click", async () => { tick.remove(); await mark(actor, check.mark); });
  }
  const { roll } = check;
  if (!roll || !actor?.isOwner || !message.isContentVisible || !threw(roll, actor)) return;
  // A critical failure is past saving, and a save has no second try.
  const push = !check.save && !roll.pushed && !roll.luck && !roll.success && !(roll.grade < 0);
  offerUnder(html.querySelector(".check"), { actor, offers: R.bargains(roll), pay: offer => luckCheck(message, offer), push: push ? () => pushCheck(message) : null });
}

/* ---------------------------------------- */
/*  Rolls inside an ability                 */
/* ---------------------------------------- */

/** Offer the window before an attack or a test. Undefined means nothing to add, null means cancelled. */
export async function askAttack(actor, item, targets, event) {
  const { check } = item.system;
  if (check.kind === "none" || !wanted("attacks", event)) return undefined;
  const other = targets.length === 1 && check.kind === "attack" ? (await fromUuid(targets[0])) : null;
  const opponent = other?.actor ?? other;
  const { bonus, dc, vs, shifts = [] } = opponent ? contest(item.system, actor, opponent)
    : { bonus: ownBonus(item.system, actor), dc: check.kind === "test" ? check.dc : null, vs: "" };
  const how = await ask({
    title: item.name, actor, note: opponent ? `${bonus.label} على ${other.name}` : bonus.label, dc, vs: vs ? `${vs} عند خصمك` : "الصعوبة", shifts: R.partsText(shifts),
    hint: !opponent && check.kind === "attack" ? "ما على خصمك يُضاف حين تختاره." : "", choices: [{ id: "own", ...bonus }]
  });
  return how && { edge: how.edge, extra: how.extra, ...how.off && { off: how.off } };
}

/** The GM decides what becomes of an injury: as rolled, another one, a matter for the story, or nothing at all. */
export function bindWounds(message, html) {
  for (const box of html.querySelectorAll(".decide")) {
    if (!game.user.isGM || message.system.state.undone) { box.remove(); continue; }
    box.parentElement.querySelector(".pending")?.remove();
    const select = box.querySelector("select"), { wound, resource, pick } = box.dataset;
    for (const { label, list } of choices(resource)) {
      const group = Object.assign(document.createElement("optgroup"), { label });
      for (const { id, name } of list) group.append(new Option(name, id, id === pick, id === pick));
      select.append(group);
    }
    const said = box.parentElement.querySelector("small"), words = Object.fromEntries(choices(resource).flatMap(g => g.list).map(c => [c.id, c.text]));
    select.addEventListener("change", () => { said.textContent = words[select.value]; });
    for (const button of box.querySelectorAll("button")) button.addEventListener("click", async () => {
      button.disabled = true;
      if (!await request("wound", { message: message.id, wound, how: button.dataset.how, pick: select.value })) button.disabled = false;
    });
  }
}

/** Someone pressed a button on a card or on the prompt that stands for it. */
export async function answer(button, message, { action, index, item, grade, helper = null, open = false, who = null }) {
  // A spell woven on the spot is chosen first, in the casting window.
  if (open) return void (await import("./spellbook.mjs")).openReply(fromUuidSync(who), item, { message: message.id, index, helper });
  button.disabled = true;
  if (!await request(action, { message: message.id, index, item, grade, helper })) button.disabled = false;
}
