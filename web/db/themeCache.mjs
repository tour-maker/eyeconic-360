// Theme pictures of the DEMO rooms are shared: the first visitor who picks a room + size + budget + style pays for the
// picture, everyone after gets the same one with no model call. Only demo rooms (never a visitor's own photo). Kept in
// ai_layers (key "theme:...", room_ref "demo:<room>", object_ref "<size>|<theme>|<budget>"), files under themes/<room>/.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { addImage } from './rooms.mjs';

export const SIZES = ['Small', 'Medium', 'Large'];
export const sizeOf = (v) => (SIZES.includes(v) ? v : 'Medium');
const studio = (...p) => resolve(process.cwd(), 'public', 'studio', ...p);
const sha = (v) => createHash('sha256').update(v).digest('hex');
const thumbKey = (key) => key.replace(/\.jpg$/, '-thumb.jpg');

/** Every name in the published catalogue. A shared picture may only be described with these. */
async function catalogueNames() {
  const names = new Set();
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.name === 'string') names.add(x.name);
    Object.values(x).forEach(walk);
  };
  walk(JSON.parse(await readFile(studio('catalogue', 'dataset.json'), 'utf8')));
  return names;
}

/** Where this picture is shared, or null when it must not be: not a demo room, or words that are not from the catalogue
 *  (they come from the browser and would reach other visitors' pictures). The key also holds the prompt, the product
 *  pictures and the room photo, so a change to any of them makes a new picture. */
export async function themeSlot(room, { size, theme, budget }, built, edits, deps = {}) {
  const demo = room.demoRoom;
  if (!/^[a-z0-9-]+$/.test(demo ?? '') || !edits.length) return null;
  try {
    const names = await (deps.catalogueNames ?? catalogueNames)();
    if (edits.some((e) => [e.colourName, e.finishName].some((n) => n && !names.has(n)))) return null;
    const photo = deps.photoHash ?? sha(await readFile(studio('rooms', demo, 'photo.webp')));
    const key = `theme:${sha(JSON.stringify([demo, size, theme.id, budget, built.prompt, built.refs, photo])).slice(0, 40)}`;
    return { key, roomRef: `demo:${demo}`, ref: `${size}|${theme.id}|${budget}`, file: `themes/${demo}/${key.slice(6)}.jpg` };
  } catch (e) { console.error('theme cache:', e?.message); return null; }
}

/** The saved picture for a slot: { imageId, model }, or null. */
export async function findTheme(sql, slot) {
  const [hit] = await sql`select i.id as image_id, l.model from ai_layers l join images i on i.storage_key = l.storage_key
    where l.key = ${slot.key} order by i.created_at desc limit 1`;
  return hit ? { imageId: hit.image_id, model: hit.model } : null;
}

/** Keep a finished picture (and its small copy) for the next visitor. */
export async function saveTheme(sql, store, slot, { image, width, height, provider, model }) {
  await store.put(thumbKey(slot.file), await sharp(image).resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer());
  await addImage(sql, store, slot.file, image, 'generated', { width, height, model });
  await sql`insert into ai_layers (key, room_ref, object_ref, storage_key, provider, model)
    values (${slot.key}, ${slot.roomRef}, ${slot.ref}, ${slot.file}, ${provider}, ${model ?? null})
    on conflict (key) do update set storage_key = excluded.storage_key, model = excluded.model, created_at = now()`;
}

/** The saved pictures of a demo room at one size: { "<theme>|<budget>": { url, thumb } }, the newest of each. */
export async function listThemes(sql, store, demoRoom, size) {
  if (!/^[a-z0-9-]+$/.test(demoRoom)) return {};
  const rows = await sql`select object_ref, storage_key from ai_layers
    where room_ref = ${`demo:${demoRoom}`} and key like 'theme:%' and object_ref like ${`${sizeOf(size)}|%`} order by created_at`;
  return Object.fromEntries(rows.map((r) => [r.object_ref.slice(r.object_ref.indexOf('|') + 1), { url: store.url(r.storage_key), thumb: store.url(thumbKey(r.storage_key)) }]));
}
