// Design kit: a landscape 16:9 PDF of a visitor's rooms, in the style of a designer's client presentation:
//   cover (details at the left, the visitor's original photo at the right) · per room: before -> after with every change
//   and its item code, then one page per saved version (V2, V3 ...: what that version changed, with catalogue picture,
//   swatch, hex and code, beside that version's picture and a small "before") · final render + palette + QR + next steps.
// A version's page lists what was saved with it when it was made: the products sent with its AI picture (Version.sent,
// else the generation's saved request), else what it changed (Version.changed); older saved versions without either fall
// back to the difference between its choices and those of the version it was built on (Version.base, else the one before).
// Every line is read from the catalogue by id (type, variant, finish, colour, hex); its picture is the chosen variant in
// the chosen colour, else the variant's own photo with the colour as a chip ("photo shows a similar colour"), never
// another variant's picture. Item codes are room + item: LR-FL (living room
// floor), MB-BD (master bedroom bed) ... Used by the visitor's Finish sheet (kit/share.ts) and by the admin's client
// panel (admin/KitSection.tsx). Branded 360Eye; colours follow the room's ready look (kit/theme.ts: Royal, Warm,
// Modern, Minimal, else the 360Eye theme). Pages are drawn on a canvas with our embedded fonts, then written by
// kit/pdf.ts (no dependency).
import qrcode from 'qrcode-generator';
import { isEmpty, lookIsOn, looksFor, previewSrc, sameChoice, variantPreview, choiceThumb, type StudioData } from '../data';
import { DATA, loadRoom } from '../loader';
import { layerSpecs } from '../layers';
import { loadLooks, lookImage } from '../looks';
import { composite } from '../render/compositor';
import { publicUrl } from '../link';
import { roomSizeLine } from '../roomSize';
import type { DrawnArea } from '../store';
import type { Choice, Room } from '../types';
import { makePdf, type PdfPage } from './pdf';
import {
  BRAND, KitPage, LH, SPACE, TRACK, TYPE, alpha, avgHex, drawBrand, drawEyebrow, drawFooter, drawRule, drawTag,
  kitLogo, loadImg, loadKitFonts, themeFor, two, type KitTheme,
} from './theme';

export { avgHex } from './theme';
export const NOTE = 'AI concept visuals; exact products confirmed later.';
/** Printed when the render is an AI picture of another (the latest saved) version. */
export const NOTE_MISMATCH = 'Render shows your latest saved version; it may differ from the list.';
/** Printed when the render is the studio's own composite of the choices (no AI picture). */
export const NOTE_PREVIEW = 'Studio preview of your choices';
export const NOTE_CHIP = 'Photo shows a similar colour';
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
  /** the visitor's original photo (else the room's own photo, from room.photo) */
  photo?: string | null;
  /** saved versions, oldest first (V1 = index 0), with the AI picture made for each when there is one */
  versions?: KitVersionInput[];
}
/** One product sent with an AI picture (aiClient's AiPick / AiAreaPick), or the whole-room theme (AiRestylePick). */
export interface KitSent { request?: string; image?: string; objectKey?: string; area?: { label?: string }; type?: string; variant?: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string; restyle?: { theme?: string; budget?: string | null } }
/** A line of a generation's saved request, as the server gives it ("Sofa" · "Sofa · L-shape · Linen · Beige" · hex). */
export interface KitRequestLine { label: string; line: string; hex?: string | null }
export interface KitVersionInput {
  label?: string; choices: Record<string, Choice>; src?: string | null; /** index of the version it was built on */ base?: number;
  /** what the version changed, saved when it was made (null = back to the original) */
  changed?: Record<string, Choice | null>;
  /** the products sent with its AI picture, saved when it was sent */
  sent?: KitSent[];
  /** the saved AI request of its picture (the generation's selections), for versions saved before `sent` existed */
  request?: KitRequestLine[];
  /** the options compared side by side when this version was kept (store.ts Version.compared; read defensively) */
  compared?: KitCompared;
}
/** Options compared in one category (up to 3); `kept` marks the one this version is. */
export interface KitCompared { setId?: string | null; category?: string; options: { label: string; price?: number | string | null; imageUrl?: string | null; kept?: boolean }[] }
/** The other options of a compare set, ready to draw ("Also compared" strip on the version's page). */
export interface KitAlso { category?: string; options: { label: string; price?: string; im?: HTMLImageElement }[] }
/** A saved version that changed something: its changes (against the version it was built on) and its picture. */
export interface KitVersion { n: number; label: string; baseN: number; items: KitItem[]; render?: HTMLImageElement; renderNote: string; before?: HTMLImageElement;
  /** the whole-room theme of its AI picture ("Bohemian · High budget") */ theme?: string;
  /** where the list comes from: the products sent with its AI picture, what it changed when saved, or the difference */ source: 'sent' | 'request' | 'changed' | 'diff';
  /** the other options compared when this version was kept */ also?: KitAlso }
