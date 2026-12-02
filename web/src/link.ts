// Design links: every choice lives in the URL, so a link restores the exact design with no server.
//   /living?sofa=emerald-velvet&wall=sage&curtains=green-velvet.brass&bedroom.bed=walnut-platform
// Path = room being viewed. Keys = object ids without the "-1" suffix; other rooms are prefixed "room.".
// Values: a product (short name, its first word dropped), a finish id, or "product.finish".
import { loadRoomJson } from './loader';
import type { Catalogue, Choice, Room } from './types';

export const roomSlug = (roomId: string) => roomId.replace(/-\d+$/, '');
const objectKey = (room: Room, id: string) => {
  const short = id.replace(/-1$/, '');
  return room.objects.filter((o) => o.id.replace(/-1$/, '') === short).length === 1 ? short : id;
};
const productShort = (id: string) => id.split('-').slice(1).join('-') || id;

function encodeValue(room: Room, objectId: string, c: Choice, catalogue: Catalogue): string | null {
  if (c.kind === 'finish') return c.finish;
  if (c.kind !== 'product') return null; // custom AI results are not part of links
  const obj = room.objects.find((o) => o.id === objectId);
  const short = productShort(c.product);
  const clash =
    catalogue.finishes.some((f) => f.id === short) ||
    (obj?.options.filter((o) => productShort(o.product) === short).length ?? 0) > 1;
  const p = clash ? c.product : short;
  return c.finish ? `${p}.${c.finish}` : p;
}

function decodeValue(room: Room, objectId: string, value: string, catalogue: Catalogue): Choice | null {
  const obj = room.objects.find((o) => o.id === objectId);
  if (!obj) return null;
  const [head, finish] = value.split('.');
  const isFinish = (id?: string) => !!id && catalogue.finishes.some((f) => f.id === id);
  const opt = obj.options.find((o) => o.product === head) ?? obj.options.find((o) => productShort(o.product) === head);
  if (opt) return isFinish(finish) ? { kind: 'product', product: opt.product, finish } : { kind: 'product', product: opt.product };
  if (!finish && isFinish(head)) return { kind: 'finish', finish: head };
  return null;
}

export async function encodeDesign(
  currentRoomId: string,
  choices: Record<string, Record<string, Choice>>,
  catalogue: Catalogue,
): Promise<string> {
  const parts: string[] = [];
  const roomIds = [currentRoomId, ...Object.keys(choices).filter((r) => r !== currentRoomId)];
  for (const roomId of roomIds) {
    const entries = Object.entries(choices[roomId] ?? {});
    if (!entries.length) continue;
    const room = await loadRoomJson(roomId);
    for (const [objectId, c] of entries) {
      if (!room.objects.some((o) => o.id === objectId)) continue; // drawn areas are not in links
      const v = encodeValue(room, objectId, c, catalogue);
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
  catalogue: Catalogue,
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
    const c = room && obj && decodeValue(room, obj.id, value, catalogue);
    if (c) (choices[target] ??= {})[obj!.id] = c;
  }
  return { roomId, choices };
}
