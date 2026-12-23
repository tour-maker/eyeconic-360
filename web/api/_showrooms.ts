// Showrooms in the admin API (only with FEATURE_SHOWROOMS=1; api/admin/[action].ts calls in here first).
// Roles: super admin (the ADMIN_PASSWORD login, or a 'super' user) sees everything; a showroom admin ('admin' user)
// sees only their showroom: its catalogue configs, branding and leads. Every call is checked here.
//   POST login {email, password}   (no email: the old ADMIN_PASSWORD login, handled by [action].ts = super admin)
//   GET  session -> {..., showrooms: true, user: {role, email, showroomId}}
//   GET  showrooms -> {showrooms, configs, users}  (a showroom admin: only theirs)
//   (The UI calls a showroom a "Workspace"; the tables and actions keep the old name.)
//   POST showroom-create {id?, name, branding?, owner: {name, phone?, email, password?}}  (super; copies the master
//        catalogue as its active config "Catalogue"; the owner gets an admin login: their password, or a temporary one
//        answered once as tempPassword)
//   POST showroom-update {id, name?, branding?}   (branding.layout = {primary:[category ids], secondary:[ids]} picks the categories visitors see)
//   POST showroom-owner {id, name?, phone?, email?}  (super; edits the workspace owner's login details)
//   POST user-create {name, phone?, email?, role: staff|admin|super, showroomId, password?}  super: any role; a workspace
//        admin: only staff of their own workspace. admin/super without a password get a tempPassword (answered once).
//   POST user-update {userId, name?, phone?, email?} · POST user-delete {userId}  (a workspace admin: their staff only)
//   POST user-reset {userId, password}  (super)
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
  /** the verified Google session (eye_staff) of this request; what it may do is read from the database */
  googleSession: (req: Request) => { uid: number | null; email: string } | null;
  checkDataset: (d: any) => void;
  masterDataset: (origin: string) => Promise<any>;
  /** store one WebP picture under studio/catalogue/<path> (same as the admin 'preview' action) */
  savePhoto: (path: string, base64: string) => Promise<void>;
  sessionInfo: () => Record<string, unknown>;
  clearLegacyCookie: string;
}
type Who = { role: 'super' | 'admin' | 'staff' | 'editor'; email: string | null; showroomId: string | null; userId: number | null; google?: boolean };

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
  if (!ctx.dbOn()) return null;
  const u = token ? await S.sessionUser(ctx.db(), token).catch(() => null) : null;
  if (u) return { role: u.role, email: u.email, showroomId: u.showroomId, userId: u.id };
  // workspace owners and editors may also sign in with Google: same rights as their email login, their workspace only
  const g = ctx.googleSession(req);
  const m = g ? await S.googleMember(ctx.db(), g.uid, g.email).catch(() => null) : null;
  return m ? { role: m.role, email: m.email, showroomId: m.showroomId, userId: m.id, google: true } : null;
}

/** ids (categories, types, variants, colours, ...) present in the old dataset's categories but missing from the new one. */
function collectIds(node: unknown, out: Set<string>) {
  if (Array.isArray(node)) { for (const n of node) collectIds(n, out); return; }
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (typeof o.id === 'string' || typeof o.id === 'number') out.add(String(o.id));
    for (const v of Object.values(o)) collectIds(v, out);
  }
}
export function removedIds(before: any, after: any): string[] {
  const a = new Set<string>(), b = new Set<string>();
  collectIds(before?.categories, a); collectIds(after?.categories, b);
  return [...a].filter((id) => !b.has(id));
}

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
class TempleError extends Error { constructor(public status: number, m: string) { super(m); } }

/** "Add temple": append ONE new type (with one variant) to a workspace's active catalogue copy. Add-only by construction:
 *  it reads the copy, adds, saves; nothing existing is touched. Used by the workspace admin and by editors. */
