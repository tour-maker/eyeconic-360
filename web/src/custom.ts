// "Use your own": a visitor's photo or brochure page becomes a room, entirely in this browser.
// Nothing here uploads (a photo's copy for the visitor's history is sent by aiClient.saveOriginal). pdf.js is loaded only when a PDF is chosen, so the studio stays fast.
import type { RoomAssets } from './loader';
import type { Room } from './types';

export const MAX_BYTES = 20 * 1024 * 1024;
export const CUSTOM_ID = 'custom';
const MAX_SIDE = 2000; // longest side of the working image (keeps drawing and colour changes fast)

export type Kind = 'photo' | 'pdf';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/heif'];
const PHOTO_EXT = /\.(jpe?g|png|heic|heif)$/i;

/** A friendly sentence if the file can't be used, otherwise null. */
export function checkFile(file: File, kind: Kind): string | null {
  if (file.size > MAX_BYTES) return `This file is ${(file.size / 1048576).toFixed(0)} MB. Please choose one under 20 MB.`;
  if (kind === 'pdf') {
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'Please choose a PDF brochure.';
    return null;
  }
  if (!PHOTO_TYPES.includes(file.type) && !PHOTO_EXT.test(file.name)) return 'Please choose a JPG, PNG or HEIC photo.';
  return null;
}

/** Scale an image source to fit MAX_SIDE and return it on a canvas. */
function toCanvas(src: CanvasImageSource, w: number, h: number, crop?: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  const r = crop ?? { x: 0, y: 0, w, h };
  const k = Math.min(1, MAX_SIDE / Math.max(r.w, r.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w * k));
  c.height = Math.max(1, Math.round(r.h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return c;
}

/** Decode a photo (JPG, PNG, and HEIC where the browser can read it; iPhones convert HEIC to JPG when picking). */
export async function photoToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return toCanvas(img, img.naturalWidth, img.naturalHeight);
  } catch {
    if (/\.(heic|heif)$/i.test(file.name) || /hei[cf]/.test(file.type))
      throw new Error('This browser can’t open HEIC photos. On an iPhone, pick the photo from Photos (it is converted to JPG), or save it as JPG first.');
    throw new Error('This photo could not be opened. Please try a JPG or PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface PdfDoc {
  pages: number;
  /** Render page n (1-based) so its longest side is `side` pixels. */
  render(n: number, side: number): Promise<HTMLCanvasElement>;
}

export async function openPdf(file: File): Promise<PdfDoc> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  } catch (e) {
    if ((e as Error).name === 'PasswordException') throw new Error('This PDF is password protected. Please choose another one.');
    throw new Error('This PDF could not be opened. Please try another file.');
  }
  return {
    pages: doc.numPages,
    async render(n, side) {
      const page = await doc.getPage(n);
      const v1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: side / Math.max(v1.width, v1.height) });
      const c = document.createElement('canvas');
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return c;
    },
  };
}

/** Crop (in source pixels) and scale a rendered page or photo for use as a room. */
export function cropCanvas(src: HTMLCanvasElement, crop: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  return toCanvas(src, src.width, src.height, crop);
}

/** Build the same room data the studio uses for its own rooms, from a canvas, with no ready objects. */
export async function makeCustomAssets(canvas: HTMLCanvasElement, name: string, id = CUSTOM_ID): Promise<RoomAssets> {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const photoPixels = ctx.getImageData(0, 0, w, h);
  const base = document.createElement('canvas');
  base.width = w;
  base.height = h;
  base.getContext('2d')!.putImageData(photoPixels, 0, 0);
  // PNG keeps the "before" image identical to the pixels used for drawing
  const blob = await new Promise<Blob>((res, rej) => base.toBlob((b) => (b ? res(b) : rej(new Error('Could not prepare the image'))), 'image/png'));
  const photo = new Image();
  photo.src = URL.createObjectURL(blob);
  await photo.decode();
  const room: Room = { id, name, photo: photo.src, size: [w, h], objects: [] };
  return { room, photo, photoPixels, base, masks: new Map(), patches: new Map() };
}
