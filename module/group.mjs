/** The sheet of a group: any gathering of characters, with what matters of each and of all. */
import { act, SardSheet } from "./sheets.mjs";
import { characters, fault } from "./common.mjs";
import { ROLES } from "./data.mjs";
import { SAVES, isExtra } from "./rules.mjs";
import { asFoe, bossFor, clash, groups, hitting, membersOf, portrait, talents, together } from "./party.mjs";
import { adjusted, bindVitals, vitals } from "./vitals.mjs";
import { signed, brief } from "./view.mjs";
import { nameOf } from "./cards.mjs";

const memberOf = el => el.closest("[data-member]").dataset.member;
/** Everyone in a folder of actors, and in the folders inside it. */
const inside = folder => [...folder.contents, ...folder.children.flatMap(c => inside(c.folder))];

export class GroupSheet extends SardSheet(foundry.applications.sheets.ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["group"], position: { width: 1000, height: 780 },
    actions: {
      heroes: act(function () { return this.add(characters().filter(a => a.system.role === "hero")); }),
      tokens: act(function () {
        const picked = canvas.tokens?.controlled ?? [];
        if (!picked.length) throw new Error("حدد رموزًا على الخريطة أولًا");
        return this.add(picked.map(t => game.actors.get(t.document.actorId)));
      }),
      place: act(function () { return place(this.actor, canvas.stage?.pivot); }),
      open: act(function (el) { game.actors.get(memberOf(el))?.sheet.render(true); }),
      drop: act(function (el) { const id = memberOf(el); return this.#save(this.#members.filter(m => m.id !== id)); }),
      count: act(function (el) {
        const id = memberOf(el), by = Number(el.dataset.by);
        return this.#save(this.#members.map(m => m.id === id ? { ...m, count: Math.max(1, m.count + by) } : m));
      }),
      all: act(async function () {
        const typed = this.element.querySelector("[data-all]").value.trim();
        if (!/^[+\-−]\s*[\d٠-٩]+$/.test(typed)) throw new Error("اكتب ‎-7 للضرر أو ‎+5 للشفاء");
        const updates = membersOf(this.actor).filter(m => m.actor.isOwner && m.actor.prototypeToken.actorLink).map(({ actor }) => {
          const { value, temp } = adjusted(actor.system.resources.health, typed);
          return { _id: actor.id, "system.resources.health.value": value, "system.resources.health.temp": temp };
        });
        if (!updates.length) throw new Error("العشوائيون لكل رمز صحته على الخريطة");
        await Actor.implementation.updateDocuments(updates);
      })
    }
  };
  static PARTS = { body: { template: "systems/sard/templates/group.hbs", templates: ["systems/sard/templates/parts/vitals.hbs"], scrollable: [".group-main"] } };

  /** The group they are measured against, and how long their boss should last. */
  against = "";
  rounds = 4;
  #hooks = [];

  get #members() { return this.actor.system.toObject().members; }
  #save(members) { return this.actor.update({ "system.members": members }); }

  /** Whoever repeats is counted again, unless there is only one of them in the world. A group brings its members. */
  async add(actors) {
    const members = this.#members;
    let fresh = 0;
    const one = (actor, count = 1) => {
      if (actor.type === "group") { if (actor !== this.actor) for (const m of membersOf(actor)) one(m.actor, m.count); return; }
      const was = members.find(m => m.id === actor.id);
      if (!was) members.push({ id: actor.id, count }); else if (actor.system.role === "mob") was.count += count; else return;
      fresh++;
    };
    for (const actor of actors) if (actor) one(actor);
    if (!fresh) return void ui.notifications.info("كلهم في المجموعة من قبل");
    await this.#save(members);
  }

  async #bring(actors) {
    if (!this.isEditable) return null;
    if (actors.some(a => a.pack)) return void ui.notifications.warn("انسخها إلى عالمك أولًا");
    await this.add(actors).catch(fault);
    return null;
  }
  _onDropActor(event, actor) { return this.#bring([actor.isToken ? actor.token.baseActor : actor].filter(Boolean)); }
  _onDropFolder(event, folder) { return folder.type === "Actor" ? this.#bring(inside(folder)) : null; }
  /** A group carries people, not things. */
  _onDropItem() { return null; }
  _onDropActiveEffect() { return null; }

  async _prepareContext(options) {
    // A player who is shown a group sees only those of it they may see anyway.
    const seen = group => membersOf(group).filter(m => m.actor.testUserPermission(game.user, "OBSERVER")).map(m => portrait(m.actor, m.count));
    const others = groups().filter(g => g !== this.actor && g.testUserPermission(game.user, "OBSERVER")), rival = others.find(g => g.id === this.against);
    const ours = seen(this.actor), theirs = rival ? seen(rival) : [], foe = theirs.length ? asFoe(together(theirs)) : undefined;
    const met = foe ? ours.map(r => portrait(r.actor, r.count, foe)) : ours, whole = together(met);
    const fight = theirs.length && ours.length ? clash(whole, together(theirs.map(r => portrait(r.actor, r.count, asFoe(whole))))) : null;
    const told = n => n === Infinity ? "أبدًا" : `${n} جولة`;
    return Object.assign(await super._prepareContext(options), {
      whole,  rivals: Object.fromEntries([["", "خصم عادي"], ...others.map(g => [g.id, g.name])]), against: this.against,
      fight: fight && { ...fight, win: told(fight.win), lose: told(fight.lose) }, boss: ours.length ? bossFor(ours, this.rounds) : null, rounds: this.rounds,
      guards: whole.guards.map(g => ({ ...g, weak: whole.weak.id === g.id && ours.length > 1 })),
      talents: talents(ours).map(t => ({ ...t, value: signed(t.value) })),
      members: met.map(r => ({
        ...r, id: r.actor.id, name: nameOf(r.actor), img: r.actor.img, roleName: ROLES[r.role], many: r.role === "mob", vitals: vitals(r.actor), hit: signed(hitting(r.actor)), init: signed(r.init),
        guards: r.guards.map(g => ({ ...g, label: SAVES[g.id] })), freeFrom: r.free.from.join(" + ") || "لا شيء", burstFrom: r.burst.from.join(" + ") || "لا شيء", more: r.burst.due > r.free.due,
        states: brief(r.actor), wards: Object.values(r.actor.system.resistances), counters: isExtra(r.actor.system) ? Object.values(r.actor.system.counters) : [],
        card: Object.values(r.actor.system.card).filter(Boolean).join(" · ")
      }))
    });
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    // Whatever changes about one of them shows at once, however many changes come together.
    const again = foundry.utils.debounce(() => this.rendered && this.render(), 150);
    const mine = doc => { for (let d = doc; d; d = d.parent) if (d.documentName === "Actor") return void (this.actor.system.members.some(m => m.id === d.id) && again()); };
    this.#hooks = ["updateActor", "deleteActor", ...["Item", "ActiveEffect"].flatMap(d => ["create", "update", "delete"].map(w => `${w}${d}`))].map(name => [name, Hooks.on(name, mine)]);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const { element } = this, on = (at, work) => element.querySelector(at)?.addEventListener("change", event => { event.stopPropagation(); work(event.target.value); this.render(); });
    on("[data-against]", value => { this.against = value; });
    on("[data-rounds]", value => { this.rounds = Number(value); });
    element.querySelector("[data-all]")?.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); element.querySelector("[data-action=all]").click(); } });
    for (const card of element.querySelectorAll("[data-member]")) {
      card.id = `${this.id}-${card.dataset.member}`;
      bindVitals(card, game.actors.get(card.dataset.member));
    }
  }

  _onClose(options) {
    super._onClose(options);
    for (const [name, id] of this.#hooks) Hooks.off(name, id);
  }
}

