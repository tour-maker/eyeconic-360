// "Welcome back": a visitor who gives the same phone AND email as before gets their earlier rooms and pictures,
// each with the key to open it, so they can carry on after logging out or on another device.
// Security note: phone + email is not a password. Anyone who knows both can see these photos. An SMS/email one-time code
// should replace it before this goes to the public.
import { roomsForVisitor } from './rooms.mjs';
import { view } from './generate.mjs';
import { comparesForRooms } from './compare.mjs';
import { listDesigns } from './designs.mjs';

export const cleanPhone = (s) => String(s ?? '').replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
export const phoneOk = (s) => /^[6-9]\d{9}$/.test(s);
export const emailOk = (s) => /^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(s) && s.length <= 120;

/** [{ ...room, token, generations: [newest first], compares: [compare sets, oldest first] }]; [] when nobody matches. */
export async function findHistory(sql, store, phoneIn, emailIn) {
  const phone = cleanPhone(phoneIn), email = String(emailIn ?? '').trim();
  if (!phoneOk(phone) || !emailOk(email)) return [];
  const rooms = await roomsForVisitor(sql, store, phone, email);
  if (!rooms.length) return [];
  const gens = await sql`
    select g.*, i.storage_key as result_key from generations g left join images i on i.id = g.result_image_id
    where g.room_id in ${sql(rooms.map((r) => r.id))} order by g.version desc`;
  // compare sets (db/compare.mjs): the options compared in one category, which one was kept; [] before migration 015
  const sets = await comparesForRooms(sql, store, rooms.map((r) => r.id)).catch((e) => { console.error('history compares:', e?.message); return new Map(); });
  // was: return rooms.map((r) => ({ ...r, generations: gens.filter((g) => g.room_id === r.id).map((g) => view(store, g)) }));
  return rooms.map((r) => ({ ...r, generations: gens.filter((g) => g.room_id === r.id).map((g) => view(store, g)), compares: sets.get(r.id) ?? [] }));
}

/** The visitor's designs (db/designs.mjs: the choices and quick-preview versions synced from the device), for every visit
 *  with this phone AND email (each visit is a new lead id). Without these, a visitor whose photo never reached our server
 *  (only quick previews) had "No earlier work yet" on Start -> History. [] when nobody matches. */
export async function designsForVisitor(sql, phoneIn, emailIn) {
  const phone = cleanPhone(phoneIn), email = String(emailIn ?? '').trim();
  if (!phoneOk(phone) || !emailOk(email)) return [];
  const ids = (await sql`select id from leads where phone = ${phone} and lower(email) = ${email.toLowerCase()} and deleted_at is null`).map((r) => r.id);
  return (await listDesigns(sql, ids)).slice(0, 50);
}

/** Admin: the same rooms and pictures, plus each picture's prompt, model and error; no room keys. */
export async function adminHistory(sql, store, phone, email) {
  const rooms = await findHistory(sql, store, phone, email);
  const ids = rooms.flatMap((r) => r.generations.map((g) => g.id));
  const extra = ids.length ? await sql`select id, prompt, custom_text, model, provider_used, secs, drift, error from generations where id in ${sql(ids)}` : [];
  const X = new Map(extra.map((e) => [e.id, e]));
  return rooms.map(({ token, ...r }) => ({
    ...r,
    generations: r.generations.map((g) => {
      const e = X.get(g.id) ?? {};
      return { ...g, prompt: e.prompt ?? null, customText: e.custom_text ?? null, model: e.model ?? null, secs: e.secs == null ? null : Number(e.secs), drift: e.drift == null ? null : Number(e.drift), error: e.error ?? g.error };
    }),
  }));
}
