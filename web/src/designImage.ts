// The saved design picture ("Save image"): the picture on show (AI picture, kept Compare picture, ready look or the quick
// preview) at its own shape (never letterboxed: no empty black band), then a dark bar under it listing EVERY selected
// product of that version as "Category: Product name · Code" (no prices; each wraps to 2 rows at most), the 360Eye logo
// small on the left and the showroom owner's logo (admin > Workspaces > Branding) in the lower-right corner. No owner
// logo: only 360Eye. Canvas = picture + bar. Studio.tsx downloadDesign calls makeDesignImage, then saves the JPEG.
import type { RoomAssets } from './loader';
import type { StudioData } from './data';
import type { Choice } from './types';
import type { DrawnArea } from './store';
import { showroomBranding } from './showroom';

export interface DesignLine { name: string; code: string; /** the part / category ("Floor", "Sofa") */ cat?: string }
/** What was drawn, for tests (window.__agneya.lastDesignImage and window.__lastDesignImage) and the caller.
 *  items = the text of each product exactly as drawn (its 1-2 wrapped rows joined with a space). */
export interface DesignImageInfo { width: number; height: number; photoW: number; photoH: number; barH: number; title: string; lines: DesignLine[]; more: number;
  items: string[]; rows: string[][]; logo: 'showroom' | '360eye' | 'none'; eyeLogo: boolean; ownerLogo: boolean; ownerLogoUrl: string | null }

const BAR = '#0E0E10', INK = '#F3EFE8', MUTED = '#A39E96', LINE = '#2E2E33';
// DISABLED: design-image-v1 (MAX_LINES) — const MAX_LINES = 10;   (every product is listed now)
const FONT = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';

/** An image that never taints the canvas: fetched as a blob first (same origin or CORS), else a CORS <img>. */
async function safeImg(src: string): Promise<HTMLImageElement | null> {
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(8000) });
    if (r.ok) { const u = URL.createObjectURL(await r.blob()); const i = await img(u); setTimeout(() => URL.revokeObjectURL(u), 2000); if (i) return i; }
  } catch { /* try a CORS <img> */ }
  return img(src);
}

function img(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => ok(i.naturalWidth ? i : null);
    i.onerror = () => ok(null);
    i.src = src;
  });
}

/* DISABLED: design-image-v1 (designLines) — the old line text "Floor · Italian marble · Statuario" (part folded into
   the name, no "Category:" label). Replaced by designLines below ("Category: Product name · Code").
/** The selected products of a design, as "Floor · Italian marble · Statuario" + code (the design kit's codes: the
 *  catalogue's own product code when it has one, else the room code LR-FL). * /
export async function designLines(data: StudioData, assets: RoomAssets, roomName: string, choices: Record<string, Choice>, drawn: DrawnArea[]): Promise<DesignLine[]> {
  const { roomItems, roomPrefix } = await import('./kit/kit');
  const items = roomItems(data, { id: assets.room.id, name: roomName, room: assets.room, choices, drawn }, roomPrefix(roomName, assets.room.name));
  const ok = (s?: string) => !!s && s !== '—';
  return items.filter((it) => !it.removed).map((it) => {
    const what = [ok(it.variant) ? it.variant : ok(it.type) ? it.type : '', ok(it.colour) ? it.colour : ok(it.finish) ? it.finish : ''].filter(Boolean);
    return { name: [it.part, ...what].filter((s, i, a) => s && a.indexOf(s) === i).join(' · '), code: it.code };
  });
}

*/

