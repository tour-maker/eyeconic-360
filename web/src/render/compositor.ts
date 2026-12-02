// Renderer: original photo at the bottom + one layer per changed object, in layer order.
// Every layer's alpha is 0 outside its object's mask, so pixels outside a selection never change.
import { loadPatch, type MaskData, type RoomAssets } from '../loader';
import type { Catalogue, Choice } from '../types';
import { recolour } from './recolour';

export interface LayerSpec {
  objectId: string;
  layer: number;
  mask: MaskData;
  choice: Choice;
  /** option patch path for product choices */
  patch?: string;
  /** custom/AI patch url */
  customUrl?: string;
}

const layerCache = new WeakMap<RoomAssets, Map<string, Promise<HTMLCanvasElement>>>();

function choiceKey(spec: LayerSpec): string {
  const c = spec.choice;
  return `${spec.objectId}|${c.kind}|${'product' in c ? c.product : ''}|${'finish' in c ? c.finish ?? '' : ''}|${'generation' in c ? c.generation : ''}`;
}

function toCanvas(img: ImageData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

function photoCrop(assets: RoomAssets, m: MaskData): ImageData {
  const src = assets.photoPixels;
  const out = new ImageData(m.w, m.h);
  for (let y = 0; y < m.h; y++) {
    const start = ((y + m.y) * src.width + m.x) * 4;
    out.data.set(src.data.subarray(start, start + m.w * 4), y * m.w * 4);
  }
  return out;
}

/** Patch pixels with alpha clamped to the mask (safety net for AI patches with soft edges outside). */
function clampedPatch(patch: ImageData, m: MaskData): ImageData {
  if (patch.width !== m.w || patch.height !== m.h) throw new Error(`Patch is ${patch.width}x${patch.height}, mask bbox is ${m.w}x${m.h}`);
  const out = new ImageData(new Uint8ClampedArray(patch.data), m.w, m.h);
  for (let i = 0; i < m.bits.length; i++) if (!m.bits[i]) out.data[i * 4 + 3] = 0;
  return out;
}

/** Photo crop with a patch blended on top (used as the base for "finish on top of a product"). */
function blendOver(base: ImageData, top: ImageData): ImageData {
  const out = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
  const o = out.data, t = top.data;
  for (let p = 0; p < o.length; p += 4) {
    const a = t[p + 3] / 255;
    if (!a) continue;
    o[p] = t[p] * a + o[p] * (1 - a);
    o[p + 1] = t[p + 1] * a + o[p + 1] * (1 - a);
    o[p + 2] = t[p + 2] * a + o[p + 2] * (1 - a);
  }
  return out;
}

async function buildLayer(assets: RoomAssets, catalogue: Catalogue, spec: LayerSpec): Promise<HTMLCanvasElement> {
  const m = spec.mask;
  const c = spec.choice;
  const finishHex = (id?: string) => catalogue.finishes.find((f) => f.id === id)?.hex;
  if (c.kind === 'product') {
    if (!spec.patch) throw new Error('This option has no approved patch');
    const patch = clampedPatch(await loadPatch(assets, spec.patch), m);
    const hex = finishHex(c.finish);
    if (!hex) return toCanvas(patch);
    return toCanvas(recolour(blendOver(photoCrop(assets, m), patch), m.bits, m.alpha, hex));
  }
  if (c.kind === 'finish') {
    const hex = finishHex(c.finish);
    if (!hex) throw new Error(`Unknown finish ${c.finish}`);
    return toCanvas(recolour(photoCrop(assets, m), m.bits, m.alpha, hex));
  }
  throw new Error('Custom results are not available yet');
}

export function getLayer(assets: RoomAssets, catalogue: Catalogue, spec: LayerSpec): Promise<HTMLCanvasElement> {
  let cache = layerCache.get(assets);
  if (!cache) layerCache.set(assets, (cache = new Map()));
  const key = choiceKey(spec);
  let p = cache.get(key);
  if (!p) {
    p = buildLayer(assets, catalogue, spec);
    cache.set(key, p);
    p.catch(() => cache!.delete(key));
  }
  return p;
}

export async function composite(
  ctx: CanvasRenderingContext2D,
  assets: RoomAssets,
  catalogue: Catalogue,
  specs: LayerSpec[],
): Promise<void> {
  const ordered = [...specs].sort((a, b) => a.layer - b.layer);
  const layers = await Promise.all(ordered.map((s) => getLayer(assets, catalogue, s).catch(() => null)));
  const [w, h] = assets.room.size;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(assets.base, 0, 0);
  ordered.forEach((s, i) => {
    const layer = layers[i];
    if (layer) ctx.drawImage(layer, s.mask.x, s.mask.y);
  });
}

/** Count pixels that differ from the original photo outside the union of changed masks (must be 0). */
export function pixelAudit(rendered: ImageData, assets: RoomAssets, masks: MaskData[]) {
  const [w, h] = assets.room.size;
  const allowed = new Uint8Array(w * h);
  for (const m of masks)
    for (let y = 0; y < m.h; y++)
      for (let x = 0; x < m.w; x++) if (m.bits[y * m.w + x]) allowed[(y + m.y) * w + x + m.x] = 1;
  const a = rendered.data, b = assets.photoPixels.data;
  let outsideChanged = 0, insideChanged = 0;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const diff = a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2];
    if (!diff) continue;
    if (allowed[i]) insideChanged++;
    else outsideChanged++;
  }
  return { outsideChanged, insideChanged, total: w * h };
}
