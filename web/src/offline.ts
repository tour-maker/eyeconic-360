// Everything the visitor site needs with no internet: the app (stored by the service worker) and the studio data
// (dataset, rooms, approved previews), downloaded once here. Used by the visitor page after it loads, and by /admin.
import { typesOf } from './data';
import { thumbOf } from './components/SmallImg';
import type { Dataset, Room } from './types';

const DATA = 'eye-data', DONE = 'eye_offline';
export interface OfflineStatus { at: string; files: number; bytes: number }
export const offlineStatus = (): OfflineStatus | null => { try { return JSON.parse(localStorage.getItem(DONE) ?? 'null'); } catch { return null; } };
export const canOffline = () => 'serviceWorker' in navigator && 'caches' in window && import.meta.env.PROD;

/** Register the worker and wait until the app itself is stored. */
export async function registerWorker(): Promise<void> {
  if (!canOffline()) throw new Error('This browser cannot work offline. Use Chrome, Edge or Safari on the https site.');
  const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .catch(() => { throw new Error('No connection. Connect to the internet and press Prepare for offline again.'); });
  await reg.update().catch(() => {});
  const w = reg.installing ?? reg.waiting;
  if (!w) return;
  await new Promise<void>((ok, bad) => {
    const check = () => { if (w.state === 'activated') ok(); else if (w.state === 'redundant') bad(new Error('The app could not be stored. Check the connection and try again.')); };
    w.addEventListener('statechange', check);
    check();
  });
}

const json = async <T,>(u: string): Promise<T> => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(`Could not load ${u}`); return r.json(); };

type Reader = <T>(u: string) => Promise<T>;
/** Every studio file the visitor site can ask for. */
export async function offlineFiles(read: Reader = json): Promise<string[]> {
  const base = '/studio/catalogue/';
  const out = new Set([`${base}dataset.json`, `${base}catalogue.json`, '/studio/rooms/index.json']);
  const [d, rooms] = await Promise.all([read<Dataset>(`${base}dataset.json`), read<{ id: string }[]>('/studio/rooms/index.json')]);
  for (const { id } of rooms) {
    const dir = `/studio/rooms/${id}/`;
    const room = await read<Room>(`${dir}room.json`);
    for (const f of ['room.json', 'thumb.webp', room.photo]) out.add(dir + f);
    // the pre-made ready looks (tools/make_looks.mjs); a room without them has no looks.json
    const looks = await read<{ looks?: { image: string }[] }>(`${dir}looks.json`).catch(() => null);
    if (looks?.looks?.length) { out.add(`${dir}looks.json`); for (const l of looks.looks) out.add(dir + l.image); }
  }
  for (const c of d.categories)
    for (const t of typesOf(c))
      for (const x of [t, ...t.variants, ...t.variants.flatMap((v) => v.palette), ...t.variants.flatMap((v) => Object.values(v.options).flatMap((l) => l ?? []))])
        if (x.preview && !x.previewPlaceholder) {
          out.add(base + x.preview);
          const t = thumbOf(base + x.preview); // small version (optional: an image saved since the last thumbnail run has none)
          if (t) out.add(t);
        }
  for (const c of d.categories) // close-up swatches (small places)
    for (const t of typesOf(c))
      for (const x of [t, ...t.variants] as { swatch?: string }[])
        if (x.swatch) { out.add(base + x.swatch); const t2 = thumbOf(base + x.swatch); if (t2) out.add(t2); }
  return [...out];
}

/** Thumbnails are optional: a missing one falls back to the full image, which is stored. */
const optional = (f: string) => f.includes('/previews/_t/');

