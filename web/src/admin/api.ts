// Calls to the admin API. The session lives in an HttpOnly cookie set by the server.
import type { Lead } from '../lead';
import type { Dataset, Product, Room } from '../types';

export interface Change { label: string; line: string; hex: string | null }
/** One version of a room in the admin timeline: an AI picture ('ai') or a version that only exists on the visitor's device ('quick'). */
export interface ClientVersion { kind: 'ai' | 'quick' | 'original'; id: string; label: string; deviceLabel?: string; aiVersion: number | null; status: string; createdAt: string | null; imageUrl: string | null;
  changes: Change[]; customText: string | null; prompt: string | null; model: string | null; provider: string | null; providerUsed: string | null; secs: number | null; cost: number | null; notes: string[]; error: string | null }
/** A room design synced from the visitor's device (api/designs.ts). */
export interface ClientDesign { clientId: string; roomKey: string; roomName: string; updatedAt: string; data: { choices?: Record<string, unknown>; versions?: { label: string }[]; drawn?: unknown[]; requests?: string[] } }
export interface ClientRoom { id: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; name: string; createdAt: string | null; workUrl: string | null; originalUrl: string | null; roomKey: string | null; deviceOnly?: boolean; versions: ClientVersion[] }

export type Storage = 'local' | 'github' | 'readonly';

// Revision of the catalogue this page opened (set by GET dataset, sent back by every save).
// The server refuses a save made on an older revision, so two editors cannot overwrite each other.
let rev: number | null = null;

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
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

export const api = {
  session: () => call<{ ok: boolean; storage?: Storage; repo?: string | null; ai?: boolean }>('session'),
  login: (password: string) => call<{ ok: true; storage: Storage; ai?: boolean }>('login', 'POST', { password }),
  logout: () => call('logout', 'POST', {}),
  dataset: () => call<Dataset>('dataset'),
  saveDataset: async (dataset: Dataset) => {
    const out = await call<{ ok: true; storage: Storage; rev?: number }>('dataset', 'PUT', { dataset, rev });
    if (typeof out.rev === 'number') rev = out.rev;
    return out;
  },
  clientHistory: (phone: string, email: string, ids: string[] = []) => call<{ rooms: ClientRoom[]; designs?: ClientDesign[]; error?: string }>('client-history', 'POST', { phone, email, ids }),
  aiUsage: () => call<{ calls: number; cost: number }>('ai-usage'),
  leads: () => call<{ store: 'database' | 'sheet' | 'file' | 'none'; leads: Lead[]; deleted?: (Lead & { deletedAt: string })[]; restoreDays?: number }>('leads'),
  /** soft delete (restorable), restore, or delete for good (only already deleted leads) */
  leadsChange: (how: 'delete' | 'restore' | 'purge', ids: string[]) => call<{ ok: true; changed: number }>(`leads-${how}`, 'POST', { ids }),
  rooms: () => call<{ rooms: Room[]; products: Product[] }>('rooms'),
  approve: (roomId: string, objectId: string, product: string, approved: boolean) =>
    call<{ ok: true; storage: Storage }>('approve', 'POST', { roomId, objectId, product, approved }),
  /** save a square WebP preview; returns the stored path (with a version tag) */
  savePreview: (path: string, image: string) => call<{ ok: true; storage: Storage; path: string }>('preview', 'POST', { path, image }),
  previewBatch: (files: { path: string; image: string }[]) => call<{ ok: true; items: { path: string; sha: string | null }[] }>('preview-batch', 'POST', { files }),
  previewCommit: (items: { path: string; sha: string | null }[], dataset: Dataset, message: string) =>
    call<{ ok: true; storage: Storage; rev?: number }>('preview-commit', 'POST', { items, dataset, message }).then((out) => {
      if (typeof out.rev === 'number') rev = out.rev;
      return out;
    }),
  aiPreview: (prompt: string) => call<{ ok: true; image: string }>('ai-preview', 'POST', { prompt }),
  generate: (roomId: string, objectId: string, product: string) => call('generate', 'POST', { roomId, objectId, product }),
  /** design kit PDFs kept with these leads (api/kit.ts), newest first */
  kits: (ids: string[]) => call<{ kits: KitInfo[] }>(`kits?ids=${encodeURIComponent(ids.join(','))}`),
};
export interface KitInfo { id: string; clientId: string; createdAt: string; pages: number; rooms: string; size: number; url: string }

export const savedMessage = (s: Storage) =>
  s === 'github' ? 'Saved to GitHub. The live site updates in about a minute.' : 'Saved to the database. Visitors see it now.';
