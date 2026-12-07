// Design links: every choice lives in the URL, so a link restores the exact design with no server.
//   /living?sofa=emerald-velvet&wall=sage~matt&chair=~~wingback&bedroom.ac=matte-black
// Path = room being viewed. Keys = object ids without the "-1" suffix; other rooms are prefixed "room.".
// Value = main[~finish[~variant[~type]]], where main is a ready option (short name, first word dropped),
// a colour id, or "option.colour". Empty trailing parts are left out. Links from before still work.
import type { StudioData } from './data';
import { isEmpty, readyOptions } from './data';
import { loadRoomJson } from './loader';
import type { Choice, Room } from './types';

export const roomSlug = (roomId: string) => roomId.replace(/-\d+$/, '');
const objectKey = (room: Room, id: string) => {
  const short = id.replace(/-1$/, '');
  return room.objects.filter((o) => o.id.replace(/-1$/, '') === short).length === 1 ? short : id;
};
const productShort = (id: string) => id.split('-').slice(1).join('-') || id;

function encodeValue(room: Room, objectId: string, c: Choice, data: StudioData): string | null {
  if (isEmpty(c)) return null;
  const obj = room.objects.find((o) => o.id === objectId);
  let main = '';
  if (c.product) {
    const short = productShort(c.product);
    const clash = data.colours.has(short) || (obj?.options.filter((o) => productShort(o.product) === short).length ?? 0) > 1;
    main = clash ? c.product : short;
    if (c.colour) main += `.${c.colour}`;
  } else if (c.colour) main = c.colour;
  return [main, c.surface ?? '', c.variant ?? '', c.type ?? ''].join('~').replace(/~+$/, '') || null; // a custom note alone is never in a link
}

function decodeValue(room: Room, objectId: string, value: string, data: StudioData): Choice | null {
  const obj = room.objects.find((o) => o.id === objectId);
  if (!obj) return null;
  const [main = '', surface, variant, typeId] = value.split('~');
  const [head, colour] = main.split('.');
  const choice: Choice = {};
  const opts = readyOptions(obj);
  const opt = head && (opts.find((o) => o.product === head) ?? opts.find((o) => productShort(o.product) === head));
  if (opt) {
    choice.product = opt.product;
    if (colour && data.colours.has(colour)) choice.colour = colour;
  } else if (head && !colour && data.colours.has(head)) choice.colour = head;
  if (surface && data.surfaces.has(surface)) choice.surface = surface;
  if (typeId && data.typesFor(room.id, objectId).some((t) => t.id === typeId)) choice.type = typeId;
  const type = data.types.get(choice.type ?? '') ?? data.typeOf(room.id, objectId);
  if (variant && type?.variants.some((v) => v.id === variant)) choice.variant = variant;
  return isEmpty(choice) ? null : choice;
}

const isCustom = (id: string) => id === 'custom' || id.startsWith('custom-');

export async function encodeDesign(
  currentRoomId: string,
  choices: Record<string, Record<string, Choice>>,
  data: StudioData,
): Promise<string> {
  // a visitor's own photo stays on their device, so it is never part of a link
  if (isCustom(currentRoomId)) return '/';
  const parts: string[] = [];
  const roomIds = [currentRoomId, ...Object.keys(choices).filter((r) => r !== currentRoomId && !isCustom(r))];
  for (const roomId of roomIds) {
    const entries = Object.entries(choices[roomId] ?? {});
    if (!entries.length) continue;
    const room = await loadRoomJson(roomId);
    for (const [objectId, c] of entries) {
      if (!room.objects.some((o) => o.id === objectId)) continue; // drawn areas are not in links
      const v = encodeValue(room, objectId, c, data);
      if (!v) continue;
      const key = objectKey(room, objectId);
      parts.push(`${roomId === currentRoomId ? '' : roomSlug(roomId) + '.'}${key}=${encodeURIComponent(v)}`);
    }
  }
  return `/${roomSlug(currentRoomId)}${parts.length ? '?' + parts.join('&') : ''}`;
}

export async function decodeDesign(
  url: URL,
  rooms: { id: string }[],
  data: StudioData,
): Promise<{ roomId: string | null; choices: Record<string, Record<string, Choice>> }> {
  const bySlug = new Map(rooms.map((r) => [roomSlug(r.id), r.id]));
  const roomId = bySlug.get(url.pathname.replace(/^\/+|\/+$/g, '')) ?? null;
  const choices: Record<string, Record<string, Choice>> = {};
  const current = roomId ?? rooms[0]?.id;
  for (const [rawKey, value] of url.searchParams) {
    const dot = rawKey.indexOf('.');
    const target = dot > 0 ? bySlug.get(rawKey.slice(0, dot)) : current;
    const key = dot > 0 ? rawKey.slice(dot + 1) : rawKey;
    if (!target) continue;
    const room = await loadRoomJson(target).catch(() => null);
    const obj = room?.objects.find((o) => o.id === key || o.id === `${key}-1`);
    const c = room && obj && decodeValue(room, obj.id, value, data);
    if (c) (choices[target] ??= {})[obj!.id] = c;
  }
  return { roomId, choices };
}

/** The public site, for links and QR codes printed or sent from a local or LAN server (never localhost / 192.168.* …). */
export const PUBLIC_ORIGIN = 'https://studio.360eye.tech';
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local)$/i;
/** location.origin, or PUBLIC_ORIGIN when this is a local / LAN address. */
export function publicOrigin(origin = typeof location === 'undefined' ? '' : location.origin): string {
  try { return LOCAL_HOST.test(new URL(origin).hostname) ? PUBLIC_ORIGIN : origin; } catch { return PUBLIC_ORIGIN; }
}
/** The same link on the public site when it points at a local / LAN address. */
export function publicUrl(url: string): string {
  try {
    const u = new URL(url, typeof location === 'undefined' ? PUBLIC_ORIGIN : location.href), o = publicOrigin(u.origin);
    return o === u.origin ? u.href : o + u.pathname + u.search + u.hash;
  } catch { return url; }
}
