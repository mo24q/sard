/** Madar inside Foundry: make tokens from pictures, sort them, and give each its page. */
import { act } from "./sheets.mjs";
import { CARD, CARD_NAMES, RACES, ROLES } from "./data.mjs";
import { same } from "./rules.mjs";
import { baseName, blankCard, field, fileOf, firstName, nameOf, plainPath, readFile, shelfOf, titleOf, words } from "./cards.mjs";
import { folderOf, inTurn, link, linkOf, matchFiles, move, ofHeroes, pages, pictures, printFile, reconcile, tidy } from "./links.mjs";
import { encode, freshCrop, importRim, paint, RIMS } from "./painter.mjs";
import { fault } from "./common.mjs";
import { tokenOf } from "./documents.mjs";
import { MEN, WOMEN } from "./given.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const Picker = () => foundry.applications.apps.FilePicker.implementation;
const part = name => `systems/sard/templates/madar/${name}.hbs`;
const SHELVES = [["0", "جديدة", "صور باسم فقط"], ["1", "ناقصة", "بعض الأوسمة"], ["2", "مكتملة", "الانتماء والحالة اختياريان"], ["all", "الكل", "كل الصور"], ["loose", "بلا صفحة", "لا شخصية لها في العالم"]];
const SIZES = [400, 512, 1024, 2048], HOME = "شخصيات مدار";
const split = text => [...new Set(text.split(/[\s,،;؛]+/).map(t => t.trim()).filter(Boolean))];
const shuffled = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** What the pages of a gathering may be filed by, beside one folder for all. */
const BY = { "": "في مجلد واحد", kind: "حسب الصنف", race: "حسب العرق", group: "حسب الانتماء", level: "حسب القوة" };
const START = { dest: HOME, by: "",  rim: 0, size: 400, type: "webp", page: true, role: "npc", sticky: false, men: "", women: "" };

async function shelfFolder(name, parent = null) {
  return game.folders.find(f => f.type === "Actor" && f.name === name && (f.folder?.id ?? null) === (parent?.id ?? null)) ?? Folder.implementation.create({ name, type: "Actor", folder: parent?.id ?? null });
}

/** A page nobody has given numbers yet should outlast whatever the table throws at it. */
const LASTING = 999;

