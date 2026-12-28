/** Foundry's own interface, made simpler for players and lighter for every computer. */

/** What a computer starts with. Anyone may raise it later from Foundry's settings, and it stays raised. */
const LIGHT = { performanceMode: 0, maxFPS: 30 };
/** Torches that flicker and sight that glides redraw the light of the whole map without rest. Players start without them. */
const STILL = { lightAnimation: false, visionAnimation: false };

const simplify = () => document.body.classList.toggle("sard-lean", !game.user.isGM && game.settings.get("sard", "lean"));

/** Give Foundry's own settings another start, and set them now if this computer never had it. */
function start(values, first) {
  const store = game.settings.storage.get("client");
  for (const [name, value] of Object.entries(values)) {
    const setting = game.settings.settings.get(`core.${name}`);
    if (!setting) continue;
    if (setting.type?.options) setting.type.options.initial = setting.type.initial = value;
    setting.default = value;
    if (first) store.setItem(`core.${name}`, JSON.stringify(value));
  }
}

/** Checks to run, and what to say to whoever plays without their graphics card. */
function registerCheck() {
  /** The settings want a window to open; this one only runs the check and shows what it found. */
  class Check extends foundry.applications.api.ApplicationV2 {
    async render() { await (await import("./check.mjs")).check(); return this; }
  }
  game.settings.registerMenu("sard", "check", {
    name: "فحص سرد", label: "افحص الآن", icon: "fa-solid fa-stethoscope", type: Check, restricted: false,
    hint: "فحص قصير بعد كل تحديث، ومعه ما يبطّئ اللعب على جهازك وفي الخريطة المفتوحة. يعمل على نسخ مؤقتة يحذفها بعده، ولا يغيّر شخصياتك."
  });
  Hooks.once("canvasReady", async () => {
    const { chip, unaided } = await import("./weight.mjs");
    if (unaided(chip(canvas.app.renderer?.gl))) ui.notifications.warn("متصفحك يرسم الخريطة بلا كرت الشاشة، وهذا أكثر ما يبطّئ اللعب. فعّل «استخدام تسريع الرسومات» من إعدادات المتصفح، قسم النظام، ثم أعد تشغيله.", { permanent: true });
  });
}

export function registerInterface() {
  game.settings.register("sard", "lean", {
    name: "واجهة مختصرة للاعبين", hint: "تخفي عن اللاعبين أدوات الخريطة وكل تبويب عدا المحادثة والشخصيات والموسيقى والإعدادات. واجهة الراوي لا تتغير.",
    scope: "world", config: true, type: Boolean, default: true, onChange: simplify
  });
  for (const mark of ["lightened", "stilled"]) game.settings.register("sard", mark, { scope: "client", config: false, type: Boolean, default: false });
  registerCheck();

  // Foundry registers its settings after init and reads these before drawing the first map.
  Hooks.once("setup", () => {
    LIGHT.performanceMode = CONST.CANVAS_PERFORMANCE_MODES.LOW;
    for (const [mark, values, wanted] of [["lightened", LIGHT, true], ["stilled", STILL, game.user && !game.user.isGM]]) {
      if (!wanted) continue;
      const first = !game.settings.get("sard", mark);
      start(values, first);
      if (first) game.settings.set("sard", mark, true);
    }
  });
  Hooks.once("ready", () => {
    simplify();
    document.body.classList.add("sard-ui");
  });
}
