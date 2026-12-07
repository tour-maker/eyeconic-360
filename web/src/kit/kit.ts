// Design kit: a landscape 16:9 PDF of a visitor's rooms, in the style of a designer's client presentation:
//   cover (visitor, rooms, size, budget, look, date) · about · per room: palette + item-code table + render,
//   the render full page, a furniture & decor board, a finishes & lighting board · next steps (QR of the design link).
// Item codes are room + item: LR-FL (living room floor), MB-BD (master bedroom bed) ... Used by the visitor's Finish
// sheet (kit/share.ts) and by the admin's client panel (admin/KitSection.tsx). Branded 360Eye; colours follow the
// room's ready look (kit/theme.ts: Royal, Warm, Modern, Minimal, else the 360Eye theme). Pages are drawn on a canvas
// with our embedded fonts, then written by kit/pdf.ts (no dependency).
import qrcode from 'qrcode-generator';
import { isEmpty, lookIsOn, looksFor, optionsFor, previewSrc, sameChoice, variantPreview, choiceThumb, type StudioData } from '../data';
import { loadRoom } from '../loader';
import { layerSpecs } from '../layers';
import { loadLooks, lookImage } from '../looks';
import { composite } from '../render/compositor';
import { publicUrl } from '../link';
import type { DrawnArea } from '../store';
import type { Choice, Room } from '../types';
import { makePdf, type PdfPage } from './pdf';
import {
  BRAND, KitPage, LH, SPACE, TRACK, TYPE, alpha, avgHex, drawBrand, drawChip, drawEyebrow, drawFooter, drawRule, drawTag,
  kitLogo, loadImg, loadKitFonts, themeFor, two, type KitTheme,
} from './theme';

export { avgHex } from './theme';
export const NOTE = 'AI concept visuals; exact products confirmed later.';
/** Printed when the render is an AI picture of another (the latest saved) version. */
export const NOTE_MISMATCH = 'Render shows your latest saved version; it may differ from the list.';
/** Printed when the render is the studio's own composite of the choices (no AI picture). */
export const NOTE_PREVIEW = 'Studio preview of your choices';
export const NOTE_CHIP = 'Shown: variant style; colour as chip';
/** No showroom name unless the dataset sets one (it is then a secondary line only). */
export const DEFAULT_SHOWROOM = '';

export interface KitRender { src: string | null | undefined; note?: string; warn?: string }
export interface KitRoomInput {
  id: string; name: string; room?: Room; choices: Record<string, Choice>; drawn?: DrawnArea[];
  /** "12 × 14 ft (3.7 × 4.3 m)" or empty (shown as —) */
  size?: string;
  /** the ready look the room is on (id or name: royal, warm …): sets the colours of its pages */
  look?: string | null;
  /** render candidates, best first (renderCandidates()); a plain URL is an AI render (renderNotes for its label) */
  renders?: (KitRender | string | null | undefined)[];
  renderNotes?: string[];
}
export interface KitInput { data: StudioData; showroom?: string; visitor: string; date?: Date; budget?: string; link?: string; rooms: KitRoomInput[] }
export interface KitItem {
  code: string; group: 'furniture' | 'finishes'; part: string; type: string; variant: string; finish: string; colour: string; hex?: string; pic?: string; picFit: 'cover' | 'contain';
  /** the picture shows the variant in another colour: the chosen colour is shown as a chip */
  chip?: boolean;
}
export interface KitRoom { id: string; name: string; prefix: string; size: string; items: KitItem[]; palette: { name: string; hex: string }[]; render?: HTMLImageElement; renderNote: string; renderWarn?: string; look?: string; theme: KitTheme }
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
    // The picture must show the chosen variant in the chosen colour: the colour's own picture of THIS variant; else the
    // variant's picture with the colour as a chip (furniture: the style matters), or a drawn sample in the colour (finishes).
    let pic: string | undefined, chip = false;
    if (!product && t && v) {
      const own = c.colour ? v.palette.find((k) => k.id === c.colour) : undefined;
      if (own?.preview && !own.previewPlaceholder && !own.previewBad) pic = previewSrc(own.preview);
      else if (!c.colour) { const p = variantPreview(t, v, data.libraryOf, undefined, 512); pic = p.src; }
      else {
        const lib = optionsFor(t, v.id).colours.find((k) => k.id === c.colour) ?? data.colours.get(c.colour);
        const vp = variantPreview(t, v, data.libraryOf, undefined, 512);
        if (group === 'furniture' && !vp.placeholder) { pic = vp.src; chip = true; }
        else if (group === 'finishes' && lib?.preview && !lib.previewPlaceholder && !v.palette.length) pic = previewSrc(lib.preview); // the type's shared colour picture
        else pic = variantPreview(t, v, data.libraryOf, lib ? { ...lib, preview: undefined } : undefined, 512).src; // drawn in the colour
      }
    }
    if (!pic) { const th = choiceThumb(c, data, ownType); pic = product?.thumb || th.src; }
    const hex = colour?.hex || (c.colour ? data.colours.get(c.colour)?.hex : undefined);
    out.push({
      code: n > 1 ? `${base}${n}` : base, group, part,
      type: product ? 'Ready option' : t?.name ?? (c.note || c.refName ? 'Custom' : '—'),
      variant: product?.name ?? v?.name ?? (c.note ? `“${c.note}”` : c.refName ? 'Reference photo' : '—'),
      finish: c.surface ? data.surfaces.get(c.surface)?.name ?? c.surface : '—',
      colour: colour?.name ?? '—', hex, pic, chip: chip && !!colour, picFit: product && group === 'furniture' ? 'contain' : 'cover',
      order: group === 'finishes' ? (['FL', 'WL', 'CL'].indexOf(objectCode(slot, part)) + 4) % 4 : 10,
    });
  }
  return out.sort((a, b) => a.order - b.order || a.code.localeCompare(b.code)).map(({ order: _, ...x }) => x);
}

