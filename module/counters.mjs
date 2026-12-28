/** Which counters this world keeps. Read once while the world loads, before anyone in it is prepared. */
import { RESOURCES, takeOut } from "./rules.mjs";

const HINTS = {
  mana: "أطفئها فيختفي شريطها من كل ورقة، ولا يدفع أحد ثمنًا بها. ويبقى لكل تعويذة وتقنية ثمن مكتوب لا يتجاوز السقف أدناه.",
  sanity: "أطفئه فيختفي شريطه وجدول الجنون، ويقع على الصحة كل ضرر كان يصيبه.",
  luck: "أطفئه فيختفي شريطه، ولا تُعرض مساومات الحظ بعد الرمي، ولا يتراكم النحس."
};

export function registerCounters() {
  const world = { scope: "world", config: true, requiresReload: true };
  for (const [id, hint] of Object.entries(HINTS)) game.settings.register("sard", `count_${id}`, {
    ...world, name: `عداد ${RESOURCES[id]}`, hint: `${hint} قيمه محفوظة وتعود إن شغّلته من جديد.`, type: Boolean, default: true
  });
  game.settings.register("sard", "purseCap", {
    ...world, name: "سقف الثمن بلا مانا", hint: "حين تُطفأ المانا، هذا أغلى ما تصل إليه تعويذة أو تقنية في المرة الواحدة. المتغيرات ترفع الثمن كعادتها، فيبقى للاختيار معنى.",
    type: Number, range: { min: 1, max: 20, step: 1 }, default: 4
  });
  takeOut(Object.keys(HINTS).filter(id => !game.settings.get("sard", `count_${id}`)), game.settings.get("sard", "purseCap"));
}
