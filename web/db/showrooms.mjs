// Showrooms, their catalogue configs, admin users and sessions (migration 012). Used only when FEATURE_SHOWROOMS=1.
//   showroomsOn()                         the feature switch (env FEATURE_SHOWROOMS=1); off = nothing here is used
//   hashPassword / verifyPassword         node:crypto scrypt, "scrypt$N$r$p$salt$hash" (base64)
//   login / sessionUser / logout          users table + admin_sessions (only sha256 of the token is stored)
//   getBranding(sql, showroomId)          {showroomId, name, logoUrl, colours: {primary, accent}} for the PDF (Phase 2)
//   showroomDataset(sql, slug, master)    the dataset a showroom link serves (its active config, else the master)
// The master showroom is MASTER ("agneya"): leads with no showroom_id belong to it.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
export const MASTER = 'agneya';
export const showroomsOn = () => process.env.FEATURE_SHOWROOMS === '1';
export const SESSION_HOURS = 12;

export class ScopeError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, m) => { throw new ScopeError(status, m); };

// ---------- passwords ----------
const N = 16384, R = 8, P = 1, LEN = 32;
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = await scrypt(String(pw), salt, LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${Buffer.from(h).toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  const [k, n, r, p, salt, hash] = String(stored || '').split('$');
  if (k !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = Buffer.from(await scrypt(String(pw), Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p) }));
  return got.length === want.length && timingSafeEqual(got, want);
}
export const checkNewPassword = (pw) => { if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) fail(400, 'The password needs at least 10 characters.'); };

// ---------- users + sessions ----------
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/;
const normEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 200);
const tokenHash = (t) => createHash('sha256').update(t).digest('hex');
const userShape = (u) => ({ id: Number(u.id), email: u.email, role: u.role, showroomId: u.showroom_id ?? null });

