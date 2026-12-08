// The saved design picture ("Save image"): the photo at its own shape (never letterboxed: no empty black band above or
// below it), then a compact dark bar under it listing the chosen products (name + code, one per line) and the showroom
// owner's logo in the bar's lower-right corner (the showroom's own logo when the studio is opened from a showroom link,
// else the 360Eye logo). Studio.tsx downloadDesign calls makeDesignImage, then saves the JPEG.
import type { RoomAssets } from './loader';
import type { StudioData } from './data';
import type { Choice } from './types';
import type { DrawnArea } from './store';
import { showroomBranding } from './showroom';

export interface DesignLine { name: string; code: string }
/** What was drawn, for tests (window.__agneya.lastDesignImage) and the caller. */
export interface DesignImageInfo { width: number; height: number; photoW: number; photoH: number; barH: number; title: string; lines: DesignLine[]; more: number; logo: 'showroom' | '360eye' | 'none' }

const BAR = '#0E0E10', INK = '#F3EFE8', MUTED = '#A39E96', LINE = '#2E2E33', MAX_LINES = 10;
const FONT = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';

function img(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => ok(i.naturalWidth ? i : null);
    i.onerror = () => ok(null);
    i.src = src;
  });
}

/** The selected products of a design, as "Floor · Italian marble · Statuario" + code (the design kit's codes: the
 *  catalogue's own product code when it has one, else the room code LR-FL). */
export async function designLines(data: StudioData, assets: RoomAssets, roomName: string, choices: Record<string, Choice>, drawn: DrawnArea[]): Promise<DesignLine[]> {
  const { roomItems, roomPrefix } = await import('./kit/kit');
  const items = roomItems(data, { id: assets.room.id, name: roomName, room: assets.room, choices, drawn }, roomPrefix(roomName, assets.room.name));
  const ok = (s?: string) => !!s && s !== '—';
  return items.filter((it) => !it.removed).map((it) => {
    const what = [ok(it.variant) ? it.variant : ok(it.type) ? it.type : '', ok(it.colour) ? it.colour : ok(it.finish) ? it.finish : ''].filter(Boolean);
    return { name: [it.part, ...what].filter((s, i, a) => s && a.indexOf(s) === i).join(' · '), code: it.code };
  });
}

/** Shorten text to fit `max` px with an ellipsis. */
function fit(g: CanvasRenderingContext2D, s: string, max: number): string {
  if (g.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(s.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
  return s.slice(0, lo).trimEnd() + '…';
}

/** The picture + bar on one canvas. `photo` is the AI picture or the studio's preview, drawn at its own size. */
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
  try { ((window as unknown as { __agneya?: Record<string, unknown> }).__agneya ??= {}).lastDesignImage = info; } catch { /* no window */ }
  return { canvas: c, info };
}
