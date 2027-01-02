// PDF import, reading side (runs in the browser): finds the product pictures of every page and a name (and size) for each.
//  - a page WITH text: every picture of a sensible size is a product; its name is the nearest text line under (else over) it
//  - a page WITHOUT text (labels drawn as outlines or pictures): the pictures are found the same way and the label under each is read by OCR
//    (tesseract.js, runs in the browser from /ocr/, no server and no AI service)
// Nothing is saved here: the screen shows the result for review first.

export interface Candidate { id: string; page: number; name: string; size: string; code: string; colour: string; colours: { name: string; hex: string }[]; group: string; thumb: string; hex: string }

type Ocr = { recognize(img: HTMLCanvasElement): Promise<{ data: { text: string; confidence: number } }>; terminate(): Promise<unknown> };
async function startOcr(): Promise<Ocr> {
  const { createWorker } = await import('tesseract.js');
  const base = `${location.origin}/ocr/`;
  const w = await createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true, workerBlobURL: false });
  await w.setParameters({ tessedit_pageseg_mode: '7' as never, preserve_interword_spaces: '1' });
  return w as unknown as Ocr;
}
/** the printed label under a picture ("Golden Oak (WT)     3055") -> name + catalogue code */
async function readLabel(w: Ocr, src: HTMLCanvasElement, r: Rect): Promise<{ name: string; code: string }> {
  const ww = r.x1 - r.x0, hh = r.y1 - r.y0;
  const x0 = Math.max(0, Math.floor(r.x0 - ww * 0.03)), x1 = Math.min(src.width, Math.ceil(r.x1 + ww * 0.08));
  const y0 = Math.min(src.height - 1, Math.ceil(r.y1 + 3)), y1 = Math.min(src.height, Math.ceil(r.y1 + Math.min(hh * 0.32, 80)));
  if (y1 - y0 < 12 || x1 - x0 < 30) return { name: '', code: '' };
  const c = document.createElement('canvas'); c.width = (x1 - x0) * 2; c.height = (y1 - y0) * 2;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high';
  g.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
  const { text, confidence } = (await w.recognize(c)).data;
  if (confidence < 75) return { name: '', code: '' }; // a crisp printed label reads at 85+; garbage from a photo reads much lower
  const line = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).find((l) => /[A-Za-z]{3}/.test(l)) ?? '';
  const code = /(\d{3,5})\s*\*?\s*$/.exec(line)?.[1] ?? '';
  const name = line.replace(/(\d{3,5})\s*\*?\s*$/, '').replace(/[|_~=]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^A-Za-z0-9(]+|[^A-Za-z0-9)*.]+$/g, '').trim();
  return { name: /[A-Za-z]{3}/.test(name) && /^[A-Za-z0-9 ()&.'*+,\/-]+$/.test(name) ? name : '', code };
}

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
const COLOUR_WORDS = /^(burgundy|purple|grey|gray|black|white|brown|beige|cream|ivory|red|blue|green|yellow|orange|pink|maroon|claret|cappuccino|tan|teal|mustard|golden|gold|silver|wine|coffee|chocolate|walnut|teak|oak|natural|ash|charcoal|turquoise|violet|lavender|lilac|peach|rust|copper|bronze|khaki|olive|navy|brick|sand|stone|pearl|aqua|mint|coral|saffron|sapphire|ruby|emerald|dark|light|deep|pale|royal|sky|and|&|\/|-)$/i;
const isColourLine = (s: string) => /[a-z]/i.test(s) && s.split(/\s+/).length <= 3 && s.split(/\s+/).every((w) => COLOUR_WORDS.test(w));
const SIZE = /\d+([.,]\d+)?\s*(cm|mm|in|inch|ft|m)?\s*(x|×|\*)\s*\d+/i;
// other ways a catalogue writes a size: "W 60 D 45 H 80", "Width: 60 cm", "Dia 60", "Ø60", "Size: 12 in", "60 cm", "H 45"
const DIM = /(\b(w|l|d|h|dia|diameter|width|length|depth|height|size|sizes|dimension|dimensions|seat height)\b\.?\s*[:=-]?\s*\d{1,4}(?!\d))|ø\s*\d|(\d+([.,]\d+)?\s*(cm|mm|inch|inches|ft|feet|in)\b)|(\b\d{2,4}\s*[hwdl]\b)/i;
const isSize = (s: string) => s.length <= 70 && (SIZE.test(s) || DIM.test(s)) && !/\b(page|code|ref|price|rs|inr|mrp)\b/i.test(s);
const tidySize = (s: string) => s.replace(/^(sizes?|dimensions?)\s*[:=-]?\s*/i, '').replace(/\s+/g, ' ').trim();
const title = (s: string) => (s === s.toUpperCase() && /[A-Z]/.test(s) && !/\d/.test(s) ? s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : s).trim();

/** A size table under the name:  "Dimensions (in cm)  Width  Depth  Height" then rows "1 Seater  100  99.5  98" -> "W×D×H cm: 1 Seater 100×99.5×98 · ...". */
function sizeTable(nm: Line, lines: Line[], W: number, H: number): string {
  const cells = lines.filter((l) => l !== nm && l.y0 >= nm.y1 - 2 && l.y0 < nm.y1 + H * 0.16 && l.x0 >= nm.x0 - 12 && l.x0 < nm.x0 + W * 0.4);
  const rows: Line[][] = [];
  for (const c of cells.sort((a, b) => a.y1 - b.y1 || a.x0 - b.x0)) {
    const r = rows.find((x) => Math.abs(x[0].y1 - c.y1) < Math.max(3, c.size * 0.6));
    if (r) r.push(c); else rows.push([c]);
  }
  const num = (t: string) => /^\d+([.,]\d+)?$/.test(t.trim());
  const dash = (t: string) => /^[–—-]$/.test(t.trim());
  const head = rows.find((r) => r.some((c) => /^width$/i.test(c.text)));
  if (!head) return '';
  const cols = head.filter((c) => /^(width|depth|height|length|diameter|dia)$/i.test(c.text)).sort((a, b) => a.x0 - b.x0).slice(0, 3).map((c) => c.text[0].toUpperCase());
  const unit = (rows.flat().map((c) => c.text.match(/\((?:in\s*)?(cm|mm|inch|inches|in|ft|m)\)/i)?.[1]).find(Boolean) ?? '').toLowerCase();
  const out: string[] = [];
  for (const r of rows.slice(rows.indexOf(head) + 1, rows.indexOf(head) + 9)) {
    const cs = r.sort((a, b) => a.x0 - b.x0);
    const nums = cs.filter((c) => num(c.text) || dash(c.text));
    const label = cs.filter((c) => !num(c.text) && !dash(c.text) && !isColourLine(c.text)).map((c) => c.text).join(' ');
    if (nums.length < Math.min(2, cols.length) || /design registered|warranty/i.test(label)) break;
    if (!label && out.length === 0 && nums.length < 3) break;
    const v = nums.slice(0, cols.length).map((c) => c.text.trim().replace(',', '.')).join('×');
    out.push(`${label ? label + ' ' : ''}${v}`);
  }
  if (!out.length) return '';
  let txt = `${cols.join('×')}${unit ? ' ' + unit : ''}: `;
  const keep: string[] = [];
  for (const o of out) { if ((txt + [...keep, o].join(' · ')).length > 158) break; keep.push(o); }
  return txt + keep.join(' · ');
}

/** text lines over a picture (nearest first), wide enough to take a name set at the left of its pictures */
function linesAbove(r: Rect, lines: Line[], H: number): Line[] {
  const wide = { x0: r.x0 - (r.x1 - r.x0) * 0.7, x1: r.x1 + (r.x1 - r.x0) * 0.7 };
  return lines.filter((l) => l.y1 <= r.y0 + 8 && l.y1 > r.y0 - H * 0.2 && Math.min(l.x1, wide.x1) - Math.max(l.x0, wide.x0) > Math.min(l.x1 - l.x0, wide.x1 - wide.x0) * 0.4).sort((x, y) => y.y1 - x.y1);
}
/** a size line right over the picture */
function sizeAbove(r: Rect, lines: Line[], H: number): boolean {
  const u = linesAbove(r, lines, H)[0];
  return !!u && r.y0 - u.y1 < H * 0.12 && isSize(u.text) && !/^(width|depth|height|seat)/i.test(u.text);
}

function nameAround(r: Rect, lines: Line[], W: number, H: number, only: boolean, all: Rect[], aboveMode: boolean): { name: string; size: string; colour: string; cl: { name: string; cx: number; y: number; h: number }[]; anchor: { x0: number; y1: number } | null } {
  // a text line belongs to the picture it is closest to (the next product's heading sits under this picture but belongs to the next one)
  const dd = (l: Line, q: Rect) => Math.max(0, q.y0 - l.y1, l.y0 - q.y1) + 0.5 * Math.max(0, q.x0 - l.x1, l.x0 - q.x1);
  const others = all.filter((q) => q !== r && area(q) < W * H * 0.2);
  const own = (l: Line) => { const mine = dd(l, r); return others.every((q) => dd(l, q) >= mine * 0.87 - 4); };
  // a size line right ABOVE the picture means the layout is  "NAME / material / size" then the picture(s) under it
  if (aboveMode) {
    const up = linesAbove(r, lines, H);
    if (sizeAbove(r, lines, H)) {
      const block: Line[] = [up[0]];
      for (const l of up.slice(1)) { const p = block[block.length - 1]; if (p.y0 - l.y1 > Math.max(l.size, p.size) * 2.2) break; block.push(l); }
      const head = [...block].reverse().find((l) => isName(l.text) && !isSize(l.text) && !/^\s*(ø\s*\d|\d)/i.test(l.text));
      if (head) return { name: title(head.text), size: block.filter((l) => isSize(l.text)).reverse().map((l) => tidySize(l.text)).slice(0, 3).join(' · '), colour: '', cl: [], anchor: null };
    }
  }
  let below: Line[] = [], belowAll: Line[] = [], above: Line[] = [], zone: Line[] = [];
  // first the text right under/over the picture; if there is none, text further to the side (a name set at the left of its card)
  for (const spread of [0.15, 0.7]) {
    const band = { x0: r.x0 - (r.x1 - r.x0) * spread, x1: r.x1 + (r.x1 - r.x0) * spread };
    const inBand = (l: Line) => Math.min(l.x1, band.x1) - Math.max(l.x0, band.x0) > Math.min(l.x1 - l.x0, band.x1 - band.x0) * 0.4;
    below = lines.filter((l) => inBand(l) && l.y0 >= r.y1 - Math.max(8, (r.y1 - r.y0) * 0.4) && l.y0 < r.y1 + H * (spread > 0.2 ? 0.1 : 0.22)).sort((a, b) => a.y0 - b.y0);
    above = lines.filter((l) => inBand(l) && l.y1 <= r.y0 + 8 && l.y1 > r.y0 - H * 0.18).sort((a, b) => b.y1 - a.y1);
    belowAll = below; below = below.filter(own); above = above.filter(own);
    zone = [...below, ...above];
    if (zone.some((l) => (isName(l.text) || /^\d{4,8}$/.test(l.text)) && !/^\s*(\d(?!\d{3,7}$)|(width|depth|height|seat height|dimensions?)\b)/i.test(l.text))) break;
  }
  // a table row label has numbers to its right on the same line
  const rowLabel = (l: Line) => lines.some((m) => m !== l && Math.abs(m.y1 - l.y1) < l.size * 0.6 && m.x0 > l.x1 && /^\d{1,3}([.,]\d+)?$/.test(m.text.trim()));
  const okName = (l: Line) => (isName(l.text) || /^\d{4,8}$/.test(l.text)) && !rowLabel(l) && !/^\s*(ø\s*\d|(w|l|d|h|dia|width|length|depth|height|size)\b\.?\s*[:=-]?\s*\d{1,4}(?!\d)|\d(?!\d{3,7}$))/i.test(l.text) && !/^(width|depth|height|seat height|standard|customi[sz]ed|design registered|dimensions?)\b/i.test(l.text);
  // nearest wins unless a line further away is clearly bigger (a name is set bigger than size tables and colour labels)
  let top: Line | null = null;
  for (const l of below) if (okName(l) && (!top || l.size > top.size * 1.12)) top = l;
  if (!top) {
    let prev: Line | null = null;
    for (const l of above) {
      if (prev && prev.y0 - l.y1 > Math.max(l.size, prev.size) * 2.2) break;
      if (okName(l)) top = l;
      prev = l;
    }
  }
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b), median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  if (top && lines.length >= 10 && top.size < median * 0.95) top = null;
  let name = top?.text ?? '';
  if (!name && only) name = [...lines].filter((l) => isName(l.text) && l.text.length >= 3).sort((a, b) => b.size - a.size)[0]?.text ?? '';
  const table = top ? sizeTable(top, lines, W, H) : '';
  // size: every size-like line next to the picture (a size is often split into "W 60", "D 45", "H 80"), joined
  const parts: string[] = [];
  // the lines that follow the name under the picture (a size line may sit closer to the NEXT picture, but it belongs to this name)
  let sizeLines = zone;
  if (top && below.includes(top)) {
    sizeLines = [top]; let prev = top;
    for (const l of belowAll.filter((x) => x.y0 > top!.y0 + 1)) { if (l.y0 - prev.y1 > Math.max(l.size, prev.size) * 2.2) break; sizeLines.push(l); prev = l; }
  }
  for (const l of sizeLines) { if (l.text !== name && isSize(l.text)) { const t = tidySize(l.text); if (t && !parts.includes(t)) parts.push(t); } if (parts.length >= 3) break; }
  let size = table || parts.join(' · ');
  // the name line may carry the size itself: "Oak Table 60 x 45 x 80"
  const m = name.match(/^(.*?\S)\s+((?:\d+([.,]\d+)?\s*(?:cm|mm|in|ft)?\s*(?:x|×)\s*)+\d+([.,]\d+)?\s*(?:cm|mm|in|ft)?)$/i);
  if (m) { name = m[1]; if (!size) size = m[2]; }
  // one picture on the page: look at the whole page
  if (!size && only) size = lines.filter((l) => l.text !== name && isSize(l.text)).slice(0, 3).map((l) => tidySize(l.text)).join(' · ');
  // colour names printed next to the size table ("Burgundy", "Claret & Black", "Dark" over "Grey"): only for products that carry a size, and only the lines of this picture
  let colour = ''; let cl: { name: string; cx: number; y: number; h: number }[] = [];
  if (top && size && below.includes(top)) {
    const near = lines.filter((l) => l !== top && own(l) && l.y0 >= top!.y1 - 2 && l.y1 < top!.y1 + H * 0.25 && l.x0 >= top!.x0 - 10 && l.x0 < top!.x0 + W * 0.48 && l.size <= top!.size * 0.95 && isColourLine(l.text));
    const cols: Line[][] = [];
    for (const l of near.sort((a, b) => a.y0 - b.y0)) { const c = cols.find((g) => Math.abs((g[0].x0 + g[0].x1) / 2 - (l.x0 + l.x1) / 2) < l.size * 3 && l.y0 - g[g.length - 1].y1 < l.size * 1.6); if (c) c.push(l); else cols.push([l]); }
    cl = cols.sort((a, b) => a[0].x0 - b[0].x0).map((g) => ({ name: g.map((l) => l.text).join(' ').replace(/\s+/g, ' ').replace(/\s*&\s*$/, ''), cx: g.reduce((t, l) => t + (l.x0 + l.x1) / 2, 0) / g.length, y: g[0].y0, h: g[0].size })).filter((c, i, a) => a.findIndex((d) => d.name.toLowerCase() === c.name.toLowerCase()) === i).slice(0, 12);
    colour = cl.map((c) => c.name).join(' / ').slice(0, 80);
  }
  return { name: title(name), size, colour, cl, anchor: top ? { x0: top.x0, y1: top.y1 } : null };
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
  // a line of caption text printed inside the picture's own white margin (separated from the picture by a white gap) is not part of the product
  {
    const frac = (y: number) => { let k = 0; for (let x = a; x <= e; x++) { const i = (y * w + x) * 4; if (d[i] < 242 || d[i + 1] < 242 || d[i + 2] < 242) k++; } return k / (e - a + 1); };
    for (const dir of [1, -1]) {
      let y = dir > 0 ? b : f, peak = 0;
      const end = () => (dir > 0 ? y > f : y < b);
      while (!end() && frac(y) >= 0.002) { peak = Math.max(peak, frac(y)); y += dir; }
      const band = Math.abs(y - (dir > 0 ? b : f));
      let z = y; while (!(dir > 0 ? z > f : z < b) && frac(z) < 0.002) z += dir;
      if (!end() && !(dir > 0 ? z > f : z < b) && z !== y && peak < 0.5 && band < (f - b) * 0.25) { if (dir > 0) b = z; else f = z; }
    }
  }
  const cw = e - a + 1, ch = f - b + 1, side = Math.round(Math.max(cw, ch) * 1.08);
  const out = document.createElement('canvas'); out.width = out.height = 512;
  const o = out.getContext('2d')!; o.fillStyle = '#fff'; o.fillRect(0, 0, 512, 512); o.imageSmoothingQuality = 'high';
  const k = 512 / side; o.drawImage(c, a, b, cw, ch, (512 - cw * k) / 2, (512 - ch * k) / 2, cw * k, ch * k);
  const thumb = out.toDataURL('image/webp', 0.86);
  if (!thumb.startsWith('data:image/webp')) throw new Error('This browser cannot make WebP images. Please use Chrome or Edge.');
  const hx = (v: number) => Math.round(v / Math.max(1, n)).toString(16).padStart(2, '0');
  return { thumb, hex: `#${hx(rs)}${hx(gs)}${hx(bs)}`.toUpperCase() };
}

