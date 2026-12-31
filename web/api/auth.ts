// Google sign-in for showroom staff (migration 017; db/google.mjs, db/staffSession.mjs, db/staffUsers.mjs).
// Sub-paths /api/auth/<x>, or /api/auth?action=<x> (a host that routes only the file's own path, like Vercel).
//   POST /api/auth/google {credential}  -> {user:{id,email,name,role,picture}} + Set-Cookie eye_staff
//                                          403 {code:'not_allowed'} · 401 {code:'bad_token'}
//   GET  /api/auth/me                   -> {user} | 401 {code:'signed_out'} (with a database: still approved?)
//   POST /api/auth/logout               -> {ok:true}, cookie cleared
//   GET  /api/auth/staff                -> {staff:[{id,name,email,role,disabled,createdAt,lastSeenAt}]} (admin, super)
//   POST /api/auth/staff {name,email,role}                         -> {person} (super; 409 when the email is on the team)
//   POST /api/auth/staff?action=update {id,name?,role?,disabled?}  -> {person} (super; also ?action=staff-update)
//   GET  /api/auth/history[?all=1]      -> {visitors:[{lead, rooms, designs, staffName?}]} (all: admin, super)
//   POST /api/auth/score {leadId, score, note?, suggested?, signals?} -> {ok:true}
//   GET  /api/auth/pictures?group=&person=&offset= -> {counts, people, items, more} (admin, super)
//   GET  /api/auth/pictures?story=<id>  -> {visitor, phone, room, originalUrl, items} (admin, super)
//   GET  /api/auth/pictures?stats=7|30|90|0 -> analytics of those pictures (admin, super)
//   GET  /api/auth/pictures?log=7|30|90|0&kind=&offset= -> failed pictures and parts (admin, super)
//   GET  /api/auth/quota                -> {limited, limit, used, left} (GUEST ACCESS: "2 free designs left")
//   GET/POST /api/auth/guest-settings {limit} -> {limit} (free AI designs per guest; GET admin+super, POST super)
// GUEST ACCESS (migration 020): a Google account with no role becomes a 'guest' (db/staffUsers.mjs signInPerson).
// Without DATABASE_URL (Vercel): only the super admins (env SUPER_ADMINS) sign in, uid null; history is empty.
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { verifyGoogleToken } from '../db/google.mjs';
import { readStaff, sessionCookie, clearCookie, type StaffSession } from '../db/staffSession.mjs';
import { can } from '../db/roles.mjs';
import { signInPerson, stillAllowed, listStaff, addStaff, updateStaff, staffHistory, scoreLead, missing, quotaOf, guestSettings, saveGuestSettings, pictureHistory, pictureStory, pictureStats, pictureLog } from '../db/staffUsers.mjs';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
let pool: any;
const dbOn = () => !!process.env.DATABASE_URL;
const db = () => (dbOn() ? (pool ??= connect()) : null);
const hits = new Map<string, { n: number; t: number }>();
const pictures = new Map<string, string>();   // email -> Google picture (the cookie stays small)
// GUEST ACCESS: per-IP sign-in limits (an expo stand or a phone network can share one address, so they are generous)
const signIns = new Map<string, { n: number; t: number }>();
const over = (key: string, max: number, windowMs: number) => {
  const now = Date.now(), h = signIns.get(key);
  if (signIns.size > 20000) signIns.clear();
  if (!h || now - h.t > windowMs) { signIns.set(key, { n: 1, t: now }); return false; }
  return ++h.n > max;
};
const envInt = (k: string, d: number) => { const n = Number(process.env[k]); return Number.isInteger(n) && n > 0 ? n : d; };
const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();

