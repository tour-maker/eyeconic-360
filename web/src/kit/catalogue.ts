// Showroom catalogue export (Phase 3, showroom admin): a landscape 16:9 PDF of a showroom's own catalogue config, in the
// design-kit style (kit/kit.ts): cover (showroom name + logo) · contents · per category a board, then per type its
// variants with pictures, finishes, colour swatches (name + hex) and, only when asked, tier and price fields.
// The category boards are also given as PNGs in a ZIP (kit/zip.ts). Archived types and hidden colours are left out.
// Pages are drawn on a canvas, then written by kit/pdf.ts (invisible text layer, so the words can be searched).
import { fieldsOf, fieldText, groupName, groupOptions, typePreview, typesOf, variantPreview } from '../data';
import { swatchUrl } from '../swatch';
import { tierName, tierOf } from '../tier';
import type { DataCategory, DataType, Dataset, Variant } from '../types';
import { makePdf, type PdfPage, type TextRun } from './pdf';
import { makeZip } from './zip';
import logoSvg from '../../public/brand/360eye-logo.svg?raw';
import serifMed from '../fonts/Gambetta-Medium.woff2';
import serifSemi from '../fonts/Gambetta-Semibold.woff2';
import sansReg from '../fonts/Switzer-Regular.woff2';
import sansMed from '../fonts/Switzer-Medium.woff2';
import sansSemi from '../fonts/Switzer-Semibold.woff2';

export interface CatalogueInput {
  dataset: Dataset;
  showroom: { name: string; logoUrl?: string | null };
  /** show tier and price fields (default: no prices) */
  prices?: boolean;
  /** the config's name, shown small on the cover */
  configName?: string;
  date?: Date;
  onProgress?(done: number, total: number): void;
}

const PX: [number, number] = [1920, 1080];
const C = { paper: '#F5F1EA', card: '#FFFDF9', band: '#ECE5D9', ink: '#1C1C1E', muted: '#6B665E', line: '#E0D8C9', gold: '#B08D57', dark: '#141416', dark2: '#1F1F23', light: '#F3EFE8', lightMuted: '#A39E96' };
const SERIF = '"CatSerif", Georgia, "Times New Roman", serif';
const SANS = '"CatSans", -apple-system, "Helvetica Neue", Arial, sans-serif';
let fontsReady: Promise<void> | null = null;
const loadFonts = () => (fontsReady ??= (async () => {
  const list: [string, string, string][] = [['CatSerif', serifMed, '500'], ['CatSerif', serifSemi, '600'], ['CatSans', sansReg, '400'], ['CatSans', sansMed, '500'], ['CatSans', sansSemi, '600']];
  await Promise.all(list.map(async ([f, url, w]) => { try { const ff = new FontFace(f, `url(${url})`, { weight: w }); await ff.load(); document.fonts.add(ff); } catch { /* system font */ } }));
})());

async function loadImg(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const other = /^https?:/i.test(src) && new URL(src, location.href).origin !== location.origin;
  const one = (url: string, cors: boolean) => new Promise<HTMLImageElement | null>((ok) => {
    const im = new Image(); if (cors) im.crossOrigin = 'anonymous';
    im.onload = () => ok(im); im.onerror = () => ok(null); im.src = url;
  });
  const im = await one(src, other);
  if (im || !other) return im;
  try { return await one(URL.createObjectURL(await (await fetch(src, { mode: 'cors' })).blob()), false); } catch { return null; }
}

