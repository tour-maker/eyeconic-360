// PDF import, reading side (runs in the browser): finds the product pictures of every page and a name (and size) for each.
//  - a page WITH text: every picture of a sensible size is a product; its name is the nearest text line under (else over) it
//  - a page WITHOUT text (scanned): the server's AI reads the page (api.pdfRead) and returns boxes + names
// Nothing is saved here: the screen shows the result for review first.
import { api } from './api';

export interface Candidate { id: string; page: number; name: string; size: string; thumb: string; hex: string }

const SIDE = 2200; // pixels of a page's longest side while cutting pictures out
type Rect = { x0: number; y0: number; x1: number; y1: number };
type Line = Rect & { text: string; size: number };

async function load(file: File) {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  try { return { pdfjs, doc: await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise }; }
  catch (e) {
    if ((e as Error).name === 'PasswordException') throw new Error('This PDF is password protected.');
    throw new Error('This PDF could not be opened.');
  }
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const area = (r: Rect) => (r.x1 - r.x0) * (r.y1 - r.y0);

/** Pictures painted on the page, as rectangles in canvas pixels. */
async function imageRects(pdfjs: any, page: any, vt: number[]): Promise<Rect[]> {
  const ops = await page.getOperatorList();
  const O = pdfjs.OPS, U = pdfjs.Util;
  let ctm = [1, 0, 0, 1, 0, 0]; const stack: number[][] = []; const out: Rect[] = [];
  ops.fnArray.forEach((fn: number, i: number) => {
    if (fn === O.save) stack.push(ctm);
    else if (fn === O.restore) ctm = stack.pop() ?? ctm;
    else if (fn === O.transform) ctm = U.transform(ctm, ops.argsArray[i]);
    else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintJpegXObject) {
      const m = U.transform(vt, ctm);
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => U.applyTransform([x, y], m));
      out.push({ x0: Math.min(...pts.map((p: number[]) => p[0])), y0: Math.min(...pts.map((p: number[]) => p[1])), x1: Math.max(...pts.map((p: number[]) => p[0])), y1: Math.max(...pts.map((p: number[]) => p[1])) });
    }
  });
  return out;
}

function textLines(pdfjs: any, items: any[], vt: number[]): Line[] {
  const raw = items.filter((t) => String(t.str).trim()).map((t) => {
    const m = pdfjs.Util.transform(vt, t.transform);
    const size = Math.hypot(m[2], m[3]);
    return { x0: m[4], x1: m[4] + t.width * Math.hypot(vt[0], vt[1]), y0: m[5] - size, y1: m[5], text: String(t.str), size };
  });
  raw.sort((a, b) => a.y1 - b.y1 || a.x0 - b.x0);
  const lines: Line[] = [];
  for (const t of raw) {
    const l = lines.find((x) => Math.abs(x.y1 - t.y1) < Math.max(3, t.size * 0.35) && t.x0 - x1Of(x) < t.size * 1.5 && t.x0 >= x1Of(x) - t.size * 0.5);
    if (l) { l.text += (t.x0 - l.x1 > t.size * 0.15 ? ' ' : '') + t.text; l.x1 = Math.max(l.x1, t.x1); l.y0 = Math.min(l.y0, t.y0); l.size = Math.max(l.size, t.size); }
    else lines.push({ ...t });
  }
  return lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }));
  function x1Of(l: Line) { return l.x1; }
}

const isName = (s: string) => /[A-Za-z0-9ऀ-ॿ]{2}/.test(s) && s.split(' ').length <= 6 && !/[.,;:]$/.test(s) && !/^[\d\s.,x×X*/-]+(cm|mm|in|inch|ft)?$/i.test(s) && !/^(code|page|size|dimensions?|finishes?|made in|effective|click|index|www|http|tel|email|contact)\b/i.test(s) && s.length <= 60;
const SIZE = /\d+([.,]\d+)?\s*(cm|mm|in|inch|ft|m)?\s*(x|×|\*)\s*\d+/i;
// other ways a catalogue writes a size: "W 60 D 45 H 80", "Width: 60 cm", "Dia 60", "Ø60", "Size: 12 in", "60 cm", "H 45"
const DIM = /(\b(w|l|d|h|dia|diameter|width|length|depth|height|size|sizes|dimension|dimensions|seat height)\b\.?\s*[:=-]?\s*\d)|ø\s*\d|(\d+([.,]\d+)?\s*(cm|mm|inch|inches|ft|feet|in)\b)|(\b\d{2,4}\s*[hwdl]\b)/i;
const isSize = (s: string) => s.length <= 70 && (SIZE.test(s) || DIM.test(s)) && !/\b(page|code|ref|price|rs|inr|mrp)\b/i.test(s);
const tidySize = (s: string) => s.replace(/^(sizes?|dimensions?)\s*[:=-]?\s*/i, '').replace(/\s+/g, ' ').trim();
const title = (s: string) => (s === s.toUpperCase() && /[A-Z]/.test(s) && !/\d/.test(s) ? s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : s).trim();