function guard(req: Request): Response | null {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 120) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  return null;
}
const route = (req: Request) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/auth\/?/, '').split('/').filter(Boolean);
  const action = url.searchParams.get('action') || '';
  if (parts[0]) return { what: parts[0], action };
  if (action === 'staff-update') return { what: 'staff', action: 'update' };
  return { what: action, action: '' };
};
// CLIENT PHONE (migration 019): the person's own phone (admin > Staff), used for a client's own lead + WhatsApp share
const userOut = (u: StaffSession & { phone?: string | null; workspace?: string; manages?: boolean }) => ({ ...(process.env.FEATURE_SHOWROOMS === '1' && u.workspace ? { workspace: u.workspace, manages: !!u.manages } : {}), id: u.uid ?? null, email: u.email, name: u.name, role: u.role, picture: pictures.get(u.email) ?? null, phone: u.phone ?? null });
const signedOut = (req: Request) => json({ error: 'Please sign in.', code: 'signed_out' }, 401, { 'Set-Cookie': clearCookie(req) });
const onlySuper = () => json({ error: 'Only a super admin can do that.' }, 403);

/** The signed-in person, re-checked against the database when there is one; null = signed out. */
async function me(req: Request): Promise<StaffSession | null> {
  const s = readStaff(req);
  if (!s) return null;
  return stillAllowed(db(), s);
}

async function body(req: Request): Promise<any> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return null;
  const raw = await req.text();
  if (raw.length > 20_000) return null;
  try { const b = JSON.parse(raw); return b && typeof b === 'object' ? b : null; } catch { return null; }
}

