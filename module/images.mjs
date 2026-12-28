/** Pictures of a character: uploaded by dropping a file, and switched from the sheet or the token. */
import { act } from "./sheets.mjs";
import { nameOf } from "./cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const LIMIT = 10 * 1024 * 1024;
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif";

/** Unlinked tokens share the pictures of the character they come from. */
const owner = actor => game.actors.get(actor?.id) ?? actor;

/** What a file really is, whatever its name claims. */
export function imageFormat(bytes) {
  const ascii = (start, length) => String.fromCharCode(...bytes.slice(start, start + length));
  if ([137, 80, 78, 71].every((n, i) => bytes[i] === n)) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (ascii(0, 4) === "GIF8") return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "webp";
  return ascii(4, 4) === "ftyp" && ascii(8, 4).startsWith("avi") ? "avif" : null;
}

/** Store a picture from the user's computer in the world's own folder, under a name that cannot collide. */
export async function upload(file) {
  if (!game.user.can("FILES_UPLOAD")) throw new Error("رفع الملفات غير مسموح لك. يفعّله الراوي من صلاحيات اللاعبين");
  if (!file.size || file.size > LIMIT) throw new Error(`${file.name}: أقصى حجم للصورة 10 ميغابايت`);
  const type = imageFormat(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!type) throw new Error(`${file.name}: ليست صورة يقرأها فاوندري`);
  const Picker = foundry.applications.apps.FilePicker.implementation, dir = `worlds/${game.world.id}/sard`;
  await (folder ??= Picker.createDirectory("data", dir).catch(() => null));
  const renamed = new File([file], `${foundry.utils.randomID()}.${type}`, { type: `image/${type === "jpg" ? "jpeg" : type}` });
  const { path } = await Picker.upload("data", dir, renamed, {}, { notify: false }) || {};
  if (!path) throw new Error(`${file.name}: لم يقبل الخادم رفع الصورة`);
  return path;
}
/** Made once per session; an error only means that it is already there. */
let folder = null;

async function addImages(actor, sources) {
  const base = owner(actor), images = [...new Set([...base.system.images, ...sources])];
  if (images.length > base.system.images.length) await base.update({ "system.images": images });
}

/** Pictures dropped on an element: files from the computer, or one dragged from Foundry's file browser. */
export function bindImageDrop(element, actor, then = () => {}) {
  if (!element) return;
  element.addEventListener("dragover", event => { event.preventDefault(); element.classList.add("dropping"); });
  element.addEventListener("dragleave", event => { if (!element.contains(event.relatedTarget)) element.classList.remove("dropping"); });
  element.addEventListener("drop", async event => {
    element.classList.remove("dropping");
    const files = [...event.dataTransfer.files];
    let dragged = null;
    try { dragged = JSON.parse(event.dataTransfer.getData("text/plain"))?.texture?.src; } catch { /* Not something of Foundry's. */ }
    if (!files.length && !dragged) return;
    event.preventDefault();
    event.stopPropagation();
    await receive(element, actor, dragged ? [dragged] : files, then);
  });
}

async function receive(element, actor, list, then = () => {}) {
  element.classList.add("busy");
  try {
    const sources = [];
    for (const it of list) sources.push(typeof it === "string" ? it : await upload(it));
    await addImages(actor, sources);
    await then(sources[0]);
  } catch (error) {
    console.error("سرد |", error);
    ui.notifications.error(error.message);
  } finally { element.classList.remove("busy"); }
}

/** Show one token with another picture. What it looked like at first is kept, so it can go back. */
async function setFace(token, src) {
  const first = token.getFlag("sard", "face") ?? { src: token.texture.src, ring: token.ring?.subject?.texture ?? null };
  const back = src === null;
  await token.update({
    "texture.src": back ? first.src : src, ...(token.ring?.enabled ? { "ring.subject.texture": back ? first.ring : src } : {}),
    "flags.sard.face": back ? _del : first
  });
}

/* ---------------------------------------- */
/*  The window                              */
/* ---------------------------------------- */

