// Showroom staff signed in with Google (api/auth.ts): people, their visitors, lead scores, ownership tags (migration 017).
// People live in admin_users (migrations 012/013). Google-only people get pass_hash '!' (no password login). Every
// query tolerates a database without migration 017 yet (pg 42703 missing column / 42P01 missing table): it falls back or
// does nothing, so the code may deploy before the migration.
import { MASTER, idHash } from './showrooms.mjs';
import { PHONE_360EYE } from './contact.mjs';
import { isSuper, ROLES } from './staffSession.mjs';
import { roomsForLeads } from './rooms.mjs';
import { view } from './generate.mjs';
import { comparesForRooms } from './compare.mjs';
import { listDesigns } from './designs.mjs';

export const SCORES = ['hot', 'warm', 'cold'];
export const missing = (e) => e?.code === '42703' || e?.code === '42P01';
export class AuthError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const fail = (status, m, code) => { throw new AuthError(status, m, code); };
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/;
const normEmail = (e) => String(e ?? '').trim().toLowerCase().slice(0, 200);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const person = (u) => ({ id: Number(u.id), name: u.name ?? '', email: u.email ?? '', role: u.role, disabled: !!u.disabled_at,
  createdAt: iso(u.created_at), lastSeenAt: iso(u.last_seen_at),
  imageLimit: u.image_limit == null ? null : Number(u.image_limit), imageUsed: Number(u.image_used ?? 0),
  phone: u.phone ?? null });   // CLIENT PHONE (migration 019)
const cleanLimit = (v) => {
  if (v === null || v === '' ) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100000) fail(400, 'Picture limit must be a whole number, or empty for no limit.');
  return n;
};
// CLIENT PHONE (migration 019): an Indian mobile kept as 10 digits (as the lead form keeps it); '' / null = none.
// Read and written on their own, quietly, so everything works before the migration runs.
const cleanPhoneNo = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const p = String(v).replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
  if (!/^\d{10}$/.test(p)) fail(400, 'Phone must be a 10-digit mobile number.');
  return p;
};
const phoneOf = async (sql, id) => { try { const [r] = await sql`select phone from admin_users where id = ${id}`; return r?.phone ?? null; } catch (e) { if (!missing(e)) throw e; return null; } };
const setPhone = (sql, id, phone) => sql`update admin_users set phone = ${phone} where id = ${id}`.catch((e) => { if (!missing(e)) throw e; else fail(503, 'Phone numbers need the latest database update (migration 019).'); });
// was: const USED = (sql) => sql`(select count(*) from generations g where g.generated_by = admin_users.id and g.status <> 'failed')`;
// GUEST ACCESS (migration 020): pictures made before admin > Staff "Reset count" (quota_reset_at) no longer count
const USED_ALL = (sql) => sql`(select count(*) from generations g where g.generated_by = admin_users.id and g.status <> 'failed')`;
const USED = (sql) => sql`(select count(*) from generations g where g.generated_by = admin_users.id and g.status <> 'failed' and g.created_at > coalesce(admin_users.quota_reset_at, '-infinity'::timestamptz))`;

/** last_seen_at / google_sub, quietly (before migration 017 the columns are not there) */
async function seen(sql, id, sub) {
  await sql`update admin_users set last_seen_at = now(), google_sub = coalesce(${sub || null}, google_sub) where id = ${id}`.catch((e) => { if (!missing(e)) throw e; });
}

/** An 'admin' or 'editor' of a customer workspace (not 360Eye's own, MASTER) acts for that workspace only: /admin reads it
 *  from the database (googleMember). A Google session must never make them a 360Eye admin (master catalogue, whole team,
 *  every visitor), so for Google sessions they are plain showroom staff. */
const googleRole = (u) => ((u.role === 'admin' || u.role === 'editor') && u.showroom_id && u.showroom_id !== MASTER ? 'staff' : u.role);

/** A customer workspace's own people (owner, editors, staff): which workspace is theirs, and whether they manage it.
 *  Nothing for 360Eye's own team, clients and guests. The studio opens their workspace's link (and look) for them. */
const workspaceOf = (u) => (u.showroom_id && u.showroom_id !== MASTER && ['admin', 'editor', 'staff'].includes(u.role)
  ? { workspace: u.showroom_id, ...(u.role === 'staff' ? {} : { manages: true }) } : {});