/** the little colour square printed right above a colour name: its average colour */
function swatchHex(src: HTMLCanvasElement, cx: number, y: number, h: number): string {
  // the square is a solid block: take the dense rows (a text line above it is sparse) of the run closest to the label
  const x0 = Math.max(0, Math.floor(cx - h * 0.9)), x1 = Math.min(src.width, Math.ceil(cx + h * 0.9)), y0 = Math.max(0, Math.floor(y - h * 4)), y1 = Math.max(y0 + 1, Math.floor(y - 1));
  const w = Math.max(1, x1 - x0), d = src.getContext('2d')!.getImageData(x0, y0, w, y1 - y0).data;
  const dense = (row: number) => { let k = 0; for (let x = 0; x < w; x++) { const o = (row * w + x) * 4; if (d[o] < 225 || d[o + 1] < 225 || d[o + 2] < 225) k++; } return k / w >= 0.5; };
  let row = y1 - y0 - 1; while (row >= 0 && !dense(row)) row--;
  let r = 0, g = 0, b = 0, n = 0;
  for (; row >= 0 && dense(row); row--) for (let x = 0; x < w; x++) { const o = (row * w + x) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; n++; }
  if (n < 12) return '';
  const hx = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${hx(r)}${hx(g)}${hx(b)}`.toUpperCase();
}

/** The colour squares printed under a product's size table, each with its name under it ("Dark Brown", "Brick" over "Red"): the solid squares are found
 *  on the page picture, the name is the short text right under each square, the colour is the average colour of the square. */
function colourSquares(src: HTMLCanvasElement, lines: Line[], ax: number, ay: number, rx1: number, limY: number, W: number, H: number): { name: string; hex: string }[] | null {
  const x0 = Math.max(0, Math.floor(ax - 10)), x1 = Math.min(src.width, Math.ceil(rx1 + W * 0.07)), y0 = Math.max(0, Math.floor(ay)), y1 = Math.min(src.height, Math.floor(Math.min(ay + H * 0.32, limY)));
  const w = x1 - x0, h = y1 - y0;
  if (w < 60 || h < 60) return null;
  const d = src.getContext('2d')!.getImageData(x0, y0, w, h).data;
  const ink = (x: number, y: number) => { const o = (y * w + x) * 4; return d[o] < 225 || d[o + 1] < 225 || d[o + 2] < 225; };
  type Blk = { a: number; b: number; top: number; bot: number };
  let open: Blk[] = []; const done: Blk[] = [];
  for (let y = 0; y < h; y++) {
    const runs: [number, number][] = []; let st = -1;
    for (let x = 0; x <= w; x++) { const on = x < w && ink(x, y); if (on && st < 0) st = x; else if (!on && st >= 0) { if (x - st >= 9) runs.push([st, x - 1]); st = -1; } }
    const next: Blk[] = [];
    for (const [a, b] of runs) { const m = open.find((k) => Math.abs(k.a - a) <= 3 && Math.abs(k.b - b) <= 3 && k.bot === y - 1); if (m) { m.bot = y; next.push(m); } else next.push({ a, b, top: y, bot: y }); }
    for (const k of open) if (!next.includes(k)) done.push(k);
    open = next;
  }
  done.push(...open);
  const sq = done.filter((k) => { const bw = k.b - k.a + 1, bh = k.bot - k.top + 1; if (bw > W * 0.06 || bh < 9 || bh / bw < 0.6 || bh / bw > 1.5) return false; let k2 = 0; for (let y = k.top; y <= k.bot; y++) for (let x = k.a; x <= k.b; x++) if (ink(x, y)) k2++; return k2 / (bw * bh) >= 0.8; }).sort((p, q) => Math.round(p.top / 20) - Math.round(q.top / 20) || p.a - q.a).slice(0, 14);
  const out: { name: string; hex: string }[] = [];
  for (const k of sq) {
    const bw = k.b - k.a + 1, cx = x0 + (k.a + k.b) / 2, yb = y0 + k.bot;
    // text lines under the squares (a line may run over two squares: "Brown Grey &"), so the words are placed by their position in the line
    const words: { t: string; x: number; y: number }[] = [];
    for (const l of lines) {
      if (!(l.y0 >= yb - 2 && l.y0 < yb + bw * 2.2) || !/^[A-Za-z][A-Za-z&' -]{1,40}$/.test(l.text) || /^(width|depth|height|seat|dimensions?|standard|customi[sz]ed|design|warranty|years?)\b/i.test(l.text)) continue;
      let at = 0; for (const t of l.text.split(' ')) { const c = l.x0 + ((at + t.length / 2) / l.text.length) * (l.x1 - l.x0); at += t.length + 1; if (Math.abs(c - cx) < bw * 1.1) words.push({ t, x: c, y: l.y0 }); }
    }
    const name = words.sort((p, q) => p.y - q.y).map((q) => q.t).join(' ').replace(/\s*&\s*$/, '').trim();
    if (!name) continue;
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = k.top; y <= k.bot; y++) for (let x = k.a; x <= k.b; x++) { const o = (y * w + x) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; n++; }
    const hx = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
    if (!out.some((c) => c.name.toLowerCase() === name.toLowerCase())) out.push({ name: name.slice(0, 40), hex: `#${hx(r)}${hx(g)}${hx(b)}`.toUpperCase() });
  }
  return out.length ? out : null;
}

