// Showrooms in the admin API (only with FEATURE_SHOWROOMS=1; api/admin/[action].ts calls in here first).
// Roles: super admin (the ADMIN_PASSWORD login, or a 'super' user) sees everything; a showroom admin ('admin' user)
// sees only their showroom: its catalogue configs, branding and leads. Every call is checked here.
//   POST login {email, password}   (no email: the old ADMIN_PASSWORD login, handled by [action].ts = super admin)
//   GET  session -> {..., showrooms: true, user: {role, email, showroomId}}
//   GET  showrooms -> {showrooms, configs, users}  (a showroom admin: only theirs)
//   POST showroom-create {id, name, branding?}  (super; copies the master catalogue as its active config "Catalogue")
//   POST showroom-update {id, name?, branding?}
//   POST user-create {email, password, showroomId}  · POST user-reset {userId, password}  (super)
//   POST config-create {showroomId, name, from: 'master' | <configId>}  copy the master or a config
//   POST config-save-as {showroomId, name, dataset}  · POST config-rename {configId, name}
//   POST config-save {showroomId, name, dataset, overwrite?}  save under a name; an existing name answers 409 {exists}
//        unless overwrite: true (then that config is replaced)   · POST config-delete {configId}  (not the active one: 409)
//   POST config-activate {showroomId, configId}  (configId null: the master showroom serves the master catalogue)
//   GET/PUT dataset?config=<id>  one config (a showroom admin without ?config: their active config)
//   GET  branding?showroom=<id>  what the PDF uses (getBranding)
import { kitsFor } from './kit';
import { adminTimeline } from '../db/history-admin.mjs';
import { deleteLeads, listDeleted, listLeads, purgeLeads, restoreLeads, RESTORE_DAYS } from '../db/leads.mjs';
import { storage } from '../db/storage.mjs';
import * as S from '../db/showrooms.mjs';

export interface ShowroomsCtx {
  db: () => any;
  dbOn: () => boolean;
  /** the old ADMIN_PASSWORD cookie is valid (= super admin) */
  legacyOk: (req: Request) => boolean;
  checkDataset: (d: any) => void;
  masterDataset: (origin: string) => Promise<any>;
  sessionInfo: () => Record<string, unknown>;
  clearLegacyCookie: string;
}
type Who = { role: 'super' | 'admin'; email: string | null; showroomId: string | null; userId: number | null };

const USER_COOKIE = 'eye_user';
const json = (body: unknown, status = 200, headers: Record<string, string> | [string, string][] = {}) => {
  const h = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const [k, v] of Array.isArray(headers) ? headers : Object.entries(headers)) h.append(k, v);
  return new Response(JSON.stringify(body), { status, headers: h });
};
const readCookie = (req: Request, name: string) => {
  const raw = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  return raw ? decodeURIComponent(raw) : undefined;
};
/** HttpOnly, SameSite=Lax; Secure only over https (the live server is also reached over plain http). */
const userCookie = (req: Request, value: string, maxAge: number) =>
  `${USER_COOKIE}=${encodeURIComponent(value)}; Path=/api/admin; HttpOnly; SameSite=Lax${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}; Max-Age=${maxAge}`;

async function who(req: Request, ctx: ShowroomsCtx): Promise<Who | null> {
  if (ctx.legacyOk(req)) return { role: 'super', email: null, showroomId: null, userId: null };
  const token = readCookie(req, USER_COOKIE);
  if (!token || !ctx.dbOn()) return null;
  const u = await S.sessionUser(ctx.db(), token).catch(() => null);
  return u ? { role: u.role, email: u.email, showroomId: u.showroomId, userId: u.id } : null;
}

const body = async (req: Request): Promise<any> => (req.method === 'GET' ? {} : req.json().catch(() => ({})));
const LEAD_ID = /^s_[0-9]{8}_[a-z0-9]{3,10}$/;
const leadIds = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && LEAD_ID.test(x)).slice(0, 2000) : []);

/**
 * A Response when this call is answered here; 'super' when [action].ts should go on as before (caller is super admin);
 * null when [action].ts should go on with its own checks (not logged in here, or the ADMIN_PASSWORD login).
 */
export async function showroomsAdmin(req: Request, action: string | undefined, ctx: ShowroomsCtx): Promise<Response | 'super' | null> {
  try {
    return await route(req, action, ctx);
  } catch (e) {
    if (e instanceof S.ScopeError) return json({ error: e.message }, e.status);
    throw e;
  }
}