/** Google said who this is: the session user {uid, email, name, role}, or null (not allowed). */
export async function signInPerson(sql, g, opts = {}) {
  const email = normEmail(g.email);
  if (isSuper(email)) {
    if (!sql) return { uid: null, email, name: g.name || email, role: 'super' };
    const [u] = await sql`insert into admin_users (email, pass_hash, role, name, email_hash) values (${email}, '!', 'super', ${g.name || null}, ${idHash('e', email)})
      on conflict (email) do update set role = 'super', showroom_id = null, disabled_at = null, name = coalesce(admin_users.name, excluded.name), updated_at = now()
      returning id, email, name, role`;
    await seen(sql, u.id, g.sub);
    return { uid: Number(u.id), email, name: u.name || g.name || email, role: 'super' };
  }
  if (!sql) return null;
  // was: const [u] = await sql`select id, email, name, role from admin_users where lower(email) = ${email} and disabled_at is null order by id limit 1`;
  //      if (!u || !ROLES.includes(u.role)) return null;
  // GUEST ACCESS: anyone with no row yet becomes a guest (20 free AI designs, live-demo QR). A disabled person stays out.
  let [u] = await sql`select id, email, name, role, showroom_id, disabled_at from admin_users where lower(email) = ${email} order by disabled_at nulls first, id limit 1`;
  if (!u) {
    if (!EMAIL.test(email) || g.emailVerified === false) return null;
    if (opts.canCreate && !opts.canCreate()) fail(429, 'Too many new sign-ins from this network. Please try again in a while.', 'busy');
    [u] = await sql`insert into admin_users (email, pass_hash, role, showroom_id, name, email_hash) values (${email}, '!', 'guest', ${MASTER}, ${String(g.name || '').slice(0, 80) || null}, ${idHash('e', email)})
      on conflict (email) do nothing returning id, email, name, role, disabled_at`;
    if (!u) [u] = await sql`select id, email, name, role, disabled_at from admin_users where lower(email) = ${email} order by id limit 1`;
  }
  if (!u || u.disabled_at || !ROLES.includes(googleRole(u))) return null;
  await seen(sql, u.id, g.sub);
  return { uid: Number(u.id), email, name: u.name || g.name || email, role: googleRole(u), phone: await phoneOf(sql, u.id), ...workspaceOf(u) };
}

/** /me: is this session's person still allowed? The fresh user (role may have changed), or null. */
export async function stillAllowed(sql, s) {
  if (isSuper(s.email)) return { ...s, role: 'super' };
  if (!sql) return null;                                   // no database: only super admins can be signed in
  const [u] = s.uid ? await sql`select id, email, name, role, showroom_id from admin_users where id = ${s.uid} and disabled_at is null` : [];
  if (!u || normEmail(u.email) !== normEmail(s.email)) return null;
  await seen(sql, u.id, null);
  return { uid: Number(u.id), email: s.email, name: u.name || s.name, role: googleRole(u), phone: await phoneOf(sql, u.id), ...workspaceOf(u) };
}

export async function listStaff(sql) {
  const rows = await sql`select id, email, name, role, disabled_at, created_at, last_seen_at, image_limit, ${USED(sql)} as image_used from admin_users where email is not null order by disabled_at nulls first, role, coalesce(name, email)`
    .catch((e) => { if (!missing(e)) throw e; return sql`select id, email, name, role, disabled_at, created_at from admin_users where email is not null order by disabled_at nulls first, role, coalesce(name, email)`; });
  // CLIENT PHONE (migration 019): read on its own so the list works before the migration
  const phones = new Map((await sql`select id, phone from admin_users where phone is not null`.catch((e) => { if (!missing(e)) throw e; return []; })).map((r) => [Number(r.id), r.phone]));
  return rows.map((u) => person({ ...u, phone: phones.get(Number(u.id)) ?? null }));
}

/* was (a Client only, one picture):
 * /** Before an AI picture: has this signed-in person used up their limit? Throws 429 (code 'quota'). Only Clients are limited (staff, admins
 *  *  and super admins never are). Clients without a limit (or a server without migration 018) are never stopped. * /
 * export async function checkImageQuota(sql, me) {
 *   if (!me?.uid || isSuper(me.email)) return;
 *   let row;
 *   try { [row] = await sql`select role, image_limit, ${USED(sql)} as image_used from admin_users where id = ${me.uid}`; }
 *   catch (e) { if (missing(e)) return; throw e; }
 *   if (!row || row.role !== 'client' || row.image_limit == null) return;   // only Clients are limited: Staff, Admin and Super admin generate freely
 *   if (Number(row.image_used) >= Number(row.image_limit)) fail(429, `You have used all ${row.image_limit} of your AI pictures. Ask a super admin for more.`, 'quota');
 * }
 */
// GUEST ACCESS: guests are limited too (admin setting, default 20, for life), and every picture counts (a compare = one per
// option). n = pictures about to be made. A guest who reaches the limit has their lead marked Hot. Guests together have a
// daily cost cap (env GUEST_DAILY_USD, default 3).
export const GUEST_LIMIT_DEFAULT = 20;
// was: export const PHONE_360EYE = '+91 70963 60360';
export { PHONE_360EYE } from './contact.mjs';   // the one place: db/contact.mjs
const guestDailyUsd = () => { const n = Number(process.env.GUEST_DAILY_USD); return Number.isFinite(n) && n >= 0 && process.env.GUEST_DAILY_USD !== '' ? n : 3; };
const guestPictureUsd = () => { const n = Number(process.env.GUEST_PICTURE_USD); return Number.isFinite(n) && n > 0 ? n : 0.05; };