function nameAround(r: Rect, lines: Line[], W: number, H: number, only: boolean): { name: string; size: string } {
  const band = { x0: r.x0 - (r.x1 - r.x0) * 0.15, x1: r.x1 + (r.x1 - r.x0) * 0.15 };
  const inBand = (l: Line) => Math.min(l.x1, band.x1) - Math.max(l.x0, band.x0) > Math.min(l.x1 - l.x0, band.x1 - band.x0) * 0.4;
  const below = lines.filter((l) => inBand(l) && l.y0 >= r.y1 - 8 && l.y0 < r.y1 + H * 0.22).sort((a, b) => a.y0 - b.y0);
  const above = lines.filter((l) => inBand(l) && l.y1 <= r.y0 + 8 && l.y1 > r.y0 - H * 0.18).sort((a, b) => b.y1 - a.y1);
  const zone = [...below, ...above];
  let name = zone.find((l) => isName(l.text) && !/^\s*((w|l|d|h|dia|width|length|depth|height|size|ø)\b\.?\s*[:=-]?\s*\d|\d)/i.test(l.text))?.text ?? '';
  if (!name && only) name = [...lines].filter((l) => isName(l.text) && l.text.length >= 3).sort((a, b) => b.size - a.size)[0]?.text ?? '';
  // size: every size-like line next to the picture (a size is often split into "W 60", "D 45", "H 80"), joined
  const parts: string[] = [];
  for (const l of zone) { if (l.text !== name && isSize(l.text)) { const t = tidySize(l.text); if (t && !parts.includes(t)) parts.push(t); } if (parts.length >= 3) break; }
  let size = parts.join(' · ');
  // the name line may carry the size itself: "Oak Table 60 x 45 x 80"
  const m = name.match(/^(.*?\S)\s+((?:\d+([.,]\d+)?\s*(?:cm|mm|in|ft)?\s*(?:x|×)\s*)+\d+([.,]\d+)?\s*(?:cm|mm|in|ft)?)$/i);
  if (m) { name = m[1]; if (!size) size = m[2]; }
  // one picture on the page: look at the whole page
  if (!size && only) size = lines.filter((l) => l.text !== name && isSize(l.text)).slice(0, 3).map((l) => tidySize(l.text)).join(' · ');
  return { name: title(name), size };
}

function cut(src: HTMLCanvasElement, r: Rect): { thumb: string; hex: string } | null {
  const x0 = Math.max(0, Math.floor(r.x0)), y0 = Math.max(0, Math.floor(r.y0)), w = Math.min(src.width, Math.ceil(r.x1)) - x0, h = Math.min(src.height, Math.ceil(r.y1)) - y0;
  if (w < 40 || h < 40) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(src, x0, y0, w, h, 0, 0, w, h);
  // trim the white edge
  const d = c.getContext('2d')!.getImageData(0, 0, w, h).data;
  let a = w, b = h, e = 0, f = 0, rs = 0, gs = 0, bs = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (d[i] < 242 || d[i + 1] < 242 || d[i + 2] < 242) { if (x < a) a = x; if (x > e) e = x; if (y < b) b = y; if (y > f) f = y; if (((x + y) & 7) === 0) { rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++; } }
  }
  if (e <= a || f <= b) return null;
  const cw = e - a + 1, ch = f - b + 1, side = Math.round(Math.max(cw, ch) * 1.08);
  const out = document.createElement('canvas'); out.width = out.height = 512;
  const o = out.getContext('2d')!; o.fillStyle = '#fff'; o.fillRect(0, 0, 512, 512); o.imageSmoothingQuality = 'high';
  const k = 512 / side; o.drawImage(c, a, b, cw, ch, (512 - cw * k) / 2, (512 - ch * k) / 2, cw * k, ch * k);
  const thumb = out.toDataURL('image/webp', 0.86);
  if (!thumb.startsWith('data:image/webp')) throw new Error('This browser cannot make WebP images. Please use Chrome or Edge.');
  const hx = (v: number) => Math.round(v / Math.max(1, n)).toString(16).padStart(2, '0');
  return { thumb, hex: `#${hx(rs)}${hx(gs)}${hx(bs)}`.toUpperCase() };
}

