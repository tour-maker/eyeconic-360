// Loader: reads catalogue + room files once and caches decoded pixels for the renderer.
import { buildData, type StudioData } from './data';
import { getBlob } from './net';
import type { Catalogue, Dataset, Room, RoomObject } from './types';

export const DATA = '/studio';

export interface MaskData {
  /** 1 inside the object, 0 outside, cropped to the object's bbox. */
  bits: Uint8Array;
  /** Soft-edged alpha (0 outside, ramps up over ~4 px inside the edge). */
  alpha: Uint8ClampedArray;
  w: number;
  h: number;
  x: number;
  y: number;
  /** Red outline image for the selection, same size as the bbox plus a margin. */
  outline: HTMLCanvasElement;
}

export interface RoomAssets {
  room: Room;
  photo: HTMLImageElement;
  photoPixels: ImageData;
  /** The photo's decoded pixels on a canvas; every frame starts from these exact bytes. */
  base: HTMLCanvasElement;
  masks: Map<string, MaskData>;
  patches: Map<string, Promise<ImageData>>;
}

let catalogueCache: Promise<Catalogue> | null = null;
const roomCache = new Map<string, Promise<RoomAssets>>();
const roomJsonCache = new Map<string, Promise<Room>>();

/** A visitor's own photo or brochure page, kept only in this browser tab. */
export function setCustomAssets(a: RoomAssets | null) {
  const old = roomCache.get('custom');
  roomCache.delete('custom');
  roomJsonCache.delete('custom');
  old?.then((o) => o !== a && URL.revokeObjectURL(o.photo.src)).catch(() => {});
  if (!a) return;
  roomCache.set('custom', Promise.resolve(a));
  roomJsonCache.set('custom', Promise.resolve(a.room));
}

/** Just the room description (small), used for design links without loading photos. */
export function loadRoomJson(roomId: string): Promise<Room> {
  let p = roomJsonCache.get(roomId);
  if (!p) {
    p = json<Room>(`${DATA}/rooms/${roomId}/room.json`);
    roomJsonCache.set(roomId, p);
    p.catch(() => roomJsonCache.delete(roomId));
  }
  return p;
}

async function json<T>(url: string): Promise<T> {
  return JSON.parse(await (await getBlob(url)).text()) as T;
}

