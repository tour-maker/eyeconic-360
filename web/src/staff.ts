// Staff mode: staff-only buttons (new visitor, finish visit, sign out) show only for staff. On when
//   (a) an admin is logged in on this device (GET /api/admin/session; the cookie is HttpOnly), or
//   (b) a staff / admin / super admin phone or email was entered in the visitor details form (checkStaff): the server
//       says so (POST /api/staff), or, offline, the salted hash list of this workspace's people kept on the device
//       (GET /api/staff?hashes=1, refreshed when online; never their plain phone/email). Remembered for 12 hours or until
//       "Leave staff mode". Their details are not saved as a lead.
// With FEATURE_SHOWROOMS off there are no people, so only (a) works.
import { useEffect, useSyncExternalStore } from 'react';
import { showroomSlug } from './showroom';
import { signedIn, useAuth } from './auth';

const KEY = 'eye_staff';
const HASHES = 'eye_staff_hashes';
const HOURS = 12;
let admin = false;
let until = readUntil();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
useAuth.subscribe((s, prev) => { if (s.user !== prev.user) emit(); });

function readUntil(): number {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return typeof v?.until === 'number' && v.until > Date.now() ? v.until : 0; } catch { return 0; }
}
// a showroom staff member signed in with Google (auth.ts) counts as staff too
export const isStaff = () => admin || until > Date.now() || signedIn();
export const staffByAdmin = () => admin;
export const staffName = (): string | null => { try { return JSON.parse(localStorage.getItem(KEY) || 'null')?.name ?? null; } catch { return null; } };

export function useStaff(): boolean {
  useEffect(() => { void checkAdmin(); void refreshHashes(); }, []);
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, isStaff);
}

let checked: Promise<void> | null = null, checkedAt = 0;
/** Ask the server whether an admin is logged in here (works with or without workspaces). A "no" is asked again after
 *  5 s when a screen mounts or the tab comes back (an admin may log in in another tab after this page loaded). */
export function checkAdmin(): Promise<void> {
  if (checked && (admin || Date.now() - checkedAt < 1000)) return checked;
  checkedAt = Date.now();
  return (checked = fetch('/api/admin/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j?.ok) { admin = true; emit(); } })
    .catch(() => {}));
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !admin) void checkAdmin(); });

const normPhone = (p: string) => { const d = p.replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
const normEmail = (e: string) => e.trim().toLowerCase();
async function sha256(s: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

let refreshing: Promise<void> | null = null;
/** Keep this workspace's salted staff hashes on the device (for offline recognition). Once per page load. */
export function refreshHashes(): Promise<void> {
  const sr = showroomSlug();
  return (refreshing ??= fetch(`/api/staff?hashes=1${sr ? `&showroom=${sr}` : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j || !Array.isArray(j.hashes)) return;
      try { j.salt ? localStorage.setItem(HASHES, JSON.stringify({ salt: j.salt, hashes: j.hashes, showroom: sr ?? null })) : localStorage.removeItem(HASHES); } catch { /* blocked */ }
    })
    .catch(() => {}));
}
async function offlineMatch(phone: string, email: string): Promise<boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(HASHES) || 'null');
    if (!v?.salt || !Array.isArray(v.hashes) || (v.showroom ?? null) !== (showroomSlug() ?? null) || !crypto?.subtle) return false;
    const set = new Set<string>(v.hashes), ph = normPhone(phone), em = normEmail(email);
    return (!!ph && set.has(await sha256(`${v.salt}|p:${ph}`))) || (!!em && set.has(await sha256(`${v.salt}|e:${em}`)));
  } catch { return false; }
}

function turnOn(name: string | null) {
  until = Date.now() + HOURS * 3600e3;
  try { localStorage.setItem(KEY, JSON.stringify({ until, name })); } catch { /* private mode: this page only */ }
  emit();
}

/** Details form: are these a staff member's? If so staff mode turns on here (and the caller saves no lead). */
export async function checkStaff(phone: string, email: string): Promise<boolean> {
  try {
    const sr = showroomSlug();
    const r = await fetch('/api/staff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, email, ...(sr ? { showroom: sr } : {}) }), signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const j = await r.json().catch(() => ({}));
      if (j.staff) { turnOn(typeof j.name === 'string' ? j.name : null); return true; }
      return false;
    }
  } catch { /* offline: the hash list below */ }
  if (await offlineMatch(phone, email)) { turnOn(null); return true; }
  return false;
}

export function leaveStaff() {
  until = 0;
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
  emit();
}
// the 12 hours can run out while the page is open
if (typeof window !== 'undefined') window.setInterval(() => { if (until && until <= Date.now()) { until = 0; emit(); } }, 60e3);