/** Download every file. `force` fetches all again; otherwise only what is missing. Old files are removed at the end. */
export async function downloadAll(onProgress: (done: number, total: number) => void = () => {}, force = false): Promise<OfflineStatus> {
  const files = await offlineFiles();
  const c = await caches.open(DATA);
  let done = 0, bytes = 0;
  const failed: string[] = [];
  const queue = [...files];
  const work = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const url = new URL(f, location.origin).href;
      try {
        let r = force || f.endsWith('.json') ? undefined : await c.match(url);
        for (let i = 0; !r && i < 3; i++) {
          const x = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(30000) }).catch(() => null);
          if (x?.ok && !(x.headers.get('content-type') ?? '').includes('text/html')) { await c.put(url, x.clone()); r = x; } else if (i < 2) await new Promise((s) => setTimeout(s, 700));
        }
        if (!r) throw new Error();
        const size = (await r.clone().arrayBuffer()).byteLength; // awaited first: several downloads run at once
        bytes += size;
      } catch { if (!optional(f)) failed.push(f); }
      onProgress(++done, files.length);
    }
  };
  await Promise.all(Array.from({ length: force ? 6 : 3 }, work));
  if (failed.length) throw new Error(`${failed.length} of ${files.length} files did not download (${failed.slice(0, 2).join(', ')}). Try again.`);
  const want = new Set(files.map((f) => new URL(f, location.origin).href));
  for (const k of await c.keys()) if (!want.has(k.url)) await c.delete(k);
  const s = { at: new Date().toISOString(), files: files.length, bytes };
  localStorage.setItem(DONE, JSON.stringify(s));
  return s;
}

/** Is it all really stored on this device? (needs no internet) */
export async function checkOffline(): Promise<{ app: boolean; missing: number; total: number }> {
  const c = await caches.open(DATA);
  const app = !!(await navigator.serviceWorker.getRegistration('/'))?.active
    && (await Promise.all((await caches.keys()).filter((k) => k.startsWith('eye-app-')).map(async (k) => !!(await (await caches.open(k)).match('/'))))).some(Boolean);
  try {
    const files = await offlineFiles(async (u) => { const r = await c.match(new URL(u, location.origin).href); if (!r) throw new Error(u); return r.json(); });
    const have = new Set((await c.keys()).map((k) => k.url));
    return { app, missing: files.filter((f) => !optional(f) && !have.has(new URL(f, location.origin).href)).length, total: files.length };
  } catch { return { app, missing: 1, total: 1 }; }
}

/** The app version a service worker serves (sw.template.js answers 'eye-version'); null if it does not answer (an older
 *  worker) or there is none. */
function swVersion(w: ServiceWorker | null): Promise<string | null> {
  if (!w) return Promise.resolve(null);
  return new Promise((ok) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => ok(null), 2000);
    ch.port1.onmessage = (e) => { clearTimeout(t); ok(typeof e.data?.version === 'string' ? e.data.version : null); };
    try { w.postMessage({ type: 'eye-version' }, [ch.port2]); } catch { clearTimeout(t); ok(null); }
  });
}

/** Visitor page: after it has loaded and settled, store everything quietly (not on data-saver connections). */
export function startOffline() {
  if (!canOffline()) return;
  let had = !!navigator.serviceWorker.controller;
  // DISABLED: sw-update-flag-only — any new worker only set a flag, read at the next "New visitor" (a page left open on a
  // phone kept the old app for the whole visit, or for days):
  // navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) (window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate = true; had = true; });
  // the version this page runs: the worker that served it (asked at once), or, for a page from the network, the first
  // worker that takes it over. A later worker with ANOTHER version = a new app: "Updated, tap to reload" (UpdateBar.tsx).
  let mine: Promise<string | null> = had ? swVersion(navigator.serviceWorker.controller).then((v) => v ?? 'unknown') : Promise.resolve(null);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const ctl = navigator.serviceWorker.controller;
    if (!had) { had = true; mine = swVersion(ctl); return; }
    void Promise.all([mine, swVersion(ctl)]).then(([a, b]) => {
      if (!b || a === b) return;   // the same version registered again: nothing new
      (window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate = true;
      window.dispatchEvent(new Event('eye:app-updated'));
    });
  });
  // a phone resumes the open page from the background: look for a newer app then too (not only once at page load)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void navigator.serviceWorker.getRegistration('/').then((r) => r?.update()).catch(() => {});
  });
  const go = () => setTimeout(async () => {
    try {
      await registerWorker();
      const net = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
      if (!net?.saveData) await downloadAll();
    } catch { /* no connection or no space: tried again on the next load */ }
  }, 4000);
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
}
