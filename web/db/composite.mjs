// Paste the AI result back onto the original photo, only inside the chosen zones (feathered edge), so nothing else can move.
// Same idea as the test environment (run_tests.py): final = out * soft + base * (1 - soft), soft = blurred mask.
// Drift = how much the model changed pixels far from the zones (lower is better); a warning sign, not a gate.
import sharp from 'sharp';

const raw = (img, w, h, channels) => {
  let s = img.resize(w, h, { fit: 'fill', kernel: 'nearest' });
  s = channels === 1 ? s.removeAlpha().extractChannel(0) : s.removeAlpha();
  return s.raw().toBuffer();
};

export async function composite({ base, out, masks }) {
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
