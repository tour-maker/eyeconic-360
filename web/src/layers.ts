// Shared by the room screen and take home: drawn-area masks and the layer list for the compositor.
import { maskFromBits, type MaskData, type RoomAssets } from './loader';
import type { LayerSpec } from './render/compositor';
import { changesPixels } from './data';
import type { DrawnArea } from './store';
import type { Choice } from './types';

const drawnMasks = new WeakMap<RoomAssets, Map<string, MaskData>>();

/** 8-bit mask for a drawn area (outline and/or brush strokes), hard edge, cached per image. */
export function maskForDrawn(assets: RoomAssets, area: DrawnArea): MaskData | null {
  let cache = drawnMasks.get(assets);
  if (!cache) drawnMasks.set(assets, (cache = new Map()));
  let m = cache.get(area.id);
  if (!m) {
    const [w, h] = assets.room.size;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    if (area.polygon && area.polygon.length >= 3) {
      ctx.beginPath();
      area.polygon.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
    }
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const st of area.strokes ?? []) {
      ctx.lineWidth = st.r * 2;
      ctx.beginPath();
      st.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (st.points.length === 1) ctx.lineTo(st.points[0][0] + 0.01, st.points[0][1]);
      ctx.stroke();
    }
    const px = ctx.getImageData(0, 0, w, h).data;
    const full = new Uint8Array(w * h);
    for (let i = 0; i < full.length; i++) full[i] = px[i * 4 + 3] >= 128 ? 1 : 0; // hard edge: no dithering
    m = maskFromBits(full, w, h) ?? undefined;
    if (m) cache.set(area.id, m);
  }
  return m ?? null;
}

export function layerSpecs(assets: RoomAssets, choices: Record<string, Choice>, drawn: DrawnArea[]): LayerSpec[] {
  const specs: LayerSpec[] = [];
  for (const [objectId, choice] of Object.entries(choices)) {
    if (!changesPixels(choice)) continue; // a type/variant alone is recorded, not drawn
    const obj = assets.room.objects.find((o) => o.id === objectId);
    if (obj) {
      const patch = choice.product ? obj.options.find((o) => o.product === choice.product)?.patch : undefined;
      specs.push({ objectId, layer: obj.layer, mask: assets.masks.get(objectId)!, choice, patch });
      continue;
    }
    const area = drawn.find((d) => d.id === objectId);
    const mask = area && maskForDrawn(assets, area);
    if (mask) specs.push({ objectId, layer: 100, mask, choice });
  }
  return specs;
}