/** The guest settings (admin > Staff): {limit}. Default 20 free AI designs per guest. */
export async function guestSettings(sql) {
  let v = null;
  try { v = (await sql`select value from settings where key = 'guest'`)[0]?.value; } catch { /* defaults */ }
  const n = Number(v?.limit);
  return { limit: Number.isInteger(n) && n >= 0 && n <= 1000 ? n : GUEST_LIMIT_DEFAULT };
}
export async function saveGuestSettings(sql, { limit }) {
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 0 || n > 1000) fail(400, 'Free designs must be a whole number from 0 to 1000.');
  await sql`insert into settings (key, value) values ('guest', ${sql.json({ limit: n })}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return { limit: n };
}

/** This person's picture allowance: {limited, limit, used, left} (limited false = no limit: staff, admins, unlimited clients). */
export async function quotaOf(sql, me) {
  const none = { limited: false, limit: null, used: 0, left: null, role: me?.role ?? null };
  if (!sql || !me?.uid || isSuper(me.email)) return none;
  let row;
  try { [row] = await sql`select role, image_limit, ${USED(sql)} as image_used from admin_users where id = ${me.uid}`; }
  catch (e) {
    if (!missing(e)) throw e;
    // before migration 020 (no quota_reset_at) / 018 (no image_limit): guests are still counted, never left unlimited
    try { [row] = await sql`select role, null::int as image_limit, ${USED_ALL(sql)} as image_used from admin_users where id = ${me.uid}`; }
    catch (e2) { if (missing(e2)) return none; throw e2; }
  }
  if (!row) return none;
  const used = Number(row.image_used);
  if (row.role === 'guest') {
    const limit = row.image_limit != null ? Number(row.image_limit) : (await guestSettings(sql)).limit;
    return { limited: true, limit, used, left: Math.max(0, limit - used), role: 'guest' };
  }
  if (row.role === 'client' && row.image_limit != null) { const limit = Number(row.image_limit); return { limited: true, limit, used, left: Math.max(0, limit - used), role: 'client' }; }
  return { ...none, role: row.role };
}

/** What all guests together spent on AI pictures today (US$): finished pictures by their real cost, running ones estimated. */
async function guestSpentToday(sql) {
  const est = guestPictureUsd();
  const [r] = await sql`select coalesce(sum(coalesce(g.cost, case when g.status in ('queued', 'running') then ${est}::numeric else 0 end)), 0) as usd
    from generations g join admin_users u on u.id = g.generated_by where u.role = 'guest' and g.created_at >= date_trunc('day', now())`;
  return Number(r?.usd ?? 0);
}

/** A guest's own lead(s) become Hot when they use up their free designs (never lowers a score set by staff). */
export async function markGuestHot(sql, uid) {
  await sql`update leads set lead_score = 'hot', score_note = coalesce(score_note, 'Used all free AI designs'), scored_at = now()
    where staff_user_id = ${uid} and deleted_at is null and lead_score is distinct from 'hot'`.catch((e) => { if (!missing(e)) throw e; });
}

/** Before n AI pictures: throws 429 'quota' (limit used up) or 429 'guest_busy' (guests' daily cap). */
export async function checkImageQuota(sql, me, n = 1, reserved = 0) {
  if (!me?.uid || isSuper(me.email)) return;
  // reserved: pictures of this person already past this check and still starting (withPicture): they count as used
  const q0 = await quotaOf(sql, me);
  const q = q0.limited ? { ...q0, used: q0.used + reserved, left: Math.max(0, (q0.left ?? 0) - reserved) } : q0;
  if (!q.limited) return;
  if (q.role === 'guest') {
    if (q.used >= q.limit) { await markGuestHot(sql, me.uid); fail(429, `You've used your ${q.limit} free designs. Contact us for more plans.`, 'quota'); }
    if (q.used + n > q.limit) fail(429, `You have ${q.left} free ${q.left === 1 ? 'design' : 'designs'} left.`, 'quota');
    if ((await guestSpentToday(sql)) + n * guestPictureUsd() > guestDailyUsd()) fail(429, `Free designs are busy right now, please call us on ${PHONE_360EYE}.`, 'guest_busy');
    if (q.used + n >= q.limit) await markGuestHot(sql, me.uid);   // this is their last free one
    return;
  }
  if (q.used >= q.limit) fail(429, `You have used all ${q.limit} of your AI pictures. Ask a super admin for more.`, 'quota');
}

/** One at a time per person (in-process: one studio server). Used by withPicture for the quick check only. */
const lanes = new Map();
export function onePerPerson(uid, fn) {
  const key = String(uid ?? 'none');
  const prev = lanes.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  lanes.set(key, tail);
  tail.then(() => { if (lanes.get(key) === tail) lanes.delete(key); });
  return run;
}

/** Check the limit and start ONE picture (fn: start + tag it). The check runs one at a time per person and reserves the
 *  picture until fn has tagged it, so parallel requests (a compare of 3 options) can never pass the limit together, while the
 *  slow part (copy + start) still runs in parallel. A picture that fails to start gives its place back. */