export interface KitInput { data: StudioData; showroom?: string; visitor: string; date?: Date; budget?: string; link?: string; rooms: KitRoomInput[] }
/** Shown when no budget was given anywhere (the cover never shows "—"). */
export const NO_BUDGET = 'To be discussed';
export interface KitItem {
  code: string; group: 'furniture' | 'finishes'; part: string; type: string; variant: string; finish: string; colour: string; hex?: string; pic?: string; picFit: 'cover' | 'contain';
  /** the picture shows the variant in another colour: the chosen colour is shown as a chip */
  chip?: boolean;
  /** the part (object or drawn area) this choice is for */
  oid?: string;
  /** in a version's changes: the part went back to the original */
  removed?: boolean;
  /** the product's price from the catalogue (variant fields.price), as "₹12,500" */
  price?: string;
  /** the code is the catalogue's own product code (variant fields.code), not the made-up room code */
  realCode?: boolean;
}
/** A variant's own product code and price (showroom catalogue: fields.code, fields.price), when present. */
function productFacts(v?: { fields?: Record<string, unknown> }, t?: { fields?: { id: string; show: boolean }[] }): { code?: string; price?: string } {
  const f: Record<string, unknown> = { ...(v?.fields ?? {}) };
  // a price the admin marked "not shown to visitors" stays out of the kit
  if (t?.fields?.some((x) => x.id === 'price' && !x.show)) delete f.price;
  const code = typeof f.code === 'string' && f.code.trim() ? f.code.trim() : undefined;
  const n = typeof f.price === 'number' ? f.price : typeof f.price === 'string' && f.price.trim() !== '' ? Number(f.price) : NaN;
  return { code, price: Number.isFinite(n) && n > 0 ? `₹${n.toLocaleString('en-IN')}` : undefined };
}
export interface KitRoom { id: string; name: string; prefix: string; size: string; items: KitItem[]; palette: { name: string; hex: string }[]; render?: HTMLImageElement; renderNote: string; renderWarn?: string; look?: string; theme: KitTheme; photo?: HTMLImageElement; versions: KitVersion[] }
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
    // The picture must show the chosen variant in the chosen colour: the colour's own picture of THIS variant; else a
    // library colour's own picture (a colour no variant of the type owns: paint shades); else the variant's own photo with
    // the colour as a chip ("photo shows a similar colour"). Never a picture of another variant (Blackout's emerald for a
    // Double curtain) and never a drawn sample: without a real photo the line shows the colour only.
    let pic: string | undefined, chip = false;
    if (!product && t && v) {
      const real = (k?: { preview?: string; previewPlaceholder?: boolean; previewBad?: boolean }) => !!k?.preview && !k.previewPlaceholder && !k.previewBad;
      const own = c.colour ? v.palette.find((k) => k.id === c.colour) : undefined;
      const lib = c.colour && !t.variants.some((x) => x.palette.some((k) => k.id === c.colour)) ? data.colours.get(c.colour) : undefined;
      const vp = variantPreview(t, v, data.libraryOf, undefined, 512);
      if (real(own)) pic = previewSrc(own!.preview);
      else if (real(lib) && !v.palette.length) pic = previewSrc(lib!.preview);
      else if (!vp.placeholder) { pic = vp.src; chip = !!c.colour; }
    }
    if (!pic && (product || !t || !v)) { const th = choiceThumb(c, data, ownType); pic = product?.thumb || (th.chip ? undefined : th.src); }
    const hex = colour?.hex || (c.colour ? data.colours.get(c.colour)?.hex : undefined);
    const facts = !product && !c.uploads?.variant ? productFacts(v, t) : {};
    out.push({
      code: facts.code ?? (n > 1 ? `${base}${n}` : base), group, part, oid,
      // DISABLED: customer-prices (the design kit PDF shows no product price)
      // ...(facts.code ? { realCode: true } : {}), ...(facts.price ? { price: facts.price } : {}),
      ...(facts.code ? { realCode: true } : {}),
      type: c.uploads?.type ? 'Own design' : product ? 'Ready option' : t?.name ?? (c.note || c.refName ? 'Custom' : '—'),
      variant: c.uploads?.variant ? 'Own design' : product?.name ?? v?.name ?? (c.note ? `“${c.note}”` : c.refName ? 'Reference photo' : '—'),
      finish: c.uploads?.finish ? 'Own design' : c.surface ? data.surfaces.get(c.surface)?.name ?? c.surface : '—',
      colour: c.uploads?.colour ? 'Own design' : colour?.name ?? '—', hex, pic, chip: chip && !!hex, picFit: product && group === 'furniture' ? 'contain' : 'cover',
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
    if (x.product || y.product || x.note || y.note || x.refName || y.refName || x.uploads || y.uploads) return JSON.stringify(x) === JSON.stringify(y);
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
  const date = input.date ?? new Date();
  const budget = input.budget?.trim() || NO_BUDGET;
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
    // the original photo: the one given, else the room's own (a demo room)
    const photoSrc = r.photo ?? (r.room?.photo && !r.id.startsWith('custom') ? `${DATA}/rooms/${r.id}/${r.room.photo}` : undefined);
    const photo = (await loadImg(photoSrc)) ?? undefined;
    const versions = await roomVersions(data, r, prefix, items, photo);
    // the look: the ready look the room is on, else the theme of its AI picture ("Bohemian · High budget" -> Bohemian)
    const themeLook = versions.map((v) => v.theme).filter(Boolean).pop()?.split(' · ')[0];
    const look = lookName ? cap(lookName) : themeLook;
    rooms.push({ id: r.id, name: r.name, prefix, size: r.size?.trim() || roomSizeLine(r.id, r.name || r.room?.name || ''), items, palette: [], render, renderNote, renderWarn, look, theme: themeFor(look), photo, versions });
  }
  // item pictures (and a sampled colour where the catalogue has no hex)
  const allItems = rooms.flatMap((r) => [...r.items, ...r.versions.flatMap((v) => v.items)]);
  const pics = new Map<string, HTMLImageElement | null>();
  await Promise.all(allItems.map(async (it) => { if (it.pic && !pics.has(it.pic)) pics.set(it.pic, await loadImg(it.pic)); }));
  for (const it of allItems) if (!it.hex && it.pic && pics.get(it.pic) && !it.chip) it.hex = avgHex(pics.get(it.pic)!);
  for (const r of rooms) {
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
  /** a small rounded label on a picture */
  const pill = (p: KitPage, s: string, x: number, y: number, maxW = 600) => {
    const T = p.theme, lw = Math.min(maxW, p.measure(s, { size: TYPE.caption, ls: TRACK.caption, upper: true }) + 48);
    p.rect(x, y, lw, 44, alpha(T.panel, 0.84), 22);
    p.t(s, x + 24, y + 28, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: T.panelInk, maxW: lw - 48 });
  };
  /** a colour swatch circle + "Navy · #1F2A44"; returns the width */
  const swatch = (p: KitPage, it: KitItem, x: number, y: number, maxW: number, color = p.theme.muted) => {
    if (it.removed) return p.t('As in the original photo', x, y, { size: TYPE.small, color, maxW });
    const label = [it.colour !== '—' ? it.colour : '', it.hex?.toUpperCase() ?? ''].filter(Boolean).join(' · ') || '—';
    if (it.hex) {
      p.g.fillStyle = it.hex; p.g.beginPath(); p.g.arc(x + 10, y - 6, 10, 0, Math.PI * 2); p.g.fill();
      p.g.strokeStyle = 'rgba(0,0,0,.18)'; p.g.lineWidth = 1.5; p.g.stroke();
    }
    return p.t(label, x + (it.hex ? 30 : 0), y, { size: TYPE.small, color, maxW: maxW - (it.hex ? 30 : 0) });
  };

  // 1. cover: details at the left, the original photo at the right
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
    const shown = rooms.filter((r) => r.photo ?? r.render).slice(0, 3);
    const x0 = LW, RW = W - x0, gap = 8;
    if (!shown.length) {
      p.rect(x0, 0, RW, H, T.panel2);
      const lg = await kitLogo(T.logo);
      if (lg) p.img(lg, x0 + RW / 2 - 70, 440, 140, 200, 'contain');
    }
    shown.forEach((r, i) => {
      const w = (RW - gap * (shown.length - 1)) / shown.length, x = x0 + i * (w + gap);
      p.img(r.photo ?? r.render, x, 0, w, H, 'cover');
      pill(p, r.photo ? (shown.length > 1 ? `Today · ${r.name}` : 'Your room today') : `${two(i + 1)} · ${r.name}`, x + 24, H - 84, w - 48);
    });
    pages.push(await p.jpeg());
  }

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
          p.t(it.colour !== '—' ? `${it.colour}${it.hex ? ` · ${it.hex.toUpperCase()}` : ''}` : it.hex?.toUpperCase() ?? '—', cx + (it.hex ? 26 : 0), ry, { size: TYPE.small, maxW: w - (it.hex ? 26 : 0) });
        } else p.t(it[c.k], cx, ry, { size: TYPE.small, w: c.k === 'code' ? 600 : 400, color: c.k === 'code' || c.k === 'part' ? T.ink : T.muted, maxW: w });
        // the catalogue price, small, under the variant (only when the product has one)
        if (c.k === 'variant' && it.price) p.t(it.price, cx, ry + 14, { size: TYPE.caption - 1, w: 600, color: T.ink, maxW: w });
        cx += c.w * scale;
      }
      p.rect(x, ry + 14, tw, 1, T.line);
      ry += rowH;
    }
    return ry;
  };

  for (const [ri, r] of rooms.entries()) {
    const T = r.theme;
    // 2. before -> after, with every change and its code
    const FIRST_ROWS = 8;
    {
      const p = new KitPage(T.paper, T);
      const LW = 760, RX = 920;
      drawEyebrow(p, [`Room ${two(ri + 1)}`, r.look ? `${r.look} look` : '', r.size !== '—' ? r.size : ''].filter(Boolean).join(' · '), M, 120, T.accent, LW);
      p.t(r.prefix, M - 4, 252, { size: TYPE.display, serif: true, color: T.accent });
      const pw = p.measure(r.prefix, { size: TYPE.display, serif: true });
      p.t(r.name, M + pw + 28, 248, { size: TYPE.h2, serif: true, maxW: LW - pw - 28 });
      p.t([`Budget ${budget}`, `${r.items.length} ${r.items.length === 1 ? 'change' : 'changes'}`, r.versions.length ? `${r.versions.length} ${r.versions.length === 1 ? 'version' : 'versions'}` : ''].filter(Boolean).join('  ·  '), M, 304, { size: TYPE.small, color: T.muted, maxW: LW });
      drawEyebrow(p, 'Before › after · all changes', M, 390);
      p.rect(M, 410, LW, 2, T.accent);
      const n = r.items.length <= FIRST_ROWS ? r.items.length : FIRST_ROWS - 1, rowH = 72;
      let y = 456;
      if (!r.items.length) p.t('No changes chosen: the room as it is.', M, 470, { size: TYPE.body, color: T.muted });
      for (const it of r.items.slice(0, n)) {
        p.t(it.code, M, y, { size: TYPE.body, w: 600, color: T.accent, maxW: 120 });
        p.t(it.part, M + 130, y, { size: TYPE.body, w: 500, maxW: 290 });
        swatch(p, it, M + 440, y, LW - 440);
        p.t(chain(it), M + 130, y + 28, { size: TYPE.small, color: T.muted, maxW: LW - 130 - (it.price ? 120 : 0) });
        if (it.price) p.t(it.price, M + LW - 110, y + 28, { size: TYPE.small, w: 600, color: T.ink, maxW: 110 });
        p.rect(M, y + 44, LW, 1, T.line);
        y += rowH;
      }
      if (r.items.length > n) p.t(`+ ${r.items.length - n} more on the next page`, M, 990, { size: TYPE.caption + 1, color: T.muted });
      foot(p, { right: RX - 60 });
      const hh = (H - 6) / 2;
      if (!p.img(r.photo, RX, 0, W - RX, hh, 'cover')) p.rect(RX, 0, W - RX, hh, T.band);
      pill(p, 'Before · original photo', RX + 24, 24);
      if (!p.img(r.render, RX, hh + 6, W - RX, hh, 'cover')) {
        p.rect(RX, hh + 6, W - RX, hh, T.band);
        r.palette.forEach((c, i) => p.rect(RX + ((W - RX) / r.palette.length) * i, hh + 6, (W - RX) / r.palette.length + 1, hh, c.hex));
      }
      pill(p, `After · ${r.renderNote}`, RX + 24, hh + 30);
      // the arrow between them
      const ax = RX + (W - RX) / 2, ay = hh + 3;
      p.g.fillStyle = T.accent; p.g.beginPath(); p.g.arc(ax, ay, 34, 0, Math.PI * 2); p.g.fill();
      p.g.strokeStyle = '#FFFFFF'; p.g.lineWidth = 4; p.g.lineCap = 'round'; p.g.beginPath();
      p.g.moveTo(ax, ay - 14); p.g.lineTo(ax, ay + 14); p.g.moveTo(ax - 11, ay + 3); p.g.lineTo(ax, ay + 14); p.g.lineTo(ax + 11, ay + 3); p.g.stroke(); p.g.lineCap = 'butt';
      if (r.render && r.renderWarn) drawTag(p, r.renderWarn, RX + 24, H - 24, W - RX - 48);
      pages.push(await p.jpeg());
    }
    // the rest of a long list
    for (let start = r.items.length <= FIRST_ROWS ? FIRST_ROWS : FIRST_ROWS - 1; start < r.items.length; start += TABLE_ROWS_MORE) {
      const p = new KitPage(T.paper, T);
      drawEyebrow(p, `${r.prefix} · ${r.name} · all changes (continued)`, M, 120);
      table(p, r.items.slice(start, start + TABLE_ROWS_MORE), M, 190, (W - 2 * M) / 840);
      foot(p);
      pages.push(await p.jpeg());
    }
    // 3. one page per version: its changes at the left, its picture (and a small "before") at the right
    for (const v of r.versions) {
      const p = new KitPage(T.paper, T);
      const LW = 760, RX = 960;
      drawEyebrow(p, `${r.prefix} · ${r.name}${r.look ? ` · ${r.look} look` : ''}`, M, 120, T.accent, LW);
      p.t(`V${v.n}`, M - 4, 236, { size: TYPE.display - 28, serif: true, color: T.accent });
      const vw = p.measure(`V${v.n}`, { size: TYPE.display - 28, serif: true });
      p.t(v.label, M + vw + 24, 232, { size: TYPE.h2, serif: true, maxW: LW - vw - 24 });
      const sentList = v.source === 'sent' || v.source === 'request';
      p.t([v.baseN ? `Built on V${v.baseN}` : 'Built on your original photo', v.theme ? `Theme ${v.theme}` : '',
        sentList ? `${v.items.length} ${v.items.length === 1 ? 'product' : 'products'} in this picture` : `${v.items.length} ${v.items.length === 1 ? 'change' : 'changes'}`, v.renderNote].filter(Boolean).join('  ·  '), M, 284, { size: TYPE.small, color: T.muted, maxW: LW });
      p.rect(M, 314, LW, 2, T.accent);
      const nc = v.items.length > 5 ? 2 : 1, perCol = 5, list = v.items.slice(0, nc * perCol), gap = 14, top = 338;
      const rowsN = Math.ceil(list.length / nc), ch = Math.min(150, (990 - top - gap * (rowsN - 1)) / Math.max(rowsN, 1)), cw = (LW - gap * (nc - 1)) / nc;
      list.forEach((it, i) => {
        const x = M + (i % nc) * (cw + gap), y = top + Math.floor(i / nc) * (ch + gap);
        p.rect(x, y, cw, ch, T.card, SPACE.radius); p.stroke(x, y, cw, ch, T.line, SPACE.radius);
        const s = ch - 20, im = it.pic ? pics.get(it.pic) : null;
        if (!p.img(im, x + 10, y + 10, s, s, it.picFit, 4, it.group === 'furniture' ? '#FFFFFF' : undefined)) p.rect(x + 10, y + 10, s, s, it.hex ?? T.band, 4);
        else if (it.chip && it.hex) {   // the photo shows the variant in another colour: the chosen colour as a chip on it
          const cr = Math.max(14, s * 0.17), cx = x + 10 + s - cr - 6, cy = y + 10 + s - cr - 6;
          p.g.fillStyle = '#FFFFFF'; p.g.beginPath(); p.g.arc(cx, cy, cr + 4, 0, Math.PI * 2); p.g.fill();
          p.g.fillStyle = it.hex; p.g.beginPath(); p.g.arc(cx, cy, cr, 0, Math.PI * 2); p.g.fill();
          p.g.strokeStyle = 'rgba(0,0,0,.2)'; p.g.lineWidth = 1.5; p.g.stroke();
        }
        const tx = x + s + 30, tw = cw - s - 46;
        const cwid = p.t(it.code, tx, y + 34, { size: TYPE.small + 1, w: 600, color: T.accent, maxW: 120 });
        const pw = it.price ? p.t(it.price, tx + tw - 110, y + 34, { size: TYPE.small + 1, w: 600, color: T.ink, maxW: 110 }) + 12 : 0;
        p.t(it.part, tx + cwid + 14, y + 34, { size: TYPE.small + 1, w: 500, maxW: tw - cwid - 14 - pw });
        // type › variant › finish › colour wraps onto as many lines as it needs (never cut off with "…"):
        // the smallest card drops the category line, and the text steps down a size when it would not fit
        const roomy = ch >= 120, swY = y + ch - 16, startY = roomy ? y + 90 : y + 62;
        if (roomy) p.t(it.group === 'finishes' ? 'Finishes & lighting' : 'Furniture & decor', tx, y + 60, { size: TYPE.caption - 1, ls: TRACK.caption, upper: true, color: T.muted, maxW: tw });
        const sizes = [TYPE.small, TYPE.caption, TYPE.caption - 2];
        const size = sizes.find((sz) => startY + (p.lines(chain(it), tw, { size: sz }).length - 1) * LH(sz) <= swY - 26) ?? sizes[sizes.length - 1];
        p.wrap(chain(it), tx, startY, tw, LH(size), { size, color: T.ink });
        swatch(p, it, tx, swY, tw);
      });
      if (v.items.length > list.length) p.t(`+ ${v.items.length - list.length} more: see the full list on the before › after page`, M, 1000, { size: TYPE.caption + 1, color: T.muted, maxW: LW });
      else if (list.some((it) => it.chip)) p.t(`● Colour chip on a picture: ${NOTE_CHIP.toLowerCase()}; the chip is the chosen colour.`, M, 1000, { size: TYPE.caption + 1, color: T.muted, maxW: LW });
      foot(p, { right: RX - 60 });
      if (!p.img(v.render, RX, 0, W - RX, H, 'cover')) {
        p.rect(RX, 0, W - RX, H, T.band);
        p.t('No picture was saved for this version', RX + (W - RX) / 2, H / 2, { size: TYPE.body, color: T.muted, align: 'center' });
      }
      pill(p, `V${v.n} · ${v.renderNote}`, RX + 30, 30);
      if (v.before) {
        const tw = 380, th = Math.round(tw * (v.before.naturalHeight / v.before.naturalWidth || 9 / 16)), tx = RX + 30, ty = H - 30 - th;
        p.g.shadowColor = 'rgba(0,0,0,.35)'; p.g.shadowBlur = 18;
        p.rect(tx - 6, ty - 6, tw + 12, th + 12, '#FFFFFF', SPACE.radius);
        p.g.shadowBlur = 0; p.g.shadowColor = 'transparent';
        p.img(v.before, tx, ty, tw, th, 'cover', 4);
        pill(p, v.baseN ? `Before · V${v.baseN}` : 'Before · original', tx + 10, ty + 10, tw - 20);
      }
      // "Also compared": the other options of the compare set, small, at the bottom right of the picture
      if (v.also?.options.length) {
        const os = v.also.options.slice(0, 3), n = os.length, cw = n >= 3 ? 140 : 200, ch = Math.round(cw * 0.65), g = 12, pad = 16;
        const pw = pad * 2 + n * cw + (n - 1) * g, ph = 52 + ch + 62, px = W - 30 - pw, py = H - 30 - ph;
        p.rect(px, py, pw, ph, alpha(T.panel, 0.88), SPACE.radius);
        p.t(`Also compared${v.also.category ? ` · ${v.also.category}` : ''}`, px + pad, py + 34, { size: TYPE.caption, ls: TRACK.caption, upper: true, color: T.panelInk, maxW: pw - pad * 2 });
        os.forEach((o, k) => {
          const x = px + pad + k * (cw + g), y = py + 52;
          if (!p.img(o.im, x, y, cw, ch, 'cover', 4)) p.rect(x, y, cw, ch, alpha(T.panelInk, 0.15), 4);
          p.t(o.label, x, y + ch + 26, { size: TYPE.caption, w: 600, color: T.panelInk, maxW: cw });
          if (o.price) p.t(o.price, x, y + ch + 52, { size: TYPE.caption, color: T.panelInk, maxW: cw });
        });
      }
      pages.push(await p.jpeg());
    }
  }

  // 4. final render + palette + QR + next steps
  {
    const T = T0, p = new KitPage(T.panel, T);
    const RW = 1100, shown = rooms.filter((r) => r.render).slice(0, 3);
    if (!shown.length) p.rect(0, 0, RW, H, T.panel2);
    shown.forEach((r, i) => {
      const h = (H - 6 * (shown.length - 1)) / shown.length, y = i * (h + 6);
      p.img(r.render, 0, y, RW, h, 'cover');
      pill(p, `Final · ${r.prefix} · ${r.name}`, 30, y + 30, RW - 60);
      if (r.renderWarn) drawTag(p, r.renderWarn, 30, y + h - 30, RW - 60);
    });
    const x0 = RW + 80, iw = W - x0 - 80;
    drawEyebrow(p, 'Your final design', x0, 110, T.panelAccent, iw);
    p.t(rooms.length === 1 ? rooms[0].name : 'Your rooms', x0, 110 + 26 + TYPE.h1, { size: TYPE.h1, serif: true, color: T.panelInk, maxW: iw });
    p.t(NOTE, x0, 236, { size: TYPE.caption, color: T.panelMuted, maxW: iw });
    // palette
    const palette: { name: string; hex: string }[] = [];
    for (const c of rooms.flatMap((r) => r.palette)) if (!palette.some((x) => x.hex === c.hex)) palette.push(c);
    const pal = palette.slice(0, 6);
    drawEyebrow(p, 'Palette', x0, 300, T.panelAccent);
    const sg = 12, sw = pal.length ? Math.min(120, (iw - sg * (pal.length - 1)) / pal.length) : 0;
    if (!pal.length) p.t('Original colours of the room', x0, 350, { size: TYPE.body, color: T.panelMuted });
    pal.forEach((c, i) => {
      const x = x0 + i * (sw + sg);
      p.rect(x, 322, sw, 60, c.hex, 4); p.stroke(x, 322, sw, 60, 'rgba(255,255,255,.18)', 4);
      p.t(c.name, x, 408, { size: TYPE.caption, w: 500, color: T.panelInk, maxW: sw });
      p.t(c.hex, x, 430, { size: TYPE.caption - 2, ls: 1.5, color: T.panelMuted, maxW: sw });
    });
    // next steps
    drawEyebrow(p, 'Next steps', x0, 500, T.panelAccent);
    const steps: [string, string][] = [
      ['Review the kit', 'Go through it with your family; note the codes to change.'],
      ['Change anything', 'Open your design link, or tell us the codes.'],
      ['Confirm the products', 'Every code matched to real products, with a quotation.'],
      ['Bring it home', 'Order, delivery and installation.'],
    ];
    steps.forEach(([t, d], i) => {
      const y = 548 + i * 64;
      p.t(two(i + 1), x0, y, { size: TYPE.body, serif: true, color: T.panelAccent });
      p.t(t, x0 + 46, y, { size: TYPE.body, w: 600, color: T.panelInk, maxW: iw - 46 });
      p.t(d, x0 + 46, y + 26, { size: TYPE.small - 1, color: T.panelMuted, maxW: iw - 46 });
    });
    // the design link
    const qy = 820, size = 170;
    if (link) {
      const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
      const m = qr.getModuleCount(), cell = size / m;
      p.rect(x0 - 12, qy - 12, size + 24, size + 24, '#FFFFFF', SPACE.radius);
      p.g.fillStyle = '#111111';
      for (let rr = 0; rr < m; rr++) for (let cc = 0; cc < m; cc++) if (qr.isDark(rr, cc)) p.g.fillRect(Math.floor(x0 + cc * cell), Math.floor(qy + rr * cell), Math.ceil(cell), Math.ceil(cell));
      p.links.push({ x: x0, y: qy, w: size, h: size, url: link });
      const lx = x0 + size + 40, lw = iw - size - 40;
      p.t('Scan to open and change your design', lx, qy + 50, { size: TYPE.body, w: 600, color: T.panelInk, maxW: lw });
      p.t(link.replace(/^https?:\/\//, ''), lx, qy + 84, { size: TYPE.caption, color: T.panelMuted, maxW: lw });
      p.links.push({ x: lx, y: qy + 62, w: lw, h: 30, url: link });
      p.t(`${visitor} · ${fmtDate(date)}`, lx, qy + 150, { size: TYPE.caption, color: T.panelMuted, maxW: lw });
    } else {
      const lg = await kitLogo(T.logo);
      if (lg) p.img(lg, x0, qy, 110, 160, 'contain');
      p.wrap(`Ask us to open your design again in the ${BRAND} studio.`, x0 + 150, qy + 50, iw - 150, LH(TYPE.body), { size: TYPE.body, color: T.panelInk }, 3);
      p.t(`${visitor} · ${fmtDate(date)}`, x0 + 150, qy + 150, { size: TYPE.caption, color: T.panelMuted, maxW: iw - 150 });
    }
    foot(p, { onPanel: true, left: x0, right: W - 80 });
    pages.push(await p.jpeg());
  }

  const blob = makePdf(pages, [960, 540], { title: `${BRAND} design kit · ${visitor}`, author: showroom ? `${BRAND} · ${showroom}` : BRAND });
  return { blob, pages: pages.length, fileName: kitFileName(showroom, visitor, date), rooms };
}

/** "Marble › Indian › Polished › Udaipur green" */
const chain = (it: KitItem) => (it.removed ? 'Back to the original' : [it.type, it.variant, it.finish, it.colour].filter((s) => s && s !== '—').join(' › ') || '—');

/** The saved versions that changed something, each with the list saved with it: the products sent with its AI picture
 *  (Version.sent; else the generation's saved request), else what it changed when it was made (Version.changed); a
 *  version saved before those existed falls back to the difference between its choices and those of the version it was
 *  built on (Version.base, else the one before it; none = the photo). Every line is read from the catalogue by id.
 *  Codes are the final list's codes where the part is still chosen. Its picture: its AI picture, else the studio's
 *  preview of its choices; its "before": the picture of the version it was built on, else the original photo. */
export async function roomVersions(data: StudioData, r: KitRoomInput, prefix: string, finalItems: KitItem[], photo?: HTMLImageElement): Promise<KitVersion[]> {
  const vs = r.versions ?? [];
  const has = (c?: Record<string, Choice>) => Object.values(c ?? {}).some((x) => !isEmpty(x));
  const cache = new Map<number, Promise<{ im?: HTMLImageElement; ai: boolean }>>();
  const picOf = (i: number) => {
    if (i < 0) return Promise.resolve({ im: photo, ai: false });
    let p = cache.get(i);
    if (!p) {
      p = (async () => {
        const v = vs[i];
        const ai = await loadImg(v.src);
        if (ai) return { im: ai, ai: true };
        if (!has(v.choices)) return { im: photo, ai: false };
        const q = r.room ? await loadImg(await quickShot(data, r.id, v.choices, r.drawn ?? [])) : null;
        return { im: q ?? undefined, ai: false };
      })();
      cache.set(i, p);
    }
    return p;
  };
  const out: KitVersion[] = [];
  for (const [i, v] of vs.entries()) {
    const bi = v.base != null && v.base >= 0 && v.base < i ? v.base : i - 1;
    const was = bi >= 0 ? vs[bi].choices ?? {} : {};
    const listed = versionList(data, r, prefix, finalItems, v, was);
    if (!listed.items.length && !listed.theme) continue;
    const [pic, before] = await Promise.all([picOf(i), picOf(bi)]);
    out.push({ n: i + 1, label: v.label?.trim() || `Version ${i + 1}`, baseN: bi + 1, items: listed.items, theme: listed.theme, source: listed.source,
      render: pic.im, renderNote: pic.ai ? 'AI concept render' : 'Studio preview', before: before.im, ...(await alsoCompared(v.compared)) });
  }
  return out;
}

/** The options compared besides the kept one (with their pictures loaded), or nothing. Read defensively: any shape. */
export async function alsoCompared(c: unknown): Promise<{ also?: KitAlso }> {
  const cc = c as KitCompared | null | undefined;
  if (!cc || typeof cc !== 'object' || !Array.isArray(cc.options) || cc.options.length < 2) return {};
  const others = cc.options.filter((o) => o && typeof o === 'object' && o.kept !== true).slice(0, 3);
  if (!others.length) return {};
  const price = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? `₹${x.toLocaleString('en-IN')}` : typeof x === 'string' && x.trim() ? x.trim().slice(0, 20) : undefined);
  // DISABLED: customer-prices (the kit's "also compared" options show no price)
  // const options = await Promise.all(others.map(async (o) => ({ label: String(o.label ?? 'Option').slice(0, 60), price: price(o.price),
  void price;
  const options = await Promise.all(others.map(async (o) => ({ label: String(o.label ?? 'Option').slice(0, 60),
    im: (typeof o.imageUrl === 'string' && o.imageUrl ? await loadImg(o.imageUrl).catch(() => null) : null) ?? undefined })));
  return { also: { category: typeof cc.category === 'string' && cc.category ? cc.category : undefined, options } };
}

