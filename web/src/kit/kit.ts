// Design kit: a landscape 16:9 PDF of a visitor's rooms, in the style of a designer's client presentation:
//   cover (showroom, visitor, rooms, size, budget, date) · about · per room: palette + item-code table + render,
//   the render full page, a furniture & decor board, a finishes & lighting board · next steps (QR of the design link).
// Item codes are room + item: LR-FL (living room floor), MB-BD (master bedroom bed) ... Used by the visitor's Finish
// sheet (kit/share.ts) and by the admin's client panel (admin/LeadsView.tsx). Pages are drawn on a canvas with our own
// fonts and colours, then written by kit/pdf.ts (no dependency).
import qrcode from 'qrcode-generator';
import { choiceThumb, isEmpty, optionsFor, variantPreview, type StudioData } from '../data';
import { loadRoom } from '../loader';
import { layerSpecs } from '../layers';
import { loadLooks, lookImage } from '../looks';
import { composite } from '../render/compositor';
import type { DrawnArea } from '../store';
import type { Choice, Room } from '../types';
import { makePdf, type LinkArea, type PdfPage, type TextRun } from './pdf';
import logoSvg from '../../public/brand/360eye-logo.svg?raw';
import serifMed from '../fonts/Gambetta-Medium.woff2';
import serifSemi from '../fonts/Gambetta-Semibold.woff2';
import sansReg from '../fonts/Switzer-Regular.woff2';
import sansMed from '../fonts/Switzer-Medium.woff2';
import sansSemi from '../fonts/Switzer-Semibold.woff2';

export const NOTE = 'AI concept visuals; exact products confirmed later.';
export const DEFAULT_SHOWROOM = 'Agneya';

export interface KitRoomInput {
  id: string; name: string; room?: Room; choices: Record<string, Choice>; drawn?: DrawnArea[];
  /** "12 × 14 ft (3.7 × 4.3 m)" or empty (shown as —) */
  size?: string;
  /** render candidates, best first (the latest AI picture ...); the quick on-device preview is the last resort */
  renders?: (string | null | undefined)[];
  /** what the render is ("AI concept render", "Quick preview") per candidate; default AI */
  renderNotes?: string[];
}
export interface KitInput { data: StudioData; showroom?: string; visitor: string; date?: Date; budget?: string; link?: string; rooms: KitRoomInput[] }
export interface KitItem { code: string; group: 'furniture' | 'finishes'; part: string; type: string; variant: string; finish: string; colour: string; hex?: string; pic?: string; picFit: 'cover' | 'contain' }
export interface KitRoom { id: string; name: string; prefix: string; size: string; items: KitItem[]; palette: { name: string; hex: string }[]; render?: HTMLImageElement; renderNote: string }
export interface Kit { blob: Blob; pages: number; fileName: string; rooms: KitRoom[] }

// ---------- codes ----------
const ROOM_PREFIX: [RegExp, string][] = [[/master/i, 'MB'], [/living|lounge|drawing/i, 'LR'], [/kid|child/i, 'KR'], [/guest/i, 'GR'], [/bed/i, 'BR'], [/kitchen/i, 'KT'], [/bath|toilet|wash ?room/i, 'BT'],
  [/office|study|work/i, 'OF'], [/balcon|terrace/i, 'BL'], [/dining/i, 'DN'], [/hall|foyer|entr/i, 'HL'], [/pooja|mandir|puja/i, 'PJ']];
/** LR for a living room, MB for a master bedroom … (from the room kind's name, else the room's own name). */
export function roomPrefix(...names: (string | undefined)[]): string {
  for (const n of names) for (const [re, p] of ROOM_PREFIX) if (n && re.test(n)) return p;
  return 'RM';
}
const OBJECT_CODE: Record<string, string> = {
  floor: 'FL', wall: 'WL', ceiling: 'CL',
  sofa: 'SF', armchair: 'AR', 'coffee-table': 'CT', 'dining-table': 'DT', bed: 'BD', 'bedside-table': 'BS', wardrobe: 'WD', 'tv-unit': 'TV',
  curtains: 'CU', blinds: 'BN', carpet: 'RG', chandelier: 'CH', pendant: 'PL', 'ceiling-fan': 'FN', ac: 'AC',
  'kitchen-cabinets': 'KC', countertop: 'CO', fridge: 'FR', 'bar-stool': 'ST', wc: 'WC', 'wash-basin': 'WB', shower: 'SH', 'bathroom-tiles': 'TL',
  'wall-art': 'AT', decor: 'DC', 'mandir-unit': 'MD', 'indoor-plant': 'PT',
  furniture: 'FU', bedroom: 'BF', curtain: 'CU', electric: 'LT', kitchen: 'KI', bathroom: 'BA', artifacts: 'DC',
};
const objectCode = (slot: string | undefined, label: string) => OBJECT_CODE[slot ?? ''] ?? (label.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'XX');
const FINISH_CATS = new Set(['floor', 'wall', 'ceiling', 'curtain', 'electric']);