const reservedPics = new Map();
export async function withPicture(sql, me, fn) {
  const key = String(me?.uid ?? 'none');
  await onePerPerson(me?.uid, async () => {
    await checkImageQuota(sql, me, 1, reservedPics.get(key) ?? 0);
    reservedPics.set(key, (reservedPics.get(key) ?? 0) + 1);
  });
  try { return await fn(); }
  finally { const n = (reservedPics.get(key) ?? 1) - 1; if (n > 0) reservedPics.set(key, n); else reservedPics.delete(key); }
}

// was: const cleanRole = (r) => { if (!ROLES.includes(r)) fail(400, 'Choose a role: client, staff, admin or super.'); return r; };
const cleanRole = (r) => { if (!ROLES.includes(r)) fail(400, 'Choose a role: guest, client, staff, admin or super.'); return r; };
const cleanName = (n) => { const v = String(n ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80); if (v.length < 2) fail(400, 'Enter a name.'); return v; };

export async function addStaff(sql, { name, email, role, imageLimit, phone }) {
  const ph = cleanPhoneNo(phone);   // CLIENT PHONE (migration 019)
  const nm = cleanName(name), e = normEmail(email), r = cleanRole(role ?? 'staff'), lim = r === 'client' ? cleanLimit(imageLimit ?? null) : null;
  if (!EMAIL.test(e)) fail(400, 'Enter a valid email.');
  const [old] = await sql`select id, disabled_at from admin_users where lower(email) = ${e} order by disabled_at nulls first limit 1`;
  if (old && !old.disabled_at) fail(409, 'That email is already on the team.');
  const sid = r === 'super' ? null : MASTER;
  const [u] = old
    // a disabled person comes back (the row is never deleted): same id, so their old visitors stay theirs
    ? await sql`update admin_users set name = ${nm}, role = ${r}, showroom_id = coalesce(showroom_id, ${sid}), disabled_at = null, updated_at = now()
        where id = ${old.id} returning id, email, name, role, disabled_at, created_at`
    : await sql`insert into admin_users (email, pass_hash, role, showroom_id, name, email_hash) values (${e}, '!', ${r}, ${sid}, ${nm}, ${idHash('e', e)})
        returning id, email, name, role, disabled_at, created_at`;
  if (lim != null || old) await sql`update admin_users set image_limit = ${lim} where id = ${u.id}`.catch((er) => { if (!missing(er)) throw er; });
  if (ph || old) await setPhone(sql, u.id, ph);   // CLIENT PHONE
  return person({ ...u, image_limit: lim, phone: ph });
}

export async function updateStaff(sql, me, { id, name, role, disabled, imageLimit, phone, resetCount }) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) fail(400, 'Unknown person.');
  const [u] = await sql`select id, email, name, role, showroom_id, disabled_at from admin_users where id = ${n}`;
  if (!u) fail(404, 'Unknown person.');
  const self = (me.uid && Number(me.uid) === n) || normEmail(u.email) === normEmail(me.email);
  const r = role == null ? u.role : cleanRole(role);
  if (self && (disabled === true || r !== 'super')) fail(400, 'You cannot disable or demote yourself.');
  if (isSuper(u.email) && (disabled === true || r !== 'super')) fail(400, 'This person is a super admin by the server settings.');
  const nm = name == null ? u.name : cleanName(name);
  const sid = r === 'super' ? u.showroom_id : (u.showroom_id ?? MASTER);
  const dis = disabled == null ? u.disabled_at : disabled ? (u.disabled_at ?? new Date()) : null;
  const [o] = await sql`update admin_users set name = ${nm}, role = ${r}, showroom_id = ${sid}, disabled_at = ${dis}, updated_at = now()
    where id = ${n} returning id, email, name, role, disabled_at, created_at`;
  if (r !== 'client') await sql`update admin_users set image_limit = null where id = ${n} and image_limit is not null`.catch((er) => { if (!missing(er)) throw er; });
  else if (imageLimit !== undefined) {
    await sql`update admin_users set image_limit = ${cleanLimit(imageLimit)} where id = ${n}`.catch((er) => { if (!missing(er)) throw er; else fail(503, 'Picture limits need the latest database update (migration 018).'); });
  }
  if (phone !== undefined) await setPhone(sql, n, cleanPhoneNo(phone));   // CLIENT PHONE (migration 019)
  // GUEST ACCESS: "Reset count" (admin > Staff): their earlier AI pictures stop counting against the limit
  if (resetCount === true) await sql`update admin_users set quota_reset_at = now() where id = ${n}`.catch((er) => { if (!missing(er)) throw er; else fail(503, 'Reset count needs the latest database update (migration 020).'); });
  const [full] = await sql`select image_limit, ${USED(sql)} as image_used from admin_users where id = ${n}`.catch((er) => { if (!missing(er)) throw er; return []; });
  return person({ ...o, ...(full ?? {}), phone: await phoneOf(sql, n) });
}

