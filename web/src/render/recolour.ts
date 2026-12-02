// Quick change: new colour x smooth shading (blurred brightness inside the mask) x a little fine detail.
// Twin of tools/recolour.py. Runs on the CPU over the object's bbox only (fast enough: < 60 ms for a full wall).

const TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  TO_LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const SRGB_STEPS = 4096;
const TO_SRGB = new Uint8ClampedArray(SRGB_STEPS + 1);
for (let i = 0; i <= SRGB_STEPS; i++) {
  const c = i / SRGB_STEPS;
  TO_SRGB[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}
const srgb = (v: number) => TO_SRGB[Math.min(SRGB_STEPS, Math.max(0, Math.round(v * SRGB_STEPS)))];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** Box blur (separable, in place) on a w*h float grid. */
function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / n;
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      src[y * w + x] = acc / n;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

export interface Sheen { contrast: number; detail: number }
const PLAIN: Sheen = { contrast: 1, detail: 1 };

interface Shading { lum: Float32Array; smooth: Float32Array; ref: number; k: number }

function analyse(base: ImageData, bits: Uint8Array): Shading {
  const { width: w, height: h, data } = base;
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    lum[i] = 0.2126 * TO_LIN[data[p]] + 0.7152 * TO_LIN[data[p + 1]] + 0.0722 * TO_LIN[data[p + 2]];
  }
  // smooth shading = masked blur at 1/4 resolution (blur(lum*m)/blur(m)), then bilinear upsample
  const s = 4;
  const sw = Math.max(1, Math.ceil(w / s)), sh = Math.max(1, Math.ceil(h / s));
  const num = new Float32Array(sw * sh), den = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!bits[i]) continue;
      const j = ((y / s) | 0) * sw + ((x / s) | 0);
      num[j] += lum[i];
      den[j] += 1;
    }
  for (let k = 0; k < 2; k++) {
    boxBlur(num, sw, sh, 2);
    boxBlur(den, sw, sh, 2);
  }
  const smoothLow = new Float32Array(sw * sh);
  for (let j = 0; j < smoothLow.length; j++) smoothLow[j] = den[j] > 1e-4 ? num[j] / den[j] : 0;
  const smooth = new Float32Array(n);
  const inside: number[] = [];
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / s - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!bits[i]) continue;
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / s - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const v =
        (smoothLow[y0 * sw + x0] * (1 - tx) + smoothLow[y0 * sw + x1] * tx) * (1 - ty) +
        (smoothLow[y1 * sw + x0] * (1 - tx) + smoothLow[y1 * sw + x1] * tx) * ty;
      smooth[i] = v > 0 ? v : lum[i];
      if ((i & 7) === 0) inside.push(smooth[i]);
    }
  }
  inside.sort((a, b) => a - b);
  const ref = Math.max(1e-4, inside.length ? inside[Math.floor(inside.length * 0.8)] : 1);
  // patterned originals (high fine-detail spread) use smooth shading only
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < n; i += 5) {
    if (!bits[i]) continue;
    const d = Math.log(Math.min(1.6, Math.max(0.5, (lum[i] + 0.004) / (smooth[i] + 0.004))));
    sum += d;
    sum2 += d * d;
    cnt++;
  }
  const spread = cnt ? Math.sqrt(Math.max(0, sum2 / cnt - (sum / cnt) ** 2)) : 0;
  const k = spread > 0.18 ? 0.15 : 0.7;
  return { lum, smooth, ref, k };
}

const ratio = (s: Shading, i: number) => Math.min(1.6, Math.max(0.5, (s.lum[i] + 0.004) / (s.smooth[i] + 0.004)));
const shadeOf = (s: Shading, i: number) => Math.min(1.35, Math.max(0.05, s.smooth[i] / s.ref));

/**
 * Recolour `base` (RGBA, bbox-sized) inside `bits`. Returns a new RGBA image whose alpha is `alpha`
 * (0 outside the mask), so drawing it over the photo can never touch pixels outside the object.
 * `sheen` is the surface finish: contrast > 1 reads glossier, < 1 flatter; detail > 1 adds texture.
 */
export function recolour(base: ImageData, bits: Uint8Array, alpha: Uint8ClampedArray, hex: string, sheen: Sheen = PLAIN): ImageData {
  const s = analyse(base, bits);
  const [r, g, b] = hexToRgb(hex).map((c) => TO_LIN[c]);
  const out = new ImageData(base.width, base.height);
  const o = out.data;
  for (let i = 0; i < bits.length; i++) {
    if (!bits[i]) continue;
    const f = shadeOf(s, i) ** sheen.contrast * ratio(s, i) ** (s.k * sheen.detail);
    const p = i * 4;
    o[p] = srgb(r * f);
    o[p + 1] = srgb(g * f);
    o[p + 2] = srgb(b * f);
    o[p + 3] = alpha[i];
  }
  return out;
}

/** Change only the surface finish, keeping the object's own colours. */
export function resurface(base: ImageData, bits: Uint8Array, alpha: Uint8ClampedArray, sheen: Sheen): ImageData {
  const s = analyse(base, bits);
  const out = new ImageData(base.width, base.height);
  const o = out.data, d = base.data;
  for (let i = 0; i < bits.length; i++) {
    if (!bits[i]) continue;
    const f = shadeOf(s, i) ** (sheen.contrast - 1) * ratio(s, i) ** (s.k * (sheen.detail - 1));
    const p = i * 4;
    o[p] = srgb(TO_LIN[d[p]] * f);
    o[p + 1] = srgb(TO_LIN[d[p + 1]] * f);
    o[p + 2] = srgb(TO_LIN[d[p + 2]] * f);
    o[p + 3] = alpha[i];
  }
  return out;
}
