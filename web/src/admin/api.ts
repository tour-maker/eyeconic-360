// Calls to the admin API. The session lives in an HttpOnly cookie set by the server.
import type { Lead } from '../lead';
import type { Dataset, Product, Room } from '../types';

export interface Change { label: string; line: string; hex: string | null }
/** One version of a room in the admin timeline: an AI picture ('ai') or a version that only exists on the visitor's device ('quick'). */
export interface ClientVersion { kind: 'ai' | 'quick' | 'original'; id: string; label: string; deviceLabel?: string; aiVersion: number | null; status: string; createdAt: string | null; imageUrl: string | null;
  changes: Change[]; customText: string | null; prompt: string | null; model: string | null; provider: string | null; providerUsed: string | null; secs: number | null; cost: number | null; notes: string[]; error: string | null }
/** A room design synced from the visitor's device (api/designs.ts). */
export interface ClientDesign { clientId: string; roomKey: string; roomName: string; updatedAt: string; data: { choices?: Record<string, unknown>; versions?: { label: string }[]; drawn?: unknown[]; requests?: string[] } }
export interface ClientRoom { id: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; name: string; createdAt: string | null; workUrl: string | null; originalUrl: string | null; roomKey: string | null; deviceOnly?: boolean; versions: ClientVersion[];
  /** compare sets (db/compare.mjs): the options compared in one category and the one kept; absent on older servers */ compares?: ClientCompare[] }
export interface ClientCompareItem { generationId: string | null; aiVersion: number | null; status: string | null; label: string; price: number | null; imageUrl: string | null; kept: boolean; versionLabel?: string | null }
export interface ClientCompare { id: string; category: string; createdAt: string | null; keptGenerationId: string | null; keptVersion: number | null; keptLabel?: string | null; items: ClientCompareItem[] }

export type Storage = 'local' | 'github' | 'readonly';
// GUEST ACCESS: 'guest' = signed in with Google with no role (live-demo QR, free AI designs)
export type Role = 'super' | 'admin' | 'staff' | 'client' | 'guest' | 'editor';
export interface AdminUser { id?: number; email: string | null; role: Role; showroomId: string | null; name?: string | null; phone?: string | null }
export interface Person { name: string; phone?: string; email?: string }
export interface Branding { logoUrl?: string; /** look of the workspace link: '' = standard, 'neu' = soft neumorphism (src/skins) */ skin?: string; colours?: { primary?: string; accent?: string };
  /** categories visitors see: Primary first, then Secondary (absent = every category) */ layout?: { primary: string[]; secondary: string[] } | null;
  /** this workspace's total of AI pictures (super admin sets it); absent = no extra limit */ ai?: { total?: number } | null }
export interface AiHistoryItem { id: string; version: number; status: string; reused: boolean; createdAt: string; error: string | null; visitor: string; phone: string; room: string;
  changes: { label: string; line: string; hex: string | null }[]; customText: string | null; originalUrl: string | null; resultUrl: string | null }
export interface AiHistory { total: number | null; used: number; left: number | null; items: AiHistoryItem[] }
export interface Showroom { id: string; name: string; branding: Branding; activeConfigId: number | null; active: boolean; owner?: { name: string | null; phone: string | null; email: string | null } }
export interface CatalogueConfig { id: number; showroomId: string; name: string; createdAt: string; updatedAt: string }

// Revision of the catalogue this page opened (set by GET dataset, sent back by every save).
// The server refuses a save made on an older revision, so two editors cannot overwrite each other.
let rev: number | null = null;
// Showrooms (FEATURE_SHOWROOMS=1): the catalogue config being edited; null = the master catalogue (or, for a showroom
// admin, their active config, whose id the server sends back as X-Config).
let target: number | null = null;
export const setTarget = (id: number | null) => { target = id; };
export const getTarget = () => target;
const ds = () => (target ? `dataset?config=${target}` : 'dataset');