async function addTemple(ctx: ShowroomsCtx, sql: any, showroomId: string, b: any, saveCopy: (id: number, d: any) => Promise<unknown>) {
  const name = clip(b.name, 80);
  if (name.length < 2) throw new TempleError(400, 'Enter the temple name.');
  const s = await S.getShowroom(sql, showroomId);
  if (s.activeConfigId == null) throw new TempleError(404, 'This workspace has no catalogue yet. Ask 360Eye to copy one.');
  const cfg = await S.getConfig(sql, s.activeConfigId);
  const d = structuredClone(cfg.dataset);
  const cats: any[] = Array.isArray(d.categories) ? d.categories : [];
  const cat = cats.find((c) => c.id === b.categoryId && Array.isArray(c.types)) ?? cats.find((c) => Array.isArray(c.types));
  if (!cat) throw new TempleError(409, 'This catalogue has no category to add to.');
  const taken = new Set<string>(); collectIds(d.categories, taken);
  const uniq = (base: string) => { let id = base || 'temple', n = 2; while (taken.has(id)) id = `${base || 'temple'}-${n++}`; taken.add(id); return id; };
  const typeId = uniq(slugify(name)), varId = uniq(slugify(name) + '-1');

  let preview = '';
  if (b.photo != null && b.photo !== '') {
    const m = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.photo));
    if (!m) throw new TempleError(400, 'Send the photo as a WebP image.');
    if (m[1].length > 1_400_000) throw new TempleError(413, 'That photo is too large (max 1 MB).');
    const path = `previews/temples/${showroomId}/${typeId}.webp`;
    await ctx.savePhoto(path, m[1]);
    preview = `${path}?v=${Date.now().toString(36)}`;
  }
  const colours = (Array.isArray(b.colours) ? b.colours : []).slice(0, 8).filter((c: any) => /^#[0-9a-fA-F]{6}$/.test(String(c?.hex ?? '')) && clip(c?.name, 40))
    .map((c: any) => ({ id: uniq(`${typeId}-${slugify(clip(c.name, 40)) || 'colour'}`), name: clip(c.name, 40), hex: String(c.hex), preview: '' }));
  const sample = cat.types[0];
  const fields = Array.isArray(sample?.fields) && sample.fields.length ? structuredClone(sample.fields).map((f: any) => { delete f.sample; return f; })
    : ['material', 'size', 'finish', 'brand', 'code', 'price'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), kind: id === 'price' ? 'price' : 'text', show: true }));
  const price = b.price === '' || b.price == null ? undefined : Number(b.price);
  if (price !== undefined && (!Number.isFinite(price) || price < 0 || price > 1e8)) throw new TempleError(400, 'The price must be a number.');
  const vals: Record<string, unknown> = { material: clip(b.material, 80), size: clip(b.size, 80), finish: clip(b.finish, 80), brand: clip(b.brand, 80), code: clip(b.code, 40), ...(price === undefined ? {} : { price }) };
  const variant: any = { id: varId, name, spec: clip(b.description, 300), preview, palette: colours, libraries: [], options: {}, fields: vals, previewApproved: false };
  const type: any = { id: typeId, name, variants: [variant], preview, previewApproved: false, optionGroup: sample?.optionGroup ?? 'none', fields,
    roomPrompt: typeof sample?.roomPrompt === 'string' && sample.roomPrompt ? sample.roomPrompt : 'a {variant}, {colour}, photorealistic, same camera angle, same lighting' };
  cat.types.push(type);
  ctx.checkDataset(d);
  await saveCopy(cfg.id, d);
  return { ok: true, type: { id: typeId, name, category: cat.id, categoryName: cat.name ?? cat.id }, configId: cfg.id };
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
    return json({ ok: true, ...ctx.sessionInfo(), showrooms: true, ...(w.google ? { google: true } : {}), user: { id: w.userId, role: w.role, email: w.email, showroomId: w.showroomId } });
  }
  if (!w) return null; // [action].ts answers "Please log in."

  const isSuper = w.role === 'super';
  const mine = (id: unknown) => { if (!isSuper && id !== w.showroomId) throw new S.ScopeError(403, 'That belongs to another workspace.'); return String(id); };
  const needDb = () => { if (!ctx.dbOn()) throw new S.ScopeError(503, 'Showrooms need the database.'); return ctx.db(); };

  // ----- Add temple: the workspace admin and editors (the super admin names the workspace with showroomId) -----
  if (action === 'temple-add' && req.method === 'POST') {
    const b = await body(req);
    const own = isSuper ? b.showroomId : w.showroomId;
    if (!own || own === S.MASTER) return json({ error: isSuper ? 'Name the workspace (showroomId).' : 'This login is not tied to a workspace.' }, isSuper ? 400 : 403);
    if (w.role !== 'editor' && w.role !== 'admin' && !isSuper) return json({ error: 'Not allowed.' }, 403);
    try { return json(await addTemple(ctx, needDb(), own, b, (id, d) => S.saveConfig(needDb(), id, d))); }
    catch (e) { if (e instanceof TempleError) return json({ error: e.message }, e.status); throw e; }
  }

  // ----- Temple editor (role 'editor'): an employee of one workspace. May read its own workspace and ADD to its own
  // catalogue copy. Everything else (delete, members, branding, configs, leads, master, AI) is refused here. -----
  if (w.role === 'editor') {
    const own = w.showroomId;
    if (!own || own === S.MASTER) return json({ error: 'This login is not tied to a workspace.' }, 403);
    if (action === 'showrooms' && req.method === 'GET') {
      const sql = needDb();
      return json({ showrooms: await S.listShowrooms(sql, own), configs: await S.listConfigs(sql, own), users: [], master: S.MASTER });
    }
    if (action === 'branding' && req.method === 'GET') return json(await S.getBranding(needDb(), own));
    if (action === 'dataset' && (req.method === 'GET' || req.method === 'PUT')) {
      const sql = needDb();
      const asked = url.searchParams.get('config');
      let cfgId: number | null = asked ? Number(asked) : null;
      if (cfgId == null) { const s = await S.getShowroom(sql, own); if (s.activeConfigId == null) return json({ error: 'This workspace has no catalogue yet.' }, 404); cfgId = s.activeConfigId; }
      const c = await S.getConfig(sql, cfgId);
      if (c.showroomId !== own) return json({ error: 'That belongs to another workspace.' }, 403);
      if (req.method === 'GET') return json(c.dataset, 200, { 'X-Config': String(c.id) });
      const { dataset } = await body(req);
      ctx.checkDataset(dataset);
      const lost = removedIds(c.dataset, dataset);
      if (lost.length) return json({ error: `Editors can add, not remove: this save would remove ${lost.length} item${lost.length === 1 ? '' : 's'}.` }, 403);
      return json({ ok: true, storage: 'local', config: await S.saveConfig(sql, c.id, dataset) });
    }
    return json({ error: 'Not allowed for an editor.' }, 403);
  }

  // ----- catalogue: one config, or the master (super admin, no ?config) -----
  if (action === 'dataset') {
    let cfgId: number | null = url.searchParams.get('config') ? Number(url.searchParams.get('config')) : null;
    if (cfgId == null) {
      if (isSuper) return 'super';
      const s = await S.getShowroom(needDb(), w.showroomId);
      if (s.activeConfigId == null) return json({ error: 'This showroom has no catalogue yet. Ask 360Eye to copy one.' }, 404);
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
    // a workspace owner sees how many AI pictures their own workspace has used
    const usage = await S.aiUsage(sql);
    return json({ aiUsed: isSuper ? usage : only && usage[only] ? { [only]: usage[only] } : {}, showrooms: await S.listShowrooms(sql, only), configs: await S.listConfigs(sql, only), users: await S.listUsers(sql, only), master: S.MASTER });
  }
  if (action === 'ai-history' && req.method === 'GET') {
    const id = mine(isSuper ? url.searchParams.get('showroom') ?? w.showroomId : w.showroomId);
    return json(await S.aiHistory(needDb(), storage(), id));
  }
  if (action === 'branding' && req.method === 'GET') {
    const id = url.searchParams.get('showroom') ?? w.showroomId ?? S.MASTER;
    return json(await S.getBranding(needDb(), mine(isSuper ? id : w.showroomId)));
  }
  if (action === 'showroom-create' && req.method === 'POST') {
    if (!isSuper) return json({ error: 'Only the super admin can add workspaces.' }, 403);
    const sql = needDb(), b = await body(req);
    const o = b.owner && typeof b.owner === 'object' ? b.owner : null;
    if (o) { // check the owner first, so a bad owner makes no workspace
      if (String(o.name ?? '').trim().length < 2) return json({ error: 'Enter the owner\'s name.' }, 400);
      if (!/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(String(o.email ?? '').trim())) return json({ error: 'Enter the owner\'s email (they log in with it).' }, 400);
      if (o.password) S.checkNewPassword(o.password);
      const [taken] = await sql`select 1 from admin_users where email = ${String(o.email).trim().toLowerCase()}`;
      if (taken) return json({ error: 'That owner email is already used by another person.' }, 409);
    }
    const s = await S.createShowroom(sql, { id: b.id, name: b.name, branding: b.branding, owner: o ?? undefined });
    const c = await S.createConfig(sql, s.id, 'Catalogue', await ctx.masterDataset(url.origin));
    let owner = null, tempPassword: string | undefined;
    if (o) {
      const password = o.password || (tempPassword = S.tempPassword());
      try { owner = await S.createUser(sql, { name: o.name, phone: o.phone, email: o.email, password, role: 'admin', showroomId: s.id }); }
      catch (e) { await sql`delete from showrooms where id = ${s.id}`; throw e; }
    }
    return json({ ok: true, showroom: await S.setActiveConfig(sql, s.id, c.id), config: c, owner, ...(tempPassword ? { tempPassword } : {}) });
  }
  if (action === 'showroom-update' && req.method === 'POST') {
    const b = await body(req);
    const id = mine(b.id);
    if (!isSuper && b.branding && typeof b.branding === 'object') delete b.branding.ai;   // the AI limits protect 360Eye's bill: super admin only
    return json({ ok: true, showroom: await S.updateShowroom(needDb(), id, { name: b.name, branding: b.branding }) });
  }
  if (action === 'showroom-owner' && req.method === 'POST') {
    if (!isSuper) return json({ error: 'Only the super admin can change a workspace owner.' }, 403);
    const b = await body(req);
    return json({ ok: true, showroom: await S.updateOwner(needDb(), String(b.id ?? ''), { name: b.name, phone: b.phone, email: b.email }) });
  }
  if (action === 'user-create' && req.method === 'POST') {
    const b = await body(req);
    const role = b.role ?? (isSuper ? 'admin' : 'staff');
    if (!isSuper && role !== 'staff' && role !== 'editor') return json({ error: 'A workspace admin can only add staff or editors.' }, 403);
    const showroomId = role === 'super' ? null : isSuper ? b.showroomId : (b.showroomId == null ? w.showroomId : mine(b.showroomId));
    if (role === 'admin' && showroomId === S.MASTER) return json({ error: '360Eye staff log in as super admin.' }, 400);
    let tempPassword: string | undefined;
    const password = role === 'staff' ? undefined : (b.password || (tempPassword = S.tempPassword()));
    const user = await S.createUser(needDb(), { name: b.name, phone: b.phone, email: b.email, password, role, showroomId });
    return json({ ok: true, user, ...(tempPassword ? { tempPassword } : {}) });
  }
  if ((action === 'user-update' || action === 'user-delete') && req.method === 'POST') {
    const sql = needDb(), b = await body(req);
    const u = await S.getUser(sql, b.userId);
    if (!isSuper && ((u.role !== 'staff' && u.role !== 'editor') || u.showroomId !== w.showroomId)) return json({ error: 'A workspace admin can only change the staff and editors of their own workspace.' }, 403);
    if (action === 'user-update') return json({ ok: true, user: await S.updateUser(sql, u.id, { name: b.name, phone: b.phone, email: b.email }) });
    if (u.id === w.userId) return json({ error: 'You can\'t remove yourself.' }, 400);
    return json({ ok: true, deleted: await S.deleteUser(sql, u.id) });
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