// ---------- which look, which picture ----------
/** Same design: the same parts changed, each to the same choice (key order and empty choices ignored). */
export function sameChoices(data: StudioData, roomId: string, a: Record<string, Choice> | undefined, b: Record<string, Choice> | undefined): boolean {
  const keys = (x?: Record<string, Choice>) => Object.keys(x ?? {}).filter((k) => !isEmpty(x![k])).sort();
  const ka = keys(a), kb = keys(b);
  if (ka.join('|') !== kb.join('|')) return false;
  return ka.every((k) => {
    const x = a![k], y = b![k];
    if (x.product || y.product || x.note || y.note || x.refName || y.refName) return JSON.stringify(x) === JSON.stringify(y);
    return sameChoice(x, y, data.typeOf(roomId, k)?.id);
  });
}
/** The ready look a room is on (all its parts as the look has them), else the look it started from, else `fallback`. */
export function roomLook(data: StudioData, room: Room | undefined, choices: Record<string, Choice>, startLabel?: string, fallback?: string | null): string | undefined {
  if (!room) return fallback ?? undefined;
  const looks = looksFor(data, room);
  const on = looks.find((l) => lookIsOn(data, room, l, choices));
  if (on) return on.id;
  const start = startLabel ? looks.find((l) => l.name.toLowerCase() === startLabel.toLowerCase() || l.id === startLabel.toLowerCase()) : undefined;
  return start?.id ?? fallback ?? undefined;
}
/** Render candidates, best first: an AI picture made for exactly these choices (newest first) or the pre-made look
 *  picture of exactly these choices; else the latest version's AI picture (with NOTE_MISMATCH); else the studio's
 *  composite of the choices (NOTE_PREVIEW). `versions` oldest first, with their AI picture's URL when they have one. */
export async function renderCandidates(data: StudioData, roomId: string, room: Room | undefined, choices: Record<string, Choice>, drawn: DrawnArea[],
  versions: { choices: Record<string, Choice>; src?: string | null }[], fallbackSrc?: string | null): Promise<KitRender[]> {
  const out: KitRender[] = [];
  const withAi = versions.filter((v) => v.src);
  for (const v of withAi.slice().reverse()) if (sameChoices(data, roomId, v.choices, choices)) out.push({ src: v.src, note: 'AI concept render' });
  if (room && !drawn.length && !roomId.startsWith('custom') && Object.keys(choices).length) {
    const look = lookImage(data, room, choices, await loadLooks(roomId).catch(() => null));
    if (look) out.push({ src: look, note: 'AI concept render' });
  }
  const latest = versions[versions.length - 1];
  if (latest?.src && !sameChoices(data, roomId, latest.choices, choices)) out.push({ src: latest.src, note: 'AI concept render', warn: NOTE_MISMATCH });
  out.push({ src: room ? await quickShot(data, roomId, choices, drawn) : null, note: 'Studio preview', warn: NOTE_PREVIEW });
  if (fallbackSrc) out.push({ src: fallbackSrc, note: 'Studio preview', warn: NOTE_MISMATCH });
  return out;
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
    if (!roomId.startsWith('custom') && !drawn.length) return undefined;   // a demo room has no on-device preview
    const [W, H] = assets.room.size;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    await composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn));
    return c.toDataURL('image/jpeg', 0.9);
  } catch { return undefined; }
}