async function call<T>(action: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/${action}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  const r = res.headers.get('X-Rev');
  if (r !== null) rev = Number(r);
  const cfg = res.headers.get('X-Config');
  if (cfg !== null) target = Number(cfg);
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

export const api = {
  session: () => call<{ ok: boolean; storage?: Storage; repo?: string | null; ai?: boolean }>('session'),
  login: (password: string) => call<{ ok: true; storage: Storage; ai?: boolean }>('login', 'POST', { password }),
  logout: () => call('logout', 'POST', {}),
  dataset: () => call<Dataset>(ds()),
  saveDataset: async (dataset: Dataset) => {
    const out = await call<{ ok: true; storage: Storage; rev?: number }>(ds(), 'PUT', { dataset, rev });
    if (typeof out.rev === 'number') rev = out.rev;
    return out;
  },
  clientHistory: (phone: string, email: string, ids: string[] = []) => call<{ rooms: ClientRoom[]; designs?: ClientDesign[]; error?: string }>('client-history', 'POST', { phone, email, ids }),
  /** one workspace's visitors (the server limits a workspace owner to their own) */
  workspaceLeads: (id: string) => call<{ leads: Lead[] }>(`leads?showroom=${encodeURIComponent(id)}`),
  aiUsage: () => call<{ calls: number; cost: number }>('ai-usage'),
  leads: () => call<{ store: 'database' | 'sheet' | 'file' | 'none'; leads: Lead[]; deleted?: (Lead & { deletedAt: string })[]; restoreDays?: number }>('leads'),
  /** soft delete (restorable), restore, or delete for good (only already deleted leads) */
  leadsChange: (how: 'delete' | 'restore' | 'purge', ids: string[]) => call<{ ok: true; changed: number }>(`leads-${how}`, 'POST', { ids }),
  rooms: () => call<{ rooms: Room[]; products: Product[] }>('rooms'),
  approve: (roomId: string, objectId: string, product: string, approved: boolean) =>
    call<{ ok: true; storage: Storage }>('approve', 'POST', { roomId, objectId, product, approved }),
  /** save a square WebP preview; returns the stored path (with a version tag) */
  savePreview: (path: string, image: string) => call<{ ok: true; storage: Storage; path: string }>('preview', 'POST', { path, image }),
  /** the showroom logo with FEATURE_SHOWROOMS off (settings row 'branding' / dataset.json): the saved design image's corner */
  branding: () => call<{ logoUrl: string }>('site-logo'),
  brandingSave: (logoUrl: string) => call<{ ok: true; logoUrl: string }>('site-logo', 'POST', { logoUrl }),
  previewBatch: (files: { path: string; image: string }[]) => call<{ ok: true; items: { path: string; sha: string | null }[] }>('preview-batch', 'POST', { files }),
  previewCommit: (items: { path: string; sha: string | null }[], dataset: Dataset, message: string) =>
    call<{ ok: true; storage: Storage; rev?: number }>('preview-commit', 'POST', { items, dataset, message }).then((out) => {
      if (typeof out.rev === 'number') rev = out.rev;
      return out;
    }),
  aiPreview: (prompt: string) => call<{ ok: true; image: string }>('ai-preview', 'POST', { prompt }),
  // ----- showrooms (FEATURE_SHOWROOMS=1; api/_showrooms.ts) -----
  config: () => call<{ showrooms: boolean }>('config').catch(() => ({ showrooms: false })),
  loginEmail: (email: string, password: string) => call<{ ok: true; storage: Storage; ai?: boolean }>('login', 'POST', { email, password }),
  me: () => call<{ ok: boolean; storage?: Storage; ai?: boolean; showrooms?: boolean; user?: AdminUser }>('session'),
  aiHistory: (showroom: string) => call<AiHistory>(`ai-history?showroom=${encodeURIComponent(showroom)}`),
  showrooms: () => call<{ showrooms: Showroom[]; configs: CatalogueConfig[]; users: AdminUser[]; master: string; aiUsed?: Record<string, { today: number; total: number }> }>('showrooms'),
  /** a workspace; the owner gets an admin login (tempPassword when no password was given, shown once) */
  showroomCreate: (id: string, name: string, owner?: Person & { password?: string }) => call<{ ok: true; showroom: Showroom; owner?: AdminUser; tempPassword?: string }>('showroom-create', 'POST', { id: id || undefined, name, owner }),
  showroomOwner: (id: string, p: { name?: string; phone?: string; email?: string }) => call<{ ok: true; showroom: Showroom }>('showroom-owner', 'POST', { id, ...p }),
  showroomUpdate: (id: string, patch: { name?: string; branding?: Branding }) => call<{ ok: true; showroom: Showroom }>('showroom-update', 'POST', { id, ...patch }),
  museClean: (image: string) => call<{ ok: true; image: string }>('muse-clean', 'POST', { image }),
  pdfRead: (image: string) => call<{ ok: true; items: { name: string; size: string; box: number[] }[] }>('pdf-read', 'POST', { image }),
  catalogueImport: (b: { brand: string; categoryId: string; showroomId?: string | null; types: { name: string; variants: { name: string; size?: string; code?: string; hex?: string; preview: string }[] }[] }) =>
    call<{ ok: true; added: number; target: string }>('catalogue-import', 'POST', b),
  templeAdd: (b: { name: string; categoryId?: string; description?: string; size?: string; material?: string; code?: string; price?: string | number; photo?: string; colours?: { name: string; hex: string }[] }) =>
    call<{ ok: true; type: { id: string; name: string; category: string; categoryName: string }; configId: number }>('temple-add', 'POST', b),
  userCreate: (u: Person & { role: Role; showroomId?: string | null; password?: string }) => call<{ ok: true; user: AdminUser; tempPassword?: string }>('user-create', 'POST', u),
  userUpdate: (userId: number, p: Partial<Person>) => call<{ ok: true; user: AdminUser }>('user-update', 'POST', { userId, ...p }),
  userDelete: (userId: number) => call<{ ok: true }>('user-delete', 'POST', { userId }),
  userReset: (userId: number, password: string) => call<{ ok: true }>('user-reset', 'POST', { userId, password }),
  configCreate: (showroomId: string, name: string, from: 'master' | number) => call<{ ok: true; config: CatalogueConfig }>('config-create', 'POST', { showroomId, name, from }),
  configSaveAs: (showroomId: string, name: string, dataset: Dataset) => call<{ ok: true; config: CatalogueConfig }>('config-save-as', 'POST', { showroomId, name, dataset }),
  configRename: (configId: number, name: string) => call<{ ok: true; config: CatalogueConfig }>('config-rename', 'POST', { configId, name }),
  /** save under a name; an existing name fails with status 409 (err.exists) unless overwrite */
  configSave: (showroomId: string, name: string, dataset: Dataset, overwrite = false) => call<{ ok: true; config: CatalogueConfig; overwritten: boolean }>('config-save', 'POST', { showroomId, name, dataset, overwrite }),
  configDelete: (configId: number) => call<{ ok: true }>('config-delete', 'POST', { configId }),
  configActivate: (showroomId: string, configId: number | null) => call<{ ok: true; showroom: Showroom }>('config-activate', 'POST', { showroomId, configId }),
  generate: (roomId: string, objectId: string, product: string) => call('generate', 'POST', { roomId, objectId, product }),
  /** design kit PDFs kept with these leads (api/kit.ts), newest first */
  kits: (ids: string[]) => call<{ kits: KitInfo[] }>(`kits?ids=${encodeURIComponent(ids.join(','))}`),
};
export interface KitInfo { id: string; clientId: string; createdAt: string; pages: number; rooms: string; size: number; url: string }

export const savedMessage = (s: Storage) =>
  s === 'github' ? 'Saved to GitHub. The live site updates in about a minute.' : 'Saved to the database. Visitors see it now.';

// ----- Google staff sign-in (api/auth; the session cookie is set by the Google sign-in in the studio) -----
export interface StaffUser { id: number | string; email: string; name: string | null; role: Role; picture?: string | null }
export interface StaffPerson { id: number | string; name: string | null; email: string; role: Role; disabled: boolean; createdAt: string | null; lastSeenAt: string | null; imageLimit?: number | null; imageUsed?: number; /** CLIENT PHONE (10 digits) */ phone?: string | null }
export type Score = 'hot' | 'warm' | 'cold';
/** lead scoring + the staff member who took the lead (added by the server to each lead of the admin list) */
export interface LeadScore { score?: Score | null; scoreNote?: string | null; scoreSuggested?: Score | null; scoredAt?: string | null; staffUserId?: number | string | null; staffName?: string | null; staffEmail?: string | null; /** GUEST ACCESS: 'Live demo QR', the link's ?src=, the owner's role */ source?: string | null; ref?: string | null; staffRole?: Role | null }
import { authFetch } from '../authFetch';
export const ROLE_NAME: Record<Role, string> = { editor: 'Temple editor', guest: 'Guest', client: 'Client', staff: 'Staff', admin: 'Admin', super: 'Super admin' };

async function auth<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await authFetch(path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}
/** admin > History: who made the picture */
export type PictureGroup = 'team' | 'client' | 'guest' | 'visitor';
export interface Picture { id: string; version: number; createdAt: string; by: { id: number; name: string; role: Role } | null; visitor: string | null; phone: string | null; room: string; changes: string[]; customText: string | null; originalUrl: string | null; resultUrl: string | null }
export interface PictureHistory { counts: Record<PictureGroup, number>; people: { id: number; name: string; role: Role; count: number }[]; items: Picture[]; more: boolean }
export interface StoryPicture { id: string; version: number; createdAt: string; compare: boolean; keptAs: number | null; by: Picture['by']; changes: string[]; customText: string | null; resultUrl: string | null }
export interface PictureStory { visitor: string | null; phone: string | null; room: string; originalUrl: string | null; items: StoryPicture[] }
/** whose pictures History shows (a name was pressed) */
export interface HistoryPerson { id: number; name: string; role: Role }
export type LogKind = 'failed' | 'part' | 'model';
export interface LogEntry { id: string; kind: LogKind; version: number; createdAt: string; by: HistoryPerson | null; visitor: string | null; phone: string | null; room: string; changes: string[]; customText: string | null; notes: string[]; error: string | null; model: string | null; secs: number | null; originalUrl: string | null; resultUrl: string | null }
export interface PictureLog { days: number; counts: Record<LogKind, number>; items: LogEntry[]; more: boolean }
export interface PictureStats { days: number; unit: 'day' | 'month'; total: number; previous: number | null; people: number; clients: number; cost: number;
  series: { key: string; count: number }[]; signups: { visitors: number; forms: number; guests: number; series: { key: string; count: number }[] }; groups: Record<PictureGroup, number>; topPeople: (HistoryPerson & { count: number })[]; products: { name: string; count: number }[]; parts: { name: string; count: number }[] }
export const staffApi = {
  log: (days: number, kind: LogKind | 'all', offset = 0) => auth<PictureLog>(`pictures?log=${days}&kind=${kind}&offset=${offset}`),
  stats: (days: number) => auth<PictureStats>(`pictures?stats=${days}`),
  story: (id: string) => auth<PictureStory>(`pictures?story=${encodeURIComponent(id)}`),
  pictures: (group: PictureGroup, person: number | null, offset = 0) => auth<PictureHistory>(`pictures?group=${group}${person ? `&person=${person}` : ''}&offset=${offset}`),
  /** the Google-signed-in person, or null (401 / no server route yet) */
  me: () => auth<{ user?: StaffUser }>('me').then((r) => r.user ?? null).catch(() => null),
  list: () => auth<{ staff: StaffPerson[] }>('staff'),
  add: (p: { name: string; email: string; role: Role; imageLimit?: number | null; phone?: string | null }) => auth<{ person: StaffPerson }>('staff', 'POST', p),
  update: (p: { id: StaffPerson['id']; name?: string; role?: Role; disabled?: boolean; imageLimit?: number | null; phone?: string | null; resetCount?: boolean }) => auth<{ person: StaffPerson }>('staff?action=update', 'POST', p),
  // GUEST ACCESS: free AI designs per guest (default 3)
  guestSettings: () => auth<{ limit: number }>('guest-settings'),
  saveGuestSettings: (limit: number) => auth<{ limit: number }>('guest-settings', 'POST', { limit }),
};