// ---------- ownership tags (never overwrite another staff member's) ----------
const quiet = (p) => p.then(() => true, (e) => { if (missing(e)) return false; throw e; });
export const tagLeadStaff = (sql, leadId, uid) => (uid ? quiet(sql`update leads set staff_user_id = ${uid} where id = ${leadId} and staff_user_id is null`) : Promise.resolve(false));
export const tagRoomStaff = (sql, roomId, uid) => (uid ? quiet(sql`update client_rooms set staff_user_id = ${uid} where id = ${roomId} and staff_user_id is null`) : Promise.resolve(false));
export const tagDesignStaff = (sql, clientId, roomKey, uid) => (uid ? quiet(sql`update designs set staff_user_id = ${uid} where client_id = ${clientId} and room_key = ${roomKey} and staff_user_id is null`) : Promise.resolve(false));

// ---------- a staff member's visitors ----------
const leadView = (l) => ({ id: l.id, name: l.name, phone: l.phone, email: l.email, createdAt: iso(l.created_at), updatedAt: iso(l.updated_at),
  score: l.lead_score ?? null, scoreNote: l.score_note ?? null, scoredAt: iso(l.scored_at) });

/** {visitors:[{lead, rooms, designs, staffName?}]} for this person's leads (all = everyone's, for admins), newest first, max 100. */
export async function staffHistory(sql, store, uid, all = false) {
  let leads;
  try {
    leads = all
      ? await sql`select l.*, u.name as staff_name, u.email as staff_email from leads l left join admin_users u on u.id = l.staff_user_id
          where l.deleted_at is null and l.staff_user_id is not null order by l.created_at desc limit 100`
      : uid ? await sql`select l.* from leads l where l.deleted_at is null and l.staff_user_id = ${uid} order by l.created_at desc limit 100` : [];
  } catch (e) { if (missing(e)) return []; throw e; }
  if (!leads.length) return [];
  const ids = leads.map((l) => l.id);
  const rooms = await roomsForLeads(sql, store, ids);
  const roomIds = rooms.map((r) => r.id);
  const gens = roomIds.length ? await sql`select g.*, i.storage_key as result_key from generations g left join images i on i.id = g.result_image_id
      where g.room_id in ${sql(roomIds)} order by g.version desc` : [];
  const sets = roomIds.length ? await comparesForRooms(sql, store, roomIds).catch((e) => { console.error('staff history compares:', e?.message); return new Map(); }) : new Map();
  const designs = await listDesigns(sql, ids);
  return leads.map((l) => ({
    lead: leadView(l),
    ...(all ? { staffName: l.staff_name ?? l.staff_email ?? null } : {}),
    rooms: rooms.filter((r) => r.clientId === l.id).map((r) => ({ ...r, generations: gens.filter((g) => g.room_id === r.id).map((g) => view(store, g)), compares: sets.get(r.id) ?? [] })),
    designs: designs.filter((d) => d.clientId === l.id),
  }));
}

// ---------- picture history (admin > History) ----------
export const PICTURE_GROUPS = ['team', 'client', 'guest', 'visitor'];
const roomName = (r) => (r.source === 'upload' ? 'Own photo' : String(r.demo_room ?? 'Sample room').replace(/[-_]+/g, ' '));
const changesOf = (r) => (Array.isArray(r.selections) ? r.selections : []).map((x) => String(x?.label || x?.line || '')).filter(Boolean);
/** The pictures History counts (list and analytics), and the group of the person who made each. */
const listed = (sql) => sql`from generations g join leads l on l.id = g.client_id join client_rooms r on r.id = g.room_id
  left join admin_users u on u.id = coalesce(g.generated_by, g.staff_user_id)
  where g.status = 'done' and g.result_image_id is not null and g.kept_from is null and (g.progress->>'baseOf') is null and l.deleted_at is null`;
const kindOf = (sql) => sql`case when u.id is null then 'visitor' when u.role in ('client', 'guest') then u.role else 'team' end`;
/** Every finished AI picture, newest first, by who made it: team (staff, admin, super admin), client, guest, or visitor
 *  (nobody signed in). The role is the person's role today. A picture kept from a compare, or copied in as the starting
 *  picture of one, is the same picture twice: listed once. Deleted leads are left out.
 *  {counts:{team,client,guest,visitor}, people:[{id,name,role,count}] (of this group), items, more} */