/** Make pages for these pictures, each tied to its own. `names` holds the names corrected before. */
async function makePages(files, role, { dest = HOME, by = "", names = {} } = {}) {
  const home = await shelfFolder(dest || HOME), { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS, data = [];
  for (const file of files) {
    const read = readFile(file), { card } = read, name = names[file] || read.name, folder = by && card[by] ? await shelfFolder(card[by], home) : home;
    data.push({
      name: titleOf(name, card), img: file, type: "character", folder: folder.id, system: { role, card, resources: { health: { value: LASTING, max: LASTING } } }, flags: { sard: { madar: { file, print: await printFile(file) } } },
      prototypeToken: { name: firstName(name), lockRotation: true, texture: { src: file }, ...tokenOf(role), disposition: role === "mob" ? HOSTILE : FRIENDLY }
    });
  }
  return Actor.implementation.createDocuments(data);
}

export class Madar extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-madar", classes: ["sard", "madar"], position: { width: 1080, height: 760 },
    window: { title: "مدار", icon: "fa-solid fa-circle-notch", resizable: true },
    actions: {
      go: act(function (el) { this.tab = el.dataset.tab; return this.render(); }),
      folder: act(function () {
        return new (Picker())({ type: "folder", current: folderOf(), callback: async path => { await game.settings.set("sard", "madarFolder", path.replace(/^\/+|\/+$/g, "")); this.chosen = null; this.names = null; await this.reload(); } }).render(true);
      }),
      reload: act(async function () {
        const { found } = await reconcile(), { done, missed } = await matchFiles();
        await tidy();
        await this.reload();
        ui.notifications.info([found && `عادت ${found} صور إلى صفحاتها`, done && `طابقت ${done} صور صفحاتها`].filter(Boolean).join("، و") || "المكتبة محدّثة");
        if (missed.length) throw new Error(missed.join("\n"));
      }),
      shelf: act(function (el) { this.shelf = el.dataset.shelf; this.sift(); }),
      choose: act(function (el, event) {
        const { file } = el.dataset;
        if (!event?.ctrlKey && !event?.metaKey && !event?.shiftKey) { if (this.picked.size) { this.picked.clear(); this.mark(); } return this.choose(file); }
        if (!this.picked.size && this.chosen) this.picked.add(this.chosen);
        if (event.shiftKey) { const seen = this.visible(), [a, b] = [seen.indexOf(this.chosen), seen.indexOf(file)].sort((x, y) => x - y); for (const f of seen.slice(Math.max(a, 0), b + 1)) this.picked.add(f); }
        else if (this.picked.has(file)) this.picked.delete(file); else this.picked.add(file);
        this.mark();
        return this.startMany();
      }),
      tag: act(function (el) {
        const { field: at, value } = el.dataset;
        this.draft.card[at] = this.draft.card[at] === value ? "" : value;
        return this.render({ parts: ["side"] });
      }),
      repeat: act(function () {
        const { state, age, ...rest } = this.last ?? {};
        Object.assign(this.draft.card, rest);
        return this.render({ parts: ["side"] });
      }),
      save: act(function () { return this.save(); }),
      undo: act(async function () {
        const back = this.done.at(-1);
        if (!back) return;
        const row = this.rows.find(r => plainPath(r.file) === plainPath(back.now)), actor = row?.actor;
        if (!row) throw new Error("تغيّر المجلد بعد هذه التسمية");
        const file = actor ? await rewrite(actor, back.name, back.card) : await move(row.file, back.file);
        this.done.pop();
        await this.reload(file);
      }),
      random: act(function () { const seen = this.visible(); return seen.length ? this.choose(seen[Math.floor(Math.random() * seen.length)]) : null; }),
      next: act(function () { return this.step(); }),
      page: act(async function (el) {
        const { row } = this;
        if (row.actor) return void row.actor.sheet.render(true);
        const { dest, by } = this.options_, [actor] = await makePages([row.file], el.dataset.role, { dest, by });
        await this.reload(row.file);
        actor.sheet.render(true);
      }),
      pages: act(async function () {
        const shown = this.picked.size ? [...this.picked] : this.visible(), files = shown.filter(f => !this.rows.find(r => r.file === f)?.actor);
        if (!files.length) return void ui.notifications.info("كل هذه الصور لها صفحات");
        const o = this.options_, all = pages(), esc = foundry.utils.escapeHTML, select = (name, list, on) => `<select name="${name}">${Object.entries(list).map(([id, t]) => `<option value="${id}"${id === on ? " selected" : ""}>${t}</option>`).join("")}</select>`;
        const rows = files.map(file => { const { name } = readFile(file); return { file, name, twin: all.find(a => same(a.name, name) && !linkOf(a)) ?? null, taken: [...game.actors].some(a => same(nameOf(a), name)) }; });
        const plan = await DialogV2.wait({
          classes: ["sard", "sard-dialog", "sard-roster"], window: { title: `${files.length} صفحة جديدة` }, position: { width: 660 }, rejectClose: false,
          content: `<label>نوعها ${select("role", { npc: "شخصية: الرمز مرتبط بورقته", mob: "عشوائي: لكل رمز صحته" }, o.role)}</label>
            <label>في مجلد <input type="text" name="dest" value="${esc(o.dest)}"></label><label>ترتيبها ${select("by", BY, o.by)}</label>
            <div class="roster">${rows.map((r, i) => `<div><label><input type="checkbox" name="on${i}"${r.taken && !r.twin ? "" : " checked"} aria-label="${esc(r.name)}"><img src="${esc(r.file)}" alt="" loading="lazy"></label><input type="text" name="name${i}" value="${esc(r.name)}" aria-label="الاسم">${r.twin ? "<small>تُربط بصفحته الموجودة</small>" : r.taken ? "<small>الاسم موجود</small>" : ""}</div>`).join("")}</div>`,
          buttons: [{ action: "ok", label: "أنشئها", default: true, callback: (event, { form: { elements: f } }) => ({
            role: f.role.value, dest: f.dest.value.trim() || HOME, by: f.by.value, rows: rows.map((r, i) => ({ ...r, on: f[`on${i}`].checked, name: f[`name${i}`].value.trim() || r.name })).filter(r => r.on)
          }) }]
        });
        if (!plan?.rows?.length) return;
        await this.keep({ role: plan.role, dest: plan.dest, by: plan.by });
        // Whoever was made by hand before keeps its page, and is only tied to its picture.
        const old = plan.rows.filter(r => r.twin && same(r.twin.name, r.name)), fresh = plan.rows.filter(r => !old.includes(r));
        for (const { twin, file } of old) await this.bind(twin, file);
        if (fresh.length) await makePages(fresh.map(r => r.file), plan.role, { ...plan, names: Object.fromEntries(fresh.map(r => [r.file, r.name])) });
        // A corrected name is the name of the picture too.
        for (const r of fresh) if (!same(readFile(r.file).name, r.name)) { const actor = pages().find(a => linkOf(a)?.file === r.file); if (actor) await rewrite(actor, r.name, actor.system.card); }
        ui.notifications.info([fresh.length && `أُنشئت ${fresh.length} صفحة في «${plan.dest}»`, old.length && `رُبطت ${old.length} بصفحاتها`].filter(Boolean).join("، و"));
        this.picked.clear();
        await this.reload();
      }),
      deep: act(async function () { await game.settings.set("sard", "madarDeep", !game.settings.get("sard", "madarDeep")); await this.reload(); }),
      unpick: act(function () { this.picked.clear(); this.mark(); return this.render({ parts: ["side"] }); }),
      pickAll: act(function () { this.picked = new Set(this.visible()); this.mark(); return this.startMany(); }),
      stamp: act(function (el) {
        const { field: at, value } = el.dataset;
        this.many[at] = this.many[at] === value ? "" : value;
        return this.render({ parts: ["side"] });
      }),
      stampAll: act(async function () {
        const said = Object.fromEntries(Object.entries(this.many).filter(([, v]) => v.trim()));
        if (!Object.keys(said).length) throw new Error("اختر وسمًا واحدًا على الأقل");
        const rows = this.rows.filter(r => this.picked.has(r.file)), missed = [];
        for (const row of rows) {
          const was = { ...blankCard(), ...row.actor?.system.card ?? row.card }, card = { ...was, ...said };
          try {
            const now = row.actor ? await rewrite(row.actor, row.name, card) : await move(row.file, fileOf(row.name, card, baseName(row.file)));
            this.done.push({ file: baseName(row.file), name: row.name, card: was, now });
          } catch (error) { missed.push(`${row.name}: ${error.message}`); }
        }
        this.picked.clear();
        await this.reload();
        if (missed.length) throw new Error(missed.join("\n"));
        ui.notifications.info(`وُسمت ${rows.length} صورة`);
      }),
      tie: act(async function () {
        const { file } = this.row, list = pages().sort((a, b) => a.name.localeCompare(b.name, "ar"));
        const id = await DialogV2.wait({
          classes: ["sard", "sard-dialog"], window: { title: "اربطها بصفحة موجودة" }, rejectClose: false,
          content: `<label>الصفحة <select name="actor">${list.map(a => `<option value="${a.id}">${foundry.utils.escapeHTML(a.name)}</option>`).join("")}</select></label>`,
          buttons: [{ action: "ok", label: "اربط", default: true, callback: (event, { form }) => form.elements.actor.value }]
        });
        const actor = game.actors.get(id);
        if (!actor) return;
        await this.bind(actor, file);
        await this.reload(linkOf(actor).file);
      }),
      rim: act(function (el) { this.rim = RIMS[el.dataset.index]; return this.keep({ rim: Number(el.dataset.index) }); }),
      turn: act(function () { this.crop.turns = (this.crop.turns + 1) % 4; this.draw(); }),
      reset: act(function () { this.crop = freshCrop(); this.draw(); }),
      skip: act(function () { this.shots[this.at].skipped = true; return this.following(); }),
      shot: act(function (el) { return this.open(Number(el.dataset.index)); }),
      clear: act(function () { this.shots.forEach(s => URL.revokeObjectURL(s.url)); this.shots = []; this.at = -1; this.photo = null; return this.render({ parts: ["studio"] }); }),
      export: act(function (el) { return this.export(Number(el.dataset.which)); }),
      names: act(function () { return this.editNames(); })
    }
  };

  static PARTS = {
    head: { template: part("head") }, library: { template: part("library"), scrollable: [".madar-grid"] },
    side: { template: part("side"), scrollable: [""] }, studio: { template: part("studio"), scrollable: [".madar-queue"] }
  };

  saving = Promise.resolve();
  /** Pictures chosen together with Ctrl or Shift, and the tags they are about to get. */
  picked = new Set();
  many = null;
  tab = "library";
  shelf = "all";
  query = "";
  rows = [];
  chosen = null;
  draft = null;
  last = null;
  done = [];
  /** Pictures waiting for a frame, and the one being framed. */
  shots = [];
  at = -1;
  photo = null;
  crop = freshCrop();
  rim = null;
  names = null;
  used = new Set();

  get options_() { return { ...START, ...game.settings.get("sard", "madar") }; }
  get row() { return this.rows.find(r => r.file === this.chosen) ?? null; }
  async keep(more) { await game.settings.set("sard", "madar", { ...this.options_, ...more }); await this.render({ parts: ["studio", "side"] }); }

  /** Tie a page that was there to a picture, and from here the page names it. */
  async bind(actor, file) {
    await actor.update({ img: file, "prototypeToken.texture.src": file });
    await inTurn(() => link(actor, file, { card: !Object.values(actor.system.card).some(Boolean) }));
    await rewrite(actor, nameOf(actor), actor.system.card);
  }

  /** Several pictures at once: they share tags and keep their names. */
  startMany() { this.many ??= blankCard(); return this.render({ parts: ["side"] }); }
  mark() { for (const tile of this.element.querySelectorAll(".madar-grid [data-file]")) tile.classList.toggle("picked", this.picked.has(tile.dataset.file)); }

  /** Read the folder again, and stay on the same picture when it is still there. */
  async reload(file = this.chosen) {
    let files = [];
    this.trouble = "";
    try { files = await pictures(); } catch { this.trouble = `تعذر فتح المجلد «${folderOf()}» داخل Data. اختر مجلدًا آخر.`; }
    files = files.filter(f => !ofHeroes(f));
    this.picked = new Set([...this.picked].filter(f => files.includes(f)));
    this.many = null;
    const actors = pages().filter(linkOf), home = `${plainPath(folderOf())}/`;
    this.rows = files.map(f => {
      const actor = actors.find(a => plainPath(linkOf(a).file) === plainPath(f)) ?? null, read = readFile(f, actor?.system.card), name = actor ? nameOf(actor) : read.name, card = actor ? { ...blankCard(), ...actor.system.card } : read.card;
      return { file: f, actor, name, card, shelf: shelfOf(card), role: actor && ROLES[actor.system.role], where: plainPath(f).startsWith(home) ? plainPath(f).slice(home.length).split("/").slice(0, -1).join("/") : "", info: Object.values(card).filter(Boolean).join(" · ") || "اسم فقط", find: words(`${baseName(f)} ${actor?.name ?? ""}`) };
    }).sort((a, b) => a.shelf - b.shelf || a.name.localeCompare(b.name, "ar"));
    const now = file && this.rows.find(r => plainPath(r.file) === plainPath(file));
    this.take(now || this.rows[0] || null);
    await this.render();
  }

  /** Something changed on a page or in the folder. What is being written here is not lost, and nobody is interrupted. */
  follow = foundry.utils.debounce(async () => {
    if (!this.rendered) return;
    if (this.busy || this.picked.size || this.element.contains(document.activeElement?.closest?.("input, textarea, select"))) return void setTimeout(this.follow, 2000);
    const { row, draft } = this, id = row?.actor?.id, written = draft && JSON.stringify(draft) !== this.taken;
    await this.reload(linkOf(row?.actor ?? {})?.file ?? this.chosen);
    if (written && this.row && (id ? this.row.actor?.id === id : this.row.file === row.file)) { this.draft = draft; await this.render({ parts: ["side"] }); }
  }, 300);

  take(row) {
    this.chosen = row?.file ?? null;
    this.draft = row && { name: row.name, card: { ...blankCard(), ...row.actor?.system.card, ...Object.fromEntries(Object.entries(row.card).filter(([, v]) => v)) } };
    if (row && row.shelf === 0 && this.options_.sticky && this.last) { const { state, age, ...rest } = this.last; Object.assign(this.draft.card, rest); }
    if (row && !this.draft.card.age) {
      const lists = this.lists(), [man, woman] = lists.map(l => l.some(n => words(n) === words(row.name)));
      if (man !== woman) this.draft.card.age = man ? "ذكر" : "انثى";
    }
    this.taken = JSON.stringify(this.draft);
  }

  async choose(file) {
    this.take(this.rows.find(r => r.file === file) ?? null);
    for (const tile of this.element.querySelectorAll(".madar-grid [data-file]")) tile.classList.toggle("on", tile.dataset.file === file);
    await this.render({ parts: ["side"] });
    this.element.querySelector(".madar-grid .on")?.scrollIntoView({ block: "nearest" });
  }

  /** The pictures shown now, in order. */
  visible() { return [...this.element.querySelectorAll(".madar-grid [data-file]:not([hidden])")].map(t => t.dataset.file); }

  /** After one is done: the next unfinished, or simply the next. */
  async step() {
    const seen = this.visible(), i = seen.indexOf(this.chosen), rest = [...seen.slice(i + 1), ...seen.slice(0, Math.max(i, 0))];
    const next = rest.find(f => this.rows.find(r => r.file === f).shelf < 2) ?? rest[0];
    if (next) await this.choose(next);
  }

  sift() {
    const terms = words(this.query).split(" ").filter(Boolean), states = terms.filter(t => CARD.state.some(s => same(s, t))), rest = terms.filter(t => !states.includes(t)), counts = {};
    for (const tile of this.element.querySelectorAll(".madar-grid [data-file]")) {
      const row = this.rows.find(r => r.file === tile.dataset.file);
      const fits = rest.every(t => row.find.includes(t)) && (!states.length || states.some(s => same(s, row.card.state)));
      const on = [String(row.shelf), "all", ...row.actor ? [] : ["loose"]];
      if (fits) for (const s of on) counts[s] = (counts[s] ?? 0) + 1;
      tile.hidden = !fits || !on.includes(this.shelf);
    }
    for (const b of this.element.querySelectorAll("[data-shelf]")) { b.classList.toggle("on", b.dataset.shelf === this.shelf); b.querySelector("b").textContent = counts[b.dataset.shelf] ?? 0; }
  }

  async save() {
    const { row, draft } = this, name = draft.name.trim();
    if (!field(name)) throw new Error("اكتب الاسم");
    const wanted = fileOf(name, draft.card, baseName(row.file));
    this.last = { ...draft.card };
    if (wanted !== baseName(row.file) || row.actor && row.actor.name !== name) {
      const before = { file: baseName(row.file), name: row.name, card: { ...blankCard(), ...row.actor?.system.card ?? row.card } };
      const seen = this.visible(), i = seen.indexOf(row.file), rest = [...seen.slice(i + 1), ...seen.slice(0, i)], next = rest.find(f => this.rows.find(r => r.file === f).shelf < 2);
      const now = row.actor ? await rewrite(row.actor, name, draft.card) : await move(row.file, wanted);
      this.done.push({ ...before, now });
      await this.reload(next ?? now);
    } else await this.step();
  }

  /* ---------------------------------------- */

  lists() { const o = this.options_; return [split(o.men || MEN), split(o.women || WOMEN)]; }
  /** The next name of each list that nobody in the folder bears. */
  offered() {
    this.names ??= this.lists().map(shuffled);
    const taken = new Set([...this.used, ...this.rows.map(r => words(readFile(r.file).name))]);
    return this.names.map(list => list.find(n => !taken.has(words(n))) ?? "");
  }
  async editNames() {
    const [men, women] = this.lists(), box = (name, label, list) => `<label class="tall">${label}<textarea name="${name}" rows="9">${foundry.utils.escapeHTML(list.join(" "))}</textarea></label>`;
    const next = await DialogV2.wait({
      classes: ["sard", "sard-dialog"], window: { title: "قوائم الأسماء" }, position: { width: 560 }, rejectClose: false, content: box("men", "رجال", men) + box("women", "نساء", women),
      buttons: [{ action: "ok", label: "احفظ", default: true, callback: (event, { form: { elements: f } }) => ({ men: split(f.men.value).join(" "), women: split(f.women.value).join(" ") }) }]
    });
    if (typeof next === "object" && next) { this.names = null; await this.keep(next); }
  }

  /** Pictures from the computer straight into the folder, as they are. A name that is taken gets a number. */
  async store(files) {
    const list = [...files].filter(f => f.type.startsWith("image/")), dir = folderOf(), there = new Set((await pictures(dir, false)).map(f => baseName(f).toLowerCase()));
    if (!list.length) throw new Error("اختر ملفات صور");
    ui.notifications.info(`تُحفظ ${list.length} صورة…`);
    let last = null;
    for (const file of list) {
      const { name, card } = readFile(file.name);
      let as = fileOf(name, card, file.name);
      for (let n = 2; there.has(as.toLowerCase()); n++) as = fileOf(`${name} ${n}`, card, file.name);
      there.add(as.toLowerCase());
      const sent = await Picker().upload("data", dir, new File([file], as, { type: file.type }), {}, { notify: false });
      if (!sent?.path) throw new Error(`لم يقبل الخادم حفظ ${file.name}`);
      last = sent.path;
    }
    await this.reload(last);
  }

  async addShots(files) {
    const fresh = [...files].filter(f => f.type.startsWith("image/")).map(file => ({ file, url: URL.createObjectURL(file), name: file.name }));
    if (!fresh.length) throw new Error("أسقط ملفات صور");
    const first = this.shots.length;
    this.shots.push(...fresh);
    if (this.at < 0 || this.shots[this.at]?.saved || this.shots[this.at]?.skipped) await this.open(first); else await this.render({ parts: ["studio"] });
  }
  async open(i) {
    this.at = i;
    this.crop = freshCrop();
    this.photo?.close?.();
    this.photo = null;
    try { this.photo = await createImageBitmap(this.shots[i].file, { imageOrientation: "from-image" }); } catch { this.shots[i].failed = true; ui.notifications.warn(`تعذر فتح ${this.shots[i].name}`); }
    await this.render({ parts: ["studio"] });
  }
  async following() {
    const order = [...this.shots.keys()].slice(this.at + 1).concat([...this.shots.keys()].slice(0, this.at)), next = order.find(i => !this.shots[i].saved && !this.shots[i].skipped && !this.shots[i].failed);
    if (next !== undefined) return this.open(next);
    this.photo = null; this.at = -1;
    ui.notifications.info("اكتملت الدفعة");
    return this.render({ parts: ["studio"] });
  }
  draw() {
    const canvas = this.element?.querySelector(".madar-stage canvas");
    if (canvas) paint(canvas, this.photo, this.crop, this.rim ?? RIMS[0]);
    const zoom = this.element?.querySelector("[data-zoom]");
    if (zoom) zoom.value = Math.log(this.crop.zoom);
  }
  async export(which) {
    if (!this.photo) return;
    const { size, type, page, role } = this.options_, name = this.offered()[which];
    if (!name) throw new Error("نفدت الأسماء. أضف إلى القائمة من «الأسماء»");
    const file = `${field(name)}.${type}`, dir = folderOf(), there = await pictures(dir);
    if (there.some(f => baseName(f).toLowerCase() === file.toLowerCase())) { this.used.add(words(name)); throw new Error(`الاسم «${name}» صار مستعملًا. اضغط مرة أخرى للاسم التالي`); }
    const blob = await encode(this.photo, this.crop, this.rim ?? RIMS[0], size, type);
    const sent = await Picker().upload("data", dir, new File([blob], file, { type: blob.type }), {}, { notify: false });
    if (!sent?.path) throw new Error("لم يقبل الخادم حفظ الصورة");
    this.used.add(words(name));
    this.shots[this.at].saved = name;
    if (page) { const { dest, by } = this.options_; await makePages([sent.path], role, { dest, by }); }
    ui.notifications.info(`حُفظ ${name}`);
    await this.following();
    await this.reload(sent.path);
  }

  /* ---------------------------------------- */

  async _prepareContext(options) {
    const { row, draft } = this, o = this.options_, names = this.offered();
    this.rim ??= RIMS[o.rim] ?? RIMS[0];
    return Object.assign(await super._prepareContext(options), {
      tab: this.tab, folder: folderOf(), query: this.query, trouble: this.trouble, shelves: SHELVES.map(([id, label, note]) => ({ id, label, note })),
      deep: game.settings.get("sard", "madarDeep"), picked: this.picked.size,
      many: this.picked.size ? Object.entries(CARD).map(([id, list]) => ({ id, label: CARD_NAMES[id], value: this.many?.[id] ?? "", free: !list, options: (list ?? (id === "race" ? RACES : [])).map(t => ({ t, on: words(t) === words(this.many?.[id]) })) })) : null,
      rows: this.rows.map(r => ({ ...r, on: r.file === this.chosen, picked: this.picked.has(r.file) })), empty: !this.rows.length,
      row, draft, linked: !!row?.actor, proposed: row && fileOf(draft.name, draft.card, baseName(row.file)), sticky: o.sticky, canUndo: this.done.length, canRepeat: !!this.last,
      fields: row && Object.entries(CARD).map(([id, list]) => ({ id, label: CARD_NAMES[id], value: draft.card[id], free: !list, options: (list ?? (id === "race" ? RACES : [])).map(t => ({ t, on: words(t) === words(draft.card[id]) })) })),
      shots: this.shots.map((s, i) => ({ ...s, i, on: i === this.at, state: s.saved ? `✓ ${s.saved}` : s.skipped ? "تُخطيت" : s.failed ? "تعذر فتحها" : "تنتظر" })), photo: !!this.photo,
      rims: RIMS.map((r, i) => ({ i, title: r.title, on: r === this.rim })), custom: !!this.rim.art, sizes: Object.fromEntries(SIZES.map(s => [s, `${s} × ${s}`])), types: { webp: "WebP", png: "PNG" }, roles: { npc: ROLES.npc, mob: ROLES.mob }, o,
      man: names[0], woman: names[1]
    });
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const { element } = this;
    Hooks.on("sard.madar", this.follow);
    element.addEventListener("keydown", event => {
      if (event.target.closest("textarea, select") || this.tab !== "library") return;
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyF") { event.preventDefault(); element.querySelector("[data-query]").select(); }
      else if (event.key === "Enter" && this.row && !event.target.closest("button, [data-query]")) { event.preventDefault(); event.stopPropagation(); this.save().catch(this.#warn); }
      else if (event.key === "PageDown") { event.preventDefault(); this.step(); }
    });
    element.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); });
    element.addEventListener("drop", event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      (this.tab === "studio" ? this.addShots(event.dataTransfer.files) : this.store(event.dataTransfer.files)).catch(this.#warn);
    });
  }
  #warn = error => { console.error("سرد |", error); ui.notifications.warn(error.message); };

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { element } = this, fresh = options.parts ?? [], on = (list, name, work) => element.querySelectorAll(list).forEach(e => e.addEventListener(name, work));
    element.dataset.tab = this.tab;
    if (fresh.includes("library")) {
      on("[data-store]", "change", event => this.store(event.target.files).catch(this.#warn));
      on("[data-query]", "input", event => { this.query = event.target.value; if (this.query.trim() && this.shelf !== "loose") this.shelf = "all"; this.sift(); });
      this.sift();
      // Dragged onto the map or into a folder, a picture with a page is that page.
      on(".madar-grid [data-file]", "dragstart", event => {
        const { actor, file } = this.rows.find(r => r.file === event.currentTarget.dataset.file);
        event.dataTransfer.setData("text/plain", JSON.stringify(actor ? actor.toDragData() : { type: "Tile", texture: { src: file }, fromFilePicker: true }));
      });
    }
    if (fresh.includes("side")) {
      const proposed = element.querySelector("[data-proposed]"), tell = () => { if (proposed) proposed.textContent = fileOf(this.draft.name, this.draft.card, baseName(this.chosen)); };
      on("[data-name]", "input", event => { this.draft.name = event.target.value; tell(); });
      on("[data-free]", "input", event => { this.draft.card[event.target.dataset.free] = event.target.value; tell(); });
      on("[data-many]", "input", event => { this.many[event.target.dataset.many] = event.target.value; });
      on("[data-sticky]", "change", event => this.keep({ sticky: event.target.checked }));
    }
    if (fresh.includes("studio")) this.#studio(on);
  }

  #studio(on) {
    const { element } = this, stage = element.querySelector(".madar-stage");
    on("[data-shots]", "change", event => this.addShots(event.target.files).catch(this.#warn));
    on("[data-rim-file]", "change", async event => { try { this.rim = await importRim(event.target.files[0]); await this.render({ parts: ["studio"] }); } catch (error) { this.#warn(error); } });
    on("[data-option]", "change", event => { const { option } = event.target.dataset; this.keep({ [option]: event.target.type === "checkbox" ? event.target.checked : option === "size" ? Number(event.target.value) : event.target.value }); });
    on("[data-zoom]", "input", event => { this.crop.zoom = Math.exp(Number(event.target.value)); this.draw(); });
    for (const c of element.querySelectorAll("[data-rim]")) paint(c, null, freshCrop(), RIMS[c.dataset.rim]);
    stage.addEventListener("wheel", event => { if (!this.photo) return; event.preventDefault(); this.crop.zoom = Math.min(6, Math.max(0.1, this.crop.zoom * Math.exp(-event.deltaY / 700))); this.draw(); }, { passive: false });
    stage.addEventListener("pointerdown", event => {
      if (!this.photo || event.button) return;
      const { x, y } = this.crop, k = 1024 / stage.getBoundingClientRect().width;
      stage.setPointerCapture(event.pointerId);
      const drag = e => { this.crop.x = x + (e.clientX - event.clientX) * k; this.crop.y = y + (e.clientY - event.clientY) * k; this.draw(); };
      stage.addEventListener("pointermove", drag);
      stage.addEventListener("lostpointercapture", () => stage.removeEventListener("pointermove", drag), { once: true });
    });
    this.draw();
  }

  _onClose(options) {
    super._onClose(options);
    Hooks.off("sard.madar", this.follow);
    for (const s of this.shots) URL.revokeObjectURL(s.url);
    this.photo?.close?.();
    open = null;
  }
}

/** Change a page and its picture together, and say where the picture is now. */
async function rewrite(actor, name, card) {
  const file = await move(linkOf(actor).file, fileOf(name, card, baseName(linkOf(actor).file)));
  await actor.update({ name, "system.card": card }, { sardMadar: true });
  return file;
}

let open = null;
async function openMadar() {
  if (open) return open.render({ force: true });
  open = new Madar();
  await reconcile().catch(error => console.warn("سرد |", error));
  await open.render({ force: true });
  return open.reload();
}

export function registerMadar() {
  game.settings.register("sard", "madar", { scope: "client", config: false, type: Object, default: {} });
  Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.isGM || html.querySelector(".sard-madar")) return;
    const button = Object.assign(document.createElement("button"), { type: "button", className: "sard-madar" });
    button.dataset.tooltip = "صور الشخصيات: افرزها ووسمها واصنع منها صفحات";
    button.append(Object.assign(document.createElement("i"), { className: "fa-solid fa-circle-notch" }), " مدار");
    button.addEventListener("click", () => openMadar().catch(fault));
    const header = html.querySelector(".directory-header");
    (header?.querySelector(".header-actions") ?? header)?.append(button);
  });
}
