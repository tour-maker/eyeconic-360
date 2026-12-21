// AI generation from the studio: the server side is api/rooms.ts, api/generate.ts, api/history.ts.
// The studio keeps its own choices (object id + catalogue slugs); the server maps them to the room it saved for this visitor.
import { showroomSlug } from './showroom';
import { photoToCanvas } from './custom';
import { maskForDrawn } from './layers';
import type { RoomAssets } from './loader';
import type { Lead } from './lead';
import { useStore, type DrawnArea } from './store';
import type { Choice } from './types';
import { cacheEarlier, cachedEarlier, cachedDesigns } from './earlierCache';
import { authReady } from './auth';
import { atMost, historyLoading } from './historyStatus';

export interface AiChange { label: string; line: string; hex: string | null }
export interface AiProgress { done: number; total: number; current: string }
export interface AiGen { progress?: AiProgress | null; notes?: string[]; changes?: AiChange[]; id: string; roomId: string; version: number; status: 'queued' | 'running' | 'done' | 'failed'; provider: string; providerUsed: string | null; fellBack: boolean; resultUrl: string | null; pastedBack: boolean | null; error: string | null }
export interface AiRoom { id: string; /** the visit (lead id) it was made in */ clientId?: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; createdAt: string; workUrl: string; token: string; generations: AiGen[];
  /** compare sets of this room (api/history, db/compare.mjs): options compared in one category and the one kept; absent on older servers */ compares?: AiCompareSet[] }
export interface AiCompareItem { generationId: string | null; aiVersion: number | null; label: string; price: number | null; imageUrl: string | null; kept: boolean }
export interface AiCompareSet { id: string; category: string; createdAt: string | null; keptGenerationId: string | null; keptVersion: number | null; keptAiVersion: number | null; items: AiCompareItem[] }
/** A design synced from a device (api/designs.ts -> designs table): the room's choices and quick-preview versions, sent back
 *  by /api/history for every visit with the same phone + email. roomKey is the studio's room id ('custom', 'custom-2'). */
export interface EarlierDesign { clientId: string; roomKey: string; roomName: string; updatedAt: string;
  data: { choices?: Record<string, unknown>; versions?: { label?: string; choices?: Record<string, unknown>; ai?: string; [k: string]: unknown }[]; current?: number; [k: string]: unknown } }
export interface Provider { id: string; name: string; default: boolean }
export interface AiPick { objectKey: string; type: string; variant: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string }
/** A part the visitor drew on their own photo: white-on-black PNG at the photo's size, plus the colour (and finish) chosen for it. */
export interface AiAreaPick { area: { mask?: string; label: string; whole?: boolean }; /** custom build: the visitor's words and / or their own product picture (data URL) */ request?: string; image?: string; type?: string; variant?: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string }
/** The whole room redesigned in a theme at a budget (db/restyle.mjs). Sent first; the catalogue products to use follow it. */
export interface AiRestylePick { restyle: { theme: string; budget: string | null; size?: string } }

export type ThemePictures = Record<string, { url: string; thumb: string }>;
/** Theme pictures already made for a demo room at this size, by "<theme>|<budget>". Empty when there are none or no server. */
export async function themePictures(room: string, size: string): Promise<ThemePictures> {
  // DISABLED: Interior Design Style — the /api/generate/themes route is off; always no pictures
  if (room || size || !room) return {};
  try { return (await call<{ pictures?: ThemePictures }>(`/api/generate/themes?room=${encodeURIComponent(room)}&size=${encodeURIComponent(size)}`)).pictures ?? {}; }
  catch { return {}; }
}
export type AnyPick = AiPick | AiAreaPick | AiRestylePick

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new Error('No connection. Please check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { code: typeof data.code === 'string' ? data.code : undefined, status: res.status });
  return data as T;
}
const post = (body: unknown, token?: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'x-room-token': token } : {}) }, body: JSON.stringify(body) });
const auth = (token: string): RequestInit => ({ headers: { 'x-room-token': token } });

// a server without the AI routes (an older deploy, a static host) answers with a page, not JSON: treat it as "not available"
// instead of handing undefined to the screen (BUG-REPORT.md #1: the AI sheet went black)
const list = <T,>(v: T[] | undefined, what: string): T[] => { if (!Array.isArray(v)) throw new Error(`${what} are not available right now.`); return v; };
export const providers = () => call<{ providers: Provider[] }>('/api/generate/providers').then((r) => list(r.providers, 'AI pictures'));

