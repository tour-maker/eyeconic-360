// Procedural material swatches drawn in the browser (no files, no network): marble veins, granite speckle,
// wood grain, herringbone, slats, fabric weave, velvet, leather, paint, stucco, limewash, brushed metal,
// gloss, wallpaper patterns, tiles with grout. Used as "placeholder" previews until a real image exists.

export type Material =
  | 'marble' | 'granite' | 'terrazzo' | 'stone' | 'wood' | 'herringbone' | 'slats' | 'fabric' | 'velvet' | 'leather'
  | 'paint' | 'stucco' | 'limewash' | 'metal' | 'gloss' | 'stripe' | 'geometric' | 'floral';

export interface SwatchSpec {
  material: Material;
  hex: string;
  seed: string;
  /** surface finish id: polished / gloss add a soft sheen */
  finish?: string;
  /** draw grout lines (tiles): cells per side */
  tiles?: number;
  size?: number;
}

/** Choose a material from what we know: the type, the variant, the colour name and its library palette. */
export function materialFor(typeId: string, variantId: string, colour: { id: string; name: string } | undefined, library?: string): { material: Material; tiles?: number } {
  const n = `${colour?.id ?? ''} ${colour?.name ?? ''}`.toLowerCase();
  const tiles = /vitrified|tiles?$|wall-tile/.test(typeId) || variantId === 'tile' ? (/(1200|1600)/.test(variantId) ? 2 : 3) : undefined;
  if (variantId === 'herringbone') return { material: 'herringbone' };
  if (/fluted|slatted|slats|planks/.test(variantId)) return { material: 'slats' };
  if (typeId === 'wallpaper' && ['stripe', 'geometric', 'floral'].includes(variantId)) return { material: variantId as Material };
  if (typeId === 'texture-paint') return { material: variantId === 'metallic' ? 'metal' : 'stucco' };
  if (variantId === 'limewash') return { material: 'limewash' };
  let material: Material;
  if (/marble|statuario|emperador|calacatta/.test(n)) material = 'marble';
  else if (/granite/.test(n)) material = 'granite';
  else if (/terrazzo|quartz/.test(n)) material = 'terrazzo';
  else if (/kota|jaisalmer|slate|stone|tile/.test(n)) material = 'stone';
  else if (/velvet/.test(n)) material = 'velvet';
  else if (/leather/.test(n)) material = 'leather';
  else if (library === 'fabric' || /linen|boucle|wool|cotton/.test(n)) material = 'fabric';
  else if (library === 'wood') material = 'wood';
  else if (library === 'metal' || /brass|copper|chrome|nickel|gunmetal/.test(n)) material = 'metal';
  else if (library === 'appliance') material = 'gloss';
  else if (library === 'stone') material = 'stone';
  else material = 'paint';
  return { material, tiles: material === 'paint' ? undefined : tiles };
}

// ---------- noise ----------
function hashSeed(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: number) {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeNoise(seed: number) {
  const r = rng(seed);
  const P = 256;
  const g = new Float32Array(P * P);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x: number, y: number) => g[((y & (P - 1)) * P) + (x & (P - 1))];
  const s = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = s(x - xi), fy = s(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x: number, y: number, oct = 5) => {
    let v = 0, amp = 0.5, f = 1, norm = 0;
    for (let o = 0; o < oct; o++) { v += amp * value(x * f, y * f); norm += amp; amp *= 0.5; f *= 2.03; }
    return v / norm;
  };
  return { value, fbm, r };
}

const hexRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const v = m ? parseInt(m[1], 16) : 0xb8ae9f;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const lum = ([r, g, b]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const mix = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Draw a square swatch. Deterministic: the same spec always gives the same picture. */
export function drawSwatch(spec: SwatchSpec): HTMLCanvasElement {
  const S = spec.size ?? 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const px = img.data;
  const base = hexRgb(spec.hex);
  const L = lum(base);
  const { fbm, value, r } = makeNoise(hashSeed(`${spec.seed}|${spec.material}|${spec.hex}`));
  const k = 512 / S; // keep the pattern scale the same at every size
  const dark = mix(base, [40, 36, 34], 0.55);
  const light = mix(base, [255, 255, 255], 0.5);
  const phase = r() * 100;
  // terrazzo chips / granite grains are dots, drawn after the base
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const X = x * k, Y = y * k;
      let c: number[] = base;
      switch (spec.material) {
        case 'marble': {
          // long diagonal veins bent by turbulence, a second set of fine veins, and a cloudy body
          const t = fbm(X / 260, Y / 260, 6);
          const v1 = Math.abs(Math.sin((X * 0.55 + Y) / 120 + t * 5 + phase));
          const t2 = fbm(X / 90 + 31, Y / 90, 5);
          const v2 = Math.abs(Math.sin((Y * 0.3 - X) / 60 + t2 * 6 + phase * 2));
          const vein = Math.pow(1 - v1, 26) * 0.8 + Math.pow(1 - v1, 5) * 0.14 + Math.pow(1 - v2, 40) * 0.35;
          const cloud = (fbm(X / 150 + 9, Y / 150, 5) - 0.5) * 0.1;
          const veinCol = L > 0.45 ? mix(base, [96, 94, 98], 0.7) : mix(base, [238, 230, 214], 0.75);
          c = mix(base, veinCol, Math.min(1, vein));
          c = c.map((v) => v * (1 + cloud));
          break;
        }
        case 'granite': {
          const n = value(X / 2.6, Y / 2.6);
          const m = value(X / 4.5 + 50, Y / 4.5);
          const q = value(X / 3.2 + 90, Y / 3.2 + 40);
          if (n > 0.8) c = L > 0.35 ? mix(base, [28, 26, 28], 0.85) : mix(base, [205, 200, 195], 0.55);
          else if (m < 0.16) c = mix(base, [168, 128, 112], 0.55);
          else if (q > 0.82) c = mix(base, [250, 248, 244], 0.55);
          else c = base.map((v) => v * (0.92 + n * 0.14));
          break;
        }
        case 'terrazzo': {
          const n = value(X / 7, Y / 7);
          const chip = value(X / 18 + 20, Y / 18);
          c = base.map((v) => v * (0.97 + n * 0.05));
          if (chip > 0.8) c = mix(base, [130, 125, 120], 0.55);
          else if (chip < 0.14) c = mix(base, [250, 248, 244], 0.6);
          break;
        }
        case 'stone': {
          const t = fbm(X / 90, Y / 90, 6);
          c = base.map((v) => v * (0.88 + t * 0.24));
          break;
        }
        case 'wood':
        case 'slats':
        case 'herringbone': {
          let u = X, w = Y, plank = 0;
          if (spec.material === 'herringbone') {
            const bw = 64, bl = 192;
            const a = (X + Y) / bw, b = (Y - X) / bw;
            const ai = Math.floor(a), bi = Math.floor((b + (ai % 2 ? 0 : 1.5)) / 3);
            plank = ai * 31 + bi * 17;
            const along = ai % 2 === 0;
            u = along ? (Y - X) * 0.7 : (X + Y) * 0.7;
            w = along ? (X + Y) * 0.7 : (Y - X) * 0.7;
            const fa = a - ai, fb = ((b + (ai % 2 ? 0 : 1.5)) / 3) % 1;
            if (fa < 0.03 || fa > 0.97 || Math.abs(fb) < 0.012 || fb > 0.988) { c = mix(base, [20, 15, 10], 0.55); break; }
            void bl;
          } else if (spec.material === 'slats') {
            const sw = 64;
            const s = X / sw;
            const f = s - Math.floor(s);
            plank = Math.floor(s);
            u = Y; w = X;
            if (f < 0.1) { c = mix(base, [10, 8, 6], 0.7); break; }
            const shade = 0.88 + 0.2 * Math.sin(f * Math.PI);
            const grain = fbm(w / 6 + plank * 13, u / 120, 4);
            c = base.map((v) => v * shade * (0.9 + grain * 0.18));
            break;
          } else {
            plank = Math.floor(Y / 96);
            u = X + plank * 377; w = Y;
            if (Y % 96 < 1.5 * k) { c = mix(base, [20, 15, 10], 0.5); break; }
          }
          const warp = fbm(u / 220 + plank, w / 40, 4) * 6;
          const ring = Math.abs(Math.sin((w / 9 + warp + plank * 3.1) * 1.3));
          const fine = value(u / 1.5, w * 3 + plank * 50);
          const t = 0.86 + ring * 0.12 + fine * 0.06 + (value(plank * 7.3, 3) - 0.5) * 0.12;
          c = base.map((v) => v * t);
          break;
        }
        case 'fabric': {
          const p = 6;
          const cx = Math.floor(X / p), cy = Math.floor(Y / p);
          const warp = (cx + cy) % 2 === 0;
          const f = warp ? (X % p) / p : (Y % p) / p;
          const thread = 0.86 + 0.16 * Math.sin(f * Math.PI);
          const slub = (value(warp ? X / 2 : X / 40, warp ? Y / 40 : Y / 2) - 0.5) * 0.12;
          c = base.map((v) => v * (thread + slub));
          break;
        }
        case 'velvet': {
          const t = fbm(X / 120, Y / 160, 4);
          const pile = value(X * 1.3, Y * 1.3);
          const sheen = 0.78 + t * 0.42;
          c = base.map((v) => v * (sheen + (pile - 0.5) * 0.06));
          break;
        }
        case 'leather': {
          const cell = fbm(X / 9, Y / 9, 3);
          const crease = Math.pow(Math.abs(cell - 0.5) * 2, 0.4);
          const big = fbm(X / 200, Y / 200, 3);
          c = base.map((v) => v * (0.84 + crease * 0.14 + big * 0.12));
          break;
        }
        case 'stucco': {
          const h = fbm(X / 26, Y / 26, 5);
          const hx = fbm((X + 2) / 26, Y / 26, 5);
          const light = (h - hx) * 3.5;
          c = base.map((v) => v * (0.93 + h * 0.1 + light));
          break;
        }
        case 'limewash': {
          const t = fbm(X / 180, Y / 180, 6);
          const brush = fbm(X / 30, Y / 90 + X / 300, 3);
          const cloud = (t - 0.5) * 1.6 + (brush - 0.5) * 0.5;
          c = cloud > 0 ? mix(base, light, Math.min(1, cloud * 0.9)) : mix(base, dark, Math.min(1, -cloud * 0.35));
          break;
        }
        case 'metal': {
          const streak = value(X / 300, Y * 1.5) * 0.6 + value(X / 40, Y * 3) * 0.4;
          const grad = 0.86 + 0.24 * Math.sin((X + Y) / S / k * Math.PI * 0.9 + 0.3);
          c = base.map((v) => v * (grad + (streak - 0.5) * 0.14));
          break;
        }
        case 'gloss': {
          const g = 0.9 + 0.12 * (1 - Y / 512) ;
          const band = Math.exp(-Math.pow((X - Y * 0.6 - 170) / 40, 2)) * 0.25;
          c = mix(base.map((v) => v * g), [255, 255, 255], band);
          break;
        }
        case 'stripe': {
          const s = (X / 512) * 10;
          const f = s - Math.floor(s);
          c = f < 0.5 ? base : mix(base, dark, 0.22);
          if (Math.abs(f - 0.5) < 0.012 || f < 0.012) c = mix(base, light, 0.5);
          c = c.map((v) => v * (0.98 + value(X / 3, Y / 3) * 0.04));
          break;
        }
        case 'geometric': {
          const a = ((X + Y) / 64) % 1, b = ((X - Y + 2048) / 64) % 1;
          const line = Math.min(a, 1 - a, b, 1 - b);
          c = line < 0.04 ? mix(base, dark, 0.45) : base.map((v) => v * (0.98 + value(X / 3, Y / 3) * 0.04));
          break;
        }
        case 'floral': {
          const cx = (X % 128) - 64, cy = ((Y + (Math.floor(X / 128) % 2) * 64) % 128) - 64;
          const ang = Math.atan2(cy, cx), rad = Math.hypot(cx, cy);
          const petal = 22 + 10 * Math.cos(ang * 5);
          const inFlower = rad < petal;
          c = inFlower ? mix(base, rad < 7 ? light : dark, rad < 7 ? 0.6 : 0.3) : base.map((v) => v * (0.98 + value(X / 3, Y / 3) * 0.04));
          break;
        }
        default: {
          // paint: very soft roller stipple and cloud
          const t = fbm(X / 200, Y / 200, 4);
          const st = value(X / 2.2, Y / 2.2);
          c = base.map((v) => v * (0.965 + t * 0.06 + (st - 0.5) * 0.025));
        }
      }
      // soft daylight from the top left
      const day = 1.05 - 0.1 * ((x + y) / (2 * S));
      const i = (y * S + x) * 4;
      px[i] = clamp(c[0] * day);
      px[i + 1] = clamp(c[1] * day);
      px[i + 2] = clamp(c[2] * day);
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (spec.tiles) {
    ctx.strokeStyle = L > 0.5 ? 'rgba(80,72,64,0.35)' : 'rgba(230,225,215,0.3)';
    ctx.lineWidth = Math.max(1, S / 200);
    for (let i = 1; i < spec.tiles; i++) {
      const p = Math.round((i * S) / spec.tiles) + 0.5;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke();
    }
  }
  if (spec.finish === 'polished' || spec.finish === 'gloss') {
    const g = ctx.createLinearGradient(0, 0, S, S);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.42, 'rgba(255,255,255,0.10)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.58, 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  return canvas;
}

const cache = new Map<string, string>();
/** Cached data URL of a swatch (JPEG, small sizes for nodes and tiles). */
export function swatchUrl(spec: SwatchSpec): string {
  const key = JSON.stringify(spec);
  let url = cache.get(key);
  if (!url) {
    url = drawSwatch(spec).toDataURL('image/jpeg', 0.86);
    cache.set(key, url);
  }
  return url;
}
