// Staff mode: staff-only buttons (new visitor, finish visit) show only for staff. On when
//   (a) an admin is logged in on this device (GET /api/admin/session; the cookie is HttpOnly), or
//   (b) the staff PIN was accepted by the server (POST /api/staff): remembered here for 12 hours or until "Leave staff mode".
// It only changes which buttons show; visitors get the same app otherwise.
import { useEffect, useSyncExternalStore } from 'react';

const KEY = 'eye_staff';
const HOURS = 12;
let admin = false;
let pinUntil = readUntil();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function readUntil(): number {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return typeof v?.until === 'number' && v.until > Date.now() ? v.until : 0; } catch { return 0; }
}
export const isStaff = () => admin || pinUntil > Date.now();
export const staffByAdmin = () => admin;

export function useStaff(): boolean {
  useEffect(() => { void checkAdmin(); }, []);
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, isStaff);
}

let checked: Promise<void> | null = null;
/** Ask the server once per page load whether an admin is logged in here (works with or without showrooms). */
export function checkAdmin(): Promise<void> {
  return (checked ??= fetch('/api/admin/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j?.ok) { admin = true; emit(); } })
    .catch(() => {}));
}

export type PinResult = { ok: true } | { ok: false; error: string; code?: string };
export async function pinSetUp(): Promise<boolean | null> {
  try { const r = await fetch('/api/staff', { cache: 'no-store' }); if (!r.ok) return null; return !!(await r.json()).pin; } catch { return null; }
}
export async function enterPin(pin: string): Promise<PinResult> {
  try {
    const r = await fetch('/api/staff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return { ok: false, error: j.error || 'Could not check the PIN.', code: j.code };
  } catch { return { ok: false, error: 'No connection. Connect to the internet and try again.' }; }
  pinUntil = Date.now() + HOURS * 3600e3;
  try { localStorage.setItem(KEY, JSON.stringify({ until: pinUntil })); } catch { /* private mode: this page only */ }
  emit();
  return { ok: true };
}
export function leaveStaff() {
  pinUntil = 0;
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
  emit();
}
// the 12 hours can run out while the page is open
if (typeof window !== 'undefined') window.setInterval(() => { if (pinUntil && pinUntil <= Date.now()) { pinUntil = 0; emit(); } }, 60e3);
