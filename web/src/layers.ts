// Shared by the room screen and take home: drawn-area masks and the layer list for the compositor.
import { maskFromBits, type MaskData, type RoomAssets } from './loader';
import type { LayerSpec } from './render/compositor';
import { changesPixels } from './data';
import type { DrawnArea } from './store';
import type { Choice } from './types';

// keyed by the area object: a moved or resized area is a new object and gets a new mask
const drawnMasks = new WeakMap<RoomAssets, WeakMap<DrawnArea, MaskData>>();

/** 8-bit mask for a drawn area (outline and/or brush strokes), hard edge, cached per image. */
export function maskForDrawn(assets: RoomAssets, area: DrawnArea): MaskData | null {
  let cache = drawnMasks.get(assets);
  if (!cache) drawnMasks.set(assets, (cache = new WeakMap()));
  let m = cache.get(area);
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
    if (m) cache.set(area, m);
  }
  return m ?? null;
}

export function layerSpecs(assets: RoomAssets, choices: Record<string, Choice>, drawn: DrawnArea[]): LayerSpec[] {
  const specs: LayerSpec[] = [];
  for (const [objectId, choice] of Object.entries(choices)) {
    if (!changesPixels(choice)) continue; // a type/variant alone is recorded, not drawn
    // only areas the visitor drew: a demo room's own parts have no outline, only the AI changes them
    const area = drawn.find((d) => d.id === objectId);
    const mask = area && maskForDrawn(assets, area);
    if (mask) specs.push({ objectId, layer: 100, mask, choice });
  }
  return specs;
}