export async function pictureHistory(sql, store, { group = 'team', person = null, offset = 0, limit = 48 } = {}) {
  const grp = PICTURE_GROUPS.includes(group) ? group : 'team';
  const who = Number.isSafeInteger(Number(person)) && Number(person) > 0 ? Number(person) : null;
  const from = Math.min(Math.max(Math.floor(Number(offset)) || 0, 0), 100000), size = Math.min(Math.max(Math.floor(Number(limit)) || 48, 1), 100);
  const base = listed(sql), kind = kindOf(sql);
  const counts = Object.fromEntries(PICTURE_GROUPS.map((k) => [k, 0]));
  for (const c of await sql`select ${kind} as kind, count(*)::int as n ${base} group by 1`) counts[c.kind] = c.n;
  const people = grp === 'visitor' ? [] : await sql`select u.id, coalesce(u.name, u.email) as name, u.role, count(*)::int as n ${base} and ${kind} = ${grp} group by u.id order by n desc`;
  const rows = await sql`select g.id, g.version, g.created_at, g.selections, g.custom_text, u.id as user_id, coalesce(u.name, u.email) as user_name, u.role as user_role,
      l.name as lead_name, l.phone as lead_phone, r.source, r.demo_room, o.storage_key as original_key, w.storage_key as work_key, ri.storage_key as result_key
    from (select g.id as gid ${base} and ${kind} = ${grp} ${who ? sql`and u.id = ${who}` : sql``} order by g.created_at desc, g.id limit ${size + 1} offset ${from}) p
    join generations g on g.id = p.gid join leads l on l.id = g.client_id join client_rooms r on r.id = g.room_id
    left join admin_users u on u.id = coalesce(g.generated_by, g.staff_user_id)
    left join images o on o.id = r.original_image_id left join images w on w.id = r.work_image_id left join images ri on ri.id = g.result_image_id
    order by g.created_at desc, g.id`;
  const url = (k) => (k ? store.url(k) : null);
  return {
    counts,
    people: people.map((p) => ({ id: Number(p.id), name: p.name ?? '', role: p.role, count: p.n })),
    more: rows.length > size,
    items: rows.slice(0, size).map((r) => ({
      id: r.id, version: r.version, createdAt: iso(r.created_at),
      by: r.user_id == null ? null : { id: Number(r.user_id), name: r.user_name ?? '', role: r.user_role },
      visitor: r.lead_name, phone: r.lead_phone, room: roomName(r),
      changes: changesOf(r),
      customText: r.custom_text ?? null, originalUrl: url(r.work_key ?? r.original_key), resultUrl: url(r.result_key),
    })),
  };
}

/** The full story of the room a picture belongs to: the original photo and every picture made of it, oldest first,
 *  also the options of its compares (hidden copies of the room, migration 016). null = unknown or deleted. */
export async function pictureStory(sql, store, id) {
  if (!/^[0-9a-f-]{36}$/.test(String(id))) return null;
  const [room] = await sql`select r.id, r.source, r.demo_room, l.name as lead_name, l.phone as lead_phone, o.storage_key as original_key, w.storage_key as work_key
    from generations g join client_rooms c on c.id = g.room_id join client_rooms r on r.id = coalesce(c.compare_of, c.id)
    join leads l on l.id = r.client_id left join images o on o.id = r.original_image_id left join images w on w.id = r.work_image_id
    where g.id = ${id} and l.deleted_at is null`;
  if (!room) return null;
  const rows = await sql`select g.id, g.version, g.created_at, g.selections, g.custom_text, c.compare_of, ri.storage_key as result_key,
      u.id as user_id, coalesce(u.name, u.email) as user_name, u.role as user_role,
      (select k.version from generations k where k.kept_from = g.id and k.room_id = ${room.id} limit 1) as kept_as
    from generations g join client_rooms c on c.id = g.room_id left join images ri on ri.id = g.result_image_id
    left join admin_users u on u.id = coalesce(g.generated_by, g.staff_user_id)
    where (c.id = ${room.id} or c.compare_of = ${room.id}) and g.status = 'done' and g.result_image_id is not null
      and g.kept_from is null and (g.progress->>'baseOf') is null
    order by g.created_at, g.version`;
  const url = (k) => (k ? store.url(k) : null);
  return {
    visitor: room.lead_name, phone: room.lead_phone, room: roomName(room), originalUrl: url(room.work_key ?? room.original_key),
    items: rows.map((r) => ({
      id: r.id, version: r.version, createdAt: iso(r.created_at), compare: !!r.compare_of, keptAs: r.kept_as ?? null,
      by: r.user_id == null ? null : { id: Number(r.user_id), name: r.user_name ?? '', role: r.user_role },
      changes: changesOf(r), customText: r.custom_text ?? null, resultUrl: url(r.result_key),
    })),
  };
}

/** Numbers for the History analytics. days: 7, 30, 90, or 0 = all time. Days and months are India time.
 *  {days, unit:'day'|'month', total, previous (the same length just before; null for all time), people, clients, cost,
 *   series:[{key, count}] (no gaps),
 *   signups:{visitors, forms, guests, series}: people who filled in the visitor details form (by phone, else email), and
 *   new Google accounts that became guests, groups:{team,client,guest,visitor}, topPeople, products, parts} */