/** One room's chosen items with codes, in table order (finishes & lighting first, then furniture & decor). */
export function roomItems(data: StudioData, r: KitRoomInput, prefix: string): KitItem[] {
  const out: (KitItem & { order: number })[] = [];
  const used = new Map<string, number>();
  for (const [oid, c] of Object.entries(r.choices ?? {})) {
    if (isEmpty(c)) continue;
    const obj = r.room?.objects.find((o) => o.id === oid);
    const area = obj ? undefined : r.drawn?.find((a) => a.id === oid);
    const ownType = obj ? data.typeOf(r.id, oid)?.id : undefined;
    const t = data.types.get(c.type ?? ownType ?? '');
    const cat = obj ? data.categoryOf(r.id, oid)?.id : area?.cat ?? (t ? data.categoryOfType.get(t.id) : undefined);
    const slot = obj ? data.slotOf(r.id, oid) : cat && ['floor', 'wall', 'ceiling'].includes(cat) ? cat : t?.id ?? cat;
    const part = obj ? (['floor', 'wall', 'ceiling'].includes(slot ?? '') ? data.slotName(slot!) : obj.label) : area?.label ?? 'Drawn area';
    const product = c.product ? data.catalogue.products.find((p) => p.id === c.product) : undefined;
    const v = t?.variants.find((x) => x.id === c.variant);
    // the variant's own colour first (its name is the one shown in the picker: "Navy", not the library's "Navy velvet")
    const colour = c.colour ? (() => { const own = v?.palette.find((k) => k.id === c.colour), lib = data.colours.get(c.colour!); return own ? { ...lib, ...own, hex: own.hex || lib?.hex } as typeof own : lib; })() : product ? data.colours.get(product.finish) : undefined;
    const base = `${prefix}-${objectCode(slot, part)}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    const group: KitItem['group'] = FINISH_CATS.has(cat ?? '') || t?.id === 'bathroom-tiles' ? 'finishes' : 'furniture';
    // furniture shows its picture (the colour's own photo, else the variant's); finishes show their swatch
    let pic: string | undefined;
    if (group === 'furniture' && t && v) {
      const own = c.colour ? optionsFor(t, v.id).colours.find((k) => k.id === c.colour) : undefined;
      const p = own?.preview && !own.previewPlaceholder ? variantPreview(t, v, data.libraryOf, own, 512) : variantPreview(t, v, data.libraryOf, undefined, 512);
      if (!p.placeholder) pic = p.src;
    }
    const th = choiceThumb(c, data, ownType);
    pic ??= product?.thumb || th.src;
    out.push({
      code: n > 1 ? `${base}${n}` : base, group, part,
      type: product ? 'Ready option' : t?.name ?? (c.note || c.refName ? 'Custom' : '—'),
      variant: product?.name ?? v?.name ?? (c.note ? `“${c.note}”` : c.refName ? 'Reference photo' : '—'),
      finish: c.surface ? data.surfaces.get(c.surface)?.name ?? c.surface : '—',
      colour: colour?.name ?? '—', hex: colour?.hex || th.hex, pic, picFit: group === 'furniture' ? 'contain' : 'cover',
      order: group === 'finishes' ? (['FL', 'WL', 'CL'].indexOf(objectCode(slot, part)) + 4) % 4 : 10,
    });
  }
  return out.sort((a, b) => a.order - b.order || a.code.localeCompare(b.code)).map(({ order: _, ...x }) => x);
}

// ---------- pictures ----------
async function loadImg(src: string | null | undefined): Promise<HTMLImageElement | null> {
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

/** The studio's own preview of a room's design (pre-made look picture, else the on-device composite), as a URL. */
export async function quickShot(data: StudioData, roomId: string, choices: Record<string, Choice>, drawn: DrawnArea[] = []): Promise<string | undefined> {
  try {
    const assets = await loadRoom(roomId);
    if (!Object.keys(choices).length) return assets.photo.src;
    if (!drawn.length && !roomId.startsWith('custom')) {
      const look = lookImage(data, assets.room, choices, await loadLooks(roomId));
      if (look) return look;
    }
    const [W, H] = assets.room.size;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    await composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn));
    return c.toDataURL('image/jpeg', 0.9);
  } catch { return undefined; }
}

// ---------- drawing ----------
const PX: [number, number] = [1920, 1080];
const C = { paper: '#F5F1EA', card: '#FFFDF9', band: '#ECE5D9', ink: '#1C1C1E', muted: '#6B665E', line: '#E0D8C9', gold: '#B08D57', red: '#D63A24', dark: '#141416', dark2: '#1F1F23', light: '#F3EFE8', lightMuted: '#A39E96' };
const SERIF = '"KitSerif", Georgia, "Times New Roman", serif';
const SANS = '"KitSans", -apple-system, "Helvetica Neue", Arial, sans-serif';
let fontsReady: Promise<void> | null = null;
function loadFonts() {
  return (fontsReady ??= (async () => {
    const list: [string, string, string][] = [['KitSerif', serifMed, '500'], ['KitSerif', serifSemi, '600'], ['KitSans', sansReg, '400'], ['KitSans', sansMed, '500'], ['KitSans', sansSemi, '600']];
    await Promise.all(list.map(async ([f, url, w]) => {
      try { const ff = new FontFace(f, `url(${url})`, { weight: w }); await ff.load(); document.fonts.add(ff); } catch { /* system font instead */ }
    }));
  })());
}

interface TOpt { size: number; w?: number; serif?: boolean; color?: string; ls?: number; align?: 'left' | 'right' | 'center'; maxW?: number; upper?: boolean }
class Pg {
  c = document.createElement('canvas');
  g: CanvasRenderingContext2D;
  text: TextRun[] = [];
  links: LinkArea[] = [];
  constructor(bg: string) {
    this.c.width = PX[0]; this.c.height = PX[1];
    this.g = this.c.getContext('2d')!;
    this.g.fillStyle = bg; this.g.fillRect(0, 0, PX[0], PX[1]);
    this.g.textBaseline = 'alphabetic';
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
    const words = (o.upper ? s.toUpperCase() : s).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && this.measure(next, { ...o, upper: false }) > maxW) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    lines.slice(0, maxLines).forEach((l, i) => {
      const last = i === maxLines - 1 && lines.length > maxLines;
      this.t(last ? l + ' …' : l, x, y + i * lh, { ...o, upper: false, maxW });
    });
    return y + Math.min(lines.length, maxLines) * lh;
  }
  rect(x: number, y: number, w: number, h: number, fill: string, r = 0) {
    this.g.fillStyle = fill;
    this.g.beginPath(); this.g.roundRect(x, y, w, h, r); this.g.fill();
  }
  stroke(x: number, y: number, w: number, h: number, color: string, r = 0) {
    this.g.strokeStyle = color; this.g.lineWidth = 2;
    this.g.beginPath(); this.g.roundRect(x + 1, y + 1, w - 2, h - 2, r); this.g.stroke();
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
    const b = await new Promise<Blob | null>((ok) => this.c.toBlob(ok, 'image/jpeg', 0.86));
    const jpeg = b ? new Uint8Array(await b.arrayBuffer()) : new Uint8Array(atob(this.c.toDataURL('image/jpeg', 0.86).split(',')[1]).split('').map((ch) => ch.charCodeAt(0)));
    this.c.width = 1; // free the memory
    return { jpeg, px: PX, text: this.text, links: this.links };
  }
}

async function logoImage(light: boolean) {
  const svg = light ? logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, 'fill="#F3EFE8"') : logoSvg;
  return loadImg(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));
}

const two = (n: number) => String(n).padStart(2, '0');
const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const safe = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'visitor';
export const kitFileName = (showroom: string, visitor: string, d = new Date()) => `${safe(showroom)}-design-kit-${safe(visitor.split(/\s+/)[0] ?? '')}-${d.toISOString().slice(0, 10)}.pdf`;

/** Make the kit. */
export async function buildKit(input: KitInput): Promise<Kit> {
  await loadFonts();
  const { data } = input;
  const showroom = (input.showroom || DEFAULT_SHOWROOM).trim();
  const visitor = input.visitor.trim() || 'Our client';
  const date = input.date ?? new Date();
  const budget = input.budget?.trim() || '—';
  const prefixes = new Map<string, number>();
  const rooms: KitRoom[] = [];
  for (const r of input.rooms) {
    let prefix = roomPrefix(data.kindOf(r.id)?.name, r.name, r.room?.name);
    const k = (prefixes.get(prefix) ?? 0) + 1; prefixes.set(prefix, k);
    if (k > 1) prefix = `${prefix}${k}`;
    const items = roomItems(data, r, prefix);
    let render: HTMLImageElement | undefined, renderNote = 'AI concept render';
    for (const [i, src] of (r.renders ?? []).entries()) {
      const im = await loadImg(src);
      if (im) { render = im; renderNote = r.renderNotes?.[i] ?? renderNote; break; }
    }
    rooms.push({ id: r.id, name: r.name, prefix, size: r.size?.trim() || '—', items, palette: [], render, renderNote });
  }
  // item pictures (and a sampled colour where the catalogue has no hex)
  const pics = new Map<string, HTMLImageElement | null>();
  await Promise.all(rooms.flatMap((r) => r.items).map(async (it) => { if (it.pic && !pics.has(it.pic)) pics.set(it.pic, await loadImg(it.pic)); }));
  for (const r of rooms) {
    for (const it of r.items) if (!it.hex && it.pic && pics.get(it.pic)) it.hex = avgHex(pics.get(it.pic)!);
    const seen = new Set<string>();
    for (const it of r.items) {
      if (!it.hex || seen.has(it.hex.toLowerCase())) continue;
      seen.add(it.hex.toLowerCase());
      r.palette.push({ name: it.colour !== '—' ? it.colour : it.variant !== '—' ? it.variant : it.part, hex: it.hex.toUpperCase() });
    }
    r.palette = r.palette.slice(0, 6);
  }
  const logoLight = await logoImage(true), logo = await logoImage(false);

  const pages: PdfPage[] = [];
  const foot = (p: Pg, dark = false, right = 1830, left = 90) => {
    const col = dark ? C.lightMuted : C.muted;
    p.t(`${showroom} · Design kit · ${visitor}`, left, 1048, { size: 15, ls: 3, upper: true, color: col, maxW: right - left - 120 });
    p.t(two(pages.length + 1), right, 1048, { size: 15, ls: 2, color: col, align: 'right' });
  };
  const eyebrow = (p: Pg, s: string, x: number, y: number, color = C.gold, maxW?: number) => p.t(s, x, y, { size: 19, ls: 5, upper: true, color, w: 500, maxW });

  // 1. cover
  {
    const p = new Pg(C.dark);
    eyebrow(p, 'Design kit · interior studio', 110, 170);
    let size = 150;
    while (size > 64 && p.measure(showroom, { size, serif: true, upper: true, ls: 6 }) > 700) size -= 4;
    p.t(showroom, 108, 175 + size, { size, serif: true, upper: true, ls: 6, color: C.light, maxW: 720 });
    const y0 = 175 + size + 60;
    p.rect(110, y0, 90, 3, C.gold);
    p.t('Interior design kit for', 110, y0 + 80, { size: 30, color: C.lightMuted });
    let vs = 60;
    while (vs > 38 && p.measure(visitor, { size: vs, serif: true }) > 700) vs -= 2;
    p.t(visitor, 110, y0 + 150, { size: vs, serif: true, color: C.light, maxW: 700 });
    const sizes = rooms.filter((r) => r.size !== '—');
    const rows: [string, string][] = [
      [rooms.length === 1 ? 'Room' : 'Rooms', rooms.map((r) => r.name).join(' · ') || '—'],
      ['Size', sizes.length ? sizes.map((r) => (rooms.length > 1 ? `${r.name} ${r.size}` : r.size)).join(' · ') : '—'],
      ['Budget', budget],
      ['Date', fmtDate(date)],
    ];
    let y = y0 + 240;
    for (const [k, v] of rows) {
      p.t(k, 110, y, { size: 16, ls: 4, upper: true, color: C.lightMuted, w: 500 });
      p.t(v, 290, y, { size: 24, color: C.light, maxW: 520 });
      p.rect(110, y + 22, 710, 1, '#2E2E33');
      y += 58;
    }
    if (logoLight) p.img(logoLight, 110, 960, 41, 60, 'contain');
    p.t('360Eye', 166, 1000, { size: 22, w: 600, color: C.light });
    // renders, side by side
    const shown = rooms.filter((r) => r.render).slice(0, 3);
    const x0 = 880, W = 1920 - x0, gap = 8;
    if (!shown.length) { p.rect(x0, 0, W, 1080, C.dark2); if (logoLight) p.img(logoLight, x0 + W / 2 - 70, 440, 140, 200, 'contain'); }
    shown.forEach((r, i) => {
      const w = (W - gap * (shown.length - 1)) / shown.length, x = x0 + i * (w + gap);
      p.img(r.render, x, 0, w, 1080, 'cover');
      p.rect(x + 24, 1000, Math.min(w - 48, 420), 50, 'rgba(14,14,16,.72)', 4);
      p.t(`${two(i + 1)} · ${r.name}`, x + 44, 1032, { size: 17, ls: 4, upper: true, color: C.light, maxW: Math.min(w - 48, 420) - 40 });
    });
    pages.push(await p.jpeg());
  }

  // 2. about
  {
    const p = new Pg(C.paper);
    eyebrow(p, 'About this kit', 110, 130);
    let y = p.wrap(`Your rooms, designed with ${showroom}.`, 110, 230, 760, 80, { size: 68, serif: true }, 3);
    y = p.wrap(`${visitor.split(/\s+/)[0]}, this kit collects the ${rooms.length === 1 ? 'room' : `${rooms.length} rooms`} you designed with us: for each room its colour palette, an item code for every choice, the final concept render, and boards of the furniture and the finishes you picked. Share it with your family, bring it back to the showroom, and quote the item codes for any change.`, 110, y + 30, 760, 40, { size: 25, color: C.muted }, 7);
    y += 30;
    eyebrow(p, 'In this kit', 110, y, C.gold);
    y += 46;
    for (const [i, r] of rooms.slice(0, 5).entries()) {
      p.t(two(i + 1), 110, y, { size: 22, w: 600, color: C.gold });
      p.t(`${r.name}`, 160, y, { size: 22, w: 500, maxW: 420 });
      p.t(`${r.prefix} · ${r.items.length} ${r.items.length === 1 ? 'item' : 'items'}`, 870, y, { size: 20, color: C.muted, align: 'right' });
      p.rect(110, y + 16, 760, 1, C.line);
      y += 46;
      if (y > 1000) break;
    }
    const card = (x: number, yy: number, w: number, h: number, title: string, body: string) => {
      p.rect(x, yy, w, h, C.card, 6); p.stroke(x, yy, w, h, C.line, 6);
      p.t(title, x + 32, yy + 54, { size: 24, w: 600, maxW: w - 64 });
      p.wrap(body, x + 32, yy + 98, w - 64, 31, { size: 20, color: C.muted }, Math.floor((h - 110) / 31));
    };
    const ex = rooms[0]?.prefix ?? 'LR';
    card(1000, 130, 395, 300, 'Three views per room', 'A palette and item list with the final concept render, then a furniture & decor board and a finishes & lighting board.');
    card(1415, 130, 395, 300, 'Item codes', `Every choice has a code: room + item, like ${ex}-FL for the floor or ${ex}-WL for the walls. Quote the codes for any change.`);
    card(1000, 450, 395, 300, 'Same room, your choices', 'Each render keeps your room as it is and changes only what you chose in the studio.');
    card(1415, 450, 395, 300, 'Made on 360Eye', 'Open your design link (QR on the last page) any time to try more options.');
    p.rect(1000, 770, 810, 220, C.card, 6); p.stroke(1000, 770, 810, 220, C.line, 6);
    p.t('Please note', 1032, 824, { size: 24, w: 600 });
    p.t(NOTE, 1032, 868, { size: 21, w: 500, color: C.ink, maxW: 746 });
    p.wrap('Renders and boards are AI-generated concept visuals that show the look and feel. Exact products, brands, sizes and shades are confirmed later in the detailed quotation.', 1032, 908, 746, 31, { size: 20, color: C.muted }, 3);
    foot(p);
    pages.push(await p.jpeg());
  }

  // 3. per room
  const TABLE_ROWS_MORE = 20;
  const cols = [{ k: 'code', t: 'Code', w: 104 }, { k: 'part', t: 'Item', w: 140 }, { k: 'type', t: 'Type', w: 150 }, { k: 'variant', t: 'Variant', w: 170 }, { k: 'finish', t: 'Finish', w: 112 }, { k: 'colour', t: 'Colour', w: 164 }] as const;
  const table = (p: Pg, items: KitItem[], x: number, y: number, scale: number, rowH = 37) => {
    let cx = x;
    for (const c of cols) { p.t(c.t, cx, y, { size: 15, ls: 3, upper: true, color: C.gold, w: 500 }); cx += c.w * scale; }
    p.rect(x, y + 14, cols.reduce((n, c) => n + c.w, 0) * scale, 1, C.line);
    let ry = y + 52;
    for (const it of items) {
      cx = x;
      for (const c of cols) {
        const w = c.w * scale - 12;
        if (c.k === 'colour') {
          if (it.hex) { p.rect(cx, ry - 15, 16, 16, it.hex, 8); p.stroke(cx, ry - 15, 16, 16, 'rgba(0,0,0,.12)', 8); }
          p.t(it.colour !== '—' ? it.colour : it.hex?.toUpperCase() ?? '—', cx + (it.hex ? 24 : 0), ry, { size: 18, maxW: w - (it.hex ? 24 : 0) });
        } else p.t(it[c.k], cx, ry, { size: 18, w: c.k === 'code' ? 600 : 400, color: c.k === 'code' ? C.ink : c.k === 'part' ? C.ink : C.muted, maxW: w });
        cx += c.w * scale;
      }
      p.rect(x, ry + 13, cols.reduce((n, c) => n + c.w, 0) * scale, 1, C.line);
      ry += rowH;
    }
    return ry;
  };
  for (const [ri, r] of rooms.entries()) {
    // A. palette, item codes, render
    {
      const p = new Pg(C.paper);
      const L = 100, LW = 840;
      eyebrow(p, `Room ${two(ri + 1)}${r.size !== '—' ? ` · ${r.size}` : ''}`, L, 110, C.gold, LW);
      p.t(r.prefix, L - 4, 250, { size: 140, serif: true, color: C.ink });
      const pw = p.measure(r.prefix, { size: 140, serif: true });
      p.t(r.name, L + pw + 30, 250, { size: 54, serif: true, upper: true, ls: 2, maxW: LW - pw - 30 });
      p.t([`Size ${r.size}`, `Budget ${budget}`, `${r.items.length} ${r.items.length === 1 ? 'item' : 'items'}`].join('  ·  '), L, 305, { size: 22, color: C.muted, maxW: LW });
      eyebrow(p, 'Palette', L, 372, C.gold);
      const n = Math.max(r.palette.length, 1), gap = 14, sw = Math.min(128, (LW - gap * (n - 1)) / n);
      if (!r.palette.length) p.t('Original colours of the room', L, 420, { size: 20, color: C.muted });
      r.palette.forEach((c, i) => {
        const x = L + i * (sw + gap);
        p.rect(x, 392, sw, 64, c.hex, 4); p.stroke(x, 392, sw, 64, 'rgba(0,0,0,.10)', 4);
        p.t(c.name, x, 486, { size: 17, w: 500, maxW: sw });
        p.t(c.hex, x, 510, { size: 14, ls: 1.5, color: C.muted, maxW: sw });
      });
      // up to 11 rows here (closer together when there are many), the rest on the next page
      const first = r.items.length <= 11 ? r.items.length : 10, rowH = Math.max(30, Math.min(37, 353 / Math.max(first, 1)));
      if (r.items.length) table(p, r.items.slice(0, first), L, 580, 1, rowH);
      else p.t('No changes chosen: the room as it is.', L, 640, { size: 22, color: C.muted });
      if (r.items.length > first) p.t(`+ ${r.items.length - first} more items on the next page`, L, 966, { size: 17, color: C.muted });
      p.t(NOTE, L, 1004, { size: 17, color: C.muted, maxW: LW });
      foot(p, false, 940, L);
      if (!p.img(r.render, 1000, 0, 920, 1080, 'cover')) {
        p.rect(1000, 0, 920, 1080, C.band);
        r.palette.forEach((c, i) => p.rect(1000, (1080 / r.palette.length) * i, 920, 1080 / r.palette.length + 1, c.hex));
      }
      pages.push(await p.jpeg());
    }
    // A2. the rest of a long item list
    for (let start = r.items.length <= 11 ? 11 : 10; start < r.items.length; start += TABLE_ROWS_MORE) {
      const p = new Pg(C.paper);
      eyebrow(p, `${r.prefix} · ${r.name} · item codes (continued)`, 100, 110);
      table(p, r.items.slice(start, start + TABLE_ROWS_MORE), 100, 180, 1720 / 840);
      p.t(NOTE, 100, 1004, { size: 17, color: C.muted });
      foot(p);
      pages.push(await p.jpeg());
    }
    // B. the final render, full page
    if (r.render) {
      const p = new Pg(C.dark);
      p.img(r.render, 0, 0, 1920, 1080, 'cover');
      p.rect(60, 818, 940, 202, 'rgba(14,14,16,.74)', 6);
      eyebrow(p, `Final concept render · ${r.prefix}`, 100, 870, C.gold, 860);
      p.t(r.name, 100, 940, { size: 56, serif: true, color: C.light, maxW: 860 });
      p.t(`${r.renderNote} · ${r.items.length} ${r.items.length === 1 ? 'choice' : 'choices'} · ${NOTE}`, 100, 988, { size: 19, color: C.lightMuted, maxW: 860 });
      p.g.shadowColor = 'rgba(0,0,0,.6)'; p.g.shadowBlur = 8;
      p.t(two(pages.length + 1), 1860, 1048, { size: 15, ls: 2, color: C.light, align: 'right' });
      p.g.shadowBlur = 0;
      pages.push(await p.jpeg());
    }
    // C/D. boards
    for (const group of ['furniture', 'finishes'] as const) {
      const items = r.items.filter((x) => x.group === group);
      if (!items.length) continue;
      const p = new Pg(C.paper);
      p.rect(60, 46, 1800, 76, C.band, 4);
      p.t(`${r.prefix} · ${r.name} — ${group === 'furniture' ? 'Furniture & decor' : 'Finishes & lighting'}`, 92, 98, { size: 34, serif: true, upper: true, ls: 1, maxW: 1740 });
      // the render beside the board (as in a designer's board) when there is room: up to 9 items
      const withRender = !!r.render && items.length <= 9;
      const gx = 60, gy = 150, gw = withRender ? 1180 : 1800, gh = 860, gap = 20;
      const list = items.slice(0, withRender ? 9 : 12);
      // the column count that gives the biggest pictures; cards no taller than their picture needs
      let nc = 1, best = 0;
      for (let k = 1; k <= Math.min(4, list.length); k++) {
        const rows = Math.ceil(list.length / k), side = Math.min((gw - gap * (k - 1)) / k - 32, (gh - gap * (rows - 1)) / rows - 108);
        if (side > best + 1) { best = side; nc = k; }
      }
      const nr = Math.ceil(list.length / nc);
      const cw = Math.min((gw - gap * (nc - 1)) / nc, best * 1.3 + 32), ch = Math.min((gh - gap * (nr - 1)) / nr, best + 108);
      list.forEach((it, i) => {
        const x = gx + (i % nc) * (cw + gap), y = gy + Math.floor(i / nc) * (ch + gap);
        p.rect(x, y, cw, ch, C.card, 6); p.stroke(x, y, cw, ch, C.line, 6);
        p.t(it.code, x + 22, y + 40, { size: 20, w: 600, maxW: 110 });
        const cwid = p.measure(it.code, { size: 20, w: 600 });
        p.t(it.part, x + 34 + cwid, y + 40, { size: 20, maxW: cw - 56 - cwid });
        const im = it.pic ? pics.get(it.pic) : null;
        const ix = x + 16, iy = y + 58, iw = cw - 32, ih = ch - 58 - 50;
        if (!p.img(im, ix, iy, iw, ih, it.picFit, 4, group === 'furniture' ? '#FFFFFF' : undefined)) p.rect(ix, iy, iw, ih, it.hex ?? C.band, 4);
        p.t([it.variant, it.finish, it.colour].filter((s) => s !== '—').join(' · ') || it.type, x + 22, y + ch - 20, { size: 17, color: C.muted, maxW: cw - 44 });
      });
      if (items.length > list.length) p.t(`+ ${items.length - list.length} more in the item list`, gx, 1020, { size: 17, color: C.muted });
      const right = gx + nc * cw + (nc - 1) * gap + 30;
      if (withRender) p.img(r.render, right, 150, 1860 - right, 860, 'cover', 6);
      foot(p);
      pages.push(await p.jpeg());
    }
  }

  // 4. next steps
  {
    const p = new Pg(C.dark);
    eyebrow(p, 'Next steps', 110, 130);
    p.t('From kit to finished room', 110, 220, { size: 64, serif: true, color: C.light, maxW: 960 });
    const steps: [string, string][] = [
      ['Review the kit', 'Go through each room with your family and note the item codes you would like to change.'],
      ['Change anything', 'Open your design link to try other options, or tell us the codes and we change them for you.'],
      ['Confirm the products', 'We match every code to real products, sizes and shades, with a detailed quotation.'],
      ['Bring it home', 'Order, delivery and installation, room by room.'],
    ];
    let y = 330;
    steps.forEach(([t, d], i) => {
      p.rect(110, y - 46, 900, 1, '#2E2E33');
      p.t(two(i + 1), 110, y, { size: 22, w: 600, color: C.gold });
      p.t(t, 180, y, { size: 26, w: 600, color: C.light, maxW: 830 });
      p.wrap(d, 180, y + 40, 830, 32, { size: 21, color: C.lightMuted }, 2);
      y += 150;
    });
    // the design link
    const bx = 1180, by = 160, bw = 630, bh = 760;
    p.rect(bx, by, bw, bh, C.paper, 6);
    eyebrow(p, 'Your design', bx + 50, by + 70, C.gold);
    if (input.link) {
      const qr = qrcode(0, 'M'); qr.addData(input.link); qr.make();
      const m = qr.getModuleCount(), size = 360, cell = size / m, qx = bx + (bw - size) / 2, qy = by + 110;
      p.rect(qx - 20, qy - 20, size + 40, size + 40, '#FFFFFF', 6);
      p.g.fillStyle = C.ink;
      for (let rr = 0; rr < m; rr++) for (let cc = 0; cc < m; cc++) if (qr.isDark(rr, cc)) p.g.fillRect(Math.floor(qx + cc * cell), Math.floor(qy + rr * cell), Math.ceil(cell), Math.ceil(cell));
      p.links.push({ x: qx, y: qy, w: size, h: size, url: input.link });
      p.t('Scan to open and change your design', bx + bw / 2, qy + size + 80, { size: 22, w: 600, align: 'center', maxW: bw - 80 });
      p.t(input.link.replace(/^https?:\/\//, ''), bx + bw / 2, qy + size + 118, { size: 16, color: C.muted, align: 'center', maxW: bw - 80 });
      p.links.push({ x: bx + 40, y: qy + size + 96, w: bw - 80, h: 30, url: input.link });
    } else {
      if (logo) p.img(logo, bx + bw / 2 - 70, by + 150, 140, 200, 'contain');
      p.wrap(`Ask us at ${showroom} to open your design again in the 360Eye studio.`, bx + 50, by + 450, bw - 100, 34, { size: 24, color: C.ink }, 4);
    }
    p.t(`${visitor} · ${fmtDate(date)}`, bx + 50, by + bh - 50, { size: 18, color: C.muted, maxW: bw - 100 });
    p.t(NOTE, 110, 990, { size: 19, color: C.lightMuted, maxW: 960 });
    foot(p, true);
    pages.push(await p.jpeg());
  }

  const blob = makePdf(pages, [960, 540], { title: `${showroom} design kit · ${visitor}`, author: `${showroom} · 360Eye` });
  return { blob, pages: pages.length, fileName: kitFileName(showroom, visitor, date), rooms };
}
