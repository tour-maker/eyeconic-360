// Paste the AI result back onto the original photo, only inside the chosen zones (feathered edge), so nothing else can move.
// Same idea as the test environment (run_tests.py): final = out * soft + base * (1 - soft), soft = blurred mask.
// Drift = how much the model changed pixels far from the zones (lower is better); a warning sign, not a gate.
import sharp from 'sharp';

const raw = (img, w, h, channels) => {
  let s = img.resize(w, h, { fit: 'fill', kernel: 'nearest' });
  s = channels === 1 ? s.removeAlpha().extractChannel(0) : s.removeAlpha();
  return s.raw().toBuffer();
};

export async function composite({ base, out, masks, grow = false }) {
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
  const blur = (sigma) => sharp(Buffer.from(union), { raw: { width: w, height: h, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  const soft = await blur(3), near = await blur(8);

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

/** Mask as saved: black/white PNG at the room's size (anything transparent counts as black), and its bounding box [x, y, w, h] (null when empty). */
export async function cleanMask(mask, w, h) {
  const g = await raw(sharp(mask).flatten({ background: '#000' }).threshold(128), w, h, 1);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] > 127) { const x = i % w, y = (i / w) | 0; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const png = await sharp(g, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
  return { png, bbox: n ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null, share: n / (w * h) };
}
