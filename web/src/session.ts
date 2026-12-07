// The visitor's work survives a page reload: versions, choices, drawn parts, notes, rooms and the room on screen are kept in
// localStorage ('eye_session'); own photos (the working picture) in IndexedDB. Restored for the same visitor (the lead kept in
// sessionStorage); cleared by "New visitor". Best effort: storage blocked or full -> the studio works as before, nothing restored.
import { setCustomAssets } from './loader';
import { makeCustomAssets } from './custom';
import { isCustom, useStore } from './store';

const KEY = 'eye_session';
const DB = 'eye-session', STORE = 'photos';

function idb(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await idb();
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode); const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { ok(req ? req.result : undefined); db.close(); }; t.onerror = () => { no(t.error); db.close(); };
  });
}

/** Keep an own photo's working picture for this visitor (called when it is opened). */
export async function savePhoto(leadId: string, roomId: string, canvas: HTMLCanvasElement) {
  try {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (blob) await tx('readwrite', (s) => s.put(blob, `${leadId}|${roomId}`));
  } catch { /* blocked or full: no restore for this photo */ }
}

interface Snap { leadId: string; roomId: string; screen: string; rooms: { id: string; name: string }[]; customThumbs: Record<string, string>;
  versions: unknown; verCur: unknown; choices: unknown; drawn: unknown; requests: unknown; roomSizes?: unknown }

function snapshot() {
  const s = useStore.getState();
  if (!s.lead) return;
  const custom = s.rooms.filter((r) => isCustom(r.id));
  const snap: Snap = { leadId: s.lead.id, roomId: s.roomId, screen: s.screen, rooms: custom, customThumbs: s.customThumbs,
    versions: s.versions, verCur: s.verCur, choices: s.choices, drawn: s.drawn, requests: s.requests, roomSizes: s.roomSizes };
  try { localStorage.setItem(KEY, JSON.stringify(snap)); } catch { /* full or blocked */ }
}

/** Clear everything kept for the visitor ("New visitor"). */
export function clearSession() {
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
  void tx('readwrite', (s) => s.clear()).catch(() => {});
}

/** On start: bring back the same visitor's work, then keep saving it (debounced). */
export async function restoreSession(fromLink = false) {
  try {
    if (fromLink) throw 0;   // a design link shows that design, not the kept work
    const s = useStore.getState();
    const snap: Snap | null = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s.lead && snap && snap.leadId === s.lead.id) {
      const rooms: { id: string; name: string }[] = [];
      for (const r of snap.rooms ?? []) {
        const blob = await tx<Blob>('readonly', (st) => st.get(`${snap.leadId}|${r.id}`)).catch(() => undefined);
        if (!blob) continue;
        const bmp = await createImageBitmap(blob);
        const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d')!.drawImage(bmp, 0, 0);
        setCustomAssets(await makeCustomAssets(cv, r.name, r.id), r.id);
        rooms.push(r);
      }
      const keepRoom = !isCustom(snap.roomId) || rooms.some((r) => r.id === snap.roomId);
      useStore.setState((x) => ({
        rooms: [...x.rooms.filter((r) => !isCustom(r.id)), ...rooms],
        customThumbs: Object.fromEntries(rooms.map((r) => [r.id, snap.customThumbs?.[r.id] ?? ''])),
        versions: (snap.versions ?? {}) as typeof x.versions, verCur: (snap.verCur ?? {}) as typeof x.verCur,
        choices: (snap.choices ?? {}) as typeof x.choices, drawn: (snap.drawn ?? {}) as typeof x.drawn, requests: (snap.requests ?? {}) as typeof x.requests,
        roomSizes: (snap.roomSizes ?? {}) as typeof x.roomSizes,
        ...(keepRoom && snap.roomId ? { roomId: snap.roomId, ...(snap.screen === 'room' ? { screen: 'room' as const } : {}) } : {}),
      }));
    }
  } catch { /* nothing restored */ }
  let t = 0;
  useStore.subscribe(() => { window.clearTimeout(t); t = window.setTimeout(snapshot, 400); });
}
