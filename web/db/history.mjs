// "Welcome back": a visitor who gives the same phone AND email as before gets their earlier rooms and pictures,
// each with the key to open it, so they can carry on after logging out or on another device.
// Security note: phone + email is not a password. Anyone who knows both can see these photos. An SMS/email one-time code
// should replace it before this goes to the public.
import { roomsForVisitor } from './rooms.mjs';
import { view } from './generate.mjs';

export const cleanPhone = (s) => String(s ?? '').replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
export const phoneOk = (s) => /^[6-9]\d{9}$/.test(s);
export const emailOk = (s) => /^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(s) && s.length <= 120;

/** [{ ...room, token, generations: [newest first] }]; [] when nobody matches. */
export async function findHistory(sql, store, phoneIn, emailIn) {
  const phone = cleanPhone(phoneIn), email = String(emailIn ?? '').trim();
  if (!phoneOk(phone) || !emailOk(email)) return [];
  const rooms = await roomsForVisitor(sql, store, phone, email);
  if (!rooms.length) return [];
  const gens = await sql`
    select g.*, i.storage_key as result_key from generations g left join images i on i.id = g.result_image_id
    where g.room_id in ${sql(rooms.map((r) => r.id))} order by g.version desc`;
  return rooms.map((r) => ({ ...r, generations: gens.filter((g) => g.room_id === r.id).map((g) => view(store, g)) }));
}
