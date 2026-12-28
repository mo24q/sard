/** Who is this? The characters of the world beside the map: a click makes a nameless token one of them, the moment the players speak to it. */
import { act } from "./sheets.mjs";
import { nameOf, words } from "./cards.mjs";
import { characters } from "./common.mjs";
import { become } from "./carry.mjs";
import { isNobody } from "./veil.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
/** Anyone with a sheet but the players' own, and but whoever stands behind the nameless. */
const people = () => characters().filter(a => a.system.role !== "hero" && !a.hasPlayerOwner && !a.flags?.sard?.blank);
/** Whom the players have met, and of whom they have only heard. */
const MET = "قوبل", HEARD = "سمعوه";
const present = () => new Set((canvas.scene?.tokens ?? []).map(t => t.actorId));

class Faces extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "sard-faces", classes: ["sard", "faces-window"], position: { width: 460, height: 560 },
    window: { title: "من هو؟", icon: "fa-solid fa-user-tag", resizable: true },
    actions: {
      wear: act(function (el) { return this.#give([game.actors.get(el.dataset.id)]); }),
      any: act(async function () {
        const here = present(), free = this.#seen().filter(a => !here.has(a.id) && a.system.card?.state !== MET), picked = [];
        if (!free.length) throw new Error("كل المعروضين على الخريطة أو قابلوهم من قبل");
        while (picked.length < this.tokens.length && free.length) picked.push(free.splice(Math.floor(Math.random() * free.length), 1)[0]);
        await this.#give(picked);
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/faces.hbs", scrollable: [".faces-grid"] } };

  query = "";
  last = [];
  saving = Promise.resolve();
  #hook = null;

  /** The nameless who are selected, else those it was opened for. */
  get tokens() {
    const now = canvas.ready ? canvas.tokens.controlled.map(t => t.document).filter(isNobody) : [];
    if (now.length) this.last = now.map(t => t.uuid);
    return this.last.map(u => fromUuidSync(u)).filter(t => t?.parent === canvas.scene && isNobody(t));
  }

  /** One character for each, in order. The window goes away once everyone is someone. */
  async #give(actors) {
    const { tokens } = this;
    if (!tokens.length) throw new Error("حدد مجهولًا على الخريطة أولًا");
    for (const [i, actor] of actors.entries()) await become(tokens[i], actor);
    return this.tokens.length ? this.render() : this.close();
  }

  #seen() {
    const ask = words(this.query).split(" ").filter(Boolean);
    return people().filter(a => { const find = words([a.name, a.folder?.name, ...Object.values(a.system.card ?? {})].filter(Boolean).join(" ")); return ask.every(w => find.includes(w)); });
  }

  async _prepareContext(options) {
    const { tokens } = this, here = present();
    const rows = this.#seen().map(a => ({ id: a.id, name: nameOf(a), info: a.name, img: a.img, met: a.system.card?.state === MET, heard: a.system.card?.state === HEARD, folder: a.folder?.name ?? "", used: here.has(a.id) })).sort((a, b) => a.used - b.used || a.name.localeCompare(b.name, "ar"));
    return Object.assign(await super._prepareContext(options), {
      rows, query: this.query, none: !this.query && !rows.length, many: tokens.length > 1,
      who: !tokens.length ? "حدد مجهولًا على الخريطة" : tokens.length === 1 ? "انقر الشخصية فيصير هو، ويراه اللاعبون" : `بقي ${tokens.length} مجهولين`
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const search = this.element.querySelector("[name=query]");
    search.addEventListener("input", foundry.utils.debounce(async () => {
      this.query = search.value;
      const at = search.selectionStart;
      await this.render();
      const next = this.element?.querySelector("[name=query]");
      next?.focus();
      next?.setSelectionRange(at, at);
    }, 200));
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.#hook = Hooks.on("controlToken", foundry.utils.debounce(() => { if (this.rendered) this.render(); }, 60));
  }

  _onClose(options) {
    super._onClose(options);
    Hooks.off("controlToken", this.#hook);
    this.query = "";
  }
}

let faces = null;
/** Ask who these are. Whoever has a face already needs only the veil taken off. */
export function openFaces(tokens) {
  const list = tokens.filter(isNobody);
  if (!list.length) throw new Error("هذا للمجهولين. من له صورة احجبه أو اكشفه فقط");
  faces ??= new Faces();
  faces.last = list.map(t => t.uuid);
  return faces.render({ force: true });
}
