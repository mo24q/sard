/**
 * Talk between tokens that goes on by itself and comes round again. A talk is kept on its scene, and every computer works out from
 * the server's clock which line is due. So nothing is sent while they speak, everyone reads the same line at the same moment, and
 * whoever comes late falls into the middle of it.
 */
export const talksOf = scene => scene?.flags?.sard?.talks ?? {};
/** Never more than these on one screen, however many are talking. */
const MOST = 5;

/** How many seconds a line stays, by how long it takes to read. */
export const readingTime = text => Math.max(3, Math.min(12, Math.round(2 + text.length / 13)));

/** A number that looks random and is the same on every computer. */
const scatter = n => { let x = Math.imul(n ^ 0x9E3779B9, 0x85EBCA6B); x = Math.imul(x ^ x >>> 13, 0xC2B2AE35); return (x ^ x >>> 16) >>> 0; };

/** Which of `size` lines comes `n`th: every one is said before any is said again, in another order each time, and none twice running. */
export function shuffled(n, size) {
  if (size < 3) return n % size;
  const deal = round => {
    const cards = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i--) { const j = scatter(round * 97 + i) % (i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
    return cards;
  };
  const round = Math.floor(n / size), cards = deal(round);
  if (round && cards[0] === deal(round - 1).at(-1)) [cards[0], cards[1]] = [cards[1], cards[0]];
  return cards[n % size];
}

/** What is being said at this moment, in milliseconds: which line, who says it, and which turn of the talk it is. Null while they are silent. */
export function lineAt(talk, now) {
  const lines = talk.lines.filter(l => l.text.trim()), at = (now - talk.since) / 1000, gap = Math.max(0, talk.gap);
  if (!talk.on || !lines.length || at < 0) return null;
  if (talk.order === "random") {
    // Anyone says anything.
    if (!talk.tokens.length) return null;
    const longest = Math.max(...lines.map(l => readingTime(l.text))), slot = longest + gap, n = Math.floor(at / slot);
    const line = lines[shuffled(n, lines.length)];
    return at % slot < readingTime(line.text) ? { key: n, who: talk.tokens[scatter(n * 2) % talk.tokens.length], text: line.text, left: readingTime(line.text) - at % slot } : null;
  }
  const lengths = lines.map(l => readingTime(l.text) + gap), round = lengths.reduce((a, b) => a + b, 0) + Math.max(0, talk.rest);
  const turn = Math.floor(at / round);
  if (turn > 0 && !talk.loop) return null;
  let into = at - turn * round;
  for (const [i, line] of lines.entries()) {
    if (into < lengths[i]) {
      const stay = readingTime(line.text);
      return into < stay ? { key: turn * lines.length + i, who: line.who, text: line.text, left: stay - into } : null;
    }
    into -= lengths[i];
  }
  return null;
}

/* ---------------------------------------- */
/*  On the screen                           */
/* ---------------------------------------- */

/** Bubbles by talk: { token, element, key, until }. */
const bubbles = new Map();
let layer = null, frame = 0;

/** People fall silent for a fight on this map, and while the game is paused. */
const quiet = () => game.paused || !!(game.combat?.started && [undefined, null, canvas.scene?.id].includes(game.combat.scene?.id));

const far = (a, b) => canvas.grid.measurePath([a, b]).distance;

/** Whether this person would hear it: they see who speaks, and one of their own stands near enough. */
function heard(token, reach) {
  if (!token?.isVisible || token.document.hidden) return false;
  if (game.user.isGM || !reach) return true;
  const own = canvas.tokens.placeables.filter(t => t.isOwner);
  return !own.length || own.some(t => far(t.center, token.center) <= reach);
}

/** Bubbles are drawn over the map and not on it, so they stay readable however far the map is zoomed out. */
function follow() {
  frame = 0;
  if (!bubbles.size) return;
  for (const bubble of bubbles.values()) {
    const { token, element } = bubble;
    if (token.destroyed || !token.document) continue;
    const { width } = token.document.getSize(), p = canvas.clientCoordinatesFromCanvas({ x: token.position.x + width / 2, y: token.position.y });
    const at = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
    if (bubble.at !== at) element.style.transform = bubble.at = at;
  }
  frame = requestAnimationFrame(follow);
}

function drop(id) {
  const bubble = bubbles.get(id);
  if (!bubble) return;
  bubbles.delete(id);
  bubble.element.classList.add("gone");
  setTimeout(() => bubble.element.remove(), 250);
}

function say(id, token, line) {
  const old = bubbles.get(id);
  if (old) { old.element.remove(); bubbles.delete(id); }
  if (bubbles.size >= MOST) return;
  layer ??= Object.assign(document.createElement("div"), { id: "sard-talk", dir: "rtl" });
  if (!layer.isConnected) document.body.append(layer);
  const element = document.createElement("div");
  element.append(Object.assign(document.createElement("p"), { textContent: line.text }));
  layer.append(element);
  bubbles.set(id, { token, element, key: line.key });
  frame ||= requestAnimationFrame(follow);
}

function tick() {
  const talks = canvas.ready && !document.hidden && game.settings.get("sard", "talk") && !quiet() ? talksOf(canvas.scene) : {}, now = game.time.serverTime;
  for (const id of [...bubbles.keys()]) if (!talks[id]) drop(id);
  for (const [id, talk] of Object.entries(talks)) {
    const line = lineAt(talk, now), token = line && canvas.tokens.get(line.who);
    if (!line || !token || !heard(token, talk.reach)) { drop(id); continue; }
    const is = bubbles.get(id);
    if (is?.key !== line.key || is.token !== token) say(id, token, line);
  }
}

export function registerTalks() {
  game.settings.register("sard", "talk", {
    name: "حوارات الرموز", hint: "فقاعات الكلام فوق رموز الخريطة التي كتب لها الراوي حوارًا.", scope: "client", config: true, type: Boolean, default: true
  });
  Hooks.on("canvasTearDown", () => { for (const { element } of bubbles.values()) element.remove(); bubbles.clear(); });
  Hooks.once("ready", () => setInterval(tick, 500));
}
