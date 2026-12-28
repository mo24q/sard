/** Madar's frames, drawn on a canvas: a square of 1024, with the picture showing through a circle. */
const SIDE = 1024;
const MID = SIDE / 2, RAMP = [2, 4, 1, 3, 2, 0, 3, 4, 1, 3];
const GOLD = "332010 875725 CFA565 FEDF8B FFF8D5".split(" ");

/** The box around a shape, since the shine of the metal runs across it. */
function boxOf(shape) {
  const n = shape.match(/-?\d*\.?\d+/g).map(Number), xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const metal = colors => (g, [x1, y1, x2, y2]) => {
  const b = g.createLinearGradient(x1 + 0.18 * (x2 - x1), y1, x1 + 0.82 * (x2 - x1), y2);
  RAMP.forEach((c, i) => b.addColorStop(i / 9, `#${colors[c]}`));
  return b;
};
const flat = color => () => `#${color}`;
function ring(g, paint, r, w) {
  g.beginPath(); g.arc(MID, MID, r, 0, Math.PI * 2);
  g.strokeStyle = paint(g, [MID - r, MID - r, MID + r, MID + r]); g.lineWidth = w; g.stroke();
}
function shape(g, d, fill, line = null, width = 0) {
  const p = new Path2D(d), box = boxOf(d);
  if (fill) { g.fillStyle = fill(g, box); g.fill(p); }
  if (line) { g.strokeStyle = line(g, box); g.lineWidth = width; g.stroke(p); }
}
function star(g, x, y, r, fill) {
  g.save(); g.translate(x, y); g.scale(r, r);
  shape(g, "M0,-1 L0.21,-0.23 0.85,0 0.21,0.23 0,1 -0.21,0.23 -0.85,0 -0.21,-0.23 Z", fill);
  g.restore();
}
function around(g, count, draw) {
  for (let i = 0; i < count; i++) {
    g.save(); g.translate(MID, MID); g.rotate(Math.PI * 2 * i / count); g.translate(-MID, -MID);
    draw(); g.restore();
  }
}

function ornate(title, n, palette) {
  const c = palette.split(" "), own = metal(c), shadow = flat(c[0]), light = flat(c[4]), trim = n >= 2 ? metal(GOLD) : own, r = [468, 479, 450, 444][n];
  return { title, radius: r - 9, draw(g) {
    ring(g, shadow, r, 62); ring(g, trim, r, 56); ring(g, shadow, r, 42); ring(g, own, r, 36);
    ring(g, flat(c[1]), r - 13, 3); ring(g, light, r + 25, 2); ring(g, trim, r - 24, 5);
    if (n === 1) around(g, 96, () => shape(g, "M506,20 L518,43", null, shadow, 3));
    if (n === 0) around(g, 64, () => { shape(g, "M489,45 L512,32 535,45 512,56 Z", flat(c[1]), light, 1.8); star(g, 512, 44, 9, light); });
    if (n === 3) around(g, 16, () => {
      shape(g, "M455,63 L480,56 512,5 544,56 569,63 535,85 512,114 489,85 Z", shadow, trim, 5);
      shape(g, "M512,16 L537,63 512,54 487,63 Z", trim);
      shape(g, "M512,40 L531,69 512,102 493,69 Z", own, light, 2);
    });
    if (n === 2) around(g, 8, () => {
      shape(g, "M414,61 Q470,64 512,6 Q554,64 610,61 Q541,86 512,117 Q483,86 414,61 Z", shadow, trim, 6);
      shape(g, "M512,22 L549,62 512,101 475,62 Z", own, trim, 5);
      star(g, 512, 61, 30, light);
    });
    if (n === 0) around(g, 8, () => {
      shape(g, "M459,47 L493,28 512,5 531,28 565,47 531,59 512,82 493,59 Z", shadow, trim, 5);
      star(g, 512, 44, 32, own); star(g, 512, 44, 12, light);
    });
  } };
}

export const RIMS = [
  ornate("ذهبي", 0, "241609 73421C C18A3A F6CF75 FFF6C9"), ornate("فضي", 1, "111D2D 445668 8498A8 C7D4E3 F7FFFF"),
  ornate("زمرد", 2, "09201D 146B57 23AF8E 7EF6CB D7FFF4"), ornate("ياقوت", 3, "280C19 7A1536 BE294D F96172 FFDDB8"),
  { title: "بسيط", radius: 491, draw(g) { ring(g, flat("16232E"), 489, 25); ring(g, flat("F5F2E9"), 489, 14); } },
  { title: "بدون", radius: MID, draw() {} }
];

const surface = (w, h = w) => Object.assign(document.createElement("canvas"), { width: w, height: h });
export const freshCrop = () => ({ x: 0, y: 0, zoom: 1, turns: 0 });

/** Draw the picture inside its frame, on a canvas of any size. */
export function paint(canvas, picture, crop, rim) {
  const g = canvas.getContext("2d"), k = canvas.width / SIDE;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = "high";
  if (picture) {
    // The picture and its mask are drawn apart, so the mask cuts nothing else.
    const layer = surface(canvas.width), l = layer.getContext("2d");
    const s = 2 * rim.radius * crop.zoom / Math.min(picture.width, picture.height), w = picture.width * s, h = picture.height * s;
    l.imageSmoothingQuality = "high";
    l.scale(k, k);
    if (!rim.mask) { l.beginPath(); l.arc(MID, MID, rim.radius, 0, Math.PI * 2); l.clip(); }
    l.save(); l.translate(MID + crop.x, MID + crop.y); l.rotate(Math.PI / 2 * crop.turns); l.drawImage(picture, -w / 2, -h / 2, w, h); l.restore();
    if (rim.mask) { l.globalCompositeOperation = "destination-in"; l.drawImage(rim.mask, 0, 0, SIDE, SIDE); }
    g.drawImage(layer, 0, 0);
  }
  g.scale(k, k);
  if (rim.art) g.drawImage(rim.art, 0, 0, SIDE, SIDE); else rim.draw(g);
}

/** What the canvas is saved as. */
export async function encode(picture, crop, rim, size, type) {
  const canvas = surface(size);
  paint(canvas, picture, crop, rim);
  const blob = await new Promise(done => canvas.toBlob(done, `image/${type}`, 0.9));
  if (blob?.type !== `image/${type}`) throw new Error("لم يستطع المتصفح حفظ الصورة بهذه الصيغة. جرّب PNG");
  return blob;
}

/** A frame of someone's own: square, closed, and clear in the middle. */
export async function importRim(file) {
  const art = await createImageBitmap(file), n = art.width;
  if (n !== art.height || n < 16 || n > 4096) throw new Error("اختر إطارًا مربعًا حتى لا يتشوه عند الحفظ");
  const canvas = surface(n), g = canvas.getContext("2d");
  g.drawImage(art, 0, 0);
  const image = g.getImageData(0, 0, n, n), a = image.data, seen = new Uint8Array(n * n), queue = new Int32Array(n * n), start = n * (n >> 1) + (n >> 1);
  if (a[start * 4 + 3] > 95) throw new Error("يحتاج الإطار إلى فتحة شفافة في وسطه");
  let end = 1;
  queue[0] = start; seen[start] = 255;
  for (let k = 0; k < end; k++) {
    const p = queue[k];
    if (p % n === 0 || p % n === n - 1 || p < n || p >= n * (n - 1)) throw new Error("الإطار مفتوح عند الحافة. اختر إطارًا مغلقًا حول وسطه الشفاف");
    for (const q of [p + 1, p - 1, p + n, p - n]) if (!seen[q]) { seen[q] = 255; if (a[4 * q + 3] < 210) queue[end++] = q; }
  }
  for (let i = 0; i < seen.length; i++) a[4 * i + 3] = seen[i];
  g.putImageData(image, 0, 0);
  return { title: "مخصص", radius: MID, art, mask: canvas };
}
