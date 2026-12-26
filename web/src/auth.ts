// Showroom staff sign-in (Google Identity Services -> POST /api/auth/google, HttpOnly cookie set by the server).
// The signed-in staff member is kept on this device ('eye_staff_user'), so the studio keeps working OFFLINE; when online
// it is refreshed with GET /api/auth/me and signed out only on an explicit 401 from the server (never on network errors).
// Also here: the staff home's "My history" (GET /api/auth/history, cached for offline) and the end-of-visit lead score
// (POST /api/auth/score, queued on the device and sent again when back online; it never blocks the visit ending).
import { can } from '../db/roles.mjs';
import { create } from 'zustand';
import { showroomSlug } from './showroom';

// GUEST ACCESS: 'guest' = anyone who signed in with Google and had no role (live-demo QR, 20 free AI designs)
export type Role = 'guest' | 'client' | 'staff' | 'admin' | 'super';
export interface StaffUser { id: number | null; email: string; name: string; role: Role; picture: string | null; /** CLIENT PHONE: their own phone (admin > Staff) */ phone?: string | null; /** a customer workspace's own person: their workspace link, and whether they manage it */ workspace?: string; manages?: boolean }
export type Score = 'hot' | 'warm' | 'cold';
export interface HistLead { id: string | number; name: string; phone: string; email: string; createdAt: string; updatedAt: string; score?: Score | null; scoreNote?: string | null; scoredAt?: string | null }
// rooms: same shape as AiRoom (aiClient.ts); kept loose here so this module stays light
export interface HistVisitor { lead: HistLead; rooms: any[]; designs: any[] }

export const GOOGLE_CLIENT_ID = '1073758307060-ilmob1ql8dcpq9qp10tpqsn1evs9qodt.apps.googleusercontent.com';
export const GSI_SRC = 'https://accounts.google.com/gsi/client';
const USER_KEY = 'eye_staff_user';
const HIST_KEY = 'eye_staff_history';
const QUEUE_KEY = 'eye_score_queue';

// One-time clean-up on the first version with Google sign-in: the old staff mode (admin-cookie / phone recognition,
// 'eye_staff' + its offline hash list) must never let anyone past the sign-in screen, so old devices forget it.
import { authFetch } from './authFetch';
const GATE = 'eye_gate';
try {
  if (localStorage.getItem(GATE) !== '1') {
    for (const k of ['eye_staff', 'eye_staff_hashes']) localStorage.removeItem(k);
    localStorage.setItem(GATE, '1');
  }
} catch { /* storage blocked: nothing kept to clear */ }

const readJson = <T,>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const writeJson = (k: string, v: unknown) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const validUser = (u: any): StaffUser | null => (u && typeof u.email === 'string' && typeof u.name === 'string' && ['guest', 'client', 'staff', 'admin', 'super'].includes(u.role)
  ? { id: typeof u.id === 'number' ? u.id : null, email: u.email, name: u.name, role: u.role, picture: typeof u.picture === 'string' ? u.picture : null, phone: typeof u.phone === 'string' && /^\d{10}$/.test(u.phone) ? u.phone : null,
    ...(typeof u.workspace === 'string' && /^[a-z0-9][a-z0-9-]{1,39}$/.test(u.workspace) ? { workspace: u.workspace, manages: u.manages === true } : {}) } : null);

interface AuthState {
  user: StaffUser | null;
  /** staff home on show (true) or a visitor's flow (false) */
  home: boolean;
  /** end-of-visit score sheet open */
  scoring: boolean;
  /** a visitor reopened from My history: the start screen opens their History sheet once */
  reopenEarlier: boolean;
  history: HistVisitor[];
  historyLoaded: boolean;
  /** GUEST ACCESS: this person's free AI pictures (GET /api/auth/quota); null = not known yet / no limit */
  quota: Quota | null;
}
export interface Quota { limited: boolean; limit: number | null; used: number; left: number | null }
export const useAuth = create<AuthState>(() => ({
  user: validUser(readJson(USER_KEY, null)),
  home: true,
  scoring: false,
  reopenEarlier: false,
  history: readJson<{ email: string; visitors: HistVisitor[] } | null>(HIST_KEY, null)?.visitors ?? [],
  historyLoaded: false,
  quota: null,
}));
export const signedIn = () => !!useAuth.getState().user;
export const canAdmin = (u: StaffUser | null) => can(u?.role, 'openAdmin');
/** A Client (role 'client'): no staff home, no visitor details form, no staff menu items; their own work only (clientHome.ts). */
// was: export const isClient = (u: StaffUser | null | undefined) => u?.role === 'client';
// GUEST ACCESS: a guest is their own visitor too (no staff home / menu / score sheet, their own History)
export const isClient = (u: StaffUser | null | undefined) => can(u?.role, 'ownVisitor');
/** A guest (live-demo QR): their details form first (name + mobile), the 2-choice home, 20 free AI designs. */
export const isGuest = (u: StaffUser | null | undefined) => u?.role === 'guest';
// was: export const PHONE_360EYE = '+91 70963 60360'; export const PHONE_360EYE_DIGITS = '917096360360';
export { PHONE_360EYE, PHONE_360EYE_DIGITS } from '../db/contact.mjs';   // the one place: db/contact.mjs

