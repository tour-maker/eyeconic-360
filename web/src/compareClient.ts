// Compare sets from the studio (server: api/compare.ts). The visitor compared up to 3 options of one category, one AI
// picture each; saveCandidates keeps which pictures were compared, keepCandidate which one the visitor kept.
// Offline-safe and never throws to the screen: what cannot be sent now waits in localStorage ('eye_compare_q') and is
// sent on reconnect, on return to the tab and every minute. A set saved while offline gets a local id ('local_…'); its
// keep waits for the server's id (kept in 'eye_compare_ids'). Without a database on the server nothing is kept (id null).
import { backendReady, knownRoom } from './aiClient';
import { useStore } from './store';

export type Candidate = { generationId: string | null; version?: number; label: string; price?: number | null; choice: unknown; imageUrl?: string | null };

type Save = { kind: 'save'; localId: string; leadId: string; roomId: string; category: string; items: Candidate[]; at: string; tries: number };
type Keep = { kind: 'keep'; setId: string; leadId: string; roomId: string; generationId: string | null; version: number; at: string; tries: number };
type Job = Save | Keep;
const Q = 'eye_compare_q', IDS = 'eye_compare_ids', MAX_TRIES = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const load = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } };
const queue = (): Job[] => { const q = load<Job[]>(Q, []); return Array.isArray(q) ? q : []; };
const ids = (): Record<string, string | null> => load<Record<string, string | null>>(IDS, {});
const push = (j: Job) => store(Q, [...queue(), j].slice(-100));

/** The server room + key for a studio room id ('custom', 'custom-2'…) or a server room id, for this visitor. */
function roomOf(leadId: string, roomId: string): { id: string; token: string } | null {
  const k = knownRoom(leadId, roomId);
  if (k) return k;
  if (UUID.test(roomId)) {
    try {   // a server room id: its key is with the studio room it belongs to (this tab), or in the earlier work
      const all: Record<string, { id: string; token: string }> = JSON.parse(sessionStorage.getItem('eye_ai_rooms') ?? '{}');
      const hit = Object.entries(all).find(([key, s]) => key.startsWith(`${leadId}|`) && s?.id === roomId)?.[1];
      if (hit) return hit;
    } catch { /* blocked */ }
    const e = useStore.getState().earlier.find((r) => r.id === roomId && r.token);
    if (e) return { id: e.id, token: e.token };
  }
  return null;
}

/** 'ok' sent (out = the answer), 'later' try again later, 'drop' the server refused it for good. */
async function send(path: string, token: string, body: unknown): Promise<{ how: 'ok' | 'later' | 'drop'; out?: any }> {
  try {
    if (!(await backendReady())) return { how: 'later' };
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-room-token': token }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const out = await res.json().catch(() => ({}));
    if (res.ok) return { how: 'ok', out };
    return { how: res.status >= 500 || res.status === 429 || res.status === 408 ? 'later' : 'drop' };
  } catch { return { how: 'later' }; }
}

async function trySave(j: Save): Promise<'ok' | 'later' | 'drop'> {
  const srv = roomOf(j.leadId, j.roomId);
  if (!srv) return 'later';   // the room's photo is still on its way to the server
  const items = j.items.slice(0, 3).map((c) => ({ generationId: c.generationId ?? null, version: c.version, label: String(c.label ?? ''), price: c.price ?? null, choice: c.choice ?? null,
    imageUrl: typeof c.imageUrl === 'string' && !/^(data|blob):/i.test(c.imageUrl) ? c.imageUrl : null }));
  const r = await send('/api/compare', srv.token, { roomId: srv.id, category: j.category, items });
  // refused for good: its keep has nothing to point at either (null = nothing to send)
  if (r.how !== 'later') store(IDS, Object.fromEntries(Object.entries({ ...ids(), [j.localId]: r.how === 'ok' && typeof r.out?.id === 'string' ? r.out.id : null }).slice(-200)));
  return r.how;
}

async function tryKeep(j: Keep): Promise<'ok' | 'later' | 'drop'> {
  let setId: string | null = j.setId;
  if (setId.startsWith('local_')) {
    const m = ids();
    if (!(setId in m)) return 'later';   // its set is not on the server yet
    setId = m[setId];
  }
  if (!setId) return 'ok';               // the server keeps no sets (no database): nothing to send
  const srv = roomOf(j.leadId, j.roomId);
  if (!srv) return 'later';
  return (await send('/api/compare/keep', srv.token, { id: setId, roomId: srv.id, generationId: j.generationId, version: j.version })).how;
}

let busy = false;
/** Send what waits (in order: a set before its keep). Quiet on any failure. */
export async function flushCompare(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (const j of queue()) {
      const how = j.kind === 'save' ? await trySave(j) : await tryKeep(j);
      const q = queue(), i = q.findIndex((x) => x.at === j.at && x.kind === j.kind);
      if (i < 0) continue;
      if (how === 'later' && ++q[i].tries < MAX_TRIES) { store(Q, q); continue; }
      q.splice(i, 1); store(Q, q);
    }
  } catch { /* never to the screen */ } finally { busy = false; }
}

let started = false;
function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('online', () => void flushCompare());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void flushCompare(); });
  window.setInterval(() => { if (queue().length) void flushCompare(); }, 60_000);
}
if (typeof window !== 'undefined' && queue().length) { start(); setTimeout(() => void flushCompare(), 3000); }   // left from an earlier visit

let seq = 0;
const stamp = () => `${new Date().toISOString()}#${++seq}`;

/** Keep the compared options of one category. Returns the set id (the server's, or 'local_…' while it waits), or null
 *  when the server keeps no sets / there is no visitor. Never throws. */
export async function saveCandidates(roomId: string, category: string, items: Candidate[]): Promise<string | null> {
  try {
    start();
    const leadId = useStore.getState().lead?.id;
    if (!leadId || !roomId || !Array.isArray(items) || !items.length) return null;
    const job: Save = { kind: 'save', localId: `local_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, leadId, roomId, category: String(category ?? ''), items: items.slice(0, 3), at: stamp(), tries: 0 };
    const how = await trySave(job);
    if (how === 'ok') return ids()[job.localId] ?? null;
    if (how === 'drop') return null;
    push(job);
    return job.localId;
  } catch { return null; }
}

/** Mark the option the visitor kept (version = its version number on the device). Never throws. */
export async function keepCandidate(setId: string | null, roomId: string, generationId: string | null, version: number): Promise<void> {
  try {
    start();
    const leadId = useStore.getState().lead?.id;
    if (!setId || !leadId || !roomId) return;
    const job: Keep = { kind: 'keep', setId, leadId, roomId, generationId: generationId ?? null, version: Number(version) || 0, at: stamp(), tries: 0 };
    // a keep for a set that is still waiting goes after it in the queue
    if (queue().some((j) => j.kind === 'save' && j.localId === setId)) { push(job); return; }
    if ((await tryKeep(job)) === 'later') push(job);
  } catch { /* never to the screen */ }
}