/** Is the AI backend here (a database to save rooms in)? Asked once; a failed answer is retried after 30 s (expo Wi-Fi).
 *  Without it the studio skips uploads and history and Generate preview makes the instant preview: no failed requests. */
let ready: { at: number; p: Promise<boolean> } | null = null;
export function backendReady(): Promise<boolean> {
  if (!navigator.onLine) return Promise.resolve(false);
  if (ready && (Date.now() - ready.at < 30_000 || ready.p === okForever)) return ready.p;
  const p = call<{ providers?: Provider[]; ready?: boolean; on?: boolean }>('/api/generate/providers').then((r) => {
    try { localStorage.setItem('eye_ai_on', r.on === true && Array.isArray(r.providers) && r.providers.length ? '1' : '0'); } catch { /* blocked */ }   // the admin switch, remembered for offline use
    return Array.isArray(r.providers) && r.ready !== false;
  }, () => false);
  ready = { at: Date.now(), p };
  void p.then((ok) => { if (ok && ready?.p === p) ready.p = okForever; });
  return p;
}
const okForever = Promise.resolve(true);
export const generations = (roomId: string, token: string) => call<{ generations: AiGen[] }>(`/api/generate?roomId=${roomId}`, auth(token)).then((r) => list(r.generations, 'AI pictures'));
export const history = (phone: string, email: string) => call<{ rooms: AiRoom[] }>('/api/history', post({ phone, email })).then((r) => list(r.rooms, 'Earlier designs'));
/** As history, plus the visitor's designs (quick-preview versions); an older server sends no designs: []. */
export const historyAll = (phone: string, email: string) => call<{ rooms: AiRoom[]; designs?: EarlierDesign[] }>('/api/history', post({ phone, email }))
  .then((r) => ({ rooms: list(r.rooms, 'Earlier designs'), designs: Array.isArray(r.designs) ? r.designs.filter((d) => d && typeof d.roomKey === 'string' && d.data && typeof d.data === 'object') : [] }));

// ---- the server's copy of a studio demo room, remembered for this tab (per visitor and room) ----
type Srv = { id: string; token: string };
const KEY = 'eye_ai_rooms';
const read = (): Record<string, Srv> => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
export const rememberRoom = (leadId: string, roomId: string, s: Srv) => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...read(), [`${leadId}|${roomId}`]: s })); } catch { /* blocked */ } };
export const knownRoom = (leadId: string, roomId: string): Srv | undefined => read()[`${leadId}|${roomId}`];

/** Rooms belong to a saved visitor: send the details again (safe to repeat) when the server does not know them yet. */
async function saveLead(l: Lead) {
  const res = await fetch('/api/lead', post(l)).catch(() => null);
  const out = await res?.json().catch(() => ({}));
  if (!res?.ok || !out?.stored) throw new Error('We could not save your details right now. Please try again.');
}
async function withLead<T>(l: Lead, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (!/Unknown visitor/.test((e as Error).message)) throw e; await saveLead(l); return fn(); }
}

/** The server room for a studio demo room: reused, or copied for this visitor the first time. */
export async function serverRoom(l: Lead, studioRoomId: string): Promise<Srv> {
  const known = knownRoom(l.id, studioRoomId);
  if (known) return known;
  if (/^custom/.test(studioRoomId)) {            // the visitor's own photo: it is saved by saveOriginal, never copied from a demo room
    const file = pending.get(`${l.id}|${studioRoomId}`);
    const saved = file && await saveOriginal(l, file, studioRoomId);
    if (saved) return saved;
    throw new Error('We could not save your photo yet. Please check your connection and try again.');
  }
  // DISABLED: Demo Room — demo rooms are no longer copied to the server; only the visitor's own photo goes to the AI
  throw new Error('Demo areas are turned off. Please upload your own photo.');
  /* DISABLED: Demo Room
  const r = await withLead(l, () => call<{ token: string; room: { id: string } }>('/api/rooms/demo', post({ leadId: l.id, demoRoom: studioRoomId })));
  const s = { id: r.room.id, token: r.token };
  rememberRoom(l.id, studioRoomId, s);
  return s;
  */
}