export async function pictureStats(sql, { days = 30 } = {}) {
  const n = [7, 30, 90, 0].includes(Number(days)) ? Number(days) : 30;
  const unit = n ? 'day' : 'month';
  const start = (back) => sql`((date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => ${back}::int)) at time zone 'Asia/Kolkata')`;
  const base = n ? sql`${listed(sql)} and g.created_at >= ${start(n - 1)}` : listed(sql);
  const [sum] = await sql`select count(*)::int as total, count(distinct u.id)::int as people, count(distinct l.id)::int as clients, coalesce(sum(g.cost), 0)::float8 as cost ${base}`;
  const previous = n ? (await sql`select count(*)::int as c ${listed(sql)} and g.created_at >= ${start(2 * n - 1)} and g.created_at < ${start(n - 1)}`)[0].c : null;
  const found = await sql`select to_char(date_trunc(${unit}, g.created_at at time zone 'Asia/Kolkata'), 'YYYY-MM-DD') as key, count(*)::int as count ${base} group by 1 order by 1`;
  const [{ today }] = await sql`select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as today`;
  // every day (or month) in the range, also the empty ones
  const fill = (rows) => {
    const at = new Date(`${today}T00:00:00Z`), out = [], by = new Map(rows.map((r) => [r.key, r.count]));
    if (unit === 'month') at.setUTCDate(1);
    const end = at.toISOString().slice(0, 10);
    if (n) at.setUTCDate(at.getUTCDate() - (n - 1)); else if (rows.length) at.setTime(Date.parse(`${rows[0].key}T00:00:00Z`));
    for (let key = at.toISOString().slice(0, 10); key <= end; key = at.toISOString().slice(0, 10)) {
      out.push({ key, count: by.get(key) ?? 0 });
      if (unit === 'day') at.setUTCDate(at.getUTCDate() + 1); else at.setUTCMonth(at.getUTCMonth() + 1);
    }
    return out;
  };
  const series = fill(found);
  // visitor sign-ups: one person = one phone (else email), counted on the day they first signed up within the range
  const since = (col) => (n ? sql`and ${col} >= ${start(n - 1)}` : sql``);
  const who = sql`coalesce(nullif(phone, ''), nullif(lower(email), ''), id)`;
  const [leads] = await sql`select count(distinct ${who})::int as visitors, count(*)::int as forms from leads where deleted_at is null ${since(sql`created_at`)}`;
  const joined = await sql`select to_char(date_trunc(${unit}, first at time zone 'Asia/Kolkata'), 'YYYY-MM-DD') as key, count(*)::int as count
    from (select min(created_at) as first from leads where deleted_at is null ${since(sql`created_at`)} group by ${who}) p group by 1 order by 1`;
  const [{ guests }] = await sql`select count(*)::int as guests from admin_users where role = 'guest' ${since(sql`created_at`)}`;
  const groups = Object.fromEntries(PICTURE_GROUPS.map((k) => [k, 0]));
  for (const c of await sql`select ${kindOf(sql)} as kind, count(*)::int as n ${base} group by 1`) groups[c.kind] = c.n;
  const topPeople = await sql`select u.id, coalesce(u.name, u.email) as name, u.role, count(*)::int as count ${base} and u.id is not null group by u.id order by count desc, u.id limit 8`;
  // one row per choice of each picture (selections: [{label, line, variantId}])
  const picks = sql`from (select g.selections ${base}) s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.selections) = 'array' then s.selections else '[]'::jsonb end) x`;
  const products = await sql`select concat_ws(' · ', nullif(split_part(x->>'line', ' · ', 1), ''), nullif(split_part(x->>'line', ' · ', 2), '')) as name, count(*)::int as count
    ${picks} where x->>'variantId' is not null and coalesce(x->>'line', '') <> '' group by 1 order by count desc, name limit 8`;
  const parts = await sql`select regexp_replace(x->>'label', ' [(]every .*$', '') as name, count(*)::int as count
    ${picks} where coalesce(x->>'label', '') <> '' and x->>'label' not like 'Drawn area%' group by 1 order by count desc, name limit 8`;
  return { days: n, unit, total: sum.total, previous, people: sum.people, clients: sum.clients, cost: sum.cost, series, groups,
    signups: { visitors: leads.visitors, forms: leads.forms, guests, series: fill(joined) },
    topPeople: topPeople.map((p) => ({ id: Number(p.id), name: p.name ?? '', role: p.role, count: p.count })),
    products: products.map((p) => ({ name: p.name, count: p.count })), parts: parts.map((p) => ({ name: p.name, count: p.count })) };
}

// ---------- generation log (admin > History > Logs) ----------
export const LOG_KINDS = ['failed', 'part', 'model'];
/** Every AI picture where something went wrong, newest first: 'failed' (no picture at all), 'part' (a picture, but a part
 *  or area was missed: its notes say which) or 'model' (a picture, but a model answered with an error on the way).
 *  Requests refused before they start (limits, AI off, area too small) have no row, so they are not here.
 *  days: 7, 30, 90, or 0 = all time (India time). {days, counts:{failed,part,model}, items, more} */
