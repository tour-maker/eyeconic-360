// AI generation from the studio: the server side is api/rooms.ts, api/generate.ts, api/history.ts.
// The studio keeps its own choices (object id + catalogue slugs); the server maps them to the room it saved for this visitor.
import { photoToCanvas } from './custom';
import { maskForDrawn } from './layers';
import type { RoomAssets } from './loader';
import type { Lead } from './lead';
import { useStore, type DrawnArea } from './store';
import type { Choice } from './types';

export interface AiChange { label: string; line: string; hex: string | null }
export interface AiGen { changes?: AiChange[]; id: string; roomId: string; version: number; status: 'queued' | 'running' | 'done' | 'failed'; provider: string; providerUsed: string | null; fellBack: boolean; resultUrl: string | null; pastedBack: boolean | null; error: string | null }
export interface AiRoom { id: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; createdAt: string; workUrl: string; token: string; generations: AiGen[] }
export interface Provider { id: string; name: string; default: boolean }
export interface AiPick { objectKey: string; type: string; variant: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string }
/** A part the visitor drew on their own photo: white-on-black PNG at the photo's size, plus the colour (and finish) chosen for it. */
export interface AiAreaPick { area: { mask?: string; label: string; whole?: boolean }; type?: string; variant?: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string }
export type AnyPick = AiPick | AiAreaPick

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new Error('No connection. Please check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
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
  const p = call<{ providers?: Provider[]; ready?: boolean }>('/api/generate/providers').then((r) => Array.isArray(r.providers) && r.ready !== false, () => false);
  ready = { at: Date.now(), p };
  void p.then((ok) => { if (ok && ready?.p === p) ready.p = okForever; });
  return p;
}
const okForever = Promise.resolve(true);
export const generations = (roomId: string, token: string) => call<{ generations: AiGen[] }>(`/api/generate?roomId=${roomId}`, auth(token)).then((r) => list(r.generations, 'AI pictures'));
export const history = (phone: string, email: string) => call<{ rooms: AiRoom[] }>('/api/history', post({ phone, email })).then((r) => list(r.rooms, 'Earlier designs'));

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
  const r = await withLead(l, () => call<{ token: string; room: { id: string } }>('/api/rooms/demo', post({ leadId: l.id, demoRoom: studioRoomId })));
  const s = { id: r.room.id, token: r.token };
  rememberRoom(l.id, studioRoomId, s);
  return s;
}

/** Start a picture and wait for it (polls every 3 s, up to 6 minutes). Throws a sentence the visitor can read. */
export async function generate(l: Lead, studioRoomId: string, picks: AnyPick[], customText: string, provider: string, onWait?: () => void): Promise<AiGen> {
  const srv = await serverRoom(l, studioRoomId);
  let g = (await call<{ generation: AiGen }>('/api/generate', post({ roomId: srv.id, selections: picks, customText, provider }, srv.token))).generation;
  for (let i = 0; i < 120 && (g.status === 'queued' || g.status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, 3000));
    onWait?.();
    g = (await call<{ generation: AiGen }>(`/api/generate/${g.id}`, auth(srv.token))).generation;
  }
  if (g.status !== 'done') throw new Error(g.error || 'This is taking too long. Please look in “Your earlier work” in a minute.');
  return g;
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
  if (!(await backendReady())) { useStore.setState({ earlier: [] }); return; } // offline at the expo, or no AI backend here: no earlier work, no failed request
  try { useStore.setState({ earlier: await history(l.phone, l.email) }); } catch { useStore.setState({ earlier: [] }); }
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
    if (area.whole) {                                   // no outline: everything of this kind in the photo
      if (!item) { skipped.push(area.label); continue; }
      picks.push({ area: { label: area.label, whole: true }, type: c.type, variant: c.variant, colour: c.colour, colourName: col?.name, hex: col?.hex, surfaceName: c.surface ? data.surfaces.get(c.surface)?.name : undefined });
      keys.push(area.id);
      continue;
    }
    const mask = maskForDrawn(assets, area);
    if ((!item && !col) || !mask) { skipped.push(area.label); continue; }
    // white where the visitor drew, black elsewhere, at the photo's size
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const img = ctx.createImageData(mask.w, mask.h);
    for (let i = 0; i < mask.bits.length; i++) if (mask.bits[i]) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = img.data[i * 4 + 3] = 255; }
    const tmp = document.createElement('canvas'); tmp.width = mask.w; tmp.height = mask.h; tmp.getContext('2d')!.putImageData(img, 0, 0);
    ctx.drawImage(tmp, mask.x, mask.y);
    picks.push({ area: { mask: PNG(cv), label: area.label }, ...(item ? { type: c.type, variant: c.variant, colour: c.colour } : {}), colourName: col?.name, hex: col?.hex, surfaceName: c.surface ? data.surfaces.get(c.surface)?.name : undefined });
    keys.push(area.id);
  }
  return { picks, skipped, keys };
}
