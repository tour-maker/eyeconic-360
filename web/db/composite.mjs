// Paste the AI result back onto the original photo, only inside the chosen zones (feathered edge), so nothing else can move.
// Same idea as the test environment (run_tests.py): final = out * soft + base * (1 - soft), soft = blurred mask.
// Drift = how much the model changed pixels far from the zones (lower is better); a warning sign, not a gate.
import sharp from 'sharp';

const raw = (img, w, h, channels) => {
  let s = img.resize(w, h, { fit: 'fill', kernel: 'nearest' });
  s = channels === 1 ? s.removeAlpha().extractChannel(0) : s.removeAlpha();
  return s.raw().toBuffer();
};

export async function composite({ base, out, masks, grow = false, expand = 0 }) {
  const { width: w, height: h } = await sharp(base).metadata();
  const b = await sharp(base).removeAlpha().raw().toBuffer();
  const o = await sharp(out).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  if (!masks.length) return { final: await sharp(o, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer(), pastedBack: false, drift: null };

  const union = new Uint8Array(w * h);
  for (const m of masks) {
    const g = await raw(sharp(m), w, h, 1);
    for (let i = 0; i < g.length; i++) if (g[i] > 127) union[i] = 255;
  }
  if (!union.some((v) => v)) return { final: await sharp(o, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer(), pastedBack: false, drift: null };
  if (grow) {                                                // widen the pasted-back area a little (about 1.2% of the long side) so a new item that is wider than the old one is not cut off
    const g = Math.max(6, Math.round(Math.max(w, h) * 0.012));
    const wide = await sharp(Buffer.from(union), { raw: { width: w, height: h, channels: 1 } }).blur(g).extractChannel(0).raw().toBuffer();
    for (let i = 0; i < union.length; i++) if (wide[i] > 12) union[i] = 255;
  }
  if (expand > 0) {                                          // a new item bigger than the drawn outline (a temple at its real size): paste back inside a box around the outline, wider than it by `expand` x its size, mostly upwards
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < union.length; i++) if (union[i]) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const ax0 = Math.max(0, Math.round(x0 - bw * expand)), ax1 = Math.min(w - 1, Math.round(x1 + bw * expand));
    const ay0 = Math.max(0, Math.round(y0 - bh * expand * 1.2)), ay1 = Math.min(h - 1, Math.round(y1 + bh * expand * 0.3));
    for (let y = ay0; y <= ay1; y++) union.fill(255, y * w + ax0, y * w + ax1 + 1);
  }
  const blur = (sigma) => sharp(Buffer.from(union), { raw: { width: w, height: h, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  const soft = await blur(expand > 0 ? 9 : 3), near = await blur(8);

  const fin = Buffer.alloc(b.length);
  let driftSum = 0, driftN = 0;
  for (let i = 0, p = 0; i < soft.length; i++, p += 3) {
    const a = soft[i] / 255;
    for (let c = 0; c < 3; c++) fin[p + c] = Math.round(o[p + c] * a + b[p + c] * (1 - a));
    if (near[i] < 3) { driftSum += (Math.abs(o[p] - b[p]) + Math.abs(o[p + 1] - b[p + 1]) + Math.abs(o[p + 2] - b[p + 2])) / 3; driftN++; }
  }
  return {
    final: await sharp(fin, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer(),
    pastedBack: true, drift: driftN ? Math.round((driftSum / driftN) * 100) / 100 : 0,
  };
}

/** The room photo with the chosen area tinted red (45%): the helper picture that tells the model where to edit. JPEG. */
export async function markArea(base, mask) {
  const { width: w, height: h } = await sharp(base).metadata();
  const b = await sharp(base).removeAlpha().raw().toBuffer();
  const m = await raw(sharp(mask), w, h, 1);
  const out = Buffer.alloc(b.length);
  for (let i = 0, p = 0; i < m.length; i++, p += 3) {
    const a = m[i] > 127 ? 0.45 : 0;
    out[p] = Math.round(255 * a + b[p] * (1 - a)); out[p + 1] = Math.round(b[p + 1] * (1 - a)); out[p + 2] = Math.round(b[p + 2] * (1 - a));
  }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

/** A box `k` times the size of the mask's bounding box, around the same centre (a little lower than centre is kept: it grows up
 *  more than down), inside the picture; as a clean mask PNG. For a temple shown at its real size, bigger than the outline drawn
 *  round the old one: this box is the red area the model is shown AND the area pasted back. */
export async function scaleBox(mask, w, h, k = 1.8) {
  const m = await cleanMask(mask, w, h);
  if (!m.bbox) return m;
  const [x, y, bw, bh] = m.bbox, nw = Math.min(w, Math.round(bw * k)), nh = Math.min(h, Math.round(bh * k));
  const nx = Math.max(0, Math.min(w - nw, Math.round(x + bw / 2 - nw / 2))), ny = Math.max(0, Math.min(h - nh, Math.round(y + bh * 0.6 - nh * 0.6)));
  const png = await sharp({ create: { width: w, height: h, channels: 3, background: '#000' } }).composite([{ input: await sharp({ create: { width: nw, height: nh, channels: 3, background: '#fff' } }).png().toBuffer(), left: nx, top: ny }]).png().toBuffer();
  return cleanMask(png, w, h);
}

/** Mask as saved: black/white PNG at the room's size (anything transparent counts as black), and its bounding box [x, y, w, h] (null when empty). */
export async function cleanMask(mask, w, h) {
  const g = await raw(sharp(mask).flatten({ background: '#000' }).threshold(128), w, h, 1);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] > 127) { const x = i % w, y = (i / w) | 0; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const png = await sharp(g, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
  return { png, bbox: n ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null, share: n / (w * h) };
}

// ---- AI pipeline (BUG-REPORT #18): one AI edit per change, each pasted back only inside its own area ----

/** Decode any image to raw RGB at w x h. */
export const rgbOf = (img, w, h) => sharp(img).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
/** Decode a mask to one byte per pixel (255 inside, 0 outside) at w x h. */
export async function maskOf(img, w, h) {
  const g = await raw(sharp(img).flatten({ background: '#000' }), w, h, 1);
  const m = new Uint8Array(w * h);
  for (let i = 0; i < g.length; i++) if (g[i] > 127) m[i] = 255;
  return m;
}
export const FEATHER = 10;                           // px of soft edge around an area (8-12 px)
/** Soft alpha of a mask: 255 inside, fading to 0 over about FEATHER px outside the edge, exactly 0 further away. */
export async function softOf(mask, w, h, feather = FEATHER) {
  const s = await sharp(Buffer.from(mask), { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(0.5, feather / 3)).extractChannel(0).raw().toBuffer();
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] ? 255 : Math.min(255, s[i] * 2);   // solid inside, the fade only outside
  return out;
}
/**
 * The paste area for a REPLACED item. The new one is rarely the same shape as the old (a wingback is taller than the chair
 * it replaces), so pasting only inside the drawn area slices it off: widen it, mostly upwards. Returns a mask PNG.
 */
export async function headroom(maskImg, w, h) {
  const m = await maskOf(maskImg, w, h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < m.length; i++) if (m[i]) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const out = new Uint8Array(w * h);
  if (x1 >= 0) {
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const up = Math.round(bh * 0.3), side = Math.round(bw * 0.1), down = Math.round(bh * 0.05);
    const wide = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) if (m[i]) { const x = i % w, row = i - x; wide.fill(255, row + Math.max(0, x - side), row + Math.min(w, x + side + 1)); }
    for (let i = 0; i < wide.length; i++) if (wide[i]) { const x = i % w, y = (i / w) | 0; for (let v = Math.max(0, y - up); v <= Math.min(h - 1, y + down); v++) out[v * w + x] = 255; }
  }
  return sharp(Buffer.from(out), { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
}
/** How much an edit changed the area: mean absolute RGB difference inside the mask (0-255). */
export function changeInside(base, patch, mask) {
  let sum = 0, n = 0;
  for (let i = 0, p = 0; i < mask.length; i++, p += 3) if (mask[i]) { sum += (Math.abs(patch[p] - base[p]) + Math.abs(patch[p + 1] - base[p + 1]) + Math.abs(patch[p + 2] - base[p + 2])) / 3; n++; }
  return n ? sum / n : 0;
}
/** Paste `patch` (raw RGB) onto `cur` (raw RGB, changed in place) through the soft alpha. Where alpha is 0 the bytes are not touched. */
export function pasteSoft(cur, patch, soft) {
  for (let i = 0, p = 0; i < soft.length; i++, p += 3) {
    const a = soft[i];
    if (!a) continue;
    if (a === 255) { cur[p] = patch[p]; cur[p + 1] = patch[p + 1]; cur[p + 2] = patch[p + 2]; continue; }
    const k = a / 255;
    for (let c = 0; c < 3; c++) cur[p + c] = Math.round(patch[p + c] * k + cur[p + c] * (1 - k));
  }
  return cur;
}
/**
 * Original + layers, in order. layers: [{ patch: image, mask: image | null }] (no mask = the whole picture).
 * Returns { raw, width, height, final (JPEG) }. Outside every feathered area `raw` is byte-identical to the original.
 */
export async function composeLayers(base, layers, feather = FEATHER) {
  const { width: w, height: h } = await sharp(base).metadata();
  const cur = Buffer.from(await sharp(base).removeAlpha().raw().toBuffer());
  for (const l of layers) {
    const patch = await rgbOf(l.patch, w, h);
    if (!l.mask) { patch.copy(cur); continue; }
    pasteSoft(cur, patch, await softOf(await maskOf(l.mask, w, h), w, h, feather));
  }
  return { raw: cur, width: w, height: h, final: await sharp(cur, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer() };
}
