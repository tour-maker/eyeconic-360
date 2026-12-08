// Showroom catalogue: which categories each room type shows on an uploaded photo (dataset.roomKinds[].categories).
// A photo named after a room uses its list; any other name ("Other") shows every category. Admins edit this later in
// Admin > Catalogue > Room categories. Run once (it overwrites those lists):
//   node tools/showroom_room_kinds.mjs <in.json> [out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = ['veneer', 'wall', 'floor', 'door', 'lighting', 'chairs'];
export const ROOM_CATEGORIES = {
  living: BASE,
  hall: BASE,
  bedroom: ['veneer', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs'],   // Bedroom and Master bedroom
  kitchen: BASE,
  bathroom: ['wall', 'floor', 'door', 'lighting', 'bathroom'],
  office: BASE,
  balcony: ['wall', 'floor', 'lighting', 'chairs'],
};

export function showroomRoomKinds(d) {
  d.roomKinds ??= [];
  if (!d.roomKinds.some((k) => k.id === 'balcony')) d.roomKinds.push({ id: 'balcony', name: 'Balcony', room: null, categories: [] });
  const order = d.categories.map((c) => c.id);
  for (const k of d.roomKinds) if (ROOM_CATEGORIES[k.id]) k.categories = order.filter((id) => ROOM_CATEGORIES[k.id].includes(id));
  return d;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [inp, out = inp] = process.argv.slice(2);
  const raw = readFileSync(inp, 'utf8'), d = showroomRoomKinds(JSON.parse(raw));
  writeFileSync(out, JSON.stringify(d, null, 2) + '\n');
}