export async function pictureLog(sql, store, { kind = 'all', days = 30, offset = 0, limit = 30 } = {}) {
  const only = LOG_KINDS.includes(kind) ? kind : null;
  const n = [7, 30, 90, 0].includes(Number(days)) ? Number(days) : 30;
  const from = Math.min(Math.max(Math.floor(Number(offset)) || 0, 0), 100000), size = Math.min(Math.max(Math.floor(Number(limit)) || 30, 1), 100);
  const part = sql`exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(g.notes) = 'array' then g.notes else '[]'::jsonb end) t
    where t like '%kept the quick preview%' or t like 'Checked: missed%' or t like 'The second try could not%')`;
  const what = sql`case when g.status = 'failed' then 'failed' when ${part} then 'part' else 'model' end`;
  const base = sql`from generations g join leads l on l.id = g.client_id join client_rooms r on r.id = g.room_id
    left join admin_users u on u.id = coalesce(g.generated_by, g.staff_user_id)
    where l.deleted_at is null and (g.status = 'failed' or (g.status = 'done' and g.kept_from is null and (g.error is not null or ${part})))
    ${n ? sql`and g.created_at >= ((date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => ${n - 1}::int)) at time zone 'Asia/Kolkata')` : sql``}`;
  const counts = Object.fromEntries(LOG_KINDS.map((k) => [k, 0]));
  for (const c of await sql`select ${what} as kind, count(*)::int as n ${base} group by 1`) counts[c.kind] = c.n;
  const rows = await sql`select g.id, g.version, g.created_at, g.selections, g.custom_text, g.error, g.notes, g.provider, g.provider_used, g.secs, ${what} as kind,
      u.id as user_id, coalesce(u.name, u.email) as user_name, u.role as user_role, l.name as lead_name, l.phone as lead_phone,
      r.source, r.demo_room, o.storage_key as original_key, w.storage_key as work_key, ri.storage_key as result_key
    from (select g.id as gid ${base} ${only ? sql`and ${what} = ${only}` : sql``} order by g.created_at desc, g.id limit ${size + 1} offset ${from}) p
    join generations g on g.id = p.gid join leads l on l.id = g.client_id join client_rooms r on r.id = g.room_id
    left join admin_users u on u.id = coalesce(g.generated_by, g.staff_user_id)
    left join images o on o.id = r.original_image_id left join images w on w.id = r.work_image_id left join images ri on ri.id = g.result_image_id
    order by g.created_at desc, g.id`;
  const url = (k) => (k ? store.url(k) : null);
  return {
    days: n, counts, more: rows.length > size,
    items: rows.slice(0, size).map((r) => ({
      id: r.id, kind: r.kind, version: r.version, createdAt: iso(r.created_at),
      by: r.user_id == null ? null : { id: Number(r.user_id), name: r.user_name ?? '', role: r.user_role },
      visitor: r.lead_name, phone: r.lead_phone, room: roomName(r), changes: changesOf(r), customText: r.custom_text ?? null,
      notes: Array.isArray(r.notes) ? r.notes.map(String).slice(0, 10) : [], error: r.error ?? null,
      model: r.provider_used ?? r.provider ?? null, secs: r.secs == null ? null : Number(r.secs),
      originalUrl: url(r.work_key ?? r.original_key), resultUrl: url(r.result_key),
    })),
  };
}

// ---------- lead score ----------
export async function scoreLead(sql, me, { leadId, score, note, suggested, signals }) {
  if (typeof leadId !== 'string' || !/^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(leadId)) fail(400, 'Unknown visitor.');
  if (!SCORES.includes(score)) fail(400, 'Choose hot, warm or cold.');
  if (note != null && (typeof note !== 'string' || note.length > 500)) fail(400, 'The note can have at most 500 characters.');
  const sug = SCORES.includes(suggested) ? suggested : null;
  const sig = signals && typeof signals === 'object' && !Array.isArray(signals) && JSON.stringify(signals).length <= 4000 ? signals : null;
  const admin = me.role === 'admin' || me.role === 'super';
  let rows;
  try {
    const [l] = await sql`select id, staff_user_id, created_at from leads where id = ${leadId} and deleted_at is null`;
    if (!l) fail(404, 'Unknown visitor.');
    const mine = me.uid && Number(l.staff_user_id) === Number(me.uid);
    // an untagged lead made in the last day: the staff member who scores it now is taken as its owner
    const fresh = l.staff_user_id == null && Date.now() - new Date(l.created_at).getTime() < 86400e3;
    if (!admin && !mine && !(fresh && me.uid)) fail(403, 'This visitor belongs to someone else.');
    rows = await sql`update leads set lead_score = ${score}, score_note = ${note ? note.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim() : null},
        score_suggested = ${sug}, score_signals = ${sig ? sql.json(sig) : null}, scored_at = now(), scored_by = ${me.uid ?? null},
        staff_user_id = case when staff_user_id is null and ${!admin && !!me.uid} then ${me.uid ?? null}::bigint else staff_user_id end
      where id = ${leadId} returning id`;
  } catch (e) { if (missing(e)) fail(503, 'Scores are not set up on this server yet.'); throw e; }
  return rows.length > 0;
}

/** Record who pressed generate, so the picture counts against their limit (quiet before migration 018). */
export const tagGeneratedBy = (sql, generationId, uid) => (uid && generationId ? quiet(sql`update generations set generated_by = ${uid} where id = ${generationId}`) : Promise.resolve(false));