const POLL_MS = 3000;

/** Start a picture and wait for it (polls every 3 s, up to 6 minutes). Throws a sentence the visitor can read.
 *  quick = the studio's quick preview (JPEG data URL): the server uses its pixels for any part the AI could not do. */
export async function generate(l: Lead, studioRoomId: string, picks: AnyPick[], customText: string, provider: string, onWait?: (g: AiGen) => void, quick?: string, base?: number): Promise<AiGen> {
  const srv = await serverRoom(l, studioRoomId);
  let g = (await call<{ generation: AiGen }>('/api/generate', post({ roomId: srv.id, showroom: showroomSlug() ?? undefined, selections: picks, customText, provider, ...(quick ? { quick } : {}), ...(base ? { base } : {}) }, srv.token))).generation;
  onWait?.(g);
  for (let i = 0; i < 120 && (g.status === 'queued' || g.status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    g = (await call<{ generation: AiGen }>(`/api/generate/${g.id}`, auth(srv.token))).generation;
    onWait?.(g);
  }
  if (g.status !== 'done') throw new Error(g.error || 'This is taking too long. Please look in “Your earlier work” in a minute.');
  return g;
}

/** ONE compare picture (as generate, but through /api/compare?action=run): the server makes it on a hidden copy of the
 *  room, so the 3 options of a compare are made at the same time. Polled with the room's own key. */
export async function generateCompare(l: Lead, studioRoomId: string, picks: AnyPick[], customText: string, provider: string, onWait?: (g: AiGen) => void, quick?: string, base?: number): Promise<AiGen> {
  const srv = await serverRoom(l, studioRoomId);
  let g = (await call<{ generation: AiGen }>('/api/compare?action=run', post({ roomId: srv.id, showroom: showroomSlug() ?? undefined, selections: picks, customText, provider, ...(quick ? { quick } : {}), ...(base ? { base } : {}) }, srv.token))).generation;
  onWait?.(g);
  for (let i = 0; i < 120 && (g.status === 'queued' || g.status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    g = (await call<{ generation: AiGen }>(`/api/generate/${g.id}`, auth(srv.token))).generation;
    onWait?.(g);
  }
  if (g.status !== 'done') throw new Error(g.error || 'This is taking too long. Please try this option again.');
  return g;
}

/** "Keep this" on the server: the compare picture becomes the next version of the room. Returns that version number. */
export async function keepCompared(l: Lead, studioRoomId: string, generationId: string, setId: string | null, version: number): Promise<number> {
  const srv = await serverRoom(l, studioRoomId);
  const r = await call<{ version: number | null }>('/api/compare?action=keep', post({ roomId: srv.id, generationId, version, ...(setId && /^cs_/.test(setId) ? { id: setId } : {}) }, srv.token));
  if (typeof r.version !== 'number') throw new Error('We could not keep this picture. Please try again.');
  return r.version;
}

/** Done pictures of a studio room, oldest first, into the store (used by Compare and the AI sheet). */
export async function refreshPictures(l: Lead, studioRoomId: string) {
  const srv = knownRoom(l.id, studioRoomId);
  if (!srv) return;
  try {
    const list = (await generations(srv.id, srv.token)).filter((g) => g.status === 'done' && g.resultUrl).sort((a, b) => a.version - b.version);
    useStore.setState((s) => ({ ai: { ...s.ai, [studioRoomId]: list } }));
  } catch { /* offline: keep what is shown */ }
}

/** After the details screen: earlier work for this phone + email (shown on the start screen). Silent on any failure. */
export async function loadEarlier(l: Lead) {
  // as in the teammate's version (3f378f3): only offline skips it. /api/history needs just the database, not the AI routes,
  // so it must not wait for backendReady() (that hid the list on the Vercel site, where the AI routes are not served).
  // was: if (!navigator.onLine) { useStore.setState({ earlier: [] }); return; } // offline at the expo: no earlier work, no failed request
  // was: try { useStore.setState({ earlier: await history(l.phone, l.email) }); } catch { useStore.setState({ earlier: [] }); }
  // offline (or the server did not answer): the last answer kept on this device for this phone + email (earlierCache.ts)
  // was (rooms only: a visitor with only quick-preview versions, saved as designs, saw "No earlier work yet"):
  // if (!navigator.onLine) { useStore.setState({ earlier: cachedEarlier(l.phone, l.email) }); return; }
  // try { const rooms = await history(l.phone, l.email); cacheEarlier(l.phone, l.email, rooms); useStore.setState({ earlier: rooms }); }
  // catch { useStore.setState({ earlier: cachedEarlier(l.phone, l.email) }); }
  // DISABLED: history-after-refresh (was) const kept = () => ({ earlier: cachedEarlier(l.phone, l.email), earlierDesigns: cachedDesigns(l.phone, l.email) });
  // DISABLED: history-after-refresh (was) if (!navigator.onLine) { useStore.setState(kept()); return; }
  // DISABLED: history-after-refresh (was) try {
  // DISABLED: history-after-refresh (was) const { rooms, designs } = await historyAll(l.phone, l.email);
  // DISABLED: history-after-refresh (was) cacheEarlier(l.phone, l.email, rooms, designs);
  // DISABLED: history-after-refresh (was) // a late answer for the visitor before never lands on the next visitor's Start screen
  // DISABLED: history-after-refresh (was) if (useStore.getState().lead?.id === l.id) useStore.setState({ earlier: rooms, earlierDesigns: designs });
  // DISABLED: history-after-refresh (was) } catch { if (useStore.getState().lead?.id === l.id) useStore.setState(kept()); }
  // DISABLED: history-after-refresh (was) }
  // HISTORY AFTER REFRESH: also called by the Start screen on every load (Flow.tsx How), so a reload asks again. Rules:
  // the copy kept on this device for this phone + email shows at once; the session check (auth.ts authReady) is waited
  // for (at most 4 s); only the newest request may change the list (earlierSeq) and only for the visitor still on screen;
  // an error (offline, 429 too many tries, 5xx) or an empty answer never replaces a non-empty copy.
  if (!l?.phone || !l.email) { historyLoading(l?.id, false); return; }
  const seq = ++earlierSeq;
  const current = () => seq === earlierSeq && useStore.getState().lead?.id === l.id;
  const kept = { earlier: cachedEarlier(l.phone, l.email), earlierDesigns: cachedDesigns(l.phone, l.email) };
  const hasKept = kept.earlier.length > 0 || kept.earlierDesigns.length > 0;
  const shown = useStore.getState();
  // nothing on screen yet (a reload): the kept copy; a list already shown (with its room keys) is left as it is
  if (hasKept && shown.lead?.id === l.id && !shown.earlier.length && !shown.earlierDesigns.length) useStore.setState(kept);
  historyLoading(l.id, true);
  try {
    if (!navigator.onLine) return;
    await atMost(authReady, 4000);
    if (!current()) return;
    const { rooms, designs } = await historyAll(l.phone, l.email);
    if (!current()) return;   // a stale answer, or one for the visitor before: never lands on this screen
    if (!rooms.length && !designs.length && hasKept) return;   // an empty answer keeps the kept copy
    cacheEarlier(l.phone, l.email, rooms, designs);
    useStore.setState({ earlier: rooms, earlierDesigns: designs });
  } catch {
    // offline / 429 / 5xx: the kept copy (already on screen when there was one)
    const s = useStore.getState();
    if (current() && hasKept && !s.earlier.length && !s.earlierDesigns.length) useStore.setState(kept);
  } finally { if (seq === earlierSeq) historyLoading(l.id, false); }
}
let earlierSeq = 0;

// offline: the list falls back to the copy kept on this device; back online: it is asked again for the visitor on screen
if (typeof window !== 'undefined') {
  // was: window.addEventListener('offline', () => useStore.setState({ earlier: [] }));
  // was: window.addEventListener('offline', () => { const l = useStore.getState().lead; useStore.setState({ earlier: cachedEarlier(l?.phone, l?.email) }); });
  // a Client's own lead (no phone) keeps the History from /api/auth/history (clientHome.ts; cached by auth.ts for offline)
  // DISABLED: history-after-refresh (was; an empty kept copy emptied a list already on screen)
  // window.addEventListener('offline', () => { const l = useStore.getState().lead; if (l && !l.phone) return; useStore.setState({ earlier: cachedEarlier(l?.phone, l?.email), earlierDesigns: cachedDesigns(l?.phone, l?.email) }); });
  // offline: the list on screen stays (its room keys too); only an empty one falls back to the kept copy
  window.addEventListener('offline', () => {
    const s = useStore.getState(), l = s.lead;
    if (!l?.phone || s.earlier.length || s.earlierDesigns.length) return;
    useStore.setState({ earlier: cachedEarlier(l.phone, l.email), earlierDesigns: cachedDesigns(l.phone, l.email) });
  });
  window.addEventListener('online', () => { const l = useStore.getState().lead; if (l?.phone && l.email) void loadEarlier(l); });
}

/** The studio's choices -> what the server needs. Only choices with a catalogue item (a variant) can go to the AI. */
export function toPicks(roomId: string, choices: Record<string, Choice>, ownType: (oid: string) => string | undefined, data: { colours: Map<string, { name: string; hex: string }>; surfaces: Map<string, { name: string }> }) {
  const picks: AiPick[] = [], skipped: string[] = [];
  for (const [oid, c] of Object.entries(choices)) {
    const type = c.type ?? ownType(oid);
    if (!c.variant || !type) { skipped.push(oid); continue; }
    const col = c.colour ? data.colours.get(c.colour) : undefined;
    picks.push({ objectKey: oid, type, variant: c.variant, colour: c.colour, colourName: col?.name, hex: col?.hex, surfaceName: c.surface ? data.surfaces.get(c.surface)?.name : undefined });
  }
  return { picks, skipped };
}

/** Photos still being saved (or that failed), so Generate can retry them. Key: leadId|studio room id. */
const pending = new Map<string, File>();

/** "Use your own": keep a copy of the visitor's photo on our server (history + AI). Returns the server room, or null (the studio works without it). */
export async function saveOriginal(l: Lead, file: File, studioRoomId?: string): Promise<Srv | null> {
  const key = studioRoomId ? `${l.id}|${studioRoomId}` : '';
  if (key) pending.set(key, file);
  if (!(await backendReady())) return null;   // nowhere to save it (offline / no backend): the studio works without it
  try {
    let blob: Blob = file;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      const c = await photoToCanvas(file);
      blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('x'))), 'image/jpeg', 0.92));
    }
    const send = () => { const f = new FormData(); f.set('leadId', l.id); f.set('file', blob, file.name); return call<{ token: string; room: { id: string } }>('/api/rooms', { method: 'POST', body: f }); };
    const r = await withLead(l, send);
    const srv = { id: r.room.id, token: r.token };
    if (key) { rememberRoom(l.id, studioRoomId!, srv); pending.delete(key); }
    return srv;
  } catch { return null; }
}

