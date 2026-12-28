/** What makes a map heavy to play on, measured on the map that is open: things a player's computer pays for and the GM can change. */
import { characters } from "./common.mjs";

/** Beyond these a picture costs more than anyone can see. A texture takes four bytes a pixel whatever its file weighs. */
const MAP = 40e6, FACE = 1024, FILE = 4e6;

/** The name of the graphics chip, or of the program that stands in for a missing one. */
export function chip(gl) {
  const more = gl?.getExtension("WEBGL_debug_renderer_info");
  return gl?.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "";
}
/** Whether the browser draws without the graphics card, which makes everything slow however light the map is. */
export const unaided = name => /swiftshader|llvmpipe|software|basic render/i.test(name);

/** Notes about this computer. */
export function aboutHere() {
  const { renderer } = canvas.app ?? {}, notes = [];
  if (renderer?.gl && unaided(chip(renderer.gl))) notes.push("المتصفح على هذا الجهاز يرسم بلا كرت الشاشة. فعّل «تسريع الرسومات» من إعدادات المتصفح ثم أعد تشغيله");
  if (game.settings.get("core", "maxFPS") > 60) notes.push("الإطارات فوق 60 في إعدادات Foundry. ثلاثون تكفي للعب");
  return notes;
}

const sizeOf = async src => { try { return Number((await fetch(src, { method: "HEAD" })).headers.get("content-length")) || 0; } catch { return 0; } };
const mb = bytes => `${Math.round(bytes / 1e5) / 10} ميغا`;
const nameOf = src => decodeURIComponent(src.split("/").pop());

/** Notes about the open map and the world, for the GM. */
export async function aboutWorld() {
  const { scene } = canvas, notes = [], { getTexture } = foundry.canvas;
  if (canvas.ready && scene) {
    const { width = 0, height = 0 } = canvas.primary?.background?.texture ?? {};
    if (width * height > MAP) notes.push(`صورة الخريطة ${width}×${height}، وتأخذ ${mb(width * height * 4)} من ذاكرة كل لاعب. صغّرها إلى 100 بكسل للمربع`);
    const tokens = scene.tokens.contents, faces = [...new Set(tokens.map(t => t.texture.src).filter(Boolean))];
    const big = faces.filter(src => { const t = getTexture?.(src); return t && Math.max(t.width, t.height) > FACE; });
    if (big.length) notes.push(`${big.length} من صور الرموز أكبر من ${FACE} بكسل: ${big.slice(0, 4).map(nameOf).join("، ")}. يكفي الرمز 400`);
    const files = [...new Set([...faces, ...scene.tiles.map(t => t.texture.src), ...canvas.sounds?.placeables.map(s => s.document.path) ?? []].filter(Boolean))].slice(0, 80);
    const heavy = (await Promise.all(files.map(async src => [src, await sizeOf(src)]))).filter(([, size]) => size > FILE);
    if (heavy.length) notes.push(`ملفات ثقيلة يحمّلها كل لاعب: ${heavy.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([src, size]) => `${nameOf(src)} (${mb(size)})`).join("، ")}`);
    const lit = scene.lights.filter(l => l.config.animation?.type).length;
    if (lit > 8) notes.push(`${lit} ضوءًا متحركًا في الخريطة. اجعل أكثرها ثابتًا`);
    const watching = tokens.filter(t => t.sight.enabled && !t.actor?.hasPlayerOwner).length;
    if (watching > 4) notes.push(`${watching} رمزًا للراوي بصرها مفعّل. البصر يحتاجه رموز اللاعبين وحدهم`);
    if (scene.walls.size > 1500) notes.push(`${scene.walls.size} جدارًا في الخريطة. قلّل الجدران المنحنية الكثيرة النقاط`);
  }
  if (game.messages.size > 700) notes.push(`${game.messages.size} رسالة في المحادثة يحمّلها كل من يدخل. احفظها ثم امسحها من تبويب المحادثة`);
  const people = characters().length;
  if (people > 300) notes.push(`${people} شخصية في العالم يحمّلها كل من يدخل. انقل ما لا تحتاجه إلى حزمة Compendium`);
  const active = [...game.modules].filter(m => m.active).length;
  if (active > 25) notes.push(`${active} مودًا مفعّلًا. أطفئ ما لا تستعمله`);
  return notes;
}
