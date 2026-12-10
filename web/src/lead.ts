// Step 1 details and lead saving. A lead is kept on this device and sent to our server (/api/lead), which passes it
// to the team's store. If there is no connection it waits here and is sent later. Visitors never see the list.
import { describe, type StudioData } from './data';
import { loadRoomJson } from './loader';
import type { Choice } from './types';
import { showroomSlug } from './showroom';

export interface Lead {
  id: string; name: string; phone: string; email: string; consent: true;
  createdAt: string; updatedAt: string;
  room: string; choices: string[];
  /** Value / Premium / Luxury (src/tier.ts), when the visitor picked one */
  budget?: string;
  /** GUEST ACCESS: the link's ?src= (e.g. 'qr' for the live-demo QR), sent with a guest's own lead */
  ref?: string;
  /** "Living room: Medium · 12' x 16' (3.7 x 4.9 m)" per room */
  sizes?: string[];
}
export interface Stored extends Lead { sent?: boolean; deletedAt?: string }
const LIST = 'eye_leads', NOW = 'eye_lead_now';

export const cleanPhone = (s: string) => s.replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
export const phoneOk = (s: string) => /^[6-9]\d{9}$/.test(cleanPhone(s));
export const emailOk = (s: string) => /^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(s.trim()) && s.length <= 120;
export const nameOk = (s: string) => s.trim().length >= 2 && s.trim().length <= 80;

export const deviceLeads = (): Stored[] => { try { return JSON.parse(localStorage.getItem(LIST) ?? '[]'); } catch { return []; } };
const write = (l: Stored[]) => { try { localStorage.setItem(LIST, JSON.stringify(l.slice(-2000))); } catch { /* storage full or blocked */ } };

/** Admin on this device: mark leads deleted / restored / gone here too, so a deleted lead never comes back as "this device
 *  only" and is never sent again. */
export function markDeviceLeads(ids: string[], how: 'delete' | 'restore' | 'purge') {
  const want = new Set(ids), now = new Date().toISOString();
  write(deviceLeads().flatMap((l) => {
    if (!want.has(l.id)) return [l];
    if (how === 'purge') return [];
    if (how === 'delete') return [{ ...l, deletedAt: l.deletedAt ?? now }];
    const { deletedAt: _, ...rest } = l; return [rest];
  }));
}

/** The visitor now using this tab (survives a refresh, cleared by New visitor). */
export function loadLead(): Lead | null { try { return JSON.parse(sessionStorage.getItem(NOW) ?? 'null'); } catch { return null; } }
export function saveLead(l: Lead | null) {
  try { l ? sessionStorage.setItem(NOW, JSON.stringify(l)) : sessionStorage.removeItem(NOW); } catch { /* blocked */ }
}

/** Keep on the device, then try to send. */
export function keepLead(l: Lead) {
  const list = deviceLeads().filter((x) => x.id !== l.id);
  write([...list, { ...l, sent: false }]);
  void sendPending();
}

let sending = false, again = false;
export async function sendPending() {
  if (sending) { again = true; return; }
  sending = true;
  try {
    for (const l of deviceLeads().filter((x) => !x.sent && !x.deletedAt)) {
      const { sent: _, deletedAt: __, ...body } = l;
      const sr = showroomSlug();
      const res = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sr ? { ...body, showroom: sr } : body), signal: AbortSignal.timeout(15000) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.stored) break; // no store yet or offline: stays here, tried again later
      write(deviceLeads().map((x) => (x.id === l.id && x.updatedAt === l.updatedAt ? { ...x, sent: true } : x)));
    }
  } catch { /* offline */ } finally {
    sending = false;
    if (again) { again = false; void sendPending(); }
  }
}
// back online, back to this tab, or every minute: the browser does not always notice a connection returning
window.addEventListener('online', () => void sendPending());
document.addEventListener('visibilitychange', () => { if (!document.hidden) void sendPending(); });
window.setInterval(() => { if (deviceLeads().some((l) => !l.sent && !l.deletedAt)) void sendPending(); }, 60_000);

/** "Sofa: L-shape · Velvet · Navy velvet" for every change in every room. */
export async function summarise(choices: Record<string, Record<string, Choice>>, rooms: { id: string; name: string }[], data: StudioData, requests: Record<string, string[]> = {}): Promise<{ room: string; choices: string[] }> {
  const out: string[] = [], names: string[] = [];
  for (const [roomId, list] of Object.entries(choices)) {
    if (!Object.keys(list).length) continue;
    const name = rooms.find((r) => r.id === roomId)?.name ?? roomId;
    names.push(name);
    const json = await loadRoomJson(roomId).catch(() => null);
    for (const [oid, c] of Object.entries(list)) out.push(`${name} › ${json?.objects.find((o) => o.id === oid)?.label ?? 'Drawn area'}: ${describe(c, data, data.typeOf(roomId, oid)?.id)}`.slice(0, 400));
  }
  for (const [roomId, list] of Object.entries(requests)) {
    const name = rooms.find((r) => r.id === roomId)?.name ?? roomId;
    if (list.length && !names.includes(name)) names.push(name);
    for (const r of list) out.push(`${name} › Request: ${r}`.slice(0, 400));
  }
  return { room: names.join(', '), choices: out.slice(0, 60) };
}