/** Email + password -> a new session token (raw, for the cookie), or null. */
export async function login(sql, email, pw) {
  const e = normEmail(email);
  const [u] = await sql`select id, email, pass_hash, role, showroom_id from admin_users where email = ${e} and disabled_at is null`;
  // same work whether or not the user exists
  const ok = await verifyPassword(pw, u?.pass_hash ?? 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  if (!u || !ok) return null;
  const token = randomBytes(32).toString('base64url');
  await sql`delete from admin_sessions where expires_at < now()`;
  await sql`insert into admin_sessions (token_hash, user_id, expires_at) values (${tokenHash(token)}, ${u.id}, now() + make_interval(hours => ${SESSION_HOURS}))`;
  return { token, user: userShape(u) };
}
export async function sessionUser(sql, token) {
  if (!token || token.length > 100) return null;
  const [u] = await sql`select u.id, u.email, u.role, u.showroom_id from admin_sessions s join admin_users u on u.id = s.user_id
                        where s.token_hash = ${tokenHash(token)} and s.expires_at > now() and u.disabled_at is null`;
  return u ? userShape(u) : null;
}
export const logout = (sql, token) => (token ? sql`delete from admin_sessions where token_hash = ${tokenHash(token)}` : null);

export async function listUsers(sql, showroomId = null) {
  const rows = showroomId
    ? await sql`select id, email, role, showroom_id from admin_users where showroom_id = ${showroomId} and disabled_at is null order by email`
    : await sql`select id, email, role, showroom_id from admin_users where disabled_at is null order by email`;
  return rows.map(userShape);
}
export async function createUser(sql, { email, password, role = 'admin', showroomId = null }) {
  const e = normEmail(email);
  if (!EMAIL.test(e)) fail(400, 'Email is not valid.');
  if (role !== 'admin' && role !== 'super') fail(400, 'Unknown role.');
  if (role === 'admin') await getShowroom(sql, showroomId);
  checkNewPassword(password);
  const [taken] = await sql`select 1 from admin_users where email = ${e}`;
  if (taken) fail(409, 'That email already has a login.');
  const [u] = await sql`insert into admin_users (email, pass_hash, role, showroom_id) values (${e}, ${await hashPassword(password)}, ${role}, ${role === 'admin' ? showroomId : null})
                        returning id, email, role, showroom_id`;
  return userShape(u);
}
/** New password; every session of that user ends. */
export async function resetPassword(sql, userId, password) {
  checkNewPassword(password);
  const [u] = await sql`update admin_users set pass_hash = ${await hashPassword(password)}, updated_at = now() where id = ${userId} returning id`;
  if (!u) fail(404, 'Unknown user.');
  await sql`delete from admin_sessions where user_id = ${userId}`;
}

// ---------- showrooms ----------
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const roomShape = (s) => ({ id: s.id, name: s.name, branding: s.branding ?? {}, activeConfigId: s.active_config_id == null ? null : Number(s.active_config_id), active: s.active });
function cleanBranding(b = {}) {
  const logo = typeof b.logoUrl === 'string' ? b.logoUrl.trim().slice(0, 500) : '';
  if (logo && !/^(https:\/\/|\/)[^\s"'<>]*$/.test(logo)) fail(400, 'The logo must be an https:// address or a /path on this site.');
  const colours = {};
  for (const k of ['primary', 'accent']) {
    const v = b.colours?.[k];
    if (v == null || v === '') continue;
    if (!COLOUR.test(v)) fail(400, `The ${k} colour needs a hex like #A3AD95.`);
    colours[k] = v;
  }
  return { ...(logo ? { logoUrl: logo } : {}), colours };
}

export async function listShowrooms(sql, only = null) {
  const rows = only ? await sql`select * from showrooms where id = ${only}` : await sql`select * from showrooms order by (id = ${MASTER}) desc, name`;
  return rows.map(roomShape);
}
export async function getShowroom(sql, id) {
  if (typeof id !== 'string' || !SLUG.test(id)) fail(404, 'Unknown showroom.');
  const [s] = await sql`select * from showrooms where id = ${id}`;
  if (!s) fail(404, 'Unknown showroom.');
  return roomShape(s);
}
export async function createShowroom(sql, { id, name, branding }) {
  const slug = String(id || '').trim().toLowerCase();
  if (!SLUG.test(slug)) fail(400, 'The link name needs 2 to 40 letters, digits or dashes (e.g. "mumbai-west").');
  const nm = String(name || '').trim().slice(0, 80);
  if (nm.length < 2) fail(400, 'The showroom needs a name.');
  const [taken] = await sql`select 1 from showrooms where id = ${slug}`;
  if (taken) fail(409, 'That link name is taken.');
  const [s] = await sql`insert into showrooms (id, name, branding) values (${slug}, ${nm}, ${sql.json(cleanBranding(branding))}) returning *`;
  return roomShape(s);
}
export async function updateShowroom(sql, id, { name, branding }) {
  await getShowroom(sql, id);
  const nm = name == null ? null : String(name).trim().slice(0, 80);
  if (nm != null && nm.length < 2) fail(400, 'The showroom needs a name.');
  const [s] = await sql`update showrooms set name = coalesce(${nm}, name),
      branding = coalesce(${branding == null ? null : sql.json(cleanBranding(branding))}::jsonb, branding), updated_at = now()
    where id = ${id} returning *`;
  return roomShape(s);
}

/** Branding for the design-kit PDF (Phase 2). Unknown/blank showroom -> the master's. */
export async function getBranding(sql, showroomId) {
  const id = typeof showroomId === 'string' && SLUG.test(showroomId) ? showroomId : MASTER;
  const [s] = (await sql`select id, name, branding from showrooms where id = ${id}`).concat(await sql`select id, name, branding from showrooms where id = ${MASTER}`);
  const b = s?.branding ?? {};
  return { showroomId: s?.id ?? MASTER, name: s?.name ?? 'Agneya', logoUrl: b.logoUrl ?? null, colours: { primary: b.colours?.primary ?? null, accent: b.colours?.accent ?? null } };
}

// ---------- catalogue configs ----------
const cfgShape = (c, full = false) => ({ id: Number(c.id), showroomId: c.showroom_id, name: c.name, createdAt: new Date(c.created_at).toISOString(), updatedAt: new Date(c.updated_at).toISOString(), ...(full ? { dataset: c.dataset } : {}) });
const cfgName = (n) => { const v = String(n || '').trim().slice(0, 80); if (v.length < 1) fail(400, 'The config needs a name.'); return v; };

export async function listConfigs(sql, showroomId = null) {
  const rows = showroomId
    ? await sql`select id, showroom_id, name, created_at, updated_at from catalogue_configs where showroom_id = ${showroomId} order by updated_at desc`
    : await sql`select id, showroom_id, name, created_at, updated_at from catalogue_configs order by updated_at desc`;
  return rows.map((c) => cfgShape(c));
}
export async function getConfig(sql, id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) fail(404, 'Unknown config.');
  const [c] = await sql`select * from catalogue_configs where id = ${n}`;
  if (!c) fail(404, 'Unknown config.');
  return cfgShape(c, true);
}
export async function createConfig(sql, showroomId, name, dataset) {
  await getShowroom(sql, showroomId);
  const [c] = await sql`insert into catalogue_configs (showroom_id, name, dataset) values (${showroomId}, ${cfgName(name)}, ${sql.json(dataset)}) returning *`;
  return cfgShape(c);
}
export async function saveConfig(sql, id, dataset) {
  const [c] = await sql`update catalogue_configs set dataset = ${sql.json(dataset)}, updated_at = now() where id = ${Number(id)} returning *`;
  if (!c) fail(404, 'Unknown config.');
  return cfgShape(c);
}
export async function renameConfig(sql, id, name) {
  const [c] = await sql`update catalogue_configs set name = ${cfgName(name)}, updated_at = now() where id = ${Number(id)} returning *`;
  if (!c) fail(404, 'Unknown config.');
  return cfgShape(c);
}
/** A config of this showroom with exactly this name (trimmed), or null. */
export async function configByName(sql, showroomId, name) {
  const [c] = await sql`select id, showroom_id, name, created_at, updated_at from catalogue_configs where showroom_id = ${showroomId} and name = ${cfgName(name)} order by id limit 1`;
  return c ? cfgShape(c) : null;
}
/** Delete a config. The showroom's active config can't be deleted (make another one active first). */
export async function deleteConfig(sql, id) {
  const c = await getConfig(sql, id);
  const [busy] = await sql`select name from showrooms where active_config_id = ${c.id}`;
  if (busy) fail(409, `"${c.name}" is the active config of ${busy.name}. Make another config active first, then delete it.`);
  await sql`delete from catalogue_configs where id = ${c.id}`;
  return { id: c.id, showroomId: c.showroomId, name: c.name };
}
export async function setActiveConfig(sql, showroomId, configId) {
  if (configId != null) {
    const c = await getConfig(sql, configId);
    if (c.showroomId !== showroomId) fail(400, 'That config belongs to another showroom.');
  } else if (showroomId !== MASTER) fail(400, 'Choose a config.');
  await sql`update showrooms set active_config_id = ${configId == null ? null : Number(configId)}, updated_at = now() where id = ${showroomId}`;
  return getShowroom(sql, showroomId);
}

/** What a showroom link serves: its active config; the master catalogue (loadMaster()) when it has none. Null = no such showroom. */
export async function showroomDataset(sql, slug, loadMaster) {
  if (typeof slug !== 'string' || !SLUG.test(slug)) return null;
  const [s] = await sql`select s.id, s.active, c.dataset from showrooms s left join catalogue_configs c on c.id = s.active_config_id where s.id = ${slug}`;
  if (!s || !s.active) return null;
  return s.dataset ?? (await loadMaster());
}

// ---------- leads ----------
/** Tag a visitor's lead with the showroom of the link they used (only once, only a known showroom other than the master). */
export async function tagLead(sql, leadId, slug) {
  if (typeof slug !== 'string' || !SLUG.test(slug) || slug === MASTER) return;
  await sql`update leads set showroom_id = ${slug} where id = ${leadId} and showroom_id is null and exists (select 1 from showrooms where id = ${slug} and active)`;
}
/** Of these lead ids, the ones in this showroom (null showroom_id counts as the master). */
export async function leadIdsIn(sql, showroomId, ids = null) {
  const rows = ids
    ? await sql`select id from leads where coalesce(showroom_id, ${MASTER}) = ${showroomId} and id in ${sql(ids.length ? ids : [''])}`
    : await sql`select id from leads where coalesce(showroom_id, ${MASTER}) = ${showroomId}`;
  return new Set(rows.map((r) => r.id));
}
/** showroom of each lead id (for the super admin's list) */
export async function leadShowrooms(sql) {
  const rows = await sql`select id, coalesce(showroom_id, ${MASTER}) as s from leads`;
  return Object.fromEntries(rows.map((r) => [r.id, r.s]));
}