interface TOpt { size: number; w?: number; serif?: boolean; color?: string; ls?: number; align?: 'left' | 'right' | 'center'; maxW?: number; upper?: boolean }
class Pg {
  c = document.createElement('canvas');
  g: CanvasRenderingContext2D;
  text: TextRun[] = [];
  constructor(bg: string) {
    this.c.width = PX[0]; this.c.height = PX[1];
    this.g = this.c.getContext('2d')!;
    this.g.fillStyle = bg; this.g.fillRect(0, 0, PX[0], PX[1]);
  }
  font(o: TOpt) {
    const g = this.g as CanvasRenderingContext2D & { letterSpacing?: string };
    g.font = `${o.w ?? (o.serif ? 500 : 400)} ${o.size}px ${o.serif ? SERIF : SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = `${o.ls ?? 0}px`;
    g.fillStyle = o.color ?? C.ink;
  }
  measure(s: string, o: TOpt) { this.font(o); return this.g.measureText(o.upper ? s.toUpperCase() : s).width; }
  fit(s: string, o: TOpt, maxW: number) {
    if (this.measure(s, o) <= maxW) return s;
    let t = s;
    while (t.length > 1 && this.measure(t + '…', o) > maxW) t = t.slice(0, -1);
    return t.trimEnd() + '…';
  }
  t(s: string, x: number, y: number, o: TOpt) {
    let str = o.upper ? s.toUpperCase() : s;
    if (o.maxW) str = this.fit(str, { ...o, upper: false }, o.maxW);
    const w = this.measure(str, { ...o, upper: false });
    const left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.g.fillText(str, left, y);
    this.text.push({ x: left, y, size: o.size, text: str });
    return w;
  }
  wrap(s: string, x: number, y: number, maxW: number, lh: number, o: TOpt, maxLines = 99) {
    const words = s.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) { const next = cur ? `${cur} ${w}` : w; if (cur && this.measure(next, o) > maxW) { lines.push(cur); cur = w; } else cur = next; }
    if (cur) lines.push(cur);
    lines.slice(0, maxLines).forEach((l, i) => this.t(i === maxLines - 1 && lines.length > maxLines ? l + ' …' : l, x, y + i * lh, { ...o, maxW }));
    return y + Math.min(lines.length, maxLines) * lh;
  }
  rect(x: number, y: number, w: number, h: number, fill: string, r = 0) { this.g.fillStyle = fill; this.g.beginPath(); this.g.roundRect(x, y, w, h, r); this.g.fill(); }
  stroke(x: number, y: number, w: number, h: number, color: string, r = 0, lw = 2) { this.g.strokeStyle = color; this.g.lineWidth = lw; this.g.beginPath(); this.g.roundRect(x + lw / 2, y + lw / 2, w - lw, h - lw, r); this.g.stroke(); }
  dot(x: number, y: number, r: number, fill: string) {
    this.g.fillStyle = fill; this.g.beginPath(); this.g.arc(x, y, r, 0, Math.PI * 2); this.g.fill();
    this.g.strokeStyle = 'rgba(0,0,0,0.18)'; this.g.lineWidth = 1.5; this.g.stroke();
  }
  img(im: HTMLImageElement | null | undefined, x: number, y: number, w: number, h: number, fit: 'cover' | 'contain' = 'cover', r = 0, bg?: string) {
    if (bg) this.rect(x, y, w, h, bg, r);
    if (!im || !im.naturalWidth) return false;
    const g = this.g;
    g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip();
    const s = fit === 'cover' ? Math.max(w / im.naturalWidth, h / im.naturalHeight) : Math.min(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    g.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    g.restore();
    return true;
  }
  private blob(type: string, q?: number) { return new Promise<Blob | null>((ok) => this.c.toBlob(ok, type, q)); }
  async page(): Promise<PdfPage> {
    const b = await this.blob('image/jpeg', 0.86);
    return { jpeg: new Uint8Array(await b!.arrayBuffer()), px: PX, text: this.text };
  }
  async png(): Promise<Uint8Array> { return new Uint8Array(await (await this.blob('image/png'))!.arrayBuffer()); }
  free() { this.c.width = 1; }
}

// ---------- the catalogue, without archived types and hidden colours ----------
interface VItem { v: Variant; pic: string; fallback: string; tier: string; prices: string[]; facts: string[]; finishes: string[]; finishLabel: string; colours: { name: string; hex: string }[] }
interface TItem { t: DataType; pic: string; variants: VItem[] }
interface CItem { c: DataCategory; types: TItem[] }

function collect(d: Dataset): CItem[] {
  const libraryOf = new Map<string, string>();
  for (const p of d.palettes ?? []) for (const k of p.colours) libraryOf.set(k.id, p.id);
  return d.categories.map((c) => ({
    c,
    types: typesOf(c).filter((t) => t.variants.length).map((t) => ({
      t, pic: typePreview(t, libraryOf, 512).src,
      variants: t.variants.map((v): VItem => {
        const fields = fieldsOf(t, v);
        return {
          v, pic: variantPreview(t, v, libraryOf, undefined, 512).src,
          fallback: swatchUrl({ material: 'paint', hex: v.palette[0]?.hex || '#B8AE9F', seed: `${t.id}/${v.id}`, size: 256 }),
          tier: tierName(tierOf(t, v)),
          prices: fields.filter((f) => f.kind === 'price').map((f) => { const s = fieldText(f, v.fields?.[f.id]); return s ? `${f.label}: ${s}` : ''; }).filter(Boolean),
          facts: fields.filter((f) => f.kind !== 'price' && f.show).map((f) => { const s = fieldText(f, v.fields?.[f.id]); return s ? `${f.label}: ${s}` : ''; }).filter(Boolean),
          finishes: groupOptions(t, v).map((o) => o.name),
          finishLabel: groupName(d, t.optionGroup) || 'Finishes',
          colours: v.palette.map((k) => ({ name: k.name, hex: (k.hex || '').toUpperCase() })),
        };
      }),
    })),
  })).filter((x) => x.types.length);
}

const safe = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'showroom';
export const catalogueFileName = (showroom: string) => `${safe(showroom)}-catalogue.pdf`;
export const boardsFileName = (showroom: string) => `${safe(showroom)}-catalogue-boards.zip`;
const two = (n: number) => String(n).padStart(2, '0');
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

interface Ctx { showroom: string; prices: boolean; pics: Map<string, HTMLImageElement | null>; logo: HTMLImageElement | null; logoLight: HTMLImageElement | null; ownLogo: HTMLImageElement | null }

async function prepare(input: CatalogueInput) {
  await loadFonts();
  const cats = collect(input.dataset);
  const srcs = new Set<string>();
  for (const c of cats) for (const t of c.types) { srcs.add(t.pic); for (const v of t.variants) { srcs.add(v.pic); srcs.add(v.fallback); } }
  const pics = new Map<string, HTMLImageElement | null>();
  const list = [...srcs].filter(Boolean);
  let done = 0;
  // a few at a time, so the browser keeps up
  for (const part of chunk(list, 16)) {
    await Promise.all(part.map(async (s) => { pics.set(s, await loadImg(s)); done++; }));
    input.onProgress?.(done, list.length);
  }
  const svg = (light: boolean) => loadImg(URL.createObjectURL(new Blob([light ? logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, 'fill="#F3EFE8"') : logoSvg], { type: 'image/svg+xml' })));
  const ctx: Ctx = { showroom: input.showroom.name.trim() || '360Eye', prices: !!input.prices, pics, logo: await svg(false), logoLight: await svg(true), ownLogo: await loadImg(input.showroom.logoUrl || null) };
  return { cats, ctx };
}
const picOf = (ctx: Ctx, v: { pic: string; fallback?: string }) => ctx.pics.get(v.pic) ?? (v.fallback ? ctx.pics.get(v.fallback) : null) ?? null;

function footer(p: Pg, ctx: Ctx, n: number, dark = false) {
  const col = dark ? C.lightMuted : C.muted;
  p.t(`${ctx.showroom} · Catalogue`, 90, 1048, { size: 15, ls: 3, upper: true, color: col, maxW: 1400 });
  p.t(two(n), 1830, 1048, { size: 15, ls: 2, color: col, align: 'right' });
}
const eyebrow = (p: Pg, s: string, x: number, y: number, color = C.gold, maxW?: number) => p.t(s, x, y, { size: 19, ls: 5, upper: true, color, w: 500, maxW });

function drawCover(ctx: Ctx, cats: CItem[], input: CatalogueInput): Pg {
  const p = new Pg(C.dark);
  eyebrow(p, 'Catalogue · interior finishes & furniture', 110, 170);
  const name = ctx.showroom;
  let size = 140;
  while (size > 60 && p.measure(name, { size, serif: true, upper: true, ls: 6 }) > 720) size -= 4;
  const lines = p.measure(name, { size, serif: true, upper: true, ls: 6 }) > 720 ? 2 : 1;
  const y1 = 175 + size;
  if (lines === 1) p.t(name, 108, y1, { size, serif: true, upper: true, ls: 6, color: C.light, maxW: 740 });
  else p.wrap(name.toUpperCase(), 108, y1, 740, size * 1.05, { size, serif: true, ls: 6, color: C.light }, 2);
  const y0 = y1 + (lines - 1) * size * 1.05 + 60;
  p.rect(110, y0, 90, 3, C.gold);
  p.t('Our catalogue', 110, y0 + 80, { size: 30, color: C.lightMuted });
  const nT = cats.reduce((n, c) => n + c.types.length, 0), nV = cats.reduce((n, c) => n + c.types.reduce((m, t) => m + t.variants.length, 0), 0);
  const rows: [string, string][] = [
    ['Categories', cats.map((c) => c.c.name).join(' · ')],
    ['Range', `${nT} types · ${nV} variants`],
    ['Edition', `${input.configName ? `${input.configName} · ` : ''}${(input.date ?? new Date()).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}`],
  ];
  let y = y0 + 170;
  for (const [k, v] of rows) {
    p.t(k, 110, y, { size: 16, ls: 4, upper: true, color: C.lightMuted, w: 500 });
    p.t(v, 300, y, { size: 22, color: C.light, maxW: 520 });
    p.rect(110, y + 22, 710, 1, '#2E2E33');
    y += 58;
  }
  if (ctx.ownLogo) p.img(ctx.ownLogo, 110, 900, 260, 110, 'contain');
  else if (ctx.logoLight) { p.img(ctx.logoLight, 110, 950, 41, 60, 'contain'); p.t('360Eye', 166, 992, { size: 22, w: 600, color: C.light }); }
  if (ctx.ownLogo) p.t('Made with 360Eye', 1830 - 900, 1040, { size: 14, ls: 3, upper: true, color: C.lightMuted });
  // a mosaic of the categories
  const tiles = cats.slice(0, 6), x0 = 900, W = 1920 - x0, cols = tiles.length > 4 ? 3 : 2, rowsN = Math.ceil(tiles.length / cols) || 1, gap = 8;
  const tw = (W - gap * (cols - 1)) / cols, th = (1080 - gap * (rowsN - 1)) / rowsN;
  tiles.forEach((c, i) => {
    const x = x0 + (i % cols) * (tw + gap), yy = Math.floor(i / cols) * (th + gap);
    p.img(ctx.pics.get(c.types[0].pic), x, yy, tw, th, 'cover', 0, C.dark2);
    const g = p.g.createLinearGradient(0, yy + th - 140, 0, yy + th); g.addColorStop(0, 'rgba(20,20,22,0)'); g.addColorStop(1, 'rgba(20,20,22,0.85)');
    p.g.fillStyle = g; p.g.fillRect(x, yy + th - 140, tw, 140);
    p.t(c.c.name, x + 28, yy + th - 30, { size: 26, serif: true, color: C.light, maxW: tw - 56 });
  });
  return p;
}

function drawContents(ctx: Ctx, cats: CItem[], pageOf: Map<string, number>, n: number): Pg {
  const p = new Pg(C.paper);
  eyebrow(p, 'Contents', 90, 130);
  p.t('In this catalogue', 90, 210, { size: 64, serif: true });
  const cols = cats.length > 5 ? 2 : 1, colW = cols === 2 ? 840 : 1740;
  const per = Math.ceil(cats.length / cols);
  cats.forEach((c, i) => {
    const x = 90 + Math.floor(i / per) * (colW + 60), y = 320 + (i % per) * 140;
    p.t(two(pageOf.get(c.c.id) ?? 0), x, y, { size: 22, color: C.gold, w: 600 });
    p.t(c.c.name, x + 70, y, { size: 36, serif: true, maxW: colW - 90 });
    p.t(c.types.map((t) => t.t.name).join(' · '), x + 70, y + 40, { size: 18, color: C.muted, maxW: colW - 90 });
    p.rect(x, y + 70, colW, 1, C.line);
  });
  footer(p, ctx, n);
  return p;
}

/** One category on one board: a column per type, its variants with pictures, colours and (asked for) tier + price. */
function drawBoard(ctx: Ctx, c: CItem, types: TItem[], n: number | null, part: string): Pg {
  const p = new Pg(C.paper);
  eyebrow(p, `Category board${part}`, 90, 120);
  p.t(c.c.name, 90, 200, { size: 72, serif: true, maxW: 1100 });
  if (ctx.ownLogo) p.img(ctx.ownLogo, 1830 - 220, 92, 220, 80, 'contain');
  else p.t(ctx.showroom, 1830, 160, { size: 26, serif: true, align: 'right', color: C.muted, maxW: 600 });
  p.rect(90, 236, 1740, 2, C.line);
  const gap = 28, cols = Math.max(types.length, 3), cw = (1740 - gap * (cols - 1)) / cols;
  const x0 = 90 + (1740 - (types.length * cw + (types.length - 1) * gap)) / 2;
  types.forEach((t, i) => {
    const x = x0 + i * (cw + gap), top = 268;
    p.rect(x, top, cw, 1000 - top, C.card, 18); p.stroke(x, top, cw, 1000 - top, C.line, 18);
    const ph = 170;
    p.img(ctx.pics.get(t.pic), x + 14, top + 14, cw - 28, ph, 'cover', 12, C.band);
    p.t(t.t.name, x + 22, top + ph + 62, { size: 30, serif: true, maxW: cw - 44 });
    const listTop = top + ph + 88, rowH = Math.min(118, (1000 - 16 - listTop) / Math.max(t.variants.length, 1));
    t.variants.forEach((v, j) => {
      const y = listTop + j * rowH, th = Math.min(rowH - 14, 90);
      p.img(picOf(ctx, v), x + 22, y, th, th, 'cover', 10, C.band);
      const tx = x + 22 + th + 16, tw = x + cw - 22 - tx;
      p.t(v.v.name, tx, y + 24, { size: 20, w: 600, maxW: tw });
      const sub = ctx.prices ? [v.tier, ...v.prices.map((s) => s.replace(/^[^:]+:\s*/, ''))].filter(Boolean).join(' · ') : v.finishes.slice(0, 3).join(' · ') || v.v.spec;
      if (sub) p.t(sub, tx, y + 50, { size: 15, color: C.muted, maxW: tw });
      const dots = v.colours.slice(0, Math.max(1, Math.floor((tw - 10) / 26)));
      dots.forEach((k, m) => p.dot(tx + 10 + m * 26, y + 72, 9, k.hex || '#CCCCCC'));
      if (j < t.variants.length - 1) p.rect(x + 22, y + rowH - 7, cw - 44, 1, C.line);
    });
  });
  if (n != null) footer(p, ctx, n);
  else p.t(`${ctx.showroom} · Catalogue`, 90, 1048, { size: 15, ls: 3, upper: true, color: C.muted, maxW: 1400 });
  return p;
}

/** A type's variants: up to 3 across in one row, or 4 per page (2 x 2). */
function drawType(ctx: Ctx, c: CItem, t: TItem, vs: VItem[], n: number, part: string): Pg {
  const p = new Pg(C.paper);
  eyebrow(p, c.c.name, 90, 120);
  p.t(t.t.name + part, 90, 196, { size: 60, serif: true, maxW: 1300 });
  p.t(`${t.variants.length} ${t.variants.length === 1 ? 'variant' : 'variants'}`, 1830, 190, { size: 20, color: C.muted, align: 'right' });
  p.rect(90, 230, 1740, 2, C.line);
  const cols = vs.length <= 3 ? vs.length : 2, rows = Math.ceil(vs.length / cols), gap = 28;
  const top = 262, H = 1000 - top, cw = (1740 - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
  vs.forEach((v, i) => {
    const x = 90 + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ch + gap);
    p.rect(x, y, cw, ch, C.card, 18); p.stroke(x, y, cw, ch, C.line, 18);
    const tall = rows === 1;
    // picture: on top for a single row (tall cards), on the left otherwise
    const ps = tall ? Math.min(cw - 40, ch * 0.5) : Math.min(ch - 40, cw * 0.42);
    const pw = tall ? cw - 40 : ps;
    p.img(picOf(ctx, v), x + 20, y + 20, pw, ps, 'cover', 12, C.band);
    const tx = tall ? x + 28 : x + 20 + ps + 26, tw = x + cw - 24 - tx;
    let ty = tall ? y + 20 + ps + 52 : y + 58;
    p.t(v.v.name, tx, ty, { size: 32, serif: true, maxW: tw });
    ty += 32;
    if (v.v.spec) ty = p.wrap(v.v.spec, tx, ty, tw, 24, { size: 18, color: C.muted }, tall ? 2 : 1);
    if (ctx.prices) {
      ty += 10;
      const tierW = v.tier ? p.measure(v.tier, { size: 15, ls: 3, upper: true, w: 600 }) + 28 : 0;
      if (v.tier) { p.stroke(tx, ty - 4, tierW, 32, C.gold, 16); p.t(v.tier, tx + 14, ty + 18, { size: 15, ls: 3, upper: true, w: 600, color: C.gold }); }
      if (v.prices.length) p.t(v.prices.join(' · '), tx + tierW + 14, ty + 19, { size: 20, w: 600, maxW: tw - tierW - 14 });
      ty += 44;
    }
    if (v.facts.length) ty = p.wrap(v.facts.join(' · '), tx, ty + 6, tw, 22, { size: 16, color: C.muted }, tall ? 2 : 1) + 4;
    if (v.finishes.length) {
      p.t(v.finishLabel, tx, ty + 14, { size: 13, ls: 3, upper: true, color: C.gold, w: 600 });
      ty = p.wrap(v.finishes.join(' · '), tx, ty + 38, tw, 22, { size: 17 }, tall ? 2 : 1) + (tall ? 2 : -4);
    }
    if (v.colours.length) {
      p.t('Colours', tx, ty + 14, { size: 13, ls: 3, upper: true, color: C.gold, w: 600 });
      // tall cards: name over hex; short cards: one line each (name + hex), so more fit
      const cCols = tw > 380 ? 2 : 1, cw2 = tw / cCols, rowH = tall ? 40 : 30, bottom = y + ch - 12;
      const fit = Math.max(1, Math.floor((bottom - (ty + 26)) / rowH)) * cCols;
      const shown = v.colours.length > fit ? v.colours.slice(0, Math.max(1, fit - 1)) : v.colours;
      shown.forEach((k, m) => {
        const cx = tx + (m % cCols) * cw2, cy = ty + 26 + Math.floor(m / cCols) * rowH;
        p.dot(cx + 11, cy + 11, tall ? 13 : 10, k.hex || '#CCCCCC');
        if (tall) {
          p.t(k.name, cx + 32, cy + 10, { size: 16, w: 500, maxW: cw2 - 40 });
          if (k.hex) p.t(k.hex, cx + 32, cy + 28, { size: 12, color: C.muted, ls: 1 });
        } else {
          const hexW = k.hex ? p.measure(k.hex, { size: 12, ls: 1 }) + 10 : 0;
          const w = p.t(k.name, cx + 28, cy + 17, { size: 16, w: 500, maxW: cw2 - 36 - hexW });
          if (k.hex) p.t(k.hex, cx + 28 + w + 8, cy + 17, { size: 12, color: C.muted, ls: 1 });
        }
      });
      if (shown.length < v.colours.length) {
        const m = shown.length;
        p.t(`+${v.colours.length - m} more`, tx + (m % cCols) * cw2 + 28, ty + 26 + Math.floor(m / cCols) * rowH + 17, { size: 15, color: C.muted });
      }
    }
  });
  footer(p, ctx, n);
  return p;
}

const BOARD_TYPES = 4; // types per board (more: a second board)
const PER_PAGE = 4;

/** The catalogue PDF. */
export async function buildCatalogue(input: CatalogueInput): Promise<{ blob: Blob; pages: number; fileName: string }> {
  const { cats, ctx } = await prepare(input);
  // page numbers first (for the contents page)
  const pageOf = new Map<string, number>();
  let n = 3;
  for (const c of cats) {
    pageOf.set(c.c.id, n);
    n += Math.ceil(c.types.length / BOARD_TYPES);
    for (const t of c.types) n += Math.ceil(t.variants.length / PER_PAGE);
  }
  const pages: PdfPage[] = [];
  const add = async (p: Pg) => { pages.push(await p.page()); p.free(); };
  await add(drawCover(ctx, cats, input));
  await add(drawContents(ctx, cats, pageOf, 2));
  for (const c of cats) {
    const boards = chunk(c.types, BOARD_TYPES);
    for (const [i, b] of boards.entries()) await add(drawBoard(ctx, c, b, pages.length + 1, boards.length > 1 ? ` · ${i + 1} of ${boards.length}` : ''));
    for (const t of c.types) {
      const parts = chunk(t.variants, PER_PAGE);
      for (const [i, vs] of parts.entries()) await add(drawType(ctx, c, t, vs, pages.length + 1, parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''));
    }
  }
  const blob = makePdf(pages, [960, 540], { title: `${ctx.showroom} catalogue`, author: ctx.showroom });
  return { blob, pages: pages.length, fileName: catalogueFileName(ctx.showroom) };
}

/** One PNG per category board, in a ZIP. */
export async function buildBoards(input: CatalogueInput): Promise<{ blob: Blob; files: string[]; fileName: string }> {
  const { cats, ctx } = await prepare(input);
  const files: { name: string; data: Uint8Array }[] = [];
  for (const [i, c] of cats.entries()) {
    const boards = chunk(c.types, BOARD_TYPES);
    for (const [k, b] of boards.entries()) {
      const p = drawBoard(ctx, c, b, null, boards.length > 1 ? ` · ${k + 1} of ${boards.length}` : '');
      files.push({ name: `${two(i + 1)}-${safe(c.c.name)}${boards.length > 1 ? `-${k + 1}` : ''}.png`, data: await p.png() });
      p.free();
    }
  }
  return { blob: makeZip(files), files: files.map((f) => f.name), fileName: boardsFileName(ctx.showroom) };
}