/** keep = the picture's address is used again later (the room photo). */
export async function loadImage(src: string, { keep = false, quiet = false } = {}): Promise<HTMLImageElement> {
  const blob = await getBlob(src, quiet);
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = 'async';
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Could not load image ${src}`));
      img.src = url;
    });
    await img.decode().catch(() => {});
  } finally { if (!keep) setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return img;
}

export function pixelsOf(img: CanvasImageSource, w: number, h: number, sx = 0, sy = 0): ImageData {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, -sx, -sy);
  return ctx.getImageData(0, 0, w, h);
}

export function loadCatalogue(): Promise<Catalogue> {
  if (!catalogueCache) {
    catalogueCache = json<Catalogue>(`${DATA}/catalogue/catalogue.json`);
    catalogueCache.catch(() => { catalogueCache = null; });
  }
  return catalogueCache;
}

/** Products + dataset in one object. */
export async function loadStudioData(): Promise<StudioData> {
  const [c, d] = await Promise.all([loadCatalogue(), json<Dataset>(`${DATA}/catalogue/dataset.json`)]);
  return buildData(c, d);
}

export function loadRoomIndex(): Promise<{ id: string; name: string }[]> {
  return json(`${DATA}/rooms/index.json`);
}

/** Soft edge that never leaves the mask: 0.7 at the edge, 1.0 from `feather` px inside. */
export function softAlpha(bits: Uint8Array, w: number, h: number, feather = 3): Uint8ClampedArray {
  // two-pass chamfer distance to the nearest outside pixel, capped at `feather`
  const INF = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = bits[i] ? INF : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
    }
  const a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < a.length; i++) {
    if (!bits[i]) continue;
    const dist = d[i] - 0.5; // distance of a pixel centre to the edge
    a[i] = Math.round(255 * Math.min(1, 0.7 + (0.3 * dist) / feather));
  }
  return a;
}

export function makeOutline(bits: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const pad = 6;
  const c = document.createElement('canvas');
  c.width = w + pad * 2;
  c.height = h + pad * 2;
  const edge = document.createElement('canvas');
  edge.width = w;
  edge.height = h;
  const ectx = edge.getContext('2d')!;
  const img = ectx.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!bits[i]) continue;
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !bits[i - 1] || !bits[i + 1] || !bits[i - w] || !bits[i + w];
      if (!border) continue;
      img.data.set([232, 73, 51, 255], i * 4);
    }
  ectx.putImageData(img, 0, 0);
  const ctx = c.getContext('2d')!;
  ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
  ctx.shadowBlur = 4;
  // thicken to ~3 px with a light halo so it reads on light and dark rooms
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) ctx.drawImage(edge, pad + dx, pad + dy);
  ctx.shadowBlur = 0;
  ctx.drawImage(edge, pad, pad);
  return c;
}

export function maskFromBits(full: Uint8Array, fw: number, fh: number): MaskData | null {
  let x0 = fw, y0 = fh, x1 = -1, y1 = -1;
  for (let y = 0; y < fh; y++)
    for (let x = 0; x < fw; x++)
      if (full[y * fw + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) bits.set(full.subarray((y + y0) * fw + x0, (y + y0) * fw + x0 + w), y * w);
  return { bits, alpha: softAlpha(bits, w, h), w, h, x: x0, y: y0, outline: makeOutline(bits, w, h) };
}

async function loadMask(base: string, obj: RoomObject): Promise<MaskData> {
  const img = await loadImage(`${base}/${obj.mask}`);
  const [x, y, w, h] = obj.bbox;
  const px = pixelsOf(img, w, h, x, y);
  const bits = new Uint8Array(w * h);
  for (let i = 0; i < bits.length; i++) bits[i] = px.data[i * 4] >= 128 ? 1 : 0;
  return { bits, alpha: softAlpha(bits, w, h), w, h, x, y, outline: makeOutline(bits, w, h) };
}

export function loadRoom(roomId: string): Promise<RoomAssets> {
  let p = roomCache.get(roomId);
  if (!p) {
    p = (async () => {
      const base = `${DATA}/rooms/${roomId}`;
      const room = await loadRoomJson(roomId);
      const photo = await loadImage(`${base}/${room.photo}`, { keep: true });
      const [w, h] = room.size;
      const photoPixels = pixelsOf(photo, w, h);
      const masks = new Map<string, MaskData>();
      await Promise.all(room.objects.map(async (o) => masks.set(o.id, await loadMask(base, o))));
      const baseCanvas = document.createElement('canvas');
      baseCanvas.width = w;
      baseCanvas.height = h;
      baseCanvas.getContext('2d')!.putImageData(photoPixels, 0, 0);
      const assets: RoomAssets = { room, photo, photoPixels, base: baseCanvas, masks, patches: new Map() };
      // warm this room's option patches once the page is idle, so the first tap is instant
      const warm = () => room.objects.forEach((o) => o.options.forEach((opt) => loadPatch(assets, opt.patch, true).catch(() => {})));
      const idle = (window as any).requestIdleCallback as ((cb: () => void, o?: object) => void) | undefined;
      setTimeout(() => (idle ? idle(warm, { timeout: 3000 }) : warm()), 1200);
      return assets;
    })();
    roomCache.set(roomId, p);
    p.catch(() => roomCache.delete(roomId));
  }
  return p;
}

export function loadPatch(assets: RoomAssets, patch: string, quiet = false): Promise<ImageData> {
  let p = assets.patches.get(patch);
  if (!p) {
    p = loadImage(`${DATA}/rooms/${assets.room.id}/${patch}`, { quiet }).then((img) => pixelsOf(img, img.naturalWidth, img.naturalHeight));
    assets.patches.set(patch, p);
    p.catch(() => assets.patches.delete(patch));
  }
  return p;
}
