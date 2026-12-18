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

/** The showroom's name and logo (GET /api/showroom/<slug>), asked once; null without a showroom link, switch off or offline.
 *  Used for the owner's logo on the saved design image (Studio downloadDesign). */
export interface ShowroomBrand { name: string; logoUrl: string | null; skin: string | null; colours: { primary?: string | null; accent?: string | null } | null }
let brand: Promise<ShowroomBrand | null> | null = null;
export function showroomBranding(): Promise<ShowroomBrand | null> {
  // DISABLED: design-image-v1 (master logo) — if (!slug) return Promise.resolve(null);
  // without a showroom link the studio belongs to the master workspace ('agneya', shown as 360Eye): its logo when it has one
  return (brand ??= fetch(`/api/showroom/${slug ?? 'agneya'}`, { signal: AbortSignal.timeout(8000) })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && typeof j.name === 'string' ? { name: j.name, logoUrl: typeof j.branding?.logoUrl === 'string' && j.branding.logoUrl ? j.branding.logoUrl : null, skin: typeof j.branding?.skin === 'string' ? j.branding.skin : null, colours: j.branding?.colours ?? null } : null))
    .catch(() => { brand = null; return null; }));
}
