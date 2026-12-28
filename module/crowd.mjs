/** The GM's window for maps with many tokens: find and select them, keep them in groups, veil them, make them talk, and take them elsewhere. */
import { act } from "./sheets.mjs";
import { sure } from "./common.mjs";
import { sendAway } from "./dock.mjs";
import { openFaces } from "./faces.mjs";
import { isBlank, maskName, setVeil, veilOf } from "./veil.mjs";
import { talksOf } from "./talks.mjs";
import { gather, placeAt } from "./carry.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const TABS = { tokens: "الرموز", talks: "الحوارات", spots: "المواضع" };
const FILTERS = { "": "الكل", chosen: "المحدد", blank: "بلا صورة", veiled: "المحجوب", hidden: "المخفي", mine: "أبطال اللاعبين" };
/** Things people say when nobody in particular is listening. */
const READY = {
  سوق: ["تفضل، تفضل! البضاعة وصلت اليوم", "بكم هذا؟", "هذا آخر سعر عندي", "لا تلمس إن لم تشتر", "كان أرخص الأسبوع الماضي", "طازج! طازج!", "احفظ كيسك، اللصوص كثير"],
  حانة: ["كأس أخرى هنا!", "سمعت ما حدث على الطريق؟", "لا، هذه المرة أنت تدفع", "غنّ لنا شيئًا!", "ذاك الجالس في الزاوية لم يتكلم منذ جاء", "أقسم أن هذا ما رأيته"],
  حراس: ["كل شيء هادئ", "متى تنتهي نوبتنا؟", "سمعتَ شيئًا؟", "ابق متيقظًا", "القائد في مزاج سيئ اليوم", "تحرك، لا تقف هنا"],
  خوف: ["أغلقوا الأبواب قبل الغروب", "لا تنطق اسمه", "لم يعد أحد ممن ذهبوا", "أنت أيضًا سمعته، صحيح؟", "علينا أن نرحل من هنا"]
};
const escape = text => foundry.utils.escapeHTML(String(text));
const selected = () => canvas.ready ? canvas.tokens.controlled.map(t => t.document) : [];
const chosen = () => { const list = selected(); if (!list.length) throw new Error("حدد رموزًا أولًا، من هنا أو من الخريطة"); return list; };
const patch = (tokens, change) => tokens[0].parent.updateEmbeddedDocuments("Token", tokens.map(t => ({ _id: t.id, ...change(t) })));
const bandOf = token => token.flags?.sard?.band ?? "";
const spotsOf = scene => scene?.flags?.sard?.spots ?? {};

/** What each speaker is called in the editor. Several of one name are numbered. */
export function callThem(tokens) {
  const count = {}, all = tokens.reduce((n, t) => (n[t.name] = (n[t.name] ?? 0) + 1, n), {});
  return tokens.map(t => ({ id: t.id, name: all[t.name] > 1 ? `${t.name} ${count[t.name] = (count[t.name] ?? 0) + 1}` : t.name }));
}

const askText = (title, label, value = "", placeholder = "") => DialogV2.prompt({
  classes: ["sard", "sard-dialog"], rejectClose: false, window: { title },
  content: `<label>${label} <input type="text" name="text" maxlength="60" autofocus value="${escape(value)}" placeholder="${escape(placeholder)}"></label>`,
  ok: { label: "تم", callback: (event, button) => button.form.elements.text.value.trim() }
});