/** Has this own-photo room a copy on our server (or one on its way)? Then the AI can work on it. */
export const hasPhoto = (leadId: string, roomId: string) => !!knownRoom(leadId, roomId) || pending.has(`${leadId}|${roomId}`);

const PNG = (c: HTMLCanvasElement) => c.toDataURL('image/png');
/** Drawn areas with a colour -> picks for the server. An area without a colour is listed in `skipped` (the AI needs to know what to change it to). */
export function toAreaPicks(assets: RoomAssets, choices: Record<string, Choice>, drawn: DrawnArea[], data: { colours: Map<string, { name: string; hex: string }>; surfaces: Map<string, { name: string }> }) {
  const picks: AiAreaPick[] = [], skipped: string[] = [], keys: string[] = [];
  const [w, h] = assets.room.size;
  for (const area of drawn) {
    const c = choices[area.id];
    if (!c) continue;
    const col = c.colour ? data.colours.get(c.colour) : undefined;
    const item = !!(c.type && c.variant);               // a catalogue item picked for this area; without one a colour is needed
    // no catalogue item, but the visitor said or showed what they want: that is what the AI builds
    const up = c.uploads && (c.uploads.colour ?? c.uploads.finish ?? c.uploads.variant ?? c.uploads.type);
    const custom = !item && (c.note || up) ? { ...(c.note ? { request: c.note } : {}), ...(up ? { image: up.src } : {}) } : null;
    if (area.whole) {                                   // no outline: everything of this kind in the photo
      if (custom) {
        picks.push({ area: { label: area.label, whole: true }, ...custom, colourName: col?.name, hex: col?.hex });
        keys.push(area.id);
        continue;
      }
      if (!item) { skipped.push(area.label); continue; }
      picks.push({ area: { label: area.label, whole: true }, type: c.type, variant: c.variant, colour: c.colour, colourName: col?.name, hex: col?.hex, surfaceName: c.surface ? data.surfaces.get(c.surface)?.name : undefined });
      keys.push(area.id);
      continue;
    }
    const mask = maskForDrawn(assets, area);
    if ((!item && !col && !custom) || !mask) { skipped.push(area.label); continue; }
    // white where the visitor drew, black elsewhere, at the photo's size
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const img = ctx.createImageData(mask.w, mask.h);
    for (let i = 0; i < mask.bits.length; i++) if (mask.bits[i]) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = img.data[i * 4 + 3] = 255; }
    const tmp = document.createElement('canvas'); tmp.width = mask.w; tmp.height = mask.h; tmp.getContext('2d')!.putImageData(img, 0, 0);
    ctx.drawImage(tmp, mask.x, mask.y);
    // a small thing (one far-away fan) can fall under the server's smallest area (0.2 % of the photo), which fails the
    // whole picture: give such an area a margin all round
    if (mask.bits.reduce((n, b) => n + b, 0) < w * h * 0.004) {
      const r = Math.round(Math.max(w, h) / 100);
      for (let a = 0; a < 16; a++) for (const d of [r / 2, r]) ctx.drawImage(tmp, mask.x + Math.cos((a * Math.PI) / 8) * d, mask.y + Math.sin((a * Math.PI) / 8) * d);
    }
    picks.push({ area: { mask: PNG(cv), label: area.label }, ...custom, ...(item ? { type: c.type, variant: c.variant, colour: c.colour } : {}), colourName: col?.name, hex: col?.hex, surfaceName: c.surface ? data.surfaces.get(c.surface)?.name : undefined });
    keys.push(area.id);
  }
  return { picks, skipped, keys };
}

