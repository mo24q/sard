import * as D from "./module/data.mjs";
import { SardActor, SardItem, SardActiveEffect, SardCombat, SardToken, SardTokenDocument, SardTokenRuler, registerConditions, registerSense } from "./module/documents.mjs";
import { canHelp, canReact, registerDeath, registerQueries, request, registerZones } from "./module/engine.mjs";
import * as S from "./module/sheets.mjs";
import { registerEffects } from "./module/effects.mjs";
import { registerImages } from "./module/images.mjs";
import { registerStates } from "./module/scenes.mjs";
import { registerHud } from "./module/hud.mjs";
import { registerPrompts } from "./module/prompts.mjs";
import { registerTracker } from "./module/tracker.mjs";
import { registerInterface } from "./module/interface.mjs";
import { answer, bindCheck, bindUsage, bindWounds, registerRolls } from "./module/roll.mjs";
import { GroupSheet, registerGroup } from "./module/group.mjs";
import { registerCounters } from "./module/counters.mjs";
import { fault } from "./module/common.mjs";
import { registerStage } from "./module/stage.mjs";
import { registerArcana } from "./module/arcana.mjs";
import { registerSpellbook } from "./module/spellbook.mjs";
import { registerDojo } from "./module/dojo.mjs";
import { registerDrill } from "./module/drill.mjs";
import { registerVeil } from "./module/veil.mjs";
import { registerTalks } from "./module/talks.mjs";
import { registerCrowdBar } from "./module/crowdbar.mjs";
import { registerChase } from "./module/chasebar.mjs";
import { showNumbers } from "./module/feedback.mjs";

Hooks.once("init", () => {
  CONFIG.Actor.documentClass = SardActor;
  CONFIG.Item.documentClass = SardItem;
  CONFIG.ActiveEffect.documentClass = SardActiveEffect;
  CONFIG.Combat.documentClass = SardCombat;
  CONFIG.Token.documentClass = SardTokenDocument;
  CONFIG.Token.objectClass = SardToken;
  CONFIG.Token.rulerClass = SardTokenRuler;
  CONFIG.Combat.initiative = { formula: "1d20 + @init", decimals: 0 };
  Object.assign(CONFIG.Actor.dataModels, { character: D.CharacterData, hero: D.CharacterData, group: D.GroupData });
  Object.assign(CONFIG.Actor.typeIcons ??= {}, { hero: "fa-solid fa-shield-halved", character: "fa-solid fa-user", group: "fa-solid fa-people-group" });
  Object.assign(CONFIG.Item.dataModels, { ability: D.AbilityData, effect: D.EffectData, skillPack: D.SkillPackData, rune: D.RuneData, gesture: D.GestureData, inflection: D.InflectionData, art: D.ArtData, technique: D.TechniqueData, knack: D.KnackData });
  CONFIG.ActiveEffect.dataModels.state = D.StateData;
  CONFIG.ChatMessage.dataModels.usage = D.UsageData;
  CONFIG.RegionBehavior.dataModels.zone = D.ZoneData;
  CONFIG.RegionBehavior.typeIcons.zone = "fa-solid fa-hurricane";

  const sheets = foundry.applications.apps.DocumentSheetConfig;
  const register = (doc, sheet, type, label) => sheets.registerSheet(doc, "sard", sheet, { types: [type], makeDefault: true, label });
  register(Actor, S.CharacterSheet, "character", "بطل");
  sheets.registerSheet(Actor, "sard", S.NpcSheet, { types: ["character"], makeDefault: false, label: "شخصية أو عشوائي" });
  register(Actor, GroupSheet, "group", "مجموعة");
  register(Item, S.AbilitySheet, "ability", "محرر القدرات");
  register(Item, S.EffectSheet, "effect", "محرر التأثيرات");
  register(Item, S.SkillPackSheet, "skillPack", "محرر الحزم");
  register(Item, S.PartSheet, "rune", "محرر الغوائر");
  register(Item, S.PartSheet, "gesture", "محرر الإيماءات");
  register(Item, S.PartSheet, "inflection", "محرر المتغيرات");
  register(Item, S.PartSheet, "art", "محرر الفنون");
  register(Item, S.PartSheet, "technique", "محرر التقنيات");
  register(Item, S.PartSheet, "knack", "محرر المتغيرات");
  register(ActiveEffect, S.StateSheet, "state", "محرر الحالة");

  registerCounters();
  registerQueries();
  registerDeath();
  registerZones();
  registerImages();
  registerEffects();
  registerConditions();
  registerSense();
  registerStates();
  registerHud();
  registerPrompts();
  registerTracker();
  registerInterface();
  registerRolls();
  registerStage();
  registerArcana();
  registerSpellbook();
  registerDojo();
  registerDrill();
  registerGroup();
  registerVeil();
  registerTalks();
  registerCrowdBar();
  registerChase();
});

/** The GM's tools come as soon as it is known who is playing. */
let asked = false;
for (const moment of ["setup", "ready"]) Hooks.once(moment, () => {
  if (asked || !game.user?.isGM) return;
  asked = true;
  import("./module/gm.mjs").then(gm => gm.registerGm()).catch(fault);
});

Hooks.on("updateActor", showNumbers);

/** Chat cards are stored HTML, so each client hides the buttons it may not use. */
Hooks.on("renderChatMessageHTML", (message, html) => {
  if (message.flags.sard?.check) return bindCheck(message, html);
  if (message.type !== "usage") return;
  bindUsage(message, html);
  bindWounds(message, html);
  const { targets, counters = [] } = message.system.state;
  for (const box of html.querySelectorAll(".replies")) {
    const { index, sard, helper } = box.querySelector("[data-index]").dataset, target = (sard === "counter" ? counters : targets)[index], friend = helper ? target.helpers?.[helper] : null;
    if (!(helper ? canHelp(target, friend) : canReact(target)) || !fromUuidSync((friend ?? target).actor)?.isOwner) box.remove();
  }
  for (const button of html.querySelectorAll("[data-sard]")) {
    const { sard: action, index, item, effect, how, helper, open } = button.dataset;
    if (action === "treat") {
      // Whatever it offered to treat may have healed since.
      if (!fromUuidSync(effect)?.parent?.isOwner) button.remove();
      else button.addEventListener("click", () => request("treat", { effect, how }));
      continue;
    }
    const place = (action === "counter" ? counters : targets)[index], ours = action === "gain" ? message.system.state.actor : (helper ? place?.helpers?.[helper] : place)?.actor;
    const allowed = game.user.isGM || (["roll", "react", "counter", "gain"].includes(action) && fromUuidSync(ours)?.isOwner);
    if (!allowed) { button.remove(); continue; }
    button.addEventListener("click", event => answer(button, message, { action, index: index === "" ? null : Number(index), item, helper: helper ? Number(helper) : null, open: !!open, who: ours }));
  }
});
