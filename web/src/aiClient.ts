// AI generation from the studio: the server side is api/rooms.ts, api/generate.ts, api/history.ts.
// The studio keeps its own choices (object id + catalogue slugs); the server maps them to the room it saved for this visitor.
import { photoToCanvas } from './custom';
import type { Lead } from './lead';
import { useStore } from './store';
import type { Choice } from './types';

export interface AiGen { id: string; roomId: string; version: number; status: 'queued' | 'running' | 'done' | 'failed'; provider: string; providerUsed: string | null; fellBack: boolean; resultUrl: string | null; pastedBack: boolean | null; error: string | null }
export interface AiRoom { id: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; createdAt: string; workUrl: string; token: string; generations: AiGen[] }
export interface Provider { id: string; name: string; default: boolean }
export interface AiPick { objectKey: string; type: string; variant: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new Error('No connection. Please check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data as T;
}
const post = (body: unknown, token?: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'x-room-token': token } : {}) }, body: JSON.stringify(body) });
const auth = (token: string): RequestInit => ({ headers: { 'x-room-token': token } });

export const providers = () => call<{ providers: Provider[] }>('/api/generate/providers').then((r) => r.providers);
export const generations = (roomId: string, token: string) => call<{ generations: AiGen[] }>(`/api/generate?roomId=${roomId}`, auth(token)).then((r) => r.generations);
export const history = (phone: string, email: string) => call<{ rooms: AiRoom[] }>('/api/history', post({ phone, email })).then((r) => r.rooms);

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
  const r = await withLead(l, () => call<{ token: string; room: { id: string } }>('/api/rooms/demo', post({ leadId: l.id, demoRoom: studioRoomId })));
  const s = { id: r.room.id, token: r.token };
  rememberRoom(l.id, studioRoomId, s);
  return s;
}

/** Start a picture and wait for it (polls every 3 s, up to 6 minutes). Throws a sentence the visitor can read. */
export async function generate(l: Lead, studioRoomId: string, picks: AiPick[], customText: string, provider: string, onWait?: () => void): Promise<AiGen> {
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

/** "Use your own": keep a copy of the visitor's photo (and its room type) on our server, for their history. Best effort, silent. */
export async function saveOriginal(l: Lead, file: File) {
  try {
    let blob: Blob = file;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      const c = await photoToCanvas(file);
      blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('x'))), 'image/jpeg', 0.92));
    }
    const send = () => { const f = new FormData(); f.set('leadId', l.id); f.set('file', blob, file.name); return call('/api/rooms', { method: 'POST', body: f }); };
    await withLead(l, send);
  } catch { /* the studio works without it */ }
}
