// Designs and versions: kept on this device first, then sent to our server (/api/designs) when there is a connection.
// The queue (localStorage 'eye_designs') holds only the newest copy per visitor (lead id) and room. A copy is made ~2 s
// after the visitor stops changing things, and sent at once, on reconnect, on return to the tab and every minute.
// It is marked sent only when the server says stored:true; the server keeps one row per visitor and room (newest wins),
// so a resend never makes a duplicate. A new visitor never touches the previous visitor's unsent copies.
import { backendReady } from './aiClient';
import { deviceLeads, sendPending as sendLeads } from './lead';
import { useStore } from './store';

interface Entry { leadId: string; roomKey: string; roomName: string; data: Record<string, unknown>; updatedAt: string; sig: string; sent: boolean }
const KEY = 'eye_designs';
type State = ReturnType<typeof useStore.getState>;

const read = (): Record<string, Entry> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
function write(q: Record<string, Entry>) {
  let list = Object.entries(q);
  if (list.length > 300) list = [...list.filter(([, e]) => !e.sent), ...list.filter(([, e]) => e.sent).sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))].slice(0, 300);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(list))); } catch { /* storage full or blocked */ }
}
/** The queue, for tests and the admin on this device. */
export const deviceDesigns = () => Object.values(read());

/** A copy without pictures (data:/blob: URLs) and with short strings. */
function tidy(v: unknown): unknown {
  if (typeof v === 'string') return /^(data|blob):/i.test(v) ? undefined : v.slice(0, 400);
  if (Array.isArray(v)) return v.map(tidy).filter((x) => x !== undefined);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)]).filter(([, x]) => x !== undefined));
  return v;
}

/** What is kept of one room: choices, versions (choices + labels), drawn outlines (only if small), typed requests. */
function roomData(s: State, roomKey: string) {
  const choices = s.choices[roomKey] ?? {}, versions = s.versions[roomKey] ?? [], requests = s.requests[roomKey] ?? [];
  let drawn: unknown[] = (s.drawn[roomKey] ?? []).slice(0, 30).map((a) => ({
    id: a.id, label: a.label, ...(a.cat ? { cat: a.cat } : {}), ...(a.whole ? { whole: true } : {}),
    ...(a.polygon && a.polygon.length <= 300 ? { polygon: a.polygon.map(([x, y]) => [Math.round(x), Math.round(y)]) } : {}),
  }));
  if (JSON.stringify(drawn).length > 40_000) drawn = [];
  const empty = !Object.keys(choices).length && !requests.length && !drawn.length && versions.every((v) => !Object.keys(v.choices ?? {}).length);
  if (empty) return null; // e.g. a room just opened after a refresh: never overwrite a saved design with nothing
  return tidy({ ...(s.roomSizes[roomKey] ? { size: s.roomSizes[roomKey] } : {}), choices, versions: versions.map((v) => ({ label: v.label, choices: v.choices, ...(v.ai ? { ai: v.ai } : {}), ...(v.from ? { from: v.from } : {}), ...(v.base != null ? { base: v.base } : {}), ...(v.changed ? { changed: v.changed } : {}), ...(v.sent ? { sent: v.sent } : {}) })), current: s.verCur[roomKey] ?? 0, drawn, requests }) as Record<string, unknown>;
}

/** Put the newest copy of every room of this visitor in the queue (only rooms that changed). */
function snapshot(s: State) {
  const leadId = s.lead?.id;
  if (!leadId) return;
  const q = read(); let changed = false;
  for (const roomKey of new Set([...Object.keys(s.choices), ...Object.keys(s.versions), ...Object.keys(s.drawn), ...Object.keys(s.requests)])) {
    if (!/^[a-z0-9-]{1,60}$/.test(roomKey)) continue;
    const data = roomData(s, roomKey);
    if (!data) continue;
    const roomName = s.rooms.find((r) => r.id === roomKey)?.name ?? roomKey;
    const sig = JSON.stringify([roomName, data]), k = `${leadId}|${roomKey}`;
    if (q[k]?.sig === sig) continue;
    q[k] = { leadId, roomKey, roomName, data, sig, updatedAt: new Date().toISOString(), sent: false };
    changed = true;
  }
  if (changed) { write(q); void sendDesigns(); }
}

let sending = false, again = false, later: number | undefined, tries = 0;
export async function sendDesigns() {
  if (sending) { again = true; return; }
  const leads = () => new Map(deviceLeads().map((l) => [l.id, l]));
  const waiting = () => Object.values(read()).filter((e) => !e.sent && !leads().get(e.leadId)?.deletedAt);
  if (!waiting().length) return;
  sending = true;
  try {
    if (!(await backendReady())) return; // offline, or no server here: no failing requests, tried again later
    const L = leads();
    if (waiting().some((e) => L.get(e.leadId) && !L.get(e.leadId)!.sent)) await sendLeads(); // the server needs the lead first
    for (const e of waiting()) {
      const l = leads().get(e.leadId);
      if (l && !l.sent) { if (!later && tries++ < 3) later = window.setTimeout(() => { later = undefined; void sendDesigns(); }, 5000); continue; } // its lead is still on its way (then the minute timer)
      const res = await fetch('/api/designs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ leadId: e.leadId, roomKey: e.roomKey, roomName: e.roomName, data: e.data, updatedAt: e.updatedAt }) });
      const out = await res.json().catch(() => ({}));
      const k = `${e.leadId}|${e.roomKey}`;
      if (res.status === 404 || res.status === 410) { const q = read(); delete q[k]; write(q); continue; } // the visitor was deleted in the admin (its lead was stored before, so unknown = removed)
      if (!res.ok || !out.stored) break; // no store yet or offline: stays here, tried again later
      const q = read();
      tries = 0;
      if (q[k]?.updatedAt === e.updatedAt) { q[k].sent = true; write(q); } // a newer copy made meanwhile is still sent
    }
  } catch { /* offline */ } finally {
    sending = false;
    if (again) { again = false; void sendDesigns(); }
  }
}

let timer: number | undefined;
export function startSync() {
  useStore.subscribe((s, prev) => {
    // a new visitor (or none): keep the last changes of the one before, now
    if (prev.lead && prev.lead.id !== s.lead?.id) { window.clearTimeout(timer); snapshot(prev); }
    if (!s.lead) return;
    if (s.choices === prev.choices && s.versions === prev.versions && s.drawn === prev.drawn && s.requests === prev.requests && s.rooms === prev.rooms && s.lead === prev.lead && s.roomSizes === prev.roomSizes) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => snapshot(useStore.getState()), 2000);
  });
  // closing or refreshing the tab within the 2 s: keep the copy anyway
  window.addEventListener('pagehide', () => { window.clearTimeout(timer); snapshot(useStore.getState()); });
  window.addEventListener('online', () => void sendDesigns());
  document.addEventListener('visibilitychange', () => { if (document.hidden) snapshot(useStore.getState()); else void sendDesigns(); });
  window.setInterval(() => void sendDesigns(), 60_000);
  void sendDesigns();
}
