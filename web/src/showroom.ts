// Showroom links (FEATURE_SHOWROOMS=1 on the server): /s/<slug>/ or ?showroom=<slug> opens the studio with that
// showroom's catalogue, and its leads are tagged with it. The slug is kept for this tab (the app rewrites the address).
// With the switch off the server answers 404 and everything stays as before (the normal dataset.json).
const KEY = 'eye_showroom';
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;

function detect(): string | null {
  const fromUrl = /^\/s\/([^/?#]+)/.exec(location.pathname)?.[1] ?? new URLSearchParams(location.search).get('showroom');
  if (fromUrl && SLUG.test(fromUrl)) {
    try { sessionStorage.setItem(KEY, fromUrl); } catch { /* blocked */ }
    return fromUrl;
  }
  try { const v = sessionStorage.getItem(KEY); return v && SLUG.test(v) ? v : null; } catch { return null; }
}
const slug = typeof location === 'undefined' ? null : detect();
export const showroomSlug = () => slug;

/** The showroom's dataset, or null (no showroom link, switch off, unknown showroom, offline). */
export async function showroomDataset<T>(): Promise<T | null> {
  if (!slug) return null;
  try {
    const res = await fetch(`/api/showroom/${slug}/dataset.json`, { signal: AbortSignal.timeout(15000) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch { return null; }
}