const cap = (x: string) => x.replace(/[-_]+/g, ' ').trim().replace(/^./, (ch) => ch.toUpperCase());
const norm = (x: string | undefined) => (x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The list of one saved version (see roomVersions): sent products > saved request > saved changes > difference. */
export function versionList(data: StudioData, r: KitRoomInput, prefix: string, finalItems: KitItem[], v: KitVersionInput, was: Record<string, Choice>): { items: KitItem[]; theme?: string; source: KitVersion['source'] } {
  const now = v.choices ?? {};
  const ownType = (oid: string) => (r.room?.objects.some((o) => o.id === oid) ? data.typeOf(r.id, oid)?.id : undefined);
  const typeOfChoice = (oid: string, c: Choice) => c.type ?? ownType(oid);
  const withCode = (it: KitItem) => ({ ...it, code: it.realCode ? it.code : finalItems.find((x) => x.oid === it.oid)?.code ?? it.code });
  /** the catalogue line of one choice (a part of the room, else a part named after the product) */
  const itemOf = (oid: string | undefined, c: Choice, label: string, k: number): KitItem | undefined => {
    if (oid) return roomItems(data, { ...r, choices: { [oid]: c } }, prefix)[0];
    const id = `sent-${k}`, t = data.types.get(c.type ?? '');
    const drawn = [...(r.drawn ?? []), { id, label, cat: t ? data.categoryOfType.get(t.id) : undefined } as unknown as DrawnArea];
    const it = roomItems(data, { ...r, drawn, choices: { [id]: c } }, prefix)[0];
    return it && { ...it, oid: undefined };
  };
  const out: KitItem[] = [];
  let theme: string | undefined;
  // 1. the products sent with its AI picture (saved when they were sent): by id
  if (v.sent?.length) {
    v.sent.forEach((p, k) => {
      if (p.restyle) { theme = [p.restyle.theme ? cap(p.restyle.theme) : '', p.restyle.budget ? `${cap(p.restyle.budget)} budget` : ''].filter(Boolean).join(' · ') || undefined; return; }
      if (p.request || p.image) {   // custom build on a drawn area
        const own = r.drawn?.find((d) => d.label === p.area?.label && now[d.id])?.id;
        const it = own ? itemOf(own, now[own], p.area?.label || 'Item', k) : undefined;
        if (it) out.push(withCode(it));
        return;
      }
      if (!p.type || !p.variant) return;
      const same = (oid: string, c?: Choice) => !!c && !isEmpty(c) && typeOfChoice(oid, c) === p.type && c.variant === p.variant && (!p.colour || c.colour === p.colour);
      const oid = p.objectKey && same(p.objectKey, now[p.objectKey]) ? p.objectKey : Object.keys(now).find((o) => same(o, now[o]));
      const surface = oid ? now[oid].surface : surfaceByName(data, p.type, p.variant, p.surfaceName);
      const c: Choice = oid ? now[oid] : { type: p.type, variant: p.variant, ...(p.colour ? { colour: p.colour } : {}), ...(surface ? { surface } : {}) };
      const it = itemOf(oid, c, p.area?.label || data.types.get(p.type)?.name || 'Item', k);
      if (it) out.push(withCode(it));
    });
    return { items: out, theme, source: 'sent' };
  }
  // 2. the saved AI request of its picture (versions saved before `sent`): each line matched to the catalogue
  const lines = (v.request ?? []).filter((x) => x.label || x.line);
  if (lines.length) {
    lines.forEach((x, k) => {
      if (/^whole room$/i.test(x.label.trim())) { theme = x.line.replace(/^Whole room · /i, ''); return; }
      const segs = x.line.split(' · ').map((y) => y.trim());
      const lineOf = (oid: string) => { const it = roomItems(data, { ...r, choices: { [oid]: now[oid] } }, prefix)[0]; return it ? [it.type, it.variant, it.finish, it.colour].filter((y) => y && y !== '—').join(' · ') : ''; };
      const oid = Object.keys(now).find((o) => !isEmpty(now[o]) && norm(lineOf(o)) === norm(x.line))
        ?? Object.keys(now).find((o) => { const c = now[o], t = data.types.get(typeOfChoice(o, c) ?? ''); return !!t && norm(t.name) === norm(segs[0]) && norm(t.variants.find((y) => y.id === c.variant)?.name) === norm(segs[1]); });
      const c = oid ? now[oid] : choiceByNames(data, segs, x.hex);
      const it = c ? itemOf(oid, c, x.label || segs[0], k) : undefined;
      if (it) out.push(withCode(it));
      else out.push({ code: `${prefix}-${objectCode(undefined, x.label || segs[0] || 'Item')}`, group: 'furniture', part: x.label || segs[0] || 'Item', type: segs[0] ?? '—', variant: segs[1] ?? '—', finish: segs.length > 3 ? segs[2] : '—', colour: segs.length > 2 ? segs[segs.length - 1] : '—', hex: x.hex ?? undefined, picFit: 'cover' });
    });
    return { items: out, theme, source: 'request' };
  }
  // 3. what it changed, saved when it was made; 4. else the difference with the version it was built on
  const changes: Record<string, Choice | null | undefined> = v.changed ?? Object.fromEntries([...new Set([...Object.keys(now), ...Object.keys(was)])].filter((k) => {
    const a = now[k], b = was[k], ea = !a || isEmpty(a), eb = !b || isEmpty(b);
    if (ea && eb) return false;
    return ea !== eb || !sameChoices(data, r.id, { [k]: a }, { [k]: b });
  }).map((k) => [k, now[k]]));
  for (const [k, c] of Object.entries(changes)) {
    if (c && !isEmpty(c)) { const it = itemOf(k, c, k, 0); if (it) out.push(withCode(it)); continue; }
    const b = was[k] && !isEmpty(was[k]) ? itemOf(k, was[k], k, 0) : undefined;
    if (b) out.push({ ...withCode(b), type: '—', variant: 'Back to the original', finish: '—', colour: '—', hex: undefined, pic: undefined, chip: false, removed: true });
  }
  return { items: out, source: v.changed ? 'changed' : 'diff' };
}

/** A finish / material option of a variant by its name ("Linen" -> linen). */
function surfaceByName(data: StudioData, type: string, variant: string, name?: string): string | undefined {
  if (!name) return undefined;
  const v = data.types.get(type)?.variants.find((x) => x.id === variant);
  const opts = [...Object.values(v?.options ?? {}).flat(), ...data.surfaces.values()] as { id: string; name: string }[];
  return opts.find((o) => norm(o.name) === norm(name))?.id;
}
/** A saved request line ("Curtains · Double · Linen · Emerald") back to catalogue ids, by names (hex breaks a tie). */
function choiceByNames(data: StudioData, segs: string[], hex?: string | null): Choice | undefined {
  const t = [...data.types.values()].find((x) => norm(x.name) === norm(segs[0]));
  const v = t?.variants.find((x) => norm(x.name) === norm(segs[1]));
  if (!t || !v) return undefined;
  const colName = segs.length > 2 ? segs[segs.length - 1] : undefined;
  const sameHex = (k: { hex?: string }) => Number((k.hex ?? '').toLowerCase() === (hex ?? '').toLowerCase());
  const pool = [...v.palette, ...t.variants.flatMap((x) => x.palette), ...(v.archivedColours ?? []), ...data.colours.values()];
  const col = colName ? pool.filter((k) => norm(k.name) === norm(colName)).sort((a, b) => sameHex(b) - sameHex(a))[0] : undefined;
  const surface = segs.length > 3 ? surfaceByName(data, t.id, v.id, segs[2]) : undefined;
  return { type: t.id, variant: v.id, ...(col ? { colour: col.id } : {}), ...(surface ? { surface } : {}) };
}
