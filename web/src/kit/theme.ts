// The kit look, shared by the visitor's design kit (kit/kit.ts) and other 360Eye PDFs (e.g. a showroom catalogue):
// colour themes per ready look, the type scale and spacing, our embedded fonts (Gambetta serif + Switzer sans,
// ITF Free Font License, commercial use allowed: fonts/ITF-Free-Font-License.txt), and the page canvas with its drawing
// helpers. Pages are 1920 x 1080 canvases (16:9), written to a PDF by kit/pdf.ts. Keep the exported names stable.
import type { LinkArea, PdfPage, TextRun } from './pdf';
import logoSvg from '../../public/brand/360eye-logo.svg?raw';
import serifMed from '../fonts/Gambetta-Medium.woff2';
import serifSemi from '../fonts/Gambetta-Semibold.woff2';
import sansReg from '../fonts/Switzer-Regular.woff2';
import sansMed from '../fonts/Switzer-Medium.woff2';
import sansSemi from '../fonts/Switzer-Semibold.woff2';

export const BRAND = '360Eye';
export const PAGE_PX: [number, number] = [1920, 1080];

// ---------- themes ----------
export type KitThemeId = 'default' | 'royal' | 'warm' | 'modern' | 'minimal';
/** paper* = light pages; panel* = the cover panel, the next-steps page and overlays on pictures. */
export interface KitTheme {
  id: KitThemeId; name: string;
  paper: string; card: string; band: string; ink: string; muted: string; line: string; accent: string;
  panel: string; panel2: string; panelInk: string; panelMuted: string; panelLine: string; panelAccent: string;
  /** the logo on the panel: 'full' = brand colours, else one colour */
  logo: 'full' | string;
}
export const THEMES: Record<KitThemeId, KitTheme> = {
  default: { id: 'default', name: '360Eye', paper: '#F5F1EA', card: '#FFFDF9', band: '#ECE5D9', ink: '#1C1C1E', muted: '#6B665E', line: '#E0D8C9', accent: '#B08D57',
    panel: '#141416', panel2: '#1F1F23', panelInk: '#F3EFE8', panelMuted: '#A39E96', panelLine: '#2E2E33', panelAccent: '#C9A86A', logo: 'full' },
  royal: { id: 'royal', name: 'Royal', paper: '#F4F0E6', card: '#FFFCF5', band: '#E7E0CC', ink: '#12261F', muted: '#5C6A62', line: '#D9D1BB', accent: '#A8843F',
    panel: '#0F3D30', panel2: '#14493A', panelInk: '#F4ECD8', panelMuted: '#A9BFB3', panelLine: '#2B5C4D', panelAccent: '#CDA85E', logo: '#CDA85E' },
  warm: { id: 'warm', name: 'Warm', paper: '#F8F0E4', card: '#FFFAF2', band: '#EFDFCA', ink: '#2E1C14', muted: '#7A6253', line: '#E6D3BD', accent: '#B5562F',
    panel: '#9C4A2B', panel2: '#8A3F24', panelInk: '#FCF2E5', panelMuted: '#F0CDB5', panelLine: '#B5674B', panelAccent: '#F6DDBC', logo: '#FCF2E5' },
  modern: { id: 'modern', name: 'Modern', paper: '#FFFFFF', card: '#F7F8FA', band: '#ECEEF1', ink: '#0E0F11', muted: '#69707A', line: '#DDE1E6', accent: '#59626E',
    panel: '#0E0F11', panel2: '#1A1C20', panelInk: '#FFFFFF', panelMuted: '#9AA1AB', panelLine: '#2A2D33', panelAccent: '#C5CBD3', logo: '#FFFFFF' },
  minimal: { id: 'minimal', name: 'Minimal', paper: '#F4F0E9', card: '#FBF9F5', band: '#E8E2D8', ink: '#38342F', muted: '#7B746A', line: '#DDD6CA', accent: '#968871',
    panel: '#DAD1C3', panel2: '#CFC5B5', panelInk: '#2F2B27', panelMuted: '#6E665B', panelLine: '#C3B9A8', panelAccent: '#7E705A', logo: '#2F2B27' },
};
/** The theme of a ready look (by its id or name: royal, warm, modern, minimal); the 360Eye theme otherwise. */
export function themeFor(look?: string | null): KitTheme {
  const k = (look ?? '').toLowerCase().trim() as KitThemeId;
  return THEMES[k] ?? THEMES.default;
}
/** "#0F3D30" + .8 -> "rgba(15,61,48,0.8)" */
export function alpha(hex: string, a: number) {
  const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- type scale + spacing (px on the 1920 x 1080 page) ----------
export const TYPE = { display: 128, title: 72, h1: 56, h2: 40, h3: 28, lead: 25, body: 21, small: 18, caption: 15, eyebrow: 17 } as const;
/** line height for a size */
export const LH = (size: number) => Math.round(size * (size >= 40 ? 1.15 : 1.5));
export const SPACE = { margin: 100, gutter: 40, xs: 8, s: 16, m: 24, l: 40, xl: 64, xxl: 96, footer: 1040, radius: 6 } as const;
export const TRACK = { eyebrow: 4.5, caption: 2.5, upper: 2 } as const;

// ---------- fonts (embedded: bundled files, loaded before any drawing) ----------
export const SERIF = '"KitSerif", Georgia, "Times New Roman", serif';
export const SANS = '"KitSans", -apple-system, "Helvetica Neue", Arial, sans-serif';
let fontsReady: Promise<void> | null = null;
export function loadKitFonts(): Promise<void> {
  return (fontsReady ??= (async () => {
    const list: [string, string, string][] = [['KitSerif', serifMed, '500'], ['KitSerif', serifSemi, '600'], ['KitSans', sansReg, '400'], ['KitSans', sansMed, '500'], ['KitSans', sansSemi, '600']];
    await Promise.all(list.map(async ([f, url, w]) => {
      try { const ff = new FontFace(f, `url(${url})`, { weight: w }); await ff.load(); document.fonts.add(ff); } catch { /* system font instead */ }
    }));
    // every face the pages use is ready before the first canvas text (no fallback flash in the pages)
    await Promise.all(['500 40px KitSerif', '600 40px KitSerif', '400 20px KitSans', '500 20px KitSans', '600 20px KitSans'].map((f) => document.fonts.load(f).catch(() => [])));
    await document.fonts.ready;
  })());
}

// ---------- pictures ----------
export async function loadImg(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const tryLoad = (url: string, cors: boolean) => new Promise<HTMLImageElement | null>((ok) => {
    const im = new Image();
    if (cors) im.crossOrigin = 'anonymous';
    im.onload = () => ok(im); im.onerror = () => ok(null);
    im.src = url;
  });
  const other = /^https?:/i.test(src) && new URL(src, location.href).origin !== location.origin;
  const im = await tryLoad(src, other);
  if (im) return im;
  if (!other) return null;
  try { // no CORS headers on the image host: go through a blob
    const b = await (await fetch(src, { mode: 'cors' })).blob();
    return await tryLoad(URL.createObjectURL(b), false);
  } catch { return null; }
}
/** Average colour of a picture ("#a89f8e"), for items without a catalogue hex. */
export function avgHex(im: CanvasImageSource): string | undefined {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 12;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(im, 0, 0, 12, 12);
    const d = g.getImageData(0, 0, 12, 12).data;
    let r = 0, gr = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; r += d[i]; gr += d[i + 1]; b += d[i + 2]; n++; }
    if (!n) return undefined;
    return '#' + [r, gr, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
  } catch { return undefined; } // a picture from another site without CORS
}
/** The 360Eye logo as a picture: brand colours ('full') or one colour. */
const logos = new Map<string, Promise<HTMLImageElement | null>>();
export function kitLogo(color: 'full' | string = 'full') {
  let p = logos.get(color);
  if (!p) {
    const svg = color === 'full' ? logoSvg : logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, `fill="${color}"`);
    p = loadImg(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));
    logos.set(color, p);
  }
  return p;
}
/** Is a colour dark (light text on it)? */
export const isDark = (hex: string) => { const h = hex.replace('#', ''); const n = parseInt(h, 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 140; };

// ---------- the page ----------
export interface TOpt { size: number; w?: number; serif?: boolean; color?: string; ls?: number; align?: 'left' | 'right' | 'center'; maxW?: number; upper?: boolean }
export class KitPage {
  c = document.createElement('canvas');
  g: CanvasRenderingContext2D;
  text: TextRun[] = [];
  links: LinkArea[] = [];
  constructor(bg: string, public theme: KitTheme = THEMES.default) {
    this.c.width = PAGE_PX[0]; this.c.height = PAGE_PX[1];
    this.g = this.c.getContext('2d')!;
    this.g.fillStyle = bg; this.g.fillRect(0, 0, PAGE_PX[0], PAGE_PX[1]);
    this.g.textBaseline = 'alphabetic';
  }
  font(o: TOpt) {
    const g = this.g as CanvasRenderingContext2D & { letterSpacing?: string };
    g.font = `${o.w ?? (o.serif ? 500 : 400)} ${o.size}px ${o.serif ? SERIF : SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = `${o.ls ?? 0}px`;
    g.fillStyle = o.color ?? this.theme.ink;
  }
  measure(s: string, o: TOpt) { this.font(o); return this.g.measureText(o.upper ? s.toUpperCase() : s).width; }
  fit(s: string, o: TOpt, maxW: number) {
    if (this.measure(s, o) <= maxW) return s;
    let t = s;
    while (t.length > 1 && this.measure(t + '…', o) > maxW) t = t.slice(0, -1);
    return t.trimEnd() + '…';
  }
  /** The biggest size (down to min) at which s fits in maxW. */
  fitSize(s: string, o: TOpt, maxW: number, min: number) {
    let size = o.size;
    while (size > min && this.measure(s, { ...o, size }) > maxW) size -= 2;
    return size;
  }
  /** Draw one line (ellipsis past maxW); returns its width. */
  t(s: string, x: number, y: number, o: TOpt) {
    let str = o.upper ? s.toUpperCase() : s;
    if (o.maxW) str = this.fit(str, { ...o, upper: false }, o.maxW);
    const w = this.measure(str, { ...o, upper: false });
    const left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.g.fillText(str, left, y);
    this.text.push({ x: left, y, size: o.size, text: str });
    return w;
  }
  /** Wrapped text; returns the y of the next line. */
  wrap(s: string, x: number, y: number, maxW: number, lh: number, o: TOpt, maxLines = 99) {
    const lines = this.lines(s, maxW, o);
    lines.slice(0, maxLines).forEach((l, i) => {
      const last = i === maxLines - 1 && lines.length > maxLines;
      this.t(last ? l + ' …' : l, x, y + i * lh, { ...o, upper: false, maxW });
    });
    return y + Math.min(lines.length, maxLines) * lh;
  }
  lines(s: string, maxW: number, o: TOpt) {
    const words = (o.upper ? s.toUpperCase() : s).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && this.measure(next, { ...o, upper: false }) > maxW) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  rect(x: number, y: number, w: number, h: number, fill: string, r = 0) {
    this.g.fillStyle = fill;
    this.g.beginPath(); this.g.roundRect(x, y, w, h, r); this.g.fill();
  }
  stroke(x: number, y: number, w: number, h: number, color: string, r = 0, lw = 2) {
    this.g.strokeStyle = color; this.g.lineWidth = lw;
    this.g.beginPath(); this.g.roundRect(x + lw / 2, y + lw / 2, w - lw, h - lw, r); this.g.stroke();
  }
  /** a picture filling the box (cropped), or fitting inside it */
  img(im: HTMLImageElement | null | undefined, x: number, y: number, w: number, h: number, fit: 'cover' | 'contain' = 'cover', r = 0, bg?: string) {
    if (bg) this.rect(x, y, w, h, bg, r);
    if (!im || !im.naturalWidth) return false;
    const g = this.g;
    g.save();
    g.beginPath(); g.roundRect(x, y, w, h, r); g.clip();
    const s = fit === 'cover' ? Math.max(w / im.naturalWidth, h / im.naturalHeight) : Math.min(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    g.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    g.restore();
    return true;
  }
  async jpeg(): Promise<PdfPage> {
    const b = await new Promise<Blob | null>((ok) => this.c.toBlob(ok, 'image/jpeg', 0.88));
    const jpeg = b ? new Uint8Array(await b.arrayBuffer()) : new Uint8Array(atob(this.c.toDataURL('image/jpeg', 0.88).split(',')[1]).split('').map((ch) => ch.charCodeAt(0)));
    this.c.width = 1; // free the memory
    return { jpeg, px: PAGE_PX, text: this.text, links: this.links };
  }
}

// ---------- drawing helpers ----------
/** Small spaced capitals above a heading. */
export function drawEyebrow(p: KitPage, s: string, x: number, y: number, color = p.theme.accent, maxW?: number) {
  return p.t(s, x, y, { size: TYPE.eyebrow, ls: TRACK.eyebrow, upper: true, color, w: 600, maxW });
}
/** A short accent rule. */
export function drawRule(p: KitPage, x: number, y: number, color = p.theme.accent, w = 80, h = 3) { p.rect(x, y, w, h, color); }
/** Logo + "360Eye" (and a secondary line, e.g. a showroom's name, when given). Returns the bottom y. */
export async function drawBrand(p: KitPage, x: number, y: number, o: { onPanel?: boolean; h?: number; second?: string } = {}) {
  const T = p.theme, h = o.h ?? 56;
  const logo = await kitLogo(o.onPanel ? T.logo : 'full');
  if (logo) p.img(logo, x, y, Math.round(h * 0.69), h, 'contain');
  const ink = o.onPanel ? T.panelInk : T.ink;
  p.t(BRAND, x + Math.round(h * 0.69) + 16, y + h * 0.72, { size: Math.round(h * 0.52), w: 600, color: ink, ls: 0.5 });
  if (o.second) p.t(o.second, x, y + h + 34, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: o.onPanel ? T.panelMuted : T.muted, maxW: 600 });
  return y + h + (o.second ? 40 : 0);
}
/** Footer: "360Eye · Design kit · Riya Shah" at the left, a small logo and the page number at the right. */
export function drawFooter(p: KitPage, label: string, page: number, o: { onPanel?: boolean; left?: number; right?: number } = {}) {
  const T = p.theme, col = o.onPanel ? T.panelMuted : T.muted, left = o.left ?? SPACE.margin, right = o.right ?? PAGE_PX[0] - SPACE.margin;
  p.rect(left, SPACE.footer - 30, right - left, 1, o.onPanel ? T.panelLine : T.line);
  p.t(label, left, SPACE.footer, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: col, maxW: right - left - 120 });
  p.t(String(page).padStart(2, '0'), right, SPACE.footer, { size: TYPE.caption, ls: TRACK.caption, w: 600, color: o.onPanel ? T.panelAccent : T.accent, align: 'right' });
}
/** A colour chip: swatch circle + name + hex on a small card. Returns its width. */
export function drawChip(p: KitPage, x: number, y: number, c: { name: string; hex?: string }, o: { maxW?: number; size?: number } = {}) {
  const T = p.theme, size = o.size ?? TYPE.small, d = Math.round(size * 1.5), pad = 12;
  const label = c.hex ? `${c.name} · ${c.hex.toUpperCase()}` : c.name;
  const tw = Math.min(p.measure(label, { size, w: 500 }), (o.maxW ?? 600) - d - pad * 3);
  const w = d + tw + pad * 3, h = d + pad * 2 - 4;
  p.g.shadowColor = 'rgba(0,0,0,.18)'; p.g.shadowBlur = 10; p.g.shadowOffsetY = 2;
  p.rect(x, y, w, h, T.card, h / 2);
  p.g.shadowColor = 'transparent'; p.g.shadowBlur = 0; p.g.shadowOffsetY = 0;
  p.g.fillStyle = c.hex ?? T.band; p.g.beginPath(); p.g.arc(x + pad + d / 2, y + h / 2, d / 2, 0, Math.PI * 2); p.g.fill();
  p.g.strokeStyle = 'rgba(0,0,0,.18)'; p.g.lineWidth = 1.5; p.g.stroke();
  p.t(label, x + pad * 2 + d, y + h / 2 + size * 0.36, { size, w: 500, color: T.ink, maxW: tw + 2 });
  return w;
}
/** A small note on a picture (bottom left): "Render shows your latest saved version …". */
export function drawTag(p: KitPage, s: string, x: number, y: number, maxW: number) {
  const T = p.theme, size = TYPE.caption + 1, w = Math.min(maxW, p.measure(s, { size, w: 500 }) + 40), h = 42;
  p.rect(x, y - h, w, h, alpha(T.panel, 0.86), h / 2);
  p.t(s, x + 20, y - h / 2 + size * 0.36, { size, w: 500, color: T.panelInk, maxW: w - 40 });
}
export const two = (n: number) => String(n).padStart(2, '0');
