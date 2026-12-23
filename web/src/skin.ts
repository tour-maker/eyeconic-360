// Workspace skin: a workspace's branding may carry skin "neu" (soft neumorphism, src/skins/neu.css), its own colours and its
// logo. Applied by tagging <html> (data-skin, --skin-* variables), so a workspace without a skin looks exactly as before.
// The last answer is kept per link, so a returning visitor sees the skin from the first paint; offline it just stays.
import { showroomBranding, showroomSlug } from './showroom';

export const SKINS = ['neu'] as const;
// The temple look is the default everywhere; a workspace's own colours and logo still replace 360Eye's.
const DEFAULT: Look = { skin: 'neu', logoUrl: null, primary: '#E84933', accent: '#D63A24' };
const HEX = /^#[0-9a-fA-F]{6}$/;
const key = () => `eye_skin:${showroomSlug() ?? ''}`;
export interface Look { name?: string; skin: string | null; logoUrl: string | null; primary: string | null; accent: string | null }

export const skinActive = () => !!document.documentElement.dataset.skin;
/** The workspace's own name while a skin is on (sign-in title), else null. */
export const skinName = () => (skinActive() ? document.documentElement.dataset.skinName || null : null);

export function applySkin(look: Look | null) {
  const el = document.documentElement;
  const l = look && (SKINS as readonly string[]).includes(look.skin ?? '') ? look : DEFAULT;
  const skin = l.skin!;
  for (const a of ['skin', 'skinLogo', 'skinName']) delete el.dataset[a];
  for (const v of ['--skin-accent', '--skin-accent2', '--skin-logo']) el.style.removeProperty(v);
  el.dataset.skin = skin;
  if (l.name) el.dataset.skinName = l.name.slice(0, 60);
  el.dataset.theme = 'light'; // the skins are light; this also switches the dark-mode rules off
  if (l.primary && HEX.test(l.primary)) el.style.setProperty('--skin-accent', l.primary);
  if (l.accent && HEX.test(l.accent)) el.style.setProperty('--skin-accent2', l.accent);
  if (l.logoUrl && /^(https:\/\/|\/)[^\s"'<>()]*$/.test(l.logoUrl)) { el.style.setProperty('--skin-logo', `url("${l.logoUrl}")`); el.dataset.skinLogo = '1'; }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#F1E6DB');
}

/** The admin: a workspace owner's or editor's own skin (their workspace id), the 360Eye super admin gets the default.
 *  The last look is kept on the device (also for the sign-in screen); returns the workspace name while a skin is on. */
const ADMIN_KEY = 'eye_skin:admin';
export function adminSkinFromCache() {
  applySkin(null);
  try { const c = JSON.parse(localStorage.getItem(ADMIN_KEY) || 'null'); if (c) applySkin(c); } catch { /* private mode / bad value */ }
}
export async function adminSkinFor(workspaceId: string | null): Promise<void> {
  const own = workspaceId && workspaceId !== 'agneya' ? workspaceId : null;
  if (!own) { applySkin(null); try { localStorage.removeItem(ADMIN_KEY); } catch { /* private mode */ } return; }
  try {
    const r = await fetch(`/api/showroom/${own}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    const j = await r.json();
    const look: Look = { name: j.name, skin: typeof j.branding?.skin === 'string' ? j.branding.skin : null, logoUrl: j.branding?.logoUrl || null, primary: j.branding?.colours?.primary ?? null, accent: j.branding?.colours?.accent ?? null };
    applySkin(look);
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(look)); } catch { /* private mode */ }
  } catch { /* offline: keep what is applied */ }
}

export function startSkin() {
  applySkin(null);
  if (!showroomSlug()) return; // the master workspace (360Eye): the default look
  try { const c = JSON.parse(localStorage.getItem(key()) || 'null'); if (c) applySkin(c); } catch { /* private mode / bad value */ }
  showroomBranding().then((b) => {
    if (!b) return; // offline or unknown link: keep what was applied
    const look: Look = { name: b.name, skin: b.skin, logoUrl: b.logoUrl, primary: b.colours?.primary ?? null, accent: b.colours?.accent ?? null };
    applySkin(look);
    try { localStorage.setItem(key(), JSON.stringify(look)); } catch { /* private mode */ }
  }).catch(() => {});
}