async function route(req: Request, action: string | undefined, ctx: ShowroomsCtx): Promise<Response | 'super' | null> {
  const url = new URL(req.url);
  if (action === 'config') return json({ showrooms: true });

  if (action === 'login' && req.method === 'POST') {
    const b = await req.clone().json().catch(() => ({}));
    if (!b.email) return null; // the ADMIN_PASSWORD login
    if (!ctx.dbOn()) return json({ error: 'Email logins need the database.' }, 503);
    const out = typeof b.password === 'string' ? await S.login(ctx.db(), String(b.email), b.password) : null;
    if (!out) { await new Promise((r) => setTimeout(r, 700)); return json({ error: 'Wrong email or password.' }, 401); }
    return json({ ok: true, ...ctx.sessionInfo(), user: out.user }, 200, { 'Set-Cookie': userCookie(req, out.token, S.SESSION_HOURS * 3600) });
  }
  if (action === 'logout') {
    const token = readCookie(req, USER_COOKIE);
    if (token && ctx.dbOn()) await S.logout(ctx.db(), token)?.catch?.(() => {});
    return json({ ok: true }, 200, [['Set-Cookie', ctx.clearLegacyCookie], ['Set-Cookie', userCookie(req, '', 0)]]);
  }

  const w = await who(req, ctx);
  if (action === 'session') {
    if (!w) return json({ ok: false, showrooms: true });
    return json({ ok: true, ...ctx.sessionInfo(), showrooms: true, user: { role: w.role, email: w.email, showroomId: w.showroomId } });
  }
  if (!w) return null; // [action].ts answers "Please log in."

  const isSuper = w.role === 'super';
  const mine = (id: unknown) => { if (!isSuper && id !== w.showroomId) throw new S.ScopeError(403, 'That belongs to another showroom.'); return String(id); };
  const needDb = () => { if (!ctx.dbOn()) throw new S.ScopeError(503, 'Showrooms need the database.'); return ctx.db(); };

  // ----- catalogue: one config, or the master (super admin, no ?config) -----
  if (action === 'dataset') {
    let cfgId: number | null = url.searchParams.get('config') ? Number(url.searchParams.get('config')) : null;
    if (cfgId == null) {
      if (isSuper) return 'super';
      const s = await S.getShowroom(needDb(), w.showroomId);
      if (s.activeConfigId == null) return json({ error: 'This showroom has no catalogue yet. Ask Agneya to copy one.' }, 404);
      cfgId = s.activeConfigId;
    }
    const sql = needDb();
    const c = await S.getConfig(sql, cfgId);
    mine(c.showroomId);
    if (req.method === 'GET') return json(c.dataset, 200, { 'X-Config': String(c.id) });
    if (req.method === 'PUT') {
      const { dataset } = await body(req);
      ctx.checkDataset(dataset);
      const out = await S.saveConfig(sql, c.id, dataset);
      return json({ ok: true, storage: 'local', config: out });
    }
    return json({ error: 'Not found.' }, 404);
  }

  if (action === 'showrooms' && req.method === 'GET') {
    const sql = needDb();
    const only = isSuper ? null : w.showroomId;
    return json({ showrooms: await S.listShowrooms(sql, only), configs: await S.listConfigs(sql, only), users: isSuper ? await S.listUsers(sql) : [], master: S.MASTER });
  }
  if (action === 'branding' && req.method === 'GET') {
    const id = url.searchParams.get('showroom') ?? w.showroomId ?? S.MASTER;
    return json(await S.getBranding(needDb(), mine(isSuper ? id : w.showroomId)));
  }
  if (action === 'showroom-create' && req.method === 'POST') {
    if (!isSuper) return json({ error: 'Only the super admin can add showrooms.' }, 403);
    const sql = needDb(), b = await body(req);
    const s = await S.createShowroom(sql, b);
    const c = await S.createConfig(sql, s.id, 'Catalogue', await ctx.masterDataset(url.origin));
    return json({ ok: true, showroom: await S.setActiveConfig(sql, s.id, c.id), config: c });
  }
  if (action === 'showroom-update' && req.method === 'POST') {
    const b = await body(req);
    return json({ ok: true, showroom: await S.updateShowroom(needDb(), mine(b.id), { name: b.name, branding: b.branding }) });
  }
  if (action === 'user-create' && req.method === 'POST') {
    if (!isSuper) return json({ error: 'Only the super admin can add logins.' }, 403);
    const b = await body(req);
    if (b.showroomId === S.MASTER) return json({ error: 'Agneya staff log in as super admin.' }, 400);
    return json({ ok: true, user: await S.createUser(needDb(), { email: b.email, password: b.password, role: 'admin', showroomId: b.showroomId }) });
  }
  if (action === 'user-reset' && req.method === 'POST') {
    if (!isSuper) return json({ error: 'Only the super admin can reset passwords.' }, 403);
    const b = await body(req);
    await S.resetPassword(needDb(), Number(b.userId), b.password);
    return json({ ok: true });
  }
  if (action === 'config-create' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    const sid = mine(b.showroomId);
    await S.getShowroom(sql, sid);
    let dataset: any;
    if (b.from === 'master' || b.from == null) dataset = await ctx.masterDataset(url.origin);
    else { const src = await S.getConfig(sql, b.from); mine(src.showroomId); dataset = src.dataset; }
    return json({ ok: true, config: await S.createConfig(sql, sid, b.name, dataset) });
  }
  if (action === 'config-save-as' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    const sid = mine(b.showroomId);
    ctx.checkDataset(b.dataset);
    return json({ ok: true, config: await S.createConfig(sql, sid, b.name, b.dataset) });
  }
  if (action === 'config-rename' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    mine((await S.getConfig(sql, b.configId)).showroomId);
    return json({ ok: true, config: await S.renameConfig(sql, Number(b.configId), b.name) });
  }
  if (action === 'config-save' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    const sid = mine(b.showroomId);
    await S.getShowroom(sql, sid);
    ctx.checkDataset(b.dataset);
    const same = await S.configByName(sql, sid, b.name);
    if (same && b.overwrite !== true) return json({ error: `A config called "${same.name}" already exists.`, exists: true, config: same }, 409);
    const config = same ? await S.saveConfig(sql, same.id, b.dataset) : await S.createConfig(sql, sid, b.name, b.dataset);
    return json({ ok: true, config, overwritten: !!same });
  }
  if (action === 'config-delete' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    mine((await S.getConfig(sql, b.configId)).showroomId);
    return json({ ok: true, deleted: await S.deleteConfig(sql, b.configId) });
  }
  if (action === 'config-activate' && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    return json({ ok: true, showroom: await S.setActiveConfig(sql, mine(b.showroomId), b.configId ?? null) });
  }

  // ----- leads: a showroom admin sees only theirs; the super admin also gets each lead's showroom -----
  if (action === 'leads' && req.method === 'GET') {
    if (!ctx.dbOn()) return isSuper ? 'super' : json({ store: 'none', leads: [], deleted: [] });
    const sql = ctx.db();
    const tag = await S.leadShowrooms(sql);
    const want = isSuper ? url.searchParams.get('showroom') : w.showroomId;
    const keep = (l: { id: string }) => !want || (tag[l.id] ?? S.MASTER) === want;
    return json({ store: 'database', leads: (await listLeads(sql)).filter(keep), deleted: (await listDeleted(sql)).filter(keep), restoreDays: RESTORE_DAYS, showroomOf: isSuper ? tag : undefined });
  }
  if (action === 'leads-delete' || action === 'leads-restore' || action === 'leads-purge') {
    if (isSuper) return 'super';
    if (req.method !== 'POST') return json({ error: 'Not found.' }, 404);
    const sql = needDb();
    const ids = [...(await S.leadIdsIn(sql, w.showroomId!, leadIds((await body(req)).ids)))];
    if (!ids.length) return json({ error: 'Choose at least one lead.' }, 400);
    const f = action === 'leads-delete' ? deleteLeads : action === 'leads-restore' ? restoreLeads : purgeLeads;
    return json({ ok: true, changed: await f(sql, ids) });
  }
  if (action === 'client-history' && req.method === 'POST') {
    if (isSuper) return 'super';
    const sql = needDb();
    const b = await body(req);
    const ids = [...(await S.leadIdsIn(sql, w.showroomId!, leadIds(b.ids)))];
    // phone/email reach other showrooms' rooms: used only when a lead of this showroom has them
    const phone = String(b.phone ?? ''), email = String(b.email ?? '');
    const [hit] = ids.length ? await sql`select 1 from leads where id in ${sql(ids)} and (phone = ${phone} or email = ${email}) limit 1` : [];
    if (!ids.length) return json({ rooms: [], designs: [] });
    try { return json(await adminTimeline(sql, storage(), hit ? phone : '', hit ? email : '', ids)); }
    catch { return json({ error: 'Could not read the history of this client.' }, 502); }
  }

  if (action === 'kits' && req.method === 'GET') {
    if (isSuper) return 'super';
    const ids = [...(await S.leadIdsIn(needDb(), w.showroomId!, leadIds((url.searchParams.get('ids') ?? '').split(','))))];
    return json({ kits: ids.length ? await kitsFor(ids).catch(() => []) : [] });
  }

  if (isSuper) return 'super';
  if (action === 'ai-usage') return 'super'; // read-only totals
  return json({ error: 'Not allowed for a showroom admin.' }, 403);
}