class Crowd extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-crowd", classes: ["sard", "crowd-window"], position: { width: 480, height: 640 },
    window: { title: "رموز الخريطة", icon: "fa-solid fa-people-roof", resizable: true },
    actions: {
      page: act(function (el) { this.tab = el.dataset.page; this.draft = null; return this.render(); }),
      filter: act(function (el) { this.filter = el.dataset.filter; return this.render(); }),
      pick(event, el) {
        const token = canvas.tokens.get(el.dataset.id);
        if (!token) return;
        if (event.ctrlKey || event.metaKey || event.shiftKey) { if (token.controlled) token.release(); else token.control({ releaseOthers: false }); }
        else { token.control({ releaseOthers: true }); canvas.animatePan({ ...token.center, duration: 300 }); }
      },
      band: act(function (el) { this.#take(canvas.scene.tokens.filter(t => bandOf(t) === el.dataset.band)); }),
      all: act(function () { this.#take(this.#seen()); }),
      none: act(function () { canvas.tokens.releaseAll(); }),
      veil: act(function () { return setVeil(chosen(), true); }),
      unveil: act(async function () {
        const list = chosen(), veiled = list.filter(t => veilOf(t) && !isBlank(t)), blank = list.filter(isBlank);
        if (!veiled.length && !blank.length) throw new Error("ليس في المحدد رمز محجوب");
        if (veiled.length) await setVeil(veiled, false);
        // The nameless have no one under the veil, so ask who each is.
        if (blank.length) await openFaces(blank);
      }),
      call: act(async function () {
        const list = chosen(), name = await askText("اسمه عند اللاعبين", "يظهر لهم باسم", veilOf(list[0])?.name ?? "", maskName(null));
        if (typeof name === "string") await setVeil(list, true, name);
      }),
      hide: act(function () { return patch(chosen(), () => ({ hidden: true })); }),
      show: act(function () { return patch(chosen(), () => ({ hidden: false })); }),
      name: act(async function () {
        const list = chosen(), name = await askText("مجموعة على الخريطة", "اسمها", bandOf(list[0]), "حراس البوابة");
        if (typeof name === "string") await patch(list, () => ({ "flags.sard.band": name || _del }));
      }),
      carry: act(function () { return sendAway(chosen()); }),
      face: act(function () { return openFaces(chosen()); }),
      gather: act(function () { const list = chosen(); placeAt("اجمعهم", at => gather(list, at)); }),

      talk: act(function () {
        const list = chosen(), [a, b = a] = list;
        this.tab = "talks";
        const order = list.length > 4 ? "random" : "turns";
        this.draft = { id: foundry.utils.randomID(), name: "", order, gap: order === "random" ? 6 : 1, rest: 20, loop: true, reach: 0, tokens: list.map(t => t.id), lines: [{ who: a.id, text: "" }, { who: b.id, text: "" }] };
        return this.render();
      }),
      edit: act(function (el) { const { id } = el.dataset; this.draft = { id, ...foundry.utils.deepClone(talksOf(canvas.scene)[id]) }; return this.render(); }),
      play: act(function (el) {
        const { id } = el.dataset, { on } = talksOf(canvas.scene)[id];
        return canvas.scene.update({ [`flags.sard.talks.${id}.on`]: !on, [`flags.sard.talks.${id}.since`]: game.time.serverTime });
      }),
      drop: act(async function (el) {
        const { id, kind } = el.dataset, { name } = canvas.scene.flags.sard[kind][id];
        if (await sure("حذف", `حذف «${escape(name)}»؟`)) await canvas.scene.update({ [`flags.sard.${kind}.${id}`]: _del });
      }),
      line: act(function () { return this.#addLine(this.draft.lines.length - 1); }),
      unline: act(function (el) { this.draft.lines.splice(Number(el.dataset.index), 1); return this.render(); }),
      ready: act(function (el) {
        const said = this.draft.lines.filter(l => l.text.trim());
        this.draft.lines = [...said, ...READY[el.dataset.set].filter(t => !said.some(l => l.text === t)).map(text => ({ who: this.draft.tokens[0], text }))];
        return this.render();
      }),
      cancel: act(function () { this.draft = null; return this.render(); }),
      save: act(async function () {
        const { id, ...talk } = this.draft, lines = talk.lines.filter(l => l.text.trim()).map(l => ({ who: l.who, text: l.text.trim() }));
        if (!lines.length) throw new Error("اكتب سطرًا واحدًا على الأقل");
        const name = talk.name.trim() || `${lines[0].text.slice(0, 28)}${lines[0].text.length > 28 ? "…" : ""}`;
        await canvas.scene.update({ [`flags.sard.talks.${id}`]: { ...talk, name, lines, on: true, since: game.time.serverTime } });
        this.draft = null;
        return this.render();
      }),

      spot: act(async function () {
        const name = await askText("موضع جديد", "اسمه", "", "بوابة المدينة");
        if (!name) return;
        placeAt(name, at => canvas.scene.update({ [`flags.sard.spots.${foundry.utils.randomID()}`]: { name, x: Math.round(at.x), y: Math.round(at.y), scale: canvas.stage.scale.x } }));
      }),
      go: act(function (el) { const { x, y, scale } = this.#spot(el); return canvas.animatePan({ x, y, scale, duration: 400 }); }),
      look: act(function (el) {
        const { x, y } = this.#spot(el);
        return canvas.ping({ x, y }, { pull: true, style: CONFIG.Canvas.pings.types.PULL });
      }),
      here: act(function (el) { return gather(chosen(), this.#spot(el)); })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/crowd.hbs", scrollable: [".crowd-list"] } };

  tab = "tokens";
  filter = "";
  query = "";
  /** The talk being written. */
  draft = null;
  saving = Promise.resolve();
  #hooks = [];
  #focus = null;

  #spot(el) { return spotsOf(canvas.scene)[el.dataset.id]; }

  /** Another selection only lights other rows: a map of hundreds is not listed anew for every click. */
  #mark() {
    if (!this.rendered) return;
    if (this.tab !== "tokens" || this.filter === "chosen") return this.refresh();
    for (const row of this.element.querySelectorAll(".crowd-one")) row.setAttribute("aria-pressed", !!canvas.tokens.get(row.dataset.id)?.controlled);
    const count = this.element.querySelector(".crowd-tools p b");
    if (count) count.textContent = selected().length;
  }

  /** Select all of these on the map, and none besides. */
  #take(tokens) {
    canvas.tokens.releaseAll();
    for (const t of tokens) t.object?.control({ releaseOthers: false });
  }

  /** The tokens listed now. */
  #seen() {
    const words = this.query.trim().split(/\s+/).filter(Boolean), kept = {
      chosen: t => t.object?.controlled, blank: isBlank, veiled: t => veilOf(t) && !isBlank(t), hidden: t => t.hidden, mine: t => t.actor?.hasPlayerOwner
    }[this.filter] ?? (() => true);
    return canvas.scene.tokens.filter(t => kept(t) && words.every(w => `${t.name} ${bandOf(t)} ${veilOf(t)?.name ?? ""}`.includes(w)));
  }

  async _prepareContext(options) {
    const context = Object.assign(await super._prepareContext(options), { tab: this.tab, tabs: Object.entries(TABS).map(([id, label]) => ({ id, label, on: id === this.tab })) });
    if (!canvas.ready || !canvas.scene) return Object.assign(context, { empty: true });
    const { scene } = canvas;
    if (this.tab === "tokens") {
      const rows = this.#seen().map(t => ({
        id: t.id, name: t.name, img: t._source.texture.src, band: bandOf(t), on: !!t.object?.controlled, hidden: t.hidden, veiled: !!veilOf(t), shown: maskName(t)
      })).sort((a, b) => a.name.localeCompare(b.name, "ar", { numeric: true }));
      const groups = [...Map.groupBy(rows, r => r.band)].map(([name, list]) => ({ name, list, count: list.length })).sort((a, b) => !a.name - !b.name || a.name.localeCompare(b.name, "ar"));
      const now = selected();
      return Object.assign(context, {
        tokens: true, groups, query: this.query, filters: Object.entries(FILTERS).map(([id, label]) => ({ id, label, on: id === this.filter })),
        count: now.length, whole: scene.tokens.size
      });
    }
    if (this.tab === "spots") return Object.assign(context, { spots: Object.entries(spotsOf(scene)).map(([id, s]) => ({ id, name: s.name })), spotTab: true, count: selected().length });
    const { draft } = this;
    if (draft) {
      const who = callThem(draft.tokens.map(id => scene.tokens.get(id)).filter(Boolean)), pick = (list, value) => list.map(([id, label]) => ({ id, label, on: String(id) === String(value) }));
      return Object.assign(context, {
        draft, random: draft.order === "random", ready: Object.keys(READY), who: who.map(w => w.name).join("، "),
        lines: draft.lines.map((l, index) => ({ index, text: l.text, who: who.map(w => ({ ...w, on: w.id === l.who })) })),
        orders: pick([["turns", "بالترتيب"], ["random", "أي واحد يقول أي سطر"]], draft.order),
        gaps: pick([[0, "بلا صمت"], [1, "ثانية"], [3, "3 ثوان"], [6, "6 ثوان"], [12, "12 ثانية"], [25, "25 ثانية"]], draft.gap),
        rests: pick([[5, "5 ثوان"], [20, "20 ثانية"], [60, "دقيقة"], [180, "3 دقائق"], [600, "10 دقائق"], ["once", "لا يتكرر"]], draft.loop ? draft.rest : "once"),
        reaches: pick([[0, "كل من يرى المتكلم"], [15, "من على بعد 15 قدمًا"], [30, "من على بعد 30 قدمًا"], [60, "من على بعد 60 قدمًا"]], draft.reach)
      });
    }
    return Object.assign(context, {
      talks: Object.entries(talksOf(scene)).map(([id, t]) => {
        const who = [...new Set(t.order === "random" ? t.tokens : t.lines.map(l => l.who))], here = who.filter(w => scene.tokens.has(w));
        return { id, name: t.name, on: t.on, lost: here.length < who.length, who: callThem(here.map(w => scene.tokens.get(w))).slice(0, 4).map(w => w.name).join("، ") + (here.length > 4 ? ` و${here.length - 4} غيرهم` : ""), lines: t.lines.length };
      }), talkTab: true, count: selected().length
    });
  }

  /** A new line after this one, for whoever answers the one before. */
  #addLine(after, texts = [""]) {
    const { lines, tokens } = this.draft;
    // An empty line that is already waiting there is the next one.
    if (texts.length === 1 && !texts[0] && lines[after + 1]?.text === "") { this.#focus = after + 1; return this.render(); }
    let at = after;
    for (const text of texts) {
      const who = tokens[(tokens.indexOf(lines[at]?.who) + 1) % tokens.length];
      lines.splice(++at, 0, { who, text });
    }
    this.#focus = at;
    return this.render();
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { element } = this, search = element.querySelector("[name=query]");
    search?.addEventListener("input", foundry.utils.debounce(async () => {
      this.query = search.value;
      const { selectionStart: at } = search;
      await this.render();
      const next = this.element.querySelector("[name=query]");
      next?.focus();
      next?.setSelectionRange(at, at);
    }, 200));
    if (!this.draft) return;
    const set = { name: v => v, order: v => v, gap: Number, reach: Number };
    for (const el of element.querySelectorAll("[data-draft]")) el.addEventListener("change", () => {
      const { draft: key } = el.dataset;
      if (key === "rest") { this.draft.loop = el.value !== "once"; if (this.draft.loop) this.draft.rest = Number(el.value); }
      else this.draft[key] = set[key](el.value);
      if (key === "order") this.render();
    });
    // Many bear one name, so the one whose line it is lights up on the map.
    const show = id => { for (const t of canvas.tokens.placeables) if (t.hover !== (t.id === id)) { t.hover = t.id === id; t.renderFlags.set({ refreshState: true }); } };
    for (const row of element.querySelectorAll("[data-line]")) {
      const index = Number(row.dataset.line), line = this.draft.lines[index], input = row.querySelector("input"), select = row.querySelector("select");
      select?.addEventListener("change", () => { line.who = select.value; show(line.who); });
      row.addEventListener("focusin", () => show(line.who));
      input.addEventListener("input", () => { line.text = input.value; });
      input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); this.#addLine(index); } });
      input.addEventListener("paste", event => {
        const [first, ...rest] = event.clipboardData.getData("text").split(/\r?\n/).map(t => t.trim()).filter(Boolean);
        if (!rest.length) return;
        event.preventDefault();
        line.text = first;
        this.#addLine(index, rest);
      });
      if (this.#focus === index) input.focus();
    }
    this.#focus = null;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const again = () => this.refresh();
    this.#hooks = [["controlToken", Hooks.on("controlToken", foundry.utils.debounce(() => this.#mark(), 40))]];
    this.#hooks.push(...["createToken", "deleteToken", "canvasReady"].map(name => [name, Hooks.on(name, again)]));
    // A step changes nothing that is listed here.
    this.#hooks.push(["updateToken", Hooks.on("updateToken", (token, changes) => { if (["name", "hidden", "flags", "texture"].some(k => k in changes)) again(); })]);
    this.#hooks.push(["updateScene", Hooks.on("updateScene", (scene, changes) => { if (scene === canvas.scene && changes.flags) again(); })]);
    this.#hooks.push(["canvasTearDown", Hooks.on("canvasTearDown", () => { this.draft = null; })]);
  }

  _onClose(options) {
    super._onClose(options);
    for (const [name, id] of this.#hooks) Hooks.off(name, id);
    this.draft = null;
  }

  /** Redraw soon, but never under someone who is writing. */
  refresh = foundry.utils.debounce(() => { if (this.rendered && !this.draft && !this.element.contains(document.activeElement?.closest?.("input, select"))) this.render(); }, 60);
}

let window_ = null;
export function openCrowd(tab = null) {
  window_ ??= new Crowd();
  if (tab && window_.tab !== tab) { window_.tab = tab; window_.draft = null; }
  return window_.render({ force: true });
}

/** From the token's own menu: open the window on a new talk for whoever is selected. */
export async function openTalk() {
  await openCrowd("talks");
  return Crowd.DEFAULT_OPTIONS.actions.talk.call(window_, null, null);
}