// ---- AI previews behind the admin switch (BUG-REPORT #18) ----
// Generate preview always saves the quick (on-device) preview first. Only when the admin turned "AI previews" on does the
// AI then work in the background, one change at a time ("AI · 2 of 5 changes"), and its picture is linked to that version when ready.
// Whatever goes wrong with the AI, the visitor keeps the quick preview and sees no error (BUG-REPORT #20).

/** The admin switch, as the server reports it (asked at most every 30 s). The last answer is kept for offline use. */
let status: { at: number; p: Promise<{ on: boolean; model: string }> } | null = null;
const ON_KEY = 'eye_ai_on';
export function aiStatus(): Promise<{ on: boolean; model: string }> {
  if (status && Date.now() - status.at < 30_000) return status.p;
  const p = call<{ providers?: Provider[]; on?: boolean }>('/api/generate/providers').then((r) => {
    const list = Array.isArray(r.providers) ? r.providers : [];
    const model = list.find((m) => m.default)?.id ?? list[0]?.id ?? '';
    const on = r.on === true && !!model;
    try { localStorage.setItem(ON_KEY, on ? '1' : '0'); } catch { /* blocked */ }
    return { on, model };
  }, () => ({ on: false, model: '' }));
  status = { at: Date.now(), p };
  return p;
}
const lastOn = () => { try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; } };

