/** Drafts: as many loose pages as a character needs. They save themselves while they are written. */
import { key } from "./rules.mjs";
import { nameOf } from "./cards.mjs";

export const COLORS = { "": "بلا لون", gold: "ذهبي", red: "أحمر", green: "أخضر", blue: "أزرق", purple: "بنفسجي" };
const WAIT = 700;

export function prepareDrafts(sheet) {
  const { drafts } = sheet.actor.system;
  const list = Object.entries(drafts).map(([id, d]) => ({
    id, ...d, shown: d.title.trim() || "بلا عنوان", gist: d.body.trim().replace(/\s+/g, " ").slice(0, 70)
  })).sort((a, b) => b.pinned - a.pinned || b.time - a.time);
  if (!drafts[sheet.draft]) sheet.draft = list[0]?.id ?? "";
  const open = list.find(d => d.id === sheet.draft);
  return {
    list: list.map(d => ({ ...d, open: d === open })), open, searchable: list.length > 4, query: sheet.query,
    colors: Object.entries(COLORS).map(([id, label]) => ({ id, label, on: id === open?.color }))
  };
}

const put = (sheet, changes, options) =>
  sheet.actor.update(Object.fromEntries(Object.entries(changes).map(([k, v]) => [`system.drafts.${sheet.draft}.${k}`, v])), options);

export const draftActions = {
  async add() {
    const id = foundry.utils.randomID();
    this.query = "";
    this.draft = id;
    await this.actor.update({ [`system.drafts.${id}`]: { title: "", body: "", time: Date.now() } });
    await this.render();
    this.element.querySelector(".draft-title")?.focus();
  },
  open(el) { this.draft = el.dataset.id; return this.render(); },
  pin() { return put(this, { pinned: !this.actor.system.drafts[this.draft].pinned }); },
  color(el) { return put(this, { color: el.dataset.color }); },
  /** Show a page to everyone at the table, or to whoever the chat is set to. */
  share() {
    const { title, body } = this.actor.system.drafts[this.draft], safe = foundry.utils.escapeHTML;
    return ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: this.actor, alias: this.actor.token?.name ?? nameOf(this.actor) }),
      content: `<div class="sard sard-card draft-card" dir="rtl">${title.trim() ? `<h3>${safe(title)}</h3>` : ""}<p>${safe(body)}</p></div>`
    }, { messageMode: game.settings.get("core", "messageMode") });
  }
};

/** Typing is saved after a pause without redrawing; leaving the field redraws for everyone. */
export function bindDrafts(sheet, root) {
  const search = root.querySelector("[data-draft-search]");
  const filter = () => {
    const words = key(sheet.query);
    for (const row of root.querySelectorAll(".draft-row")) {
      const { title, body } = sheet.actor.system.drafts[row.dataset.id] ?? {};
      row.hidden = !!words && !key(`${title} ${body}`).includes(words);
    }
  };
  search?.addEventListener("input", () => { sheet.query = search.value; filter(); });
  search?.addEventListener("change", event => event.stopPropagation());
  if (sheet.query) filter();

  const status = root.querySelector("[data-draft-status]");
  for (const field of root.querySelectorAll("[data-draft]")) {
    const name = field.dataset.draft, id = sheet.draft;
    let timer = null, dirty = false;
    const save = (extra, options) => {
      clearTimeout(timer);
      const changes = { [`system.drafts.${id}.${name}`]: field.value, ...extra };
      sheet.saving = sheet.saving.then(async () => {
        if (!sheet.actor.system.drafts[id]) return;
        await sheet.actor.update(changes, options);
        if (status) status.textContent = "محفوظ";
      }).catch(error => {
        console.error("سرد |", error);
        ui.notifications.error("لم تُحفظ المسودة");
      });
      return sheet.saving;
    };
    field.addEventListener("input", () => {
      dirty = true;
      if (status) status.textContent = "يُكتب…";
      if (name === "title") root.querySelector(".draft-row.open b").textContent = field.value.trim() || "بلا عنوان";
      clearTimeout(timer);
      timer = setTimeout(() => save({}, { render: false }), WAIT);
    });
    field.addEventListener("change", event => event.stopPropagation());
    field.addEventListener("blur", () => { if (dirty) { dirty = false; save({ [`system.drafts.${id}.time`]: Date.now() }); } });
    field.addEventListener("keydown", event => {
      if (event.key === "Enter" && name === "title") { event.preventDefault(); root.querySelector("textarea[data-draft]").focus(); }
    });
  }
}