export async function readPdf(file: File, progress: (done: number, total: number, note: string) => void, stop: () => boolean): Promise<{ items: Candidate[]; ai: number; skipped: number; noKey: boolean }> {
  const { pdfjs, doc } = await load(file);
  if (doc.numPages > 400) throw new Error('This PDF has more than 400 pages. Please split it first.');
  const items: Candidate[] = []; let ai = 0, skipped = 0, noKey = false;
  for (let n = 1; n <= doc.numPages && !stop(); n++) {
    progress(n - 1, doc.numPages, `Reading page ${n} of ${doc.numPages}`);
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: SIDE / Math.max(v1.width, v1.height) });
    const W = Math.round(vp.width), H = Math.round(vp.height);
    const tc = await page.getTextContent();
    const lines = textLines(pdfjs, tc.items as any[], vp.transform);
    const hasText = lines.reduce((s, l) => s + l.text.length, 0) >= 4;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    let found: { r: Rect; name: string; size: string }[] = [];
    if (hasText) {
      let rects = (await imageRects(pdfjs, page, vp.transform)).filter((r) => r.x1 - r.x0 > W * 0.05 && r.y1 - r.y0 > W * 0.05 && area(r) < W * H * 0.5 && (r.x1 - r.x0) / (r.y1 - r.y0) < 8 && (r.y1 - r.y0) / (r.x1 - r.x0) < 8);
      // one picture cut in two halves that touch (same width, no gap) is ONE product
      for (let again = true; again;) {
        again = false;
        for (let i = 0; i < rects.length && !again; i++) for (let j = i + 1; j < rects.length && !again; j++) {
          const a = rects[i], c = rects[j], sx = Math.min(a.x1, c.x1) - Math.max(a.x0, c.x0), sy = Math.min(a.y1, c.y1) - Math.max(a.y0, c.y0);
          const wA = a.x1 - a.x0, wC = c.x1 - c.x0, hA = a.y1 - a.y0, hC = c.y1 - c.y0;
          const stackedV = sx > Math.min(wA, wC) * 0.9 && Math.abs(wA - wC) < wA * 0.1 && sy > -6 && sy < 6;
          const stackedH = sy > Math.min(hA, hC) * 0.9 && Math.abs(hA - hC) < hA * 0.1 && sx > -6 && sx < 6;
          if (stackedV || stackedH) { rects.splice(j, 1); rects[i] = { x0: Math.min(a.x0, c.x0), y0: Math.min(a.y0, c.y0), x1: Math.max(a.x1, c.x1), y1: Math.max(a.y1, c.y1) }; again = true; }
        }
      }
      rects = rects.sort((a, b) => area(b) - area(a)).filter((r, i, all) => !all.slice(0, i).some((o) => overlap(r, o) > area(r) * 0.6));
      rects.sort((a, b) => Math.round(a.y0 / (H * 0.1)) - Math.round(b.y0 / (H * 0.1)) || a.x0 - b.x0);
      found = rects.map((r) => ({ r, ...nameAround(r, lines, W, H, rects.length === 1) }));
    } else if (noKey) skipped++;
    else {
      progress(n - 1, doc.numPages, `Reading page ${n} with AI`);
      const small = document.createElement('canvas'); const s = Math.min(1, 1600 / Math.max(W, H)); small.width = Math.round(W * s); small.height = Math.round(H * s);
      small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
      try {
        const r = await api.pdfRead(small.toDataURL('image/jpeg', 0.8));
        ai++;
        found = r.items.map((x) => ({ r: { x0: x.box[0] / 1000 * W, y0: x.box[1] / 1000 * H, x1: x.box[2] / 1000 * W, y1: x.box[3] / 1000 * H }, name: title(x.name), size: x.size }));
      } catch (e) { if (/GEMINI_KEY/.test((e as Error).message)) noKey = true; skipped++; }
    }
    found.forEach((f, k) => {
      const c = cut(canvas, f.r);
      if (c) items.push({ id: `${n}-${k}`, page: n, name: f.name || `Page ${n} item ${k + 1}`, size: f.size.slice(0, 80), ...c });
    });
    page.cleanup();
    if (items.length >= 400) break;
  }
  progress(doc.numPages, doc.numPages, 'Done');
  return { items, ai, skipped, noKey };
}
