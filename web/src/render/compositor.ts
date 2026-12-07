// Renderer: original photo at the bottom + one layer per changed object, in layer order.
// Every layer's alpha is 0 outside its object's mask, so pixels outside a selection never change.
import { type MaskData, type RoomAssets } from '../loader';
import type { StudioData } from '../data';
import type { Choice } from '../types';
import { recolour, resurface } from './recolour';

export interface LayerSpec {
  objectId: string;
  layer: number;
  mask: MaskData;
  choice: Choice;
}

const layerCache = new WeakMap<RoomAssets, Map<string, Promise<HTMLCanvasElement>>>();

function choiceKey(spec: LayerSpec): string {
  const c = spec.choice;
  return `${spec.objectId}|${c.product ?? ''}|${c.colour ?? ''}|${c.surface ?? ''}`;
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

async function buildLayer(assets: RoomAssets, data: StudioData, spec: LayerSpec): Promise<HTMLCanvasElement> {
  const m = spec.mask;
  const c = spec.choice;
  const hex = c.colour ? data.colours.get(c.colour)?.hex : undefined;
  const sheen = c.surface ? data.surfaces.get(c.surface) : undefined;
  if (c.colour && !hex) throw new Error(`Unknown colour ${c.colour}`);
  const base = photoCrop(assets, m);
  if (hex) return toCanvas(recolour(base, m.bits, m.alpha, hex, sheen));
  if (sheen) return toCanvas(resurface(base, m.bits, m.alpha, sheen));
  throw new Error('Nothing to draw');
}

export function getLayer(assets: RoomAssets, data: StudioData, spec: LayerSpec): Promise<HTMLCanvasElement> {
  let cache = layerCache.get(assets);
  if (!cache) layerCache.set(assets, (cache = new Map()));
  const key = choiceKey(spec);
  let p = cache.get(key);
  if (!p) {
    p = buildLayer(assets, data, spec);
    cache.set(key, p);
    p.catch(() => cache!.delete(key));
  }
  return p;
}

export async function composite(
  ctx: CanvasRenderingContext2D,
  assets: RoomAssets,
  data: StudioData,
  specs: LayerSpec[],
): Promise<void> {
  const ordered = [...specs].sort((a, b) => a.layer - b.layer);
  const layers = await Promise.all(ordered.map((s) => getLayer(assets, data, s).catch(() => null)));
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