/** Shorten text to fit `max` px with an ellipsis. */
function fit(g: CanvasRenderingContext2D, s: string, max: number): string {
  if (g.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(s.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
  return s.slice(0, lo).trimEnd() + '…';
}

/* DISABLED: design-image-v1 (makeDesignImage) — the old bar: title + max 10 one-line items cut with an ellipsis, one logo
   (showroom else 360Eye) in the lower-right. Replaced by makeDesignImage below (every item, 2 lines max, 360Eye small on
   the left + the owner's logo on the right).
/** The picture + bar on one canvas. `photo` is the AI picture or the studio's preview, drawn at its own size. * /
export async function makeDesignImage(photo: CanvasImageSource & { width: number; height: number }, o: { title: string; lines: DesignLine[]; logoSvg: string }): Promise<{ canvas: HTMLCanvasElement; info: DesignImageInfo }> {
  const pw = Math.max(1, Math.round((photo as HTMLImageElement).naturalWidth || photo.width)), ph = Math.max(1, Math.round((photo as HTMLImageElement).naturalHeight || photo.height));
  // type scale from the picture's width, so the bar reads the same on a phone photo and a big AI picture
  const fs = Math.round(Math.min(40, Math.max(15, pw * 0.024))), lh = Math.round(fs * 1.5), pad = Math.round(fs * 1.1);
  const shown = o.lines.slice(0, MAX_LINES), more = Math.max(0, o.lines.length - shown.length);
  // the owner's logo: the showroom's own (showroom link) else 360Eye, in the lower-right corner of the bar
  const brand = await showroomBranding().catch(() => null);
  let logo: HTMLImageElement | null = brand?.logoUrl ? await img(brand.logoUrl) : null;
  const kind: DesignImageInfo['logo'] = logo ? 'showroom' : '360eye';
  if (!logo) {
    const u = URL.createObjectURL(new Blob([o.logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, `fill="${INK}"`)], { type: 'image/svg+xml' }));   // one-colour light logo on dark
    logo = await img(u); URL.revokeObjectURL(u);
  }
  const logoH = Math.round(fs * 2.6), logoW = logo ? Math.min(Math.round(pw * 0.28), Math.round(logoH * (logo.naturalWidth / logo.naturalHeight || 0.69))) : 0;
  const textRows = 1 + shown.length + (more ? 1 : 0);
  const barH = Math.max(pad * 2 + textRows * lh + (shown.length ? Math.round(lh * 0.25) : 0), pad * 2 + logoH);
  const c = document.createElement('canvas');
  c.width = pw; c.height = ph + barH;
  const g = c.getContext('2d')!;
  g.drawImage(photo, 0, 0, pw, ph);
  g.fillStyle = BAR; g.fillRect(0, ph, pw, barH);
  if (logo && logoW) g.drawImage(logo, pw - pad - logoW, ph + barH - pad - logoH, logoW, logoH);
  // text column: left of the logo
  const right = pw - pad - (logoW ? logoW + pad : 0), left = pad;
  g.textBaseline = 'middle';
  let y = ph + pad + lh / 2;
  g.fillStyle = INK; g.font = `600 ${Math.round(fs * 1.05)}px ${FONT}`;
  g.fillText(fit(g, o.title, right - left), left, y);
  if (shown.length) {
    y += lh * 0.5 + Math.round(lh * 0.25) / 2;
    g.fillStyle = LINE; g.fillRect(left, Math.round(y), right - left, Math.max(1, Math.round(fs / 16)));
    y += Math.round(lh * 0.25) / 2 + lh * 0.5;
  }
  for (const l of shown) {
    g.font = `500 ${Math.round(fs * 0.85)}px ${FONT}`; g.fillStyle = MUTED;
    const cw = g.measureText(l.code).width;
    g.textAlign = 'right'; g.fillText(l.code, right, y);
    g.textAlign = 'left'; g.fillStyle = INK; g.font = `400 ${fs}px ${FONT}`;
    g.fillText(fit(g, l.name, right - left - cw - fs), left, y);
    y += lh;
  }
  if (more) { g.fillStyle = MUTED; g.font = `400 ${Math.round(fs * 0.85)}px ${FONT}`; g.fillText(`+ ${more} more in your design kit`, left, y); }
  const info: DesignImageInfo = { width: pw, height: ph + barH, photoW: pw, photoH: ph, barH, title: o.title, lines: shown, more, logo: logo ? kind : 'none' };
  try { ((window as unknown as { __agneya?: Record<string, unknown> }).__agneya ??= {}).lastDesignImage = info; } catch { /* no window * / }
  return { canvas: c, info };
}
*/

/** The selected products of a design: one line per product, {cat: "Floor", name: "Statuario, White", code}. Codes as in the
 *  design kit (the catalogue's own product code when it has one, else the room code LR-FL). Never a price. */
export async function designLines(data: StudioData, assets: RoomAssets, roomName: string, choices: Record<string, Choice>, drawn: DrawnArea[]): Promise<DesignLine[]> {
  const { roomItems, roomPrefix } = await import('./kit/kit');
  const items = roomItems(data, { id: assets.room.id, name: roomName, room: assets.room, choices, drawn }, roomPrefix(roomName, assets.room.name));
  const ok = (s?: string) => !!s && s !== '—';
  return items.filter((it) => !it.removed).map((it) => {
    const prod = ok(it.variant) ? it.variant : ok(it.type) ? it.type : 'Custom';
    const col = ok(it.colour) ? it.colour : ok(it.finish) ? it.finish : '';
    return { cat: it.part || 'Item', name: col && col !== prod ? `${prod}, ${col}` : prod, code: it.code };
  });
}

/** The picture the room screen shows now (as Stage.tsx picks it) and the choices it shows: an AI picture opened from the
 *  list (viewAi), else the version's AI picture (also a kept Compare picture, also a returning visitor's version), else the
 *  kept Compare option's own picture, else a demo room's ready look; null = the studio's quick preview (composite). */
export async function shownPicture(data: StudioData, assets: RoomAssets): Promise<{ url: string | null; choices: Record<string, Choice>; drawn: DrawnArea[] }> {
  const { useStore, isCustom } = await import('./store');
  const s = useStore.getState(), rid = assets.room.id, ai = s.ai[rid] ?? [];
  const list = s.versions[rid] ?? [], v = list[Math.min(s.verCur[rid] ?? 0, list.length - 1)];
  const live = s.choices[rid] ?? {}, drawn = s.drawn[rid] ?? [];
  const byId = (id?: string) => (id ? ai.find((g) => `ai${g.version}` === id)?.resultUrl ?? null : null);
  if (s.viewAi?.roomId === rid) { const u = ai.find((g) => g.version === s.viewAi!.version)?.resultUrl; if (u) return { url: u, choices: live, drawn }; }
  const own = byId(v?.ai) ?? (v?.ai ? v.compared?.options.find((o) => o.kept)?.imageUrl ?? null : null);
  if (own) return { url: own, choices: Object.keys(live).length ? live : v?.choices ?? {}, drawn };
  const from = byId(v?.from);
  if (from) return { url: from, choices: live, drawn };
  if (!isCustom(rid)) {
    try { const { loadLooks, lookImage } = await import('./looks'); const u = lookImage(data, assets.room, live, await loadLooks(rid)); if (u) return { url: u, choices: live, drawn }; } catch { /* no looks */ }
  }
  return { url: null, choices: live, drawn };
}

/** The bar's title: "Riya’s Bedroom" (the room name the visitor picked, as written); a photo never named: "Riya’s design";
 *  no first name: the room name. */
export const designTitle = (first: string, room: string) => {
  const r = room && !/^(your photo|custom(-\d+)?)$/i.test(room.trim()) ? room.trim() : '';
  return first ? `${first}’s ${r || 'design'}` : r || 'Your design';
};

/** Word-wrap "head · tail" into at most 2 rows of `max` px; the code (`tail`) always stays visible at the end. */
function wrap2(g: CanvasRenderingContext2D, head: string, tail: string, max: number): string[] {
  const end = ` · ${tail}`, full = head + end;
  if (g.measureText(full).width <= max) return [full];
  let first = '';
  for (const w of full.split(' ')) { const t = first ? `${first} ${w}` : w; if (g.measureText(t).width > max && first) break; first = t; }
  if (g.measureText(first).width > max) first = fit(g, first, max);
  const rest = full.slice(first.replace(/…$/, '').length).trim();
  if (!rest) return [first];
  if (g.measureText(rest).width <= max) return [first, rest];
  // too long for 2 rows: shorten the name part of row 2, keep " · CODE"
  const restHead = rest.endsWith(end.trim()) ? rest.slice(0, rest.length - end.trim().length).trim() : rest;
  return [first, fit(g, restHead, Math.max(10, max - g.measureText(end).width)) + end];
}

/** The picture + bar on one canvas. `photo` is the picture on show, drawn at its own size (canvas = picture + bar). */
export async function makeDesignImage(photo: CanvasImageSource & { width: number; height: number }, o: { title: string; lines: DesignLine[]; logoSvg: string }): Promise<{ canvas: HTMLCanvasElement; info: DesignImageInfo }> {
  const pw = Math.max(1, Math.round((photo as HTMLImageElement).naturalWidth || photo.width)), ph = Math.max(1, Math.round((photo as HTMLImageElement).naturalHeight || photo.height));
  // type scale from the picture's width, so the bar reads the same on a phone photo and a big AI picture
  const fs = Math.round(Math.min(34, Math.max(14, pw * 0.021))), lh = Math.round(fs * 1.38), pad = Math.round(fs * 1.1), gap = Math.round(fs * 0.5);
  // the logos: 360Eye (light, one colour) small on the left; the showroom owner's own logo on the right, when it has one
  // DISABLED: design-image-v2 (showroom-only logo) — const brand = await showroomBranding().catch(() => null);
  // the showroom's branding (FEATURE_SHOWROOMS on) wins; else the admin's Showroom logo setting (dataset.branding)
  const sr = await showroomBranding().catch(() => null);
  const setting = await import('./store').then((m) => m.useStore.getState().data?.dataset.branding?.logoUrl || null).catch(() => null);
  const brand = { logoUrl: sr?.logoUrl || setting };
  const owner = brand.logoUrl ? await safeImg(brand.logoUrl) : null;
  const u = URL.createObjectURL(new Blob([o.logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, `fill="${INK}"`)], { type: 'image/svg+xml' }));
  const eye = await img(u); URL.revokeObjectURL(u);
  const eyeH = Math.round(fs * 1.9), eyeW = eye ? Math.round(eyeH * (eye.naturalWidth / eye.naturalHeight || 0.69)) : 0;
  const ownH = Math.round(fs * 2.4), ownPad = Math.round(fs * 0.35);
  const ownW = owner ? Math.min(Math.round(pw * 0.3), Math.round(ownH * (owner.naturalWidth / owner.naturalHeight || 1))) : 0;
  const footH = Math.max(eyeH, owner ? ownH + ownPad * 2 : 0);
  // the products: 2 columns on a wide picture with many products, else 1; each wraps to 2 rows at most
  const m = document.createElement('canvas').getContext('2d')!;
  const cols = o.lines.length > 3 && pw >= fs * 40 ? 2 : 1, colGap = Math.round(fs * 1.6);
  const colW = Math.floor((pw - pad * 2 - colGap * (cols - 1)) / cols);
  m.font = `400 ${fs}px ${FONT}`;
  const rows = o.lines.map((l) => wrap2(m, `${l.cat ? `${l.cat}: ` : ''}${l.name}`, l.code, colW));
  const grid: number[] = [];   // height (in text rows) of each row of the grid
  for (let i = 0; i < rows.length; i += cols) grid.push(Math.max(...rows.slice(i, i + cols).map((r) => r.length)));
  const listH = grid.reduce((s, n) => s + n * lh, 0) + Math.max(0, grid.length - 1) * gap;
  const sep = Math.round(fs * 0.9);
  const barH = pad + lh + (rows.length ? sep + listH : 0) + sep + footH + pad;
  const c = document.createElement('canvas');
  c.width = pw; c.height = ph + barH;
  const g = c.getContext('2d')!;
  g.drawImage(photo, 0, 0, pw, ph);
  g.fillStyle = BAR; g.fillRect(0, ph, pw, barH);
  g.textBaseline = 'middle'; g.textAlign = 'left';
  let y = ph + pad;
  g.fillStyle = INK; g.font = `600 ${Math.round(fs * 1.05)}px ${FONT}`;
  g.fillText(fit(g, o.title, pw - pad * 2), pad, y + lh / 2);
  y += lh;
  const rule = (yy: number) => { g.fillStyle = LINE; g.fillRect(pad, Math.round(yy), pw - pad * 2, Math.max(1, Math.round(fs / 16))); };
  if (rows.length) {
    rule(y + sep / 2); y += sep;
    g.font = `400 ${fs}px ${FONT}`; g.fillStyle = INK;
    let r = 0;
    for (const h of grid) {
      for (let k = 0; k < cols && r + k < rows.length; k++) rows[r + k].forEach((t, j) => g.fillText(t, pad + k * (colW + colGap), y + j * lh + lh / 2));
      r += cols; y += h * lh + gap;
    }
    y -= gap;
  }
  rule(y + sep / 2); y += sep;
  // footer: 360Eye small on the left, the owner's logo on a light plate in the lower-right corner
  if (eye && eyeW) {
    g.drawImage(eye, pad, y + (footH - eyeH) / 2, eyeW, eyeH);
    g.fillStyle = MUTED; g.font = `500 ${Math.round(fs * 0.8)}px ${FONT}`;
    g.fillText('360Eye', pad + eyeW + Math.round(fs * 0.5), y + footH / 2);
  }
  if (owner && ownW) {
    const bw = ownW + ownPad * 2, bh = ownH + ownPad * 2, bx = pw - pad - bw, by = y + footH - bh;
    g.fillStyle = '#FFFFFF'; g.beginPath();
    if (typeof g.roundRect === 'function') g.roundRect(bx, by, bw, bh, Math.round(fs * 0.4)); else g.rect(bx, by, bw, bh);
    g.fill();
    g.drawImage(owner, bx + ownPad, by + ownPad, ownW, ownH);
  }
  const info: DesignImageInfo = { width: pw, height: ph + barH, photoW: pw, photoH: ph, barH, title: o.title, lines: o.lines, more: 0, items: rows.map((r) => r.join(' ')), rows,
    logo: owner ? 'showroom' : eye ? '360eye' : 'none', eyeLogo: !!eye, ownerLogo: !!owner, ownerLogoUrl: owner ? brand.logoUrl ?? null : null };
  try {
    ((window as unknown as { __agneya?: Record<string, unknown> }).__agneya ??= {}).lastDesignImage = info;
    (window as unknown as { __lastDesignImage?: DesignImageInfo }).__lastDesignImage = info;
  } catch { /* no window */ }
  return { canvas: c, info };
}