/** GUEST ACCESS: the free AI pictures left (server count). Never throws; offline keeps the last answer. */
export async function loadQuota(): Promise<Quota | null> {
  const u = useAuth.getState().user;
  if (!u || !navigator.onLine) return useAuth.getState().quota;
  try {
    const r = await authFetch('quota', { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return useAuth.getState().quota;
    const j = await r.json();
    const q: Quota = { limited: !!j.limited, limit: typeof j.limit === 'number' ? j.limit : null, used: Number(j.used) || 0, left: typeof j.left === 'number' ? j.left : null };
    if (useAuth.getState().user?.email === u.email) useAuth.setState({ quota: q });
    return q;
  } catch { return useAuth.getState().quota; }
}

// GUEST ACCESS: the QR link (?src=qr) is remembered on this device and sent with the guest's lead (admin: where leads came from)
const SRC_KEY = 'eye_src';
try { const src = new URLSearchParams(location.search).get('src'); if (src && /^[a-z0-9_-]{1,20}$/i.test(src)) localStorage.setItem(SRC_KEY, src.toLowerCase()); } catch { /* blocked */ }
export const leadRef = (): string | null => { try { return localStorage.getItem(SRC_KEY); } catch { return null; } };

/** A workspace's own person on the plain studio address is taken to their workspace's link: its look, logo and
 *  catalogue. Only from "/": other links (a shared design, another workspace's link) open as they are. */
function openOwnWorkspace(u: StaffUser | null) {
  if (u?.workspace && !showroomSlug() && location.pathname === '/' && !location.search) location.replace(`/s/${u.workspace}/`);
}

function setUser(user: StaffUser | null) {
  writeJson(USER_KEY, user);
  if (!user) writeJson(HIST_KEY, null);
  useAuth.setState({ user, home: true, quota: null, ...(user ? {} : { history: [], historyLoaded: false }) });
  openOwnWorkspace(user);
}

/** Google's credential -> the server. Returns an error line for the sign-in screen, or null when signed in. */
export async function signInWithCredential(credential: string): Promise<string | null> {
  try {
    const r = await authFetch('google', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { const u = validUser(j.user); if (u) { setUser(u); return null; } return 'Sign-in failed. Please try again.'; }
    if (r.status === 403) return 'Not allowed, ask your admin.';
    return 'Sign-in failed. Please try again.';
  } catch { return navigator.onLine ? 'Could not reach the server. Please try again.' : 'Connect to the internet to sign in the first time.'; }
}

/** HISTORY AFTER REFRESH: the first GET /api/auth/me of this page load (the saved session checked with the server).
 *  Resolves at once when nobody is saved or offline; never rejects. */
export let authReady: Promise<void> = Promise.resolve();

/** Online: ask the server who is signed in. Only an explicit 401 signs out; offline / errors keep the saved user. */
export async function refreshMe(): Promise<void> {
  if (!useAuth.getState().user || !navigator.onLine) return;
  try {
    const r = await authFetch('me', { credentials: 'same-origin', cache: 'no-store' });
    if (r.status === 401) { setUser(null); return; }
    if (!r.ok) return;
    const u = validUser((await r.json().catch(() => ({}))).user);
    if (u) { writeJson(USER_KEY, u); useAuth.setState({ user: u }); openOwnWorkspace(u); }
  } catch { /* offline: stay signed in */ }
}

export async function signOut(): Promise<void> {
  void authFetch('logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  try { (window as any).google?.accounts?.id?.disableAutoSelect?.(); } catch { /* not loaded */ }
  setUser(null);
}

/** My history: this staff member's visitors, newest first (cached on the device so it shows offline). */
/** HISTORY AFTER REFRESH: the copy of My history kept on this device for this email only (never another person's). */
export function cachedHistory(email: string | undefined): HistVisitor[] {
  const c = readJson<{ email: string; visitors: HistVisitor[] } | null>(HIST_KEY, null);
  return c && email && c.email === email && Array.isArray(c.visitors) ? c.visitors : [];
}
let historySeq = 0;
export async function loadHistory(): Promise<void> {
  const u = useAuth.getState().user;
  if (!u) return;
  const cached = readJson<{ email: string; visitors: HistVisitor[] } | null>(HIST_KEY, null);
  if (cached && cached.email !== u.email) { writeJson(HIST_KEY, null); useAuth.setState({ history: [] }); }
  if (!navigator.onLine) { useAuth.setState({ historyLoaded: true }); return; }
  // HISTORY AFTER REFRESH: the session check first (a reload), only the newest request counts, still the same person
  const seq = ++historySeq;
  await Promise.race([authReady, new Promise((r) => setTimeout(r, 4000))]);
  const stale = () => seq !== historySeq || useAuth.getState().user?.email !== u.email;
  if (stale()) return;
  try {
    const r = await authFetch('history', { credentials: 'same-origin', cache: 'no-store' });
    if (stale()) return;
    if (r.status === 401) { setUser(null); return; }
    if (!r.ok) throw new Error('x');
    const j = await r.json();
    const visitors: HistVisitor[] = (Array.isArray(j?.visitors) ? j.visitors : []).filter((v: any) => v?.lead)
      .map((v: any) => ({ lead: v.lead, rooms: Array.isArray(v.rooms) ? v.rooms : [], designs: Array.isArray(v.designs) ? v.designs : [] }))
      .sort((a: HistVisitor, b: HistVisitor) => (b.lead.updatedAt || b.lead.createdAt || '').localeCompare(a.lead.updatedAt || a.lead.createdAt || ''));
    if (stale()) return;
    // HISTORY AFTER REFRESH: an empty answer never replaces this person's non-empty copy (kept on the device)
    if (!visitors.length && cachedHistory(u.email).length) { useAuth.setState({ historyLoaded: true }); return; }
    writeJson(HIST_KEY, { email: u.email, visitors });
    useAuth.setState({ history: visitors, historyLoaded: true });
  } catch { if (!stale()) useAuth.setState({ historyLoaded: true }); }
}

// ---- lead score (end of visit) ----
export interface ScoreBody { leadId: string; score: Score; note?: string; suggested?: Score; signals?: Record<string, unknown> }
export interface Signals { versions: number; rooms: number; kit: boolean; wa: boolean; returning: boolean; minutes: number }

/** Suggested lead score. One point up each for: 3+ versions, the PDF kit made or a WhatsApp share, 2+ rooms, a returning
 *  visitor (had earlier work), a visit of 10+ minutes. One point down when the visit lasted under 2 minutes.
 *  Hot = 3 points or more, Warm = 1-2, Cold = 0 or less. */
export function suggestScore(s: Signals): { score: Score; points: number; reason: string } {
  const why: string[] = [];
  let points = 0;
  if (s.versions >= 3) { points++; why.push(`${s.versions} versions`); }
  if (s.kit || s.wa) { points++; why.push(s.kit && s.wa ? 'kit made and shared on WhatsApp' : s.kit ? 'PDF kit made' : 'shared on WhatsApp'); }
  if (s.rooms >= 2) { points++; why.push(`${s.rooms} rooms`); }
  if (s.returning) { points++; why.push('returning visitor'); }
  if (s.minutes >= 10) { points++; why.push(`${Math.round(s.minutes)} min visit`); }
  if (s.minutes < 2) { points--; why.push('visit under 2 min'); }
  const score: Score = points >= 3 ? 'hot' : points >= 1 ? 'warm' : 'cold';
  return { score, points, reason: why.length ? why.join(', ') : 'little activity in this visit' };
}

async function postScore(b: ScoreBody): Promise<boolean> {
  try {
    const r = await authFetch('score', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    return r.ok || (r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 408 && r.status !== 429);   // a bad request is not retried forever
  } catch { return false; }
}
/** Never blocks: sent in the background; a failure is queued on the device and sent again when back online. */
export function saveScore(b: ScoreBody) {
  void postScore(b).then((ok) => { if (!ok) writeJson(QUEUE_KEY, [...readJson<ScoreBody[]>(QUEUE_KEY, []), b].slice(-200)); });
}
let flushing = false;
export async function flushScores() {
  if (flushing || !navigator.onLine) return;
  const q = readJson<ScoreBody[]>(QUEUE_KEY, []);
  if (!q.length) return;
  flushing = true;
  const left: ScoreBody[] = [];
  for (const b of q) if (!(await postScore(b))) left.push(b);
  writeJson(QUEUE_KEY, left.length ? left : null);
  flushing = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void refreshMe(); void flushScores(); });
  // DISABLED: history-after-refresh (was) void refreshMe();
  authReady = refreshMe();   // History waits for this (at most a few seconds) before asking the server
  void flushScores();
}

/** Load Google Identity Services once. */
let gsi: Promise<any> | null = null;
export function loadGsi(): Promise<any> {
  return (gsi ??= new Promise((res, rej) => {
    if ((window as any).google?.accounts?.id) return res((window as any).google);
    const s = document.createElement('script');
    s.src = GSI_SRC; s.async = true; s.defer = true;
    s.onload = () => ((window as any).google?.accounts?.id ? res((window as any).google) : rej(new Error('gsi')));
    s.onerror = () => { gsi = null; rej(new Error('gsi')); };
    document.head.appendChild(s);
  }));
}