class Gallery extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["sard", "gallery"], position: { width: 520, height: "auto" }, window: { title: "صور الشخصية", icon: "fa-solid fa-images" },
    actions: {
      portrait: act(function (el) { return this.actor.update({ img: srcOf(el) }); }),
      token: act(async function (el) {
        const src = srcOf(el);
        await this.actor.update({ "prototypeToken.texture.src": src });
        const placed = this.actor.getActiveTokens?.(true, true) ?? [];
        for (const token of placed.filter(t => t.actorLink)) await token.update({ "texture.src": src, "flags.sard.face": _del });
      }),
      drop: act(function (el) { const src = srcOf(el); return this.actor.update({ "system.images": this.actor.system.images.filter(i => i !== src) }); }),
      browse: act(function () {
        const Picker = foundry.applications.apps.FilePicker.implementation;
        new Picker({ type: "image", current: this.actor.img, callback: src => addImages(this.actor, [src]) }).render(true);
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/gallery.hbs", scrollable: [".tiles"] } };

  constructor(actor) {
    super({ id: `sard-gallery-${actor.id}` });
    this.actor = actor;
  }

  saving = Promise.resolve();
  get title() { return `صور ${nameOf(this.actor)}`; }

  async _prepareContext(options) {
    const { img, prototypeToken, system, isOwner } = this.actor, token = prototypeToken.texture.src;
    return Object.assign(await super._prepareContext(options), {
      accept: ACCEPT, editable: isOwner, canUpload: isOwner && game.user.can("FILES_UPLOAD"),
      images: [...new Set([img, token, ...system.images])].filter(Boolean).map(src => ({
        src, portrait: src === img, token: src === token, kept: system.images.includes(src)
      }))
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const sheet = this.element.querySelector(".tiles");
    if (this.actor.isOwner) bindImageDrop(sheet, this.actor);
    this.element.querySelector("input[type=file]")?.addEventListener("change", event => receive(sheet, this.actor, [...event.target.files]));
    this.actor.apps[this.id] = this;
  }

  _onClose(options) {
    super._onClose(options);
    delete this.actor.apps[this.id];
  }
}
const srcOf = el => el.closest("[data-src]").dataset.src;

/** The picture alone, as large as the screen allows. The GM can show it to everyone from its menu. */
function enlarge(actor, title = nameOf(actor)) {
  const { ImagePopout } = foundry.applications.apps;
  return new ImagePopout({ src: actor.img, uuid: actor.uuid, showTitle: true, window: { title } }).render({ force: true });
}

/** Right click on a portrait shows it large. */
export const bindPortrait = (element, actor) => element?.addEventListener("contextmenu", event => {
  event.preventDefault();
  event.stopPropagation();
  enlarge(actor);
});

export const openGallery = actor => {
  const base = owner(actor);
  return (base.apps[`sard-gallery-${base.id}`] ?? new Gallery(base)).render({ force: true });
};

/* ---------------------------------------- */
/*  On the token                            */
/* ---------------------------------------- */

let shownFor = null;

function onTokenHud(app, element) {
  const token = app.document, column = element.querySelector(".col.left"), base = owner(token.actor);
  if (!column || base?.type !== "character" || !token.isOwner) return;
  column.querySelector(".sard-faces")?.remove();
  const { icon, tile } = make, box = document.createElement("div");
  box.className = "sard-faces";
  const toggle = icon("fa-images", "صور الشخصية", () => { shownFor = shownFor === token.id ? null : token.id; panel.hidden = !shownFor; });
  toggle.className = "control-icon";
  const panel = document.createElement("div");
  panel.className = "sard faces-panel";
  panel.hidden = shownFor !== token.id;
  const first = token.getFlag("sard", "face")?.src ?? token.texture.src;
  panel.append(tile(first, token.texture.src === first, () => setFace(token, null)),
    ...[...new Set([base.img, ...base.system.images])].filter(src => src && src !== first).map(src => tile(src, token.texture.src === src, () => setFace(token, src))),
    icon("fa-plus", "أضف صورًا أو اسحبها إلى هنا", () => openGallery(base)));
  box.append(toggle, panel);
  column.append(box);
  // The map underneath must not react to what happens here.
  for (const name of ["pointerdown", "wheel", "contextmenu"]) box.addEventListener(name, event => event.stopPropagation());
  if (base.isOwner) bindImageDrop(box, base, src => setFace(token, src));
}

const make = {
  icon(name, label, click) {
    const b = Object.assign(document.createElement("button"), { type: "button", ariaLabel: label });
    b.dataset.tooltip = label;
    b.append(Object.assign(document.createElement("i"), { className: `fa-solid ${name}` }));
    b.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); click(); });
    return b;
  },
  tile(src, on, click) {
    const b = make.icon("", "", async () => { try { await click(); } catch (error) { ui.notifications.error(error.message); } });
    b.replaceChildren(Object.assign(document.createElement("img"), { src, alt: "", draggable: false }));
    b.className = on ? "face on" : "face";
    return b;
  }
};

export function registerImages() {
  Hooks.on("renderTokenHUD", onTokenHud);
  Hooks.on("closeTokenHUD", () => { shownFor = null; });
}
