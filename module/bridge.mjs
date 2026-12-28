/** The GM's page asks the helper on this computer for work, does it, and answers. Nothing leaves the computer from here. */
import { fault, sure, whenReady } from "./common.mjs";
import { command, takeBack } from "./commands.mjs";

export const HUB = "http://127.0.0.1:39117", HEADERS = { "X-Sard": "page", "Content-Type": "application/json" };
const pause = ms => new Promise(done => setTimeout(done, ms));
let running = null;

async function answer({ id, name, args }) {
  let reply;
  try { reply = { id, text: await command(name, args) }; } catch (error) {
    console.error("سرد |", error);
    reply = { id, error: error.message };
  }
  await fetch(`${HUB}/answer`, { method: "POST", headers: HEADERS, body: JSON.stringify(reply) });
}

async function listen(me) {
  let met = false, wait = 2000;
  while (running === me) {
    // Only one GM answers, however many are connected.
    if (!game.user.isActiveGM) { await pause(5000); continue; }
    try {
      const response = await fetch(`${HUB}/next`, { headers: HEADERS, signal: me.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!met) { met = true; ui.notifications.info("اتصل سرد بالذكاء الاصطناعي على جهازك"); }
      wait = 2000;
      if (response.status === 200) await answer(await response.json());
    } catch {
      if (running !== me) return;
      met = false;
      // It may simply be closed, so ask less and less often.
      await pause(wait);
      wait = Math.min(wait * 1.5, 15000);
    }
  }
}

function change(on) {
  running?.abort();
  running = null;
  if (!on || !game.user.isGM) return;
  running = new AbortController();
  listen(running);
}

export function registerBridge() {
  game.settings.register("sard", "bridge", {
    name: "وصلة الذكاء الاصطناعي", hint: "للراوي: تجعل Antigravity أو غيره على هذا الجهاز يقرأ الشخصيات والأغراض واليوميات ويعدّلها وينشئها، وترتّب ملفات مدار بعد تغيير أسمائها. كل تعديل تظهر له بطاقة وزر تراجع.",
    scope: "client", config: true, type: Boolean, default: false, onChange: change
  });
  whenReady(() => change(game.settings.get("sard", "bridge")));
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const bridge = message.flags.sard?.bridge, button = html.querySelector("[data-bridge]");
    if (!bridge || !button) return;
    if (!game.user.isGM) return void button.remove();
    if (bridge.done) { button.disabled = true; button.textContent = "تم التراجع"; return; }
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const yes = !(bridge.created || bridge.made) || await sure("تراجع", "التراجع يحذف ما أنشأه الذكاء الاصطناعي، ومعه ما أضفته أنت إليه. هل تحذفه؟");
        if (yes) await takeBack(message); else button.disabled = false;
      } catch (error) {
        fault(error);
        button.disabled = false;
      }
    });
  });
}