async function handle(req: Request): Promise<Response> {
  const g = guard(req); if (g) return g;
  const { what, action } = route(req);
  const post = req.method === 'POST';

  if (what === 'google' && post) {
    if (over('in:' + ipOf(req), envInt('SIGNIN_PER_IP_10MIN', 60), 10 * 60_000)) return json({ error: 'Too many sign-ins from this network. Please wait a few minutes.', code: 'busy' }, 429);
    const b = await body(req);
    let who;
    try { who = await verifyGoogleToken(b?.credential); } catch (e: any) {
      if (e?.code !== 'bad_token') console.error('google sign-in:', e?.message);
      return json({ error: 'Sign-in failed. Please try again.', code: 'bad_token' }, 401);
    }
    // was: const user = await signInPerson(db(), who);
    const user = await signInPerson(db(), who, { canCreate: () => !over('new:' + ipOf(req), envInt('GUESTS_PER_IP_HOUR', 30), 60 * 60_000) });
    if (!user) return json({ error: 'Not allowed, ask your admin.', code: 'not_allowed' }, 403);
    if (who.picture) { pictures.set(user.email, who.picture); if (pictures.size > 2000) pictures.clear(); }
    return json({ user: userOut(user) }, 200, { 'Set-Cookie': sessionCookie(req, user) });
  }
  if (what === 'logout' && post) return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(req) });

  if (what === 'me' && req.method === 'GET') {
    const u = await me(req);
    return u ? json({ user: userOut(u) }) : signedOut(req);
  }

  if (what === 'staff') {
    const u = await me(req);
    if (!u) return signedOut(req);
    // was (a deny-list; a guest would have passed): u.role !== 'staff' && u.role !== 'client' / u.role === 'staff' || u.role === 'client'
    if (!dbOn()) return req.method === 'GET' && can(u.role, 'openAdmin') ? json({ staff: [] }) : json({ error: 'The team list needs the database.' }, 503);
    if (req.method === 'GET') return !can(u.role, 'openAdmin') ? json({ error: 'Only an admin can see the team.' }, 403) : json({ staff: await listStaff(db()) });
    if (!post) return json({ error: 'Not found.' }, 404);
    if (!can(u.role, 'manageTeam')) return onlySuper();
    const b = await body(req);
    if (!b) return json({ error: 'Send JSON.' }, 400);
    if (action === 'update') return json({ person: await updateStaff(db(), u, { id: b.id, name: b.name, role: b.role, disabled: typeof b.disabled === 'boolean' ? b.disabled : undefined, imageLimit: 'imageLimit' in b ? b.imageLimit : undefined, phone: 'phone' in b ? b.phone : undefined, resetCount: b.resetCount === true }) });
    return json({ person: await addStaff(db(), { name: b.name, email: b.email, role: b.role ?? 'staff', imageLimit: b.imageLimit, phone: b.phone }) });
  }

  // GUEST ACCESS: this person's free AI pictures ("2 free designs left" next to Generate)
  if (what === 'quota' && req.method === 'GET') {
    const u = await me(req);
    if (!u) return signedOut(req);
    const q = await quotaOf(db(), u);
    return json({ limited: q.limited, limit: q.limit, used: q.used, left: q.left });
  }
  if (what === 'guest-settings') {
    const u = await me(req);
    if (!u) return signedOut(req);
    if (!can(u.role, 'openAdmin')) return json({ error: 'Only an admin can see this.' }, 403);
    if (!dbOn()) return json({ error: 'Guest settings need the database.' }, 503);
    if (req.method === 'GET') return json(await guestSettings(db()));
    if (!post) return json({ error: 'Not found.' }, 404);
    if (!can(u.role, 'manageTeam')) return onlySuper();
    const b = await body(req);
    return json(await saveGuestSettings(db(), { limit: b?.limit }));
  }

  if (what === 'history' && req.method === 'GET') {
    const u = await me(req);
    if (!u) return signedOut(req);
    if (!dbOn()) return json({ visitors: [] });
    const all = new URL(req.url).searchParams.get('all') === '1' && can(u.role, 'seeAllHistory');
    return json({ visitors: await staffHistory(db(), storage(), u.uid, all) });
  }

  // admin > History: the AI pictures made by the team, clients, guests and visitors
  if (what === 'pictures' && req.method === 'GET') {
    const u = await me(req);
    if (!u) return signedOut(req);
    if (!can(u.role, 'seeAllHistory')) return json({ error: 'Only an admin can see this.' }, 403);
    if (!dbOn()) return json({ error: 'Picture history needs the database.' }, 503);
    const q = new URL(req.url).searchParams;
    // ?stats=<7|30|90|0>: the analytics
    if (q.has('stats')) return json(await pictureStats(db(), { days: Number(q.get('stats')) }));
    // ?log=<days>: pictures that failed, missed a part or met a model error
    if (q.has('log')) return json(await pictureLog(db(), storage(), { kind: q.get('kind') ?? 'all', days: Number(q.get('log')), offset: Number(q.get('offset') ?? 0) }));
    // ?story=<picture id>: the whole story of that picture's room
    if (q.has('story')) { const s = await pictureStory(db(), storage(), q.get('story')); return s ? json(s) : json({ error: 'That picture is not available any more.' }, 404); }
    return json(await pictureHistory(db(), storage(), { group: q.get('group') ?? 'team', person: q.get('person'), offset: Number(q.get('offset') ?? 0) }));
  }

  if (what === 'score' && post) {
    const u = await me(req);
    if (!u) return signedOut(req);
    // was: if (u.role === 'client') return ...
    if (!can(u.role, 'scoreVisit')) return json({ error: 'Only staff can score a visit.' }, 403);   // the score sheet is staff-only
    if (!dbOn()) return json({ error: 'Scores need the database.' }, 503);
    const b = await body(req);
    if (!b) return json({ error: 'Send JSON.' }, 400);
    const ok = await scoreLead(db(), u, { leadId: b.leadId, score: b.score, note: b.note, suggested: b.suggested, signals: b.signals });
    return ok ? json({ ok: true }) : json({ error: 'Unknown visitor.' }, 404);
  }

  return json({ error: 'Not found.' }, 404);
}

async function safe(req: Request): Promise<Response> {
  try {
    return await handle(req);
  } catch (e: any) {
    if (e?.status && e.status < 500) return json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status);
    if (e?.status === 503 || missing(e)) return json({ error: e?.status === 503 ? e.message : 'Not set up on this server yet.' }, 503);
    console.error('auth:', e?.message);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}

export const GET = safe;
export const POST = safe;
