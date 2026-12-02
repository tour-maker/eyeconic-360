// Preview images for types, variants and colours: square 512 px WebP, saved under studio/catalogue/previews/.
// Sources: cloud AI (when the server has a key), an uploaded image, or a drawn placeholder swatch.
import { materialFor, drawSwatch } from '../swatch';
import type { Colour, DataType, Dataset, Variant } from '../types';
import { api } from './api';

export type Target = { kind: 'type'; t: string } | { kind: 'variant'; t: string; v: string } | { kind: 'colour'; t: string; v: string; c: string };

export const targetKey = (x: Target) => (x.kind === 'type' ? x.t : x.kind === 'variant' ? `${x.t}/${x.v}` : `${x.t}/${x.v}/${x.c}`);
export const previewPath = (x: Target) => `previews/${targetKey(x)}.webp`;

const SURFACE_CATS = new Set(['floor', 'wall', 'ceiling']);
const SURFACE_TYPES = new Set(['countertop', 'bathroom-tiles', 'carpet', 'curtains', 'blinds']);

/** "close-up photo of Italian Statuario marble, polished finish, soft daylight, 1:1" */
export function promptFor(d: Dataset, x: Target): string {
  const found = findAll(d, x.t);
  if (!found) return '';
  const { t, cat } = found;
  const v = x.kind === 'type' ? t.variants[0] : t.variants.find((y) => y.id === x.v);
  const c = x.kind === 'colour' ? v?.palette.find((y) => y.id === x.c) : v?.palette[0];
  const finish = d.finishes.find((f) => f.id === v?.finishes[0])?.name.toLowerCase();
  const spec = v?.spec ? ` (${v.spec.replace(/\s·\s/g, ', ')})` : '';
  const what = `${v ? `${v.name} ` : ''}${t.name.toLowerCase()}${spec}`;
  const colour = c ? `, ${c.name.toLowerCase()} colour ${c.hex}` : '';
  const fin = finish ? `, ${finish} finish` : '';
  if (SURFACE_CATS.has(cat) || SURFACE_TYPES.has(t.id)) return `close-up photo of ${what}${colour}${fin}, soft daylight, 1:1, no text`;
  return `product photo of a ${what}${colour}${fin}, plain warm studio background, soft daylight, 1:1, no text`;
}

export function findAll(d: Dataset, typeId: string): { t: DataType; cat: string } | null {
  for (const c of d.categories) {
    const t = [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types), ...(c.archived ?? [])].find((y) => y.id === typeId);
    if (t) return { t, cat: c.id };
  }
  return null;
}

/** Centre-crop any image to a 512 px square WebP data URL. */
export async function toSquareWebp(src: string | Blob, size = 512): Promise<string> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode().catch(() => { throw new Error('That file is not an image this browser can open (use JPG, PNG or WebP).'); });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return canvasWebp(c);
  } finally {
    if (typeof src !== 'string') URL.revokeObjectURL(url);
  }
}

function canvasWebp(c: HTMLCanvasElement) {
  const out = c.toDataURL('image/webp', 0.86);
  if (!out.startsWith('data:image/webp')) throw new Error('This browser cannot make WebP images. Please use Chrome or Edge for the admin.');
  return out;
}

/** A fresh drawn swatch for this target (new seed each time), as a 512 px WebP. */
export function placeholderWebp(d: Dataset, x: Target, libraryOf: (id: string) => string | undefined): string {
  const t = findAll(d, x.t)!.t;
  const v: Variant | undefined = x.kind === 'type' ? t.variants[0] : t.variants.find((y) => y.id === x.v);
  const c: Colour | undefined = x.kind === 'colour' ? v?.palette.find((y) => y.id === x.c) : v?.palette[0];
  const { material, tiles } = materialFor(t.id, v?.id ?? '', c, c && (libraryOf(c.id) ?? v?.libraries?.[0]));
  return canvasWebp(drawSwatch({ material, tiles, hex: c?.hex ?? '#B8AE9F', seed: `${targetKey(x)}#${Date.now()}`, finish: v?.finishes[0], size: 512 }));
}

/** Make an AI preview image (512 px WebP data URL) without saving it. */
export async function aiImage(d: Dataset, x: Target): Promise<string> {
  const r = await api.aiPreview(promptFor(d, x));
  return toSquareWebp(r.image);
}

/** Make and save a preview. Returns the stored path and whether it is a placeholder. */
export async function generatePreview(d: Dataset, x: Target, ai: boolean, libraryOf: (id: string) => string | undefined): Promise<{ path: string; placeholder: boolean }> {
  let image: string;
  let placeholder = false;
  if (ai) {
    const r = await api.aiPreview(promptFor(d, x));
    image = await toSquareWebp(r.image);
  } else {
    image = placeholderWebp(d, x, libraryOf);
    placeholder = true;
  }
  const saved = await api.savePreview(previewPath(x), image);
  return { path: saved.path, placeholder };
}

export async function uploadPreview(x: Target, file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error('That image is over 20 MB. Please choose a smaller one.');
  const image = await toSquareWebp(file);
  return (await api.savePreview(previewPath(x), image)).path;
}

/** Ask for an image file (resolves null if the dialog is closed). */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.setAttribute('data-testid', 'preview-file');
    input.style.display = 'none';
    input.onchange = () => { resolve(input.files?.[0] ?? null); input.remove(); };
    input.oncancel = () => { resolve(null); input.remove(); };
    document.body.appendChild(input);
    input.click();
  });
}
