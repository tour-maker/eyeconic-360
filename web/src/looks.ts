// Pre-made ready looks (tools/make_looks.mjs): one AI picture per demo room and look, listed in rooms/<id>/looks.json.
// When the room's choices are exactly a look, the studio shows that picture at once (also offline: it is in the offline files).
import { DATA } from './loader';
import { lookIsOn, looksFor, slotChanges, type StudioData } from './data';
import type { Choice, Room } from './types';

export interface LooksFile { looks: { id: string; name: string; image: string }[] }
const files = new Map<string, Promise<LooksFile>>();

/** The room's looks.json (empty when it has none). */
export function loadLooks(roomId: string): Promise<LooksFile> {
  let p = files.get(roomId);
  if (!p) {
    p = fetch(`${DATA}/rooms/${roomId}/looks.json`).then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r.json() : { looks: [] }))
      .then((f: LooksFile) => ({ looks: Array.isArray(f?.looks) ? f.looks : [] }));
    p.catch(() => files.delete(roomId));
    files.set(roomId, p);
  }
  return p.catch(() => ({ looks: [] }));
}

/** The pre-made picture when `choices` are exactly one ready look (nothing more, nothing less), else null. */
export function lookImage(data: StudioData, room: Room, choices: Record<string, Choice> | undefined, file: LooksFile | null): string | null {
  const keys = Object.keys(choices ?? {});
  if (!file?.looks.length || !keys.length) return null;
  for (const l of looksFor(data, room)) {
    const f = file.looks.find((x) => x.id === l.id);
    if (!f) continue;
    const ch = slotChanges(data, room, l.items);
    if (Object.keys(ch).length === keys.length && keys.every((k) => k in ch) && lookIsOn(data, room, l, choices!)) return `${DATA}/rooms/${room.id}/${f.image}`;
  }
  return null;
}