const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 0;

export async function readPdf(file: File, progress: (done: number, total: number, note: string) => void, stop: () => boolean): Promise<{ items: Candidate[]; skipped: number }> {
  const { pdfjs, doc } = await load(file);
  if (doc.numPages > 400) throw new Error('This PDF has more than 400 pages. Please split it first.');
  const items: Candidate[] = []; let skipped = 0; let ocr: Ocr | null = null; let range = '';
  try {
  for (let n = 1; n <= doc.numPages && !stop(); n++) {
    progress(n - 1, doc.numPages, `Reading page ${n} of ${doc.numPages}`);
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: SIDE / Math.max(v1.width, v1.height) });
    const W = Math.round(vp.width), H = Math.round(vp.height);
    const tc = await page.getTextContent();
    const lines = textLines(pdfjs, tc.items as any[], vp.transform);
    // a range heading at the top of the page (ROBUST, ORNATE ...): the products on this and the next pages without a heading belong to it.
    // It counts unless a picture of the page carries that very name and the page has fewer than 2 other named pictures (then it is a product name at the top of its page, not a range).
    let hdr = '';
    {
      const ls = lines.map((l) => l.size).sort((a, b) => a - b), med = ls[Math.floor(ls.length / 2)] ?? 0;
      // a font that lost its letters shows as "!\"#$%" or a replacement character: drop those, and a thickness ("2.00 mm") is not part of the name
      const clean = (t: string) => t.replace(/(?<=[A-Za-z])[^A-Za-z0-9 &'+/.-](?=[A-Za-z])/g, "'").replace(/[^A-Za-z0-9 &'+/.-]/g, ' ').replace(/\s\d+([.,]\d+)?\s*mm$/i, '').split(' ').filter((w) => /[A-Za-z0-9]/.test(w)).join(' ').trim();
      const h = lines.filter((l) => l.y1 < H * 0.17 && l.x0 < W * 0.6 && l.size >= med * 1.3).map((l) => ({ l, t: clean(l.text) })).filter((x) => /^[A-Za-z][A-Za-z0-9 &'+/-]{2,30}$/.test(x.t) && x.t.split(' ').length <= 3 && !/scan|disclaimer|salient|edition|features|website|visit|page|our /i.test(x.t)).sort((a, b) => b.l.size - a.l.size)[0];
      if (h) hdr = h.t.replace(/[A-Z]{2,}/g, (w) => (w.length >= 4 ? w[0] + w.slice(1).toLowerCase() : w));
    }
    const hasText = lines.reduce((s, l) => s + l.text.length, 0) >= 4;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    let found: { r: Rect; name: string; size: string; code?: string; colour?: string; cl?: { name: string; cx: number; y: number; h: number }[]; anchor?: { x0: number; y1: number } | null }[] = [];
    {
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
      for (let again = true; again;) {
        again = false;
        for (let i = 0; i < rects.length && !again; i++) for (let j = i + 1; j < rects.length && !again; j++) {
          const a = rects[i], c = rects[j], gap = Math.max(a.x0, c.x0) - Math.min(a.x1, c.x1), sy = Math.min(a.y1, c.y1) - Math.max(a.y0, c.y0);
          const hA = a.y1 - a.y0, hC = c.y1 - c.y0, wA = a.x1 - a.x0, wC = c.x1 - c.x0;
          if (gap > -6 && gap < W * 0.015 && sy > Math.min(hA, hC) * 0.6 && (Math.abs(wA - wC) > Math.max(wA, wC) * 0.2 || Math.abs(hA - hC) > Math.max(hA, hC) * 0.2)) {
            rects[i] = { x0: Math.min(a.x0, c.x0), y0: Math.min(a.y0, c.y0), x1: Math.max(a.x1, c.x1), y1: Math.max(a.y1, c.y1) }; rects.splice(j, 1); again = true;
          }
        }
      }
      rects = rects.sort((a, b) => area(b) - area(a)).filter((r, i, all) => !all.slice(0, i).some((o) => overlap(r, o) > area(r) * 0.6));
      rects.sort((a, b) => Math.round(a.y0 / (H * 0.1)) - Math.round(b.y0 / (H * 0.1)) || a.x0 - b.x0);
      // "NAME / material / size" ABOVE each picture (instead of the name under it): true when the first pictures of the columns (at least half of them) have a size line over it
      const small = rects.filter((q) => area(q) < W * H * 0.2);
      const colTops = small.filter((q) => !small.some((o) => o !== q && o.y1 <= q.y0 + 4 && Math.min(o.x1, q.x1) - Math.max(o.x0, q.x0) > 0));
      const aboveMode = colTops.length > 0 && colTops.filter((q) => sizeAbove(q, lines, H)).length * 2 >= colTops.length;
      const textInside = (r: Rect) => { const ins = lines.filter((l) => (l.x0 + l.x1) / 2 > r.x0 + (r.x1 - r.x0) * 0.03 && (l.x0 + l.x1) / 2 < r.x1 - (r.x1 - r.x0) * 0.03 && (l.y0 + l.y1) / 2 > r.y0 + (r.y1 - r.y0) * 0.3 && (l.y0 + l.y1) / 2 < r.y0 + (r.y1 - r.y0) * 0.7); return ins.length >= 3 && ins.reduce((t, l) => t + l.text.length, 0) >= 25; };
      const offText = (r: Rect): Rect => {
        const h = r.y1 - r.y0, inX = (l: Line) => l.x1 > r.x0 + 2 && l.x0 < r.x1 - 2;
        const lo = lines.filter((l) => inX(l) && l.y0 > r.y0 + h * 0.4 && l.y1 <= r.y1 + 4), hi = lines.filter((l) => inX(l) && l.y1 < r.y0 + h * 0.3 && l.y0 >= r.y0 - 4);
        return { ...r, y0: hi.length ? Math.max(r.y0, ...hi.map((l) => l.y1)) + 2 : r.y0, y1: lo.length ? Math.min(r.y1, ...lo.map((l) => l.y0)) - 2 : r.y1 };
      };
      found = rects.filter((r) => !(rects.length > 1 && textInside(r))).map((r) => ({ r: offText(r), ...nameAround(r, lines, W, H, rects.length === 1, rects, aboveMode) }));
      // a catalogue page (lots of text): a picture with no name next to it is a logo, a colour swatch or decoration
      if (lines.length >= 10) found = found.filter((x) => x.name);
      // the big photo of the range (named like the heading) is not a swatch
      // and neither are the page's own heading and subtitle ("Commercial Flooring"), nor "Thickness: 2 mm", "Salient features", "About us" ...
      const top = new Set(lines.filter((l) => l.y1 < H * 0.17).map((l) => l.text.toLowerCase()));
      const isHdr = (x: { name: string }) => !!hdr && x.name.toLowerCase() === hdr.toLowerCase();
      if (hdr && (!found.some(isHdr) || found.filter((x) => x.name && !isHdr(x) && !top.has(x.name.toLowerCase())).length >= 2)) { range = hdr; found = found.filter((x) => !isHdr(x) && !top.has(x.name.toLowerCase())); }
      found = found.filter((x) => !/^(thickness|salient features|about us|scan this|our clients|width\s*:)/i.test(x.name));
      // two photos of one product (front and side view) carry the same name: keep the first
      found = found.filter((x, i) => !x.name || found.findIndex((y) => y.name.toLowerCase() === x.name.toLowerCase()) === i);
      // swatches laid out as a grid whose pictures are bigger images clipped to a square (the PDF has one big picture behind several swatches): the
      // labels in regular rows are the reliable part, so each label that found no picture gets the swatch standing right above it
      if (hasText) {
        const sm = lines.filter((l) => l.size <= median(lines.map((q) => q.size)) * 1.15 && isName(l.text) && l.text.split(' ').length <= 3 && l.y0 > H * 0.2);
        const rowsL: Line[][] = [];
        for (const l of sm) { const r = rowsL.find((x) => Math.abs(x[0].y1 - l.y1) < 3); if (r) r.push(l); else rowsL.push([l]); }
        const grid = rowsL.filter((r) => r.length >= 2).map((r) => r.sort((p, q) => p.x0 - q.x0));
        const pitches = grid.flatMap((r) => r.slice(1).map((l, i) => l.x0 - r[i].x0));
        const pitch = median(pitches);
        // a label has its picture when a picture of that name ends just above it
        const missing = grid.flat().filter((l) => !found.some((x) => x.name.toLowerCase() === title(l.text).toLowerCase() && x.r.y1 <= l.y0 + 6 && x.r.y1 > l.y0 - H * 0.05 && x.r.x1 - x.r.x0 < pitch * 1.15 && x.r.y1 - x.r.y0 < pitch * 1.15 && x.r.x1 > l.x0 && x.r.x0 < l.x1));
        if (grid.flat().length >= 3 && missing.length >= 2 && pitches.length && pitches.every((p) => Math.abs(p - pitch) < pitch * 0.08)) {
          const px = (x: number, y: number) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return cd[i] < 242 || cd[i + 1] < 242 || cd[i + 2] < 242; };
          const cd = ctx.getImageData(0, 0, W, H).data;
          const rowInk = (y: number, x0: number, x1: number) => { let k = 0; for (let x = x0; x < x1; x += 2) if (px(x, y)) k++; return k / ((x1 - x0) / 2) > 0.02; };
          const cells: typeof found = [];
          for (const l of missing) {
            const x0 = Math.max(0, Math.floor(l.x0 - 3)), x1 = Math.min(W - 1, Math.floor(l.x0 + pitch - 4));
            let y = Math.floor(l.y0 - 2); while (y > 0 && y > l.y0 - 20 && !rowInk(y, x0, x1)) y--;
            const bottom = y; while (y > 0 && rowInk(y, x0, x1)) y--;
            if (bottom - y >= 40) cells.push({ r: { x0, y0: y + 1, x1, y1: bottom }, name: title(l.text), size: '' });
          }
          if (cells.length >= 2) found = [...found.filter((x) => !cells.some((c) => overlap(x.r, c.r) > area(c.r) * 0.5)), ...cells];
        }
      }
    }
    if (!hasText && found.length) {
      progress(n - 1, doc.numPages, ocr ? `Reading the labels on page ${n}` : 'Loading the text reader (first time only, a few MB)');
      ocr ??= await startOcr();
      for (const f of found) { const t = await readLabel(ocr, canvas, f.r); f.name = title(t.name); f.code = t.code; }
      found = found.filter((f) => f.name);
    }
    if (!hasText && !found.length) skipped++;
    found.forEach((f, k) => {
      const sq = hasText && f.size && f.anchor ? colourSquares(canvas, lines, f.anchor.x0, f.anchor.y1, f.r.x1, Math.min(H, ...found.filter((g) => g !== f && g.r.y0 > f.r.y1 - 4 && Math.min(g.r.x1, f.r.x1 + W * 0.07) - Math.max(g.r.x0, f.r.x0) > 0).map((g) => g.r.y0)), W, H) : null;
      const c = cut(canvas, f.r);
      if (c) items.push({ id: `${n}-${k}`, page: n, name: (f.name || `Page ${n} item ${k + 1}`).replace(/[*\s]+$/, ''), size: f.size.slice(0, 160), code: (f.code ?? '').slice(0, 60), colour: (sq ?? (f.cl ?? []).map((c) => ({ name: c.name.slice(0, 40), hex: swatchHex(canvas, c.cx, c.y, c.h) }))).map((c) => c.name).join(' / ').slice(0, 160), colours: sq ?? (f.cl ?? []).map((c) => ({ name: c.name.slice(0, 40), hex: swatchHex(canvas, c.cx, c.y, c.h) })), group: hasText ? range.slice(0, 60) : '', ...c });
    });
    page.cleanup();
    if (items.length >= 400) break;
  }
  } finally { await ocr?.terminate().catch(() => {}); }
  progress(doc.numPages, doc.numPages, 'Done');
  return { items, skipped };
}