/** The quick preview as a JPEG data URL (long side at most `max` px), small enough for one request. */
export async function quickJpeg(src: string, max = 1600): Promise<string> {
  if (!src) return '';
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

export interface AiJob { leadId: string; roomId: string; vid: string; label: string; picks: AnyPick[]; note: string; quick: string; /** change this earlier AI picture (its number), not the room photo */ base?: number }
const Q_KEY = 'eye_ai_queue';
const readQ = (): AiJob[] => { try { return JSON.parse(localStorage.getItem(Q_KEY) ?? '[]'); } catch { return []; } };
const writeQ = (q: AiJob[]) => { try { localStorage.setItem(Q_KEY, JSON.stringify(q.slice(-5))); } catch { try { localStorage.setItem(Q_KEY, JSON.stringify(q.slice(-5).map((j) => ({ ...j, quick: '' })))); } catch { /* full */ } } };
export const queuedAi = () => readQ();

const chains = new Map<string, Promise<void>>();   // one AI job per room at a time (the server makes one picture per room at once)
const vname = (roomId: string, vid: string) => { const i = (useStore.getState().versions[roomId] ?? []).findIndex((v) => v.id === vid); return i >= 0 ? `V${i + 1}` : 'your version'; };

/** After the quick version is saved: make the AI picture for it, when the admin switch is on. Never blocks the visitor. */
export function startAi(job: AiJob): Promise<void> {
  if (job.vid && job.picks.length) useStore.getState().noteSent(job.roomId, job.vid, job.picks);   // the design kit lists exactly what was sent
  const prev = chains.get(job.roomId) ?? Promise.resolve();
  const next = prev.then(() => runAi(job)).catch(() => {});
  chains.set(job.roomId, next);
  return next;
}

/** versions refused by a limit: their plain sentence is already on screen, so no generic "could not make it" goes over it */
export const limitHit = new Set<string>();

async function runAi(job: AiJob): Promise<void> {
  const st = useStore.getState();
  const lead = st.lead;
  if (!lead || lead.id !== job.leadId || !job.picks.length) return;
  if (!navigator.onLine) {
    if (!lastOn()) return;                         // switch off (as far as we know): quick preview only
    writeQ([...readQ().filter((j) => j.vid !== job.vid), job]);
    st.setAiRun(job.roomId, { vid: job.vid, done: 0, total: job.picks.length, current: '', queued: true });
    st.notify(`Saved as ${vname(job.roomId, job.vid)}. The AI preview will follow when you are back online.`);
    return;
  }
  const { on, model } = await aiStatus();
  if (!on) { console.warn('[AI] skipped: the server says AI previews are off'); return; }   // ABSOLUTE RULE: switch off -> no AI request at all
  st.setAiRun(job.roomId, { vid: job.vid, done: 0, total: job.picks.length, current: '' });
  try {
    const g = await generate(lead, job.roomId, job.picks, job.note, model, (g) => {
      if (g.progress?.total) useStore.getState().setAiRun(job.roomId, { vid: job.vid, done: g.progress.done, total: g.progress.total, current: g.progress.current });
    }, job.quick || undefined, job.base);
    useStore.getState().linkAi(job.roomId, job.vid, `ai${g.version}`);   // linked first, so it never shows as a loose "AI n" button
    await refreshPictures(lead, job.roomId);
    const s = useStore.getState();
    const list = s.versions[job.roomId] ?? [];
    const onShow = s.roomId === job.roomId && list[Math.min(s.verCur[job.roomId] ?? 0, list.length - 1)]?.id === job.vid;
    if (onShow && !s.selectedId && !s.chooser && !s.drawMode) s.setViewAi(job.roomId, g.version);   // swap the AI picture in
    s.notify(`AI preview ready for ${vname(job.roomId, job.vid)}`);   // per-part fallback notes stay in the database / admin history (#20)
  } catch (e) {
    console.warn('[AI] picture failed, showing the quick preview:', (e as Error)?.message ?? e);   // visible in the browser console only
    useStore.setState((s) => ({ aiFailed: { ...s.aiFailed, [job.vid]: true } }));   // an own photo falls back to the quick preview
    // any AI error, timeout or refusal: the visitor keeps the quick preview, which was already announced as "Saved as Vn" and
    // nothing about the failure is shown (BUG-REPORT #20). A LIMIT (429: this visitor's hour, today's budget, the studio's total)
    // is the one exception: one plain sentence says why no AI picture came.
    if ((e as { status?: number })?.status === 429) { limitHit.add(job.vid); useStore.getState().notify((e as Error).message); }
  } finally {
    useStore.getState().setAiRun(job.roomId, null);
  }
}

/** Back online: send the AI requests saved on this device, each linked to its version. */
export async function flushAiQueue() {
  const q = readQ();
  if (!q.length || !navigator.onLine) return;
  writeQ([]);
  for (const j of q) {
    useStore.getState().setAiRun(j.roomId, null);
    await startAi(j);
  }
}
if (typeof window !== 'undefined') window.addEventListener('online', () => { void flushAiQueue(); });