// ---------- file ----------
const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const safe = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'visitor';
/** 360eye-design-kit-riya-2026-12-07.pdf (the first argument is kept for older callers and ignored). */
export const kitFileName = (_showroom: string, visitor: string, d = new Date()) => `360eye-design-kit-${safe(visitor.split(/\s+/)[0] ?? '')}-${d.toISOString().slice(0, 10)}.pdf`;

const W = 1920, H = 1080, M = SPACE.margin;

/** Make the kit. */
export async function buildKit(input: KitInput): Promise<Kit> {
  await loadKitFonts();
  const { data } = input;
  const showroom = (input.showroom ?? DEFAULT_SHOWROOM).trim();
  const visitor = input.visitor.trim() || 'Our client';
  const first = visitor.split(/\s+/)[0];
  const date = input.date ?? new Date();
  const budget = input.budget?.trim() || '—';
  const link = input.link ? publicUrl(input.link) : undefined;
  const prefixes = new Map<string, number>();
  const rooms: KitRoom[] = [];
  for (const r of input.rooms) {
    let prefix = roomPrefix(data.kindOf(r.id)?.name, r.name, r.room?.name);
    const k = (prefixes.get(prefix) ?? 0) + 1; prefixes.set(prefix, k);
    if (k > 1) prefix = `${prefix}${k}`;
    const items = roomItems(data, r, prefix);
    let render: HTMLImageElement | undefined, renderNote = 'AI concept render', renderWarn: string | undefined;
    for (const [i, c] of (r.renders ?? []).entries()) {
      const cand: KitRender = typeof c === 'string' || !c ? { src: c, note: r.renderNotes?.[i] } : c;
      const im = await loadImg(cand.src);
      if (im) { render = im; renderNote = cand.note ?? renderNote; renderWarn = cand.warn; break; }
    }
    const lookName = r.look ? (data.dataset.looks ?? []).find((l) => l.id === r.look || l.name.toLowerCase() === String(r.look).toLowerCase())?.name ?? r.look : undefined;
    rooms.push({ id: r.id, name: r.name, prefix, size: r.size?.trim() || '—', items, palette: [], render, renderNote, renderWarn, look: lookName, theme: themeFor(lookName) });
  }
  // item pictures (and a sampled colour where the catalogue has no hex)
  const pics = new Map<string, HTMLImageElement | null>();
  await Promise.all(rooms.flatMap((r) => r.items).map(async (it) => { if (it.pic && !pics.has(it.pic)) pics.set(it.pic, await loadImg(it.pic)); }));
  for (const r of rooms) {
    for (const it of r.items) if (!it.hex && it.pic && pics.get(it.pic) && !it.chip) it.hex = avgHex(pics.get(it.pic)!);
    const seen = new Set<string>();
    for (const it of r.items) {
      if (!it.hex || seen.has(it.hex.toLowerCase())) continue;
      seen.add(it.hex.toLowerCase());
      r.palette.push({ name: it.colour !== '—' ? it.colour : it.variant !== '—' ? it.variant : it.part, hex: it.hex.toUpperCase() });
    }
    r.palette = r.palette.slice(0, 6);
  }
  const T0 = rooms[0]?.theme ?? themeFor(null);
  await Promise.all([...new Set(rooms.map((r) => r.theme.logo).concat(T0.logo, 'full'))].map((c) => kitLogo(c)));

  const pages: PdfPage[] = [];
  const footLabel = `${BRAND} · Design kit · ${visitor}`;
  const foot = (p: KitPage, o: { onPanel?: boolean; left?: number; right?: number } = {}) => drawFooter(p, footLabel, pages.length + 1, o);

  // 1. cover (the first room's look)
  {
    const T = T0, p = new KitPage(T.panel, T);
    const LW = 880, inner = LW - 2 * M;
    await drawBrand(p, M, 86, { onPanel: true, h: 60, second: showroom || undefined });
    const looks = [...new Set(rooms.map((r) => r.look).filter(Boolean))];
    drawEyebrow(p, `Interior design kit${looks.length === 1 ? ` · ${looks[0]} look` : ''}`, M, 360, T.panelAccent, inner);
    const nameLines = p.lines(visitor, inner, { size: 96, serif: true });
    const vs = nameLines.length > 1 ? p.fitSize(visitor, { size: 96, serif: true }, inner, 60) : 96;
    const ny = 360 + 34 + vs;
    p.wrap(visitor, M, ny, inner, LH(vs), { size: vs, serif: true, color: T.panelInk }, 2);
    const nh = Math.min(p.lines(visitor, inner, { size: vs, serif: true }).length, 2);
    const ry = ny + (nh - 1) * LH(vs) + 44;
    drawRule(p, M, ry, T.panelAccent);
    const sizes = rooms.filter((r) => r.size !== '—');
    const rows: [string, string][] = [
      [rooms.length === 1 ? 'Room' : 'Rooms', rooms.map((r) => r.name).join(' · ') || '—'],
      ['Size', sizes.length ? sizes.map((r) => (rooms.length > 1 ? `${r.name} ${r.size}` : r.size)).join(' · ') : '—'],
      ['Budget', budget],
      ['Look', looks.join(' · ') || 'Your own choices'],
      ['Date', fmtDate(date)],
    ];
    let y = ry + 96;
    for (const [k, v] of rows) {
      p.t(k, M, y, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: T.panelMuted, w: 600 });
      p.t(v, M + 170, y, { size: TYPE.body + 2, color: T.panelInk, maxW: inner - 170 });
      p.rect(M, y + 24, inner, 1, T.panelLine);
      y += 62;
    }
    p.t(NOTE, M, SPACE.footer, { size: TYPE.caption, color: T.panelMuted, maxW: inner });
    // renders, side by side
    const shown = rooms.filter((r) => r.render).slice(0, 3);
    const x0 = LW, RW = W - x0, gap = 8;
    if (!shown.length) {
      p.rect(x0, 0, RW, H, T.panel2);
      const lg = await kitLogo(T.logo);
      if (lg) p.img(lg, x0 + RW / 2 - 70, 440, 140, 200, 'contain');
    }
    shown.forEach((r, i) => {
      const w = (RW - gap * (shown.length - 1)) / shown.length, x = x0 + i * (w + gap);
      p.img(r.render, x, 0, w, H, 'cover');
      const label = `${two(i + 1)} · ${r.name}`, lw = Math.min(w - 48, p.measure(label, { size: TYPE.caption, ls: TRACK.caption, upper: true }) + 48);
      p.rect(x + 24, H - 84, lw, 48, alpha(T.panel, 0.82), 24);
      p.t(label, x + 48, H - 53, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: T.panelInk, maxW: lw - 48 });
    });
    pages.push(await p.jpeg());
  }

  // 2. about
  {
    const T = T0, p = new KitPage(T.paper, T);
    const LW = 780;
    drawEyebrow(p, 'About this kit', M, 150);
    let y = p.wrap(`Your ${rooms.length === 1 ? 'room' : 'rooms'}, designed on ${BRAND}.`, M, 150 + 40 + TYPE.title, LW, LH(TYPE.title), { size: TYPE.title, serif: true }, 3);
    drawRule(p, M, y - 30);
    y = p.wrap(`${first}, this kit collects the ${rooms.length === 1 ? 'room' : `${rooms.length} rooms`} you designed: for each room its colour palette, an item code for every choice, the concept render, and boards of the furniture and the finishes you picked. Share it with your family, bring it along to your next meeting, and quote the item codes for any change.`, M, y + 40, LW, LH(TYPE.lead), { size: TYPE.lead, color: T.muted }, 7);
    y += SPACE.l;
    drawEyebrow(p, 'In this kit', M, y);
    y += 50;
    for (const [i, r] of rooms.slice(0, 5).entries()) {
      p.t(two(i + 1), M, y, { size: TYPE.body, w: 600, color: T.accent });
      p.t(r.name, M + 56, y, { size: TYPE.body, w: 500, maxW: 420 });
      p.t(`${r.prefix} · ${r.items.length} ${r.items.length === 1 ? 'item' : 'items'}${r.look ? ` · ${r.look}` : ''}`, M + LW, y, { size: TYPE.small, color: T.muted, align: 'right' });
      p.rect(M, y + 18, LW, 1, T.line);
      y += 52;
      if (y > 960) break;
    }
    const card = (x: number, yy: number, w: number, h: number, title: string, body: string) => {
      p.rect(x, yy, w, h, T.card, SPACE.radius); p.stroke(x, yy, w, h, T.line, SPACE.radius);
      p.rect(x + 36, yy + 40, 36, 3, T.accent);
      p.t(title, x + 36, yy + 96, { size: TYPE.h3, serif: true, maxW: w - 72 });
      p.wrap(body, x + 36, yy + 142, w - 72, LH(TYPE.body - 1), { size: TYPE.body - 1, color: T.muted }, Math.floor((h - 160) / LH(TYPE.body - 1)));
    };
    const ex = rooms[0]?.prefix ?? 'LR', cx = 1000, cw = (W - M - cx - 20) / 2;
    card(cx, 150, cw, 320, 'Three views per room', 'A palette and item list with the concept render, then a furniture & decor board and a finishes & lighting board.');
    card(cx + cw + 20, 150, cw, 320, 'Item codes', `Every choice has a code: room + item, like ${ex}-FL for the floor or ${ex}-WL for the walls. Quote the codes for any change.`);
    card(cx, 490, cw, 320, 'Same room, your choices', 'Each render keeps your room as it is and changes only what you chose in the studio.');
    card(cx + cw + 20, 490, cw, 320, `Made on ${BRAND}`, 'Open your design link (QR on the last page) any time to try more options.');
    p.rect(cx, 830, W - M - cx, 170, T.band, SPACE.radius);
    p.t('Please note', cx + 36, 874, { size: TYPE.body, w: 600 });
    p.wrap(`${NOTE} Renders and boards are concept visuals that show the look and feel; exact products, sizes and shades come with the detailed quotation.`, cx + 36, 912, W - M - cx - 72, LH(TYPE.small), { size: TYPE.small, color: T.muted }, 3);
    foot(p);
    pages.push(await p.jpeg());
  }

  // 3. per room (its own look's colours)
  const TABLE_ROWS_MORE = 18;
  const cols = [{ k: 'code', t: 'Code', w: 104 }, { k: 'part', t: 'Item', w: 140 }, { k: 'type', t: 'Type', w: 150 }, { k: 'variant', t: 'Variant', w: 170 }, { k: 'finish', t: 'Finish', w: 112 }, { k: 'colour', t: 'Colour', w: 164 }] as const;
  const table = (p: KitPage, items: KitItem[], x: number, y: number, scale: number, rowH = 38) => {
    const T = p.theme, tw = cols.reduce((n, c) => n + c.w, 0) * scale;
    let cx = x;
    for (const c of cols) { p.t(c.t, cx, y, { size: TYPE.caption - 1, ls: TRACK.caption, upper: true, color: T.accent, w: 600 }); cx += c.w * scale; }
    p.rect(x, y + 16, tw, 2, T.accent);
    let ry = y + 54;
    for (const it of items) {
      cx = x;
      for (const c of cols) {
        const w = c.w * scale - 12;
        if (c.k === 'colour') {
          if (it.hex) { p.rect(cx, ry - 15, 16, 16, it.hex, 8); p.stroke(cx, ry - 15, 16, 16, 'rgba(0,0,0,.15)', 8, 1.5); }
          p.t(it.colour !== '—' ? it.colour : it.hex?.toUpperCase() ?? '—', cx + (it.hex ? 26 : 0), ry, { size: TYPE.small, maxW: w - (it.hex ? 26 : 0) });
        } else p.t(it[c.k], cx, ry, { size: TYPE.small, w: c.k === 'code' ? 600 : 400, color: c.k === 'code' || c.k === 'part' ? T.ink : T.muted, maxW: w });
        cx += c.w * scale;
      }
      p.rect(x, ry + 14, tw, 1, T.line);
      ry += rowH;
    }
    return ry;
  };
  for (const [ri, r] of rooms.entries()) {
    const T = r.theme;
    // A. palette, item codes, render
    {
      const p = new KitPage(T.paper, T);
      const LW = 840, RX = 1000;
      drawEyebrow(p, [`Room ${two(ri + 1)}`, r.look ? `${r.look} look` : '', r.size !== '—' ? r.size : ''].filter(Boolean).join(' · '), M, 120, T.accent, LW);
      p.t(r.prefix, M - 4, 252, { size: TYPE.display, serif: true, color: T.accent });
      const pw = p.measure(r.prefix, { size: TYPE.display, serif: true });
      p.t(r.name, M + pw + 28, 248, { size: TYPE.h2, serif: true, maxW: LW - pw - 28 });
      p.t([`Budget ${budget}`, `${r.items.length} ${r.items.length === 1 ? 'item' : 'items'}`, r.renderNote].join('  ·  '), M, 304, { size: TYPE.small, color: T.muted, maxW: LW });
      drawEyebrow(p, 'Palette', M, 380);
      const n = Math.max(r.palette.length, 1), gap = 14, sw = Math.min(128, (LW - gap * (n - 1)) / n);
      if (!r.palette.length) p.t('Original colours of the room', M, 430, { size: TYPE.body, color: T.muted });
      r.palette.forEach((c, i) => {
        const x = M + i * (sw + gap);
        p.rect(x, 400, sw, 68, c.hex, 4); p.stroke(x, 400, sw, 68, 'rgba(0,0,0,.10)', 4);
        p.t(c.name, x, 498, { size: TYPE.caption + 1, w: 500, maxW: sw });
        p.t(c.hex, x, 522, { size: TYPE.caption - 2, ls: 1.5, color: T.muted, maxW: sw });
      });
      drawEyebrow(p, 'Item codes', M, 590);
      // up to 9 rows here (closer together when there are many), the rest on the next page
      const firstN = r.items.length <= 9 ? r.items.length : 8, rowH = Math.max(32, Math.min(40, 330 / Math.max(firstN, 1)));
      if (r.items.length) table(p, r.items.slice(0, firstN), M, 636, 1, rowH);
      else p.t('No changes chosen: the room as it is.', M, 690, { size: TYPE.body, color: T.muted });
      if (r.items.length > firstN) p.t(`+ ${r.items.length - firstN} more items on the next page`, M, 972, { size: TYPE.caption + 1, color: T.muted });
      foot(p, { right: RX - 60 });
      if (!p.img(r.render, RX, 0, W - RX, H, 'cover')) {
        p.rect(RX, 0, W - RX, H, T.band);
        r.palette.forEach((c, i) => p.rect(RX, (H / r.palette.length) * i, W - RX, H / r.palette.length + 1, c.hex));
      }
      if (r.render && r.renderWarn) drawTag(p, r.renderWarn, RX + 30, H - 30, W - RX - 60);
      pages.push(await p.jpeg());
    }
    // A2. the rest of a long item list
    for (let start = r.items.length <= 9 ? 9 : 8; start < r.items.length; start += TABLE_ROWS_MORE) {
      const p = new KitPage(T.paper, T);
      drawEyebrow(p, `${r.prefix} · ${r.name} · item codes (continued)`, M, 120);
      table(p, r.items.slice(start, start + TABLE_ROWS_MORE), M, 190, (W - 2 * M) / 840);
      foot(p);
      pages.push(await p.jpeg());
    }
    // B. the render, full page
    if (r.render) {
      const p = new KitPage(T.panel, T);
      p.img(r.render, 0, 0, W, H, 'cover');
      const bx = 60, bw = 960, bh = r.renderWarn ? 236 : 200, by = H - 60 - bh;
      p.rect(bx, by, bw, bh, alpha(T.panel, 0.84), SPACE.radius);
      p.rect(bx, by, 6, bh, T.panelAccent);
      drawEyebrow(p, `${r.renderNote} · ${r.prefix}${r.look ? ` · ${r.look} look` : ''}`, bx + 44, by + 54, T.panelAccent, bw - 88);
      p.t(r.name, bx + 44, by + 120, { size: TYPE.h1, serif: true, color: T.panelInk, maxW: bw - 88 });
      p.t(`${r.items.length} ${r.items.length === 1 ? 'choice' : 'choices'} · ${NOTE}`, bx + 44, by + 166, { size: TYPE.small, color: T.panelMuted, maxW: bw - 88 });
      if (r.renderWarn) p.t(r.renderWarn, bx + 44, by + 202, { size: TYPE.small, w: 500, color: T.panelAccent, maxW: bw - 88 });
      p.g.shadowColor = 'rgba(0,0,0,.6)'; p.g.shadowBlur = 8;
      p.t(two(pages.length + 1), W - 60, SPACE.footer, { size: TYPE.caption, ls: TRACK.caption, w: 600, color: '#FFFFFF', align: 'right' });
      p.g.shadowBlur = 0; p.g.shadowColor = 'transparent';
      pages.push(await p.jpeg());
    }
    // C/D. boards
    for (const group of ['furniture', 'finishes'] as const) {
      const items = r.items.filter((x) => x.group === group);
      if (!items.length) continue;
      const p = new KitPage(T.paper, T);
      drawEyebrow(p, `${r.prefix} · ${r.name}${r.look ? ` · ${r.look} look` : ''}`, M, 110);
      p.t(group === 'furniture' ? 'Furniture & decor' : 'Finishes & lighting', M, 110 + 22 + TYPE.h2, { size: TYPE.h2, serif: true, maxW: W - 2 * M });
      // the render beside the board (as in a designer's board) when there is room: up to 6 items
      const withRender = !!r.render && items.length <= 6;
      const gx = M, gy = 210, gw = withRender ? 1140 : W - 2 * M, gh = 760, gap = 24;
      const list = items.slice(0, withRender ? 6 : 12);
      const chips = list.some((it) => it.chip), foot2 = chips ? 82 : 56;
      // the column count that gives the biggest pictures; cards no taller than their picture needs
      let nc = 1, best = 0;
      for (let k = 1; k <= Math.min(4, list.length); k++) {
        const rows = Math.ceil(list.length / k), side = Math.min((gw - gap * (k - 1)) / k - 32, (gh - gap * (rows - 1)) / rows - 64 - foot2);
        if (side > best + 1) { best = side; nc = k; }
      }
      const nr = Math.ceil(list.length / nc);
      const cw = Math.min((gw - gap * (nc - 1)) / nc, best * 1.35 + 32), ch = Math.min((gh - gap * (nr - 1)) / nr, best + 64 + foot2);
      list.forEach((it, i) => {
        const x = gx + (i % nc) * (cw + gap), y = gy + Math.floor(i / nc) * (ch + gap);
        p.rect(x, y, cw, ch, T.card, SPACE.radius); p.stroke(x, y, cw, ch, T.line, SPACE.radius);
        p.t(it.code, x + 22, y + 42, { size: TYPE.small + 1, w: 600, color: T.accent, maxW: 120 });
        const cwid = p.measure(it.code, { size: TYPE.small + 1, w: 600 });
        p.t(it.part, x + 36 + cwid, y + 42, { size: TYPE.small + 1, maxW: cw - 58 - cwid });
        const im = it.pic ? pics.get(it.pic) : null;
        const ix = x + 16, iy = y + 62, iw = cw - 32, ih = ch - 62 - foot2;
        if (!p.img(im, ix, iy, iw, ih, it.picFit, 4, group === 'furniture' ? '#FFFFFF' : undefined)) p.rect(ix, iy, iw, ih, it.hex ?? T.band, 4);
        if (it.chip && it.colour !== '—') drawChip(p, ix + 12, iy + ih - 64, { name: it.colour, hex: it.hex }, { size: TYPE.small, maxW: iw - 24 });
        p.t([it.variant, it.finish, it.colour].filter((s) => s !== '—').join(' · ') || it.type, x + 22, y + ch - (chips ? 50 : 22), { size: TYPE.caption + 1, color: T.ink, maxW: cw - 44 });
        if (it.chip) p.t(NOTE_CHIP, x + 22, y + ch - 22, { size: TYPE.caption - 1, color: T.muted, maxW: cw - 44 });
      });
      if (items.length > list.length) p.t(`+ ${items.length - list.length} more in the item list`, gx, 1000, { size: TYPE.caption + 1, color: T.muted });
      const right = gx + nc * cw + (nc - 1) * gap + 40;
      if (withRender) {
        p.img(r.render, right, gy, W - M - right, gh, 'cover', SPACE.radius);
        if (r.renderWarn) drawTag(p, r.renderWarn, right + 20, gy + gh - 20, W - M - right - 40);
      }
      foot(p);
      pages.push(await p.jpeg());
    }
  }

  // 4. next steps
  {
    const T = T0, p = new KitPage(T.panel, T);
    drawEyebrow(p, 'Next steps', M, 150, T.panelAccent);
    p.t('From kit to finished room', M, 150 + 40 + TYPE.title, { size: TYPE.title, serif: true, color: T.panelInk, maxW: 960 });
    const steps: [string, string][] = [
      ['Review the kit', 'Go through each room with your family and note the item codes you would like to change.'],
      ['Change anything', 'Open your design link to try other options, or tell us the codes and we change them for you.'],
      ['Confirm the products', 'Every code is matched to real products, sizes and shades, with a detailed quotation.'],
      ['Bring it home', 'Order, delivery and installation, room by room.'],
    ];
    let y = 400;
    steps.forEach(([t, d], i) => {
      p.rect(M, y - 50, 920, 1, T.panelLine);
      p.t(two(i + 1), M, y, { size: TYPE.h3, serif: true, color: T.panelAccent });
      p.t(t, M + 72, y, { size: TYPE.h3, w: 600, color: T.panelInk, maxW: 850 });
      p.wrap(d, M + 72, y + 42, 850, LH(TYPE.body), { size: TYPE.body, color: T.panelMuted }, 2);
      y += 145;
    });
    // the design link
    const bx = 1180, by = 150, bw = W - M - bx, bh = 800;
    p.rect(bx, by, bw, bh, T.paper, SPACE.radius);
    drawEyebrow(p, 'Your design', bx + 50, by + 70, T.accent);
    if (link) {
      const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
      const m = qr.getModuleCount(), size = 380, cell = size / m, qx = bx + (bw - size) / 2, qy = by + 120;
      p.rect(qx - 20, qy - 20, size + 40, size + 40, '#FFFFFF', SPACE.radius);
      p.g.fillStyle = '#111111';
      for (let rr = 0; rr < m; rr++) for (let cc = 0; cc < m; cc++) if (qr.isDark(rr, cc)) p.g.fillRect(Math.floor(qx + cc * cell), Math.floor(qy + rr * cell), Math.ceil(cell), Math.ceil(cell));
      p.links.push({ x: qx, y: qy, w: size, h: size, url: link });
      p.t('Scan to open and change your design', bx + bw / 2, qy + size + 84, { size: TYPE.body + 1, w: 600, align: 'center', maxW: bw - 80 });
      p.t(link.replace(/^https?:\/\//, ''), bx + bw / 2, qy + size + 122, { size: TYPE.caption, color: T.muted, align: 'center', maxW: bw - 80 });
      p.links.push({ x: bx + 40, y: qy + size + 98, w: bw - 80, h: 32, url: link });
    } else {
      const lg = await kitLogo('full');
      if (lg) p.img(lg, bx + bw / 2 - 70, by + 150, 140, 200, 'contain');
      p.wrap(`Ask us to open your design again in the ${BRAND} studio.`, bx + 50, by + 450, bw - 100, LH(TYPE.h3), { size: TYPE.h3, serif: true }, 3);
    }
    p.rect(bx + 50, by + bh - 96, bw - 100, 1, T.line);
    p.t(`${visitor} · ${fmtDate(date)}`, bx + 50, by + bh - 50, { size: TYPE.small, color: T.muted, maxW: bw - 100 });
    foot(p, { onPanel: true });
    pages.push(await p.jpeg());
  }

  const blob = makePdf(pages, [960, 540], { title: `${BRAND} design kit · ${visitor}`, author: showroom ? `${BRAND} · ${showroom}` : BRAND });
  return { blob, pages: pages.length, fileName: kitFileName(showroom, visitor, date), rooms };
}
