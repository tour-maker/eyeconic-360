// Showrooms, their catalogue configs, admin users and sessions (migration 012). Used only when FEATURE_SHOWROOMS=1.
//   showroomsOn()                         the feature switch (env FEATURE_SHOWROOMS=1); off = nothing here is used
//   hashPassword / verifyPassword         node:crypto scrypt, "scrypt$N$r$p$salt$hash" (base64)
//   login / sessionUser / logout          users table + admin_sessions (only sha256 of the token is stored)
//   getBranding(sql, showroomId)          {showroomId, name, logoUrl, colours: {primary, accent}} for the PDF (Phase 2)
//   showroomDataset(sql, slug, master)    the dataset a showroom link serves (its active config, else the master)
// The master showroom is MASTER ("agneya"): leads with no showroom_id belong to it.
import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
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
const userShape = (u) => ({ id: Number(u.id), email: u.email ?? null, role: u.role, showroomId: u.showroom_id ?? null, name: u.name ?? null, phone: u.phone ?? null });

// ---------- staff recognition (migration 013) ----------
// Phone = its last 10 digits, email = lowercased. The database keeps HMAC-sha256(pepper) of each for lookups; the pepper is
// STAFF_PEPPER (server env) or a constant. Devices get only offlineSalt()-salted sha256 hashes (never the plain values).
const PEPPER = () => process.env.STAFF_PEPPER || 'eye360-staff-pepper-v1';
export const normPhone = (p) => { const d = String(p ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
export const idHash = (kind, v) => (v ? createHmac('sha256', PEPPER()).update(`${kind}:${v}`).digest('hex') : null);
export const offlineSalt = () => createHmac('sha256', PEPPER()).update('offline-v1').digest('hex').slice(0, 32);
/** what a device computes: sha256(salt + "|" + kind + ":" + value), kind p (phone) or e (email) */
export const offlineHash = (salt, kind, v) => createHash('sha256').update(`${salt}|${kind}:${v}`).digest('hex');
export const tempPassword = () => randomBytes(9).toString('base64url').replace(/[-_]/g, 'x') + '7';

/** Email + password -> a new session token (raw, for the cookie), or null. */
export async function login(sql, email, pw) {
  const e = normEmail(email);
  const [u] = await sql`select id, email, pass_hash, role, showroom_id from admin_users where email = ${e} and disabled_at is null and role not in ('staff', 'client', 'guest')`;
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
                        where s.token_hash = ${tokenHash(token)} and s.expires_at > now() and u.disabled_at is null and u.role not in ('staff', 'client', 'guest')`;
  return u ? userShape(u) : null;
}
/** A workspace owner or editor signed in with Google (eye_staff session), read fresh on every call. Never the master
 *  workspace: 360Eye's own admins come in through staffAdmin in api/admin/[action].ts. */
export async function googleMember(sql, uid, email) {
  if (!uid) return null;
  const [u] = await sql`select id, email, role, showroom_id, name, phone from admin_users where id = ${uid} and lower(email) = ${String(email).trim().toLowerCase()}
                        and disabled_at is null and role in ('admin', 'editor') and showroom_id is not null and showroom_id <> ${MASTER}`;
  return u ? userShape(u) : null;
}
export const logout = (sql, token) => (token ? sql`delete from admin_sessions where token_hash = ${tokenHash(token)}` : null);

export async function listUsers(sql, showroomId = null) {
  const rows = showroomId
    ? await sql`select id, email, role, showroom_id, name, phone from admin_users where showroom_id = ${showroomId} and disabled_at is null order by role, coalesce(name, email)`
    : await sql`select id, email, role, showroom_id, name, phone from admin_users where disabled_at is null order by role, coalesce(name, email)`;
  return rows.map(userShape);
}
export async function getUser(sql, id) {
  const n = Number(id);
  const [u] = Number.isSafeInteger(n) && n > 0 ? await sql`select id, email, role, showroom_id, name, phone from admin_users where id = ${n} and disabled_at is null` : [];
  if (!u) fail(404, 'Unknown user.');
  return userShape(u);
}
function cleanPerson({ name, phone, email }, role) {
  const nm = String(name ?? '').trim().slice(0, 80);
  const e = normEmail(email), ph = normPhone(phone);
  if (nm.length < 2) fail(400, 'Enter a name.');
  if (e && !EMAIL.test(e)) fail(400, 'Email is not valid.');
  if (String(phone ?? '').trim() && !ph) fail(400, 'Phone needs 10 digits.');
  if (role !== 'staff' && !e) fail(400, 'Admins log in with their email: enter one.');
  if (!e && !ph) fail(400, 'Enter a phone or an email.');
  return { nm, e: e || null, ph: ph || null };
}
/** role 'staff' has no login (no password); 'admin' and 'staff' belong to one workspace. */
export async function createUser(sql, { email, password, role = 'admin', showroomId = null, name, phone }) {
  if (!['admin', 'super', 'staff', 'editor'].includes(role)) fail(400, 'Unknown role.');
  const { nm, e, ph } = cleanPerson({ name: name ?? String(email ?? '').split('@')[0], phone, email }, role);
  if (role !== 'super') await getShowroom(sql, showroomId);
  if (role !== 'staff') checkNewPassword(password);
  if (e) { const [taken] = await sql`select 1 from admin_users where email = ${e}`; if (taken) fail(409, 'That email is already used by another person.'); }
  const hash = role === 'staff' ? '!' : await hashPassword(password);
  const [u] = await sql`insert into admin_users (email, pass_hash, role, showroom_id, name, phone, phone_hash, email_hash)
                        values (${e}, ${hash}, ${role}, ${role === 'super' ? null : showroomId}, ${nm}, ${ph}, ${idHash('p', ph)}, ${idHash('e', e)})
                        returning id, email, role, showroom_id, name, phone`;
  return userShape(u);
}
export async function updateUser(sql, id, { name, phone, email }) {
  const old = await getUser(sql, id);
  const { nm, e, ph } = cleanPerson({ name: name ?? old.name, phone: phone ?? old.phone, email: email ?? old.email }, old.role);
  if (e && e !== old.email) { const [taken] = await sql`select 1 from admin_users where email = ${e} and id <> ${old.id}`; if (taken) fail(409, 'That email is already used by another person.'); }
  const [u] = await sql`update admin_users set name = ${nm}, email = ${e}, phone = ${ph}, phone_hash = ${idHash('p', ph)}, email_hash = ${idHash('e', e)}, updated_at = now()
                        where id = ${old.id} returning id, email, role, showroom_id, name, phone`;
  return userShape(u);
}
export async function deleteUser(sql, id) {
  const u = await getUser(sql, id);
  await sql`delete from admin_users where id = ${u.id}`;
  return u;
}
/** A staff/admin/super person of this workspace (super: any) with this phone or email, or null. */
export async function staffMatch(sql, { phone, email }, showroomId) {
  const ph = idHash('p', normPhone(phone)), em = idHash('e', normEmail(email));
  if (!ph && !em) return null;
  const sid = typeof showroomId === 'string' && SLUG.test(showroomId) ? showroomId : MASTER;
  const [u] = await sql`select name, role from admin_users where disabled_at is null and (role = 'super' or showroom_id = ${sid})
                        and ((phone_hash is not null and phone_hash = ${ph ?? ''}) or (email_hash is not null and email_hash = ${em ?? ''})) limit 1`;
  return u ? { name: u.name ?? null, role: u.role } : null;
}
/** For offline recognition on a device of this workspace: salted hashes only. */
export async function staffHashes(sql, showroomId) {
  const sid = typeof showroomId === 'string' && SLUG.test(showroomId) ? showroomId : MASTER;
  const rows = await sql`select phone, email from admin_users where disabled_at is null and (role = 'super' or showroom_id = ${sid})`;
  const salt = offlineSalt(), out = new Set();
  for (const r of rows) {
    const ph = normPhone(r.phone), e = normEmail(r.email);
    if (ph) out.add(offlineHash(salt, 'p', ph));
    if (e) out.add(offlineHash(salt, 'e', e));
  }
  return { salt, hashes: [...out].sort() };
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
const roomShape = (s) => ({ id: s.id, name: s.name, branding: s.branding ?? {}, activeConfigId: s.active_config_id == null ? null : Number(s.active_config_id), active: s.active,
  owner: { name: s.owner_name ?? null, phone: s.owner_phone ?? null, email: s.owner_email ?? null } });
/** "Expo Mumbai 2026" -> "expo-mumbai-2026" */
export const slugOf = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
export const SKINS = ['neu']; // look-and-feel skins a workspace can have (web/src/skins)
function cleanBranding(b = {}) {
  if (b.skin != null && b.skin !== '' && !SKINS.includes(b.skin)) fail(400, `Unknown skin. Choose: ${SKINS.join(', ')}.`);
  const logo = typeof b.logoUrl === 'string' ? b.logoUrl.trim().slice(0, 500) : '';
  if (logo && !/^(https:\/\/|\/)[^\s"'<>]*$/.test(logo)) fail(400, 'The logo must be an https:// address or a /path on this site.');
  const colours = {};
  for (const k of ['primary', 'accent']) {
    const v = b.colours?.[k];
    if (v == null || v === '') continue;
    if (!COLOUR.test(v)) fail(400, `The ${k} colour needs a hex like #A3AD95.`);
    colours[k] = v;
  }
  const layout = cleanLayout(b.layout), ai = cleanAiLimits(b.ai);
  return { ...(logo ? { logoUrl: logo } : {}), ...(b.skin ? { skin: b.skin } : {}), colours, ...(layout ? { layout } : {}), ...(ai ? { ai } : {}) };
}
/** A workspace's AI picture limit: { total } = how many AI pictures all its visitors may make in all (a whole number). Null = the site's settings only. */
export function cleanAiLimits(a) {
  if (!a || typeof a !== 'object') return null;
  const n = (v, max) => { if (v == null || v === '') return null; const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? Math.min(x, max) : null; };
  const out = {};
  const total = n(a.total, 10000000); if (total != null) out.total = total;
  return Object.keys(out).length ? out : null;
}
/** The AI limits that apply to this visitor: their lead's workspace (else the link they used), with how many pictures that workspace made today. */
export async function aiLimits(sql, clientId, slug) {
  const [l] = await sql`select showroom_id from leads where id = ${clientId}`;
  const id = l?.showroom_id && l.showroom_id !== MASTER ? l.showroom_id : typeof slug === 'string' && SLUG.test(slug) && slug !== MASTER ? slug : null;
  if (!id) return null;
  const [s] = await sql`select branding->'ai' as ai from showrooms where id = ${id}`;
  const a = cleanAiLimits(s?.ai);
  if (!a) return null;
  const used = (await aiUsage(sql, id))[id];
  return { id, ...a, today: used?.today ?? 0, totalUsed: used?.total ?? 0 };
}
/** Pictures made by each workspace's visitors (not failed, not re-used ones): today and in total. { slug: { today, total } } */
export async function aiUsage(sql, only = null) {
  const rows = await sql`select l.showroom_id as id, count(*)::int as total, count(*) filter (where g.created_at >= date_trunc('day', now()))::int as today
    from generations g join leads l on l.id = g.client_id
    where l.showroom_id is not null and g.status <> 'failed' and (g.progress->>'cached') is distinct from 'true' ${only ? sql`and l.showroom_id = ${only}` : sql``}
    group by l.showroom_id`;
  return Object.fromEntries(rows.map((r) => [r.id, { today: r.today, total: r.total }]));
}
/** A workspace's AI pictures, newest first: who made it, the original photo, what they chose and the result. Same counting as aiUsage
 *  (a failed try or a re-used picture does not use the limit; it is still listed, marked). { total, used, left, items } (left = null without a limit) */
export async function aiHistory(sql, store, id, limit = 100) {
  const rows = await sql`select g.id, g.version, g.status, g.selections, g.custom_text, g.created_at, g.error, (g.progress->>'cached') is not distinct from 'true' as reused,
      l.name as lead_name, l.phone as lead_phone, r.source, r.demo_room, o.storage_key as original_key, w.storage_key as work_key, ri.storage_key as result_key
    from generations g join leads l on l.id = g.client_id
    join client_rooms r on r.id = g.room_id
    left join images o on o.id = r.original_image_id left join images w on w.id = r.work_image_id left join images ri on ri.id = g.result_image_id
    where l.showroom_id = ${id} order by g.created_at desc limit ${Math.min(Math.max(Number(limit) || 100, 1), 500)}`;
  const used = (await aiUsage(sql, id))[id]?.total ?? 0;
  const [s] = await sql`select branding->'ai' as ai from showrooms where id = ${id}`;
  const total = cleanAiLimits(s?.ai)?.total ?? null;
  const url = (k) => (k ? store.url(k) : null);
  return { total, used, left: total == null ? null : Math.max(0, total - used), items: rows.map((r) => ({
    id: r.id, version: r.version, status: r.status, reused: !!r.reused, createdAt: new Date(r.created_at).toISOString(), error: r.status === 'failed' ? r.error ?? null : null,
    visitor: r.lead_name, phone: r.lead_phone, room: r.source === 'upload' ? 'Own photo' : String(r.demo_room ?? 'Sample room').replace(/[-_]+/g, ' '),
    changes: (Array.isArray(r.selections) ? r.selections : []).filter((x) => x?.label || x?.line).map((x) => ({ label: String(x.label ?? ''), line: String(x.line ?? ''), hex: x.hex ?? null })),
    customText: r.custom_text ?? null, originalUrl: url(r.work_key ?? r.original_key), resultUrl: r.status === 'done' ? url(r.result_key) : null,
  })) };
}
const CAT_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
/** Which categories a workspace's visitors see and in which group: { primary: [ids], secondary: [ids] }. Null = everything, the old way. */
export function cleanLayout(l) {
  if (!l || typeof l !== 'object') return null;
  const seen = new Set();
  const pick = (a) => (Array.isArray(a) ? a : []).filter((x) => typeof x === 'string' && CAT_ID.test(x) && !seen.has(x) && seen.add(x)).slice(0, 60);
  const primary = pick(l.primary), secondary = pick(l.secondary);
  return primary.length || secondary.length ? { primary, secondary } : null;
}
/** A copy of the catalogue with only the categories in the layout (Primary ones first), each marked with its group. */
export function applyLayout(dataset, layout) {
  const l = cleanLayout(layout);
  if (!l || !dataset || !Array.isArray(dataset.categories)) return dataset;
  const by = new Map(dataset.categories.map((c) => [c.id, c]));
  const out = [];
  for (const g of ['primary', 'secondary']) for (const id of l[g]) { const c = by.get(id); if (c) out.push({ ...c, group: g }); }
  return { ...dataset, categories: out };
}

export async function listShowrooms(sql, only = null) {
  const rows = only ? await sql`select * from showrooms where id = ${only}` : await sql`select * from showrooms order by (id = ${MASTER}) desc, name`;
  return rows.map(roomShape);
}
export async function getShowroom(sql, id) {
  if (typeof id !== 'string' || !SLUG.test(id)) fail(404, 'Unknown workspace.');
  const [s] = await sql`select * from showrooms where id = ${id}`;
  if (!s) fail(404, 'Unknown workspace.');
  return roomShape(s);
}
export async function createShowroom(sql, { id, name, branding, owner }) {
  const slug = String(id || slugOf(name)).trim().toLowerCase();
  if (!SLUG.test(slug)) fail(400, 'The link name needs 2 to 40 letters, digits or dashes (e.g. "mumbai-west").');
  const nm = String(name || '').trim().slice(0, 80);
  if (nm.length < 2) fail(400, 'The workspace needs a name.');
  const [taken] = await sql`select 1 from showrooms where id = ${slug}`;
  if (taken) fail(409, 'That link name is taken.');
  const o = owner ?? {};
  const [s] = await sql`insert into showrooms (id, name, branding, owner_name, owner_phone, owner_email)
    values (${slug}, ${nm}, ${sql.json(cleanBranding(branding))}, ${o.name ? String(o.name).trim().slice(0, 80) : null}, ${normPhone(o.phone) || null}, ${o.email ? normEmail(o.email) : null}) returning *`;
  return roomShape(s);
}
export async function updateShowroom(sql, id, { name, branding }) {
  const cur = await getShowroom(sql, id);
  const nm = name == null ? null : String(name).trim().slice(0, 80);
  if (nm != null && nm.length < 2) fail(400, 'The showroom needs a name.');
  // a save that does not mention the skin or the category layout keeps what is there
  const nb = branding == null ? null : cleanBranding({ ...branding, skin: branding.skin === undefined ? cur.branding?.skin : branding.skin, layout: branding.layout === undefined ? cur.branding?.layout : branding.layout, ai: branding.ai === undefined ? cur.branding?.ai : branding.ai });
  const [s] = await sql`update showrooms set name = coalesce(${nm}, name),
      branding = coalesce(${nb == null ? null : sql.json(nb)}::jsonb, branding), updated_at = now()
    where id = ${id} returning *`;
  return roomShape(s);
}
/** Change the owner of a workspace (the admin who logs in with the email): name, phone, email. Super admin only (checked by the caller). */
export async function updateOwner(sql, id, { name, phone, email }) {
  const s = await getShowroom(sql, id);
  const [u] = await sql`select id from admin_users where showroom_id = ${id} and role = 'admin'
                        order by (lower(email) = lower(${s.owner.email ?? ''})) desc, id limit 1`;
  if (!u) fail(404, 'This workspace has no owner login yet.');
  const user = await updateUser(sql, u.id, { name, phone, email });
  const [r] = await sql`update showrooms set owner_name = ${user.name}, owner_phone = ${user.phone}, owner_email = ${user.email}, updated_at = now() where id = ${id} returning *`;
  if (user.email !== (s.owner.email ?? null)) await sql`delete from admin_sessions where user_id = ${user.id}`; // a new email signs the old login out
  return roomShape(r);
}

/** Branding for the design-kit PDF (Phase 2). Unknown/blank showroom -> the master's. */
export async function getBranding(sql, showroomId) {
  const id = typeof showroomId === 'string' && SLUG.test(showroomId) ? showroomId : MASTER;
  const [s] = (await sql`select id, name, branding from showrooms where id = ${id}`).concat(await sql`select id, name, branding from showrooms where id = ${MASTER}`);
  const b = s?.branding ?? {};
  return { showroomId: s?.id ?? MASTER, name: s?.name ?? '360Eye', logoUrl: b.logoUrl ?? null, skin: b.skin ?? null, colours: { primary: b.colours?.primary ?? null, accent: b.colours?.accent ?? null } };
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
  const [s] = await sql`select s.id, s.active, s.branding->'layout' as layout, c.dataset from showrooms s left join catalogue_configs c on c.id = s.active_config_id where s.id = ${slug}`;
  if (!s || !s.active) return null;
  return applyLayout(s.dataset ?? (await loadMaster()), s.layout);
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