/** Put a group on the map, side by side around a point. Whoever has one token in the world and is already there stays where they are. */
export async function place(group, at) {
  const { scene, grid } = canvas;
  if (!canvas.ready || !scene) throw new Error("افتح خريطة أولًا");
  const list = membersOf(group).flatMap(({ actor, count }) => {
    if (actor.prototypeToken.actorLink) return scene.tokens.some(t => t.actorId === actor.id) ? [] : [actor];
    return Array(count).fill(actor);
  });
  if (!list.length) return void ui.notifications.info("كلهم على الخريطة");
  const across = Math.ceil(Math.sqrt(list.length)), tokens = [];
  for (const [i, actor] of list.entries()) {
    const { x, y } = grid.getTopLeftPoint({ x: at.x + (i % across) * grid.sizeX, y: at.y + Math.floor(i / across) * grid.sizeY });
    tokens.push((await actor.getTokenDocument({ x, y }, { parent: scene })).toObject());
  }
  await scene.createEmbeddedDocuments("Token", tokens);
}

export function registerGroup() {
  // A group is not a token of its own: dropped on a map, its members stand there.
  Hooks.on("dropCanvasData", (_, data) => {
    const group = data.type === "Actor" ? fromUuidSync(data.uuid) : null;
    if (group?.type !== "group") return;
    if (game.user.isGM) place(group, data).catch(fault);
    return false;
  });
}
