// Admin API (Vercel function; also mounted by the Vite dev server). Only the /admin page calls it.
//   POST login {password} · POST logout · GET session
//   GET dataset · PUT dataset {dataset}
//   GET ai-usage -> today's AI edits and their cost {calls, cost} (zeros without a database)
//   GET leads (visitor details; never public) · POST leads-delete | leads-restore | leads-purge {ids}
//   POST preview {path, image} (square WebP) · POST ai-preview {prompt} (needs AI_IMAGE_KEY)
//   GET room-pipeline (Meet's AI engine, read only) · POST room-pipeline-preview {room, selections, customText?, test?} (builds the prompt, never calls a model)
//   GET rooms · POST approve {roomId, objectId, product, approved} · POST generate {roomId, objectId, product}
// The password comes from ADMIN_PASSWORD (.env locally, Vercel environment variables live). It never
// reaches the browser: the browser gets a signed, HttpOnly session cookie.
//
// Where saves go:
//   local  - running on this computer: writes the files in the repo directly.
//   github - live, with GITHUB_TOKEN set: one commit to main per save, so Vercel redeploys (about a minute).
//   readonly - live without GITHUB_TOKEN: can view, cannot save.
//   The VPS server (web/server/server.ts) sets EYECONIC_SERVER=1: always local (plain files on the server).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { dbOn as leadsDbOn, leadsDb, leadsDir, localMode, sheet, sheetOn, withLeadsFile } from '../lead.js';
import { kitsFor } from '../kit';
import { listLeads, listDeleted, deleteLeads, restoreLeads, purgeLeads, RESTORE_DAYS } from '../../db/leads.mjs';
import { adminTimeline } from '../../db/history-admin.mjs';
import { connect } from '../../db/client.mjs';
import { readDataset, saveDataset } from '../../db/sync.mjs';
import { storage } from '../../db/storage.mjs';
import * as muse from '../../db/providers/muse.mjs';
import { usageToday } from '../../db/generate.mjs';
import { showroomsOn, getShowroom, getConfig, saveConfig } from '../../db/showrooms.mjs';
import { showroomsAdmin } from '../_showrooms.js';
import { pipelineInfo, pipelinePreview } from '../_roomPipeline';
import { readStaff, type StaffSession } from '../../db/staffSession.mjs';
import { stillAllowed } from '../../db/staffUsers.mjs';

const COOKIE = 'eye_admin';
const SESSION_HOURS = 12;
const REPO = process.env.GITHUB_REPO || 'scrapings102/agneya-studio';
const BRANCH = process.env.GITHUB_BRANCH || 'main';

// ---------- auth ----------
const password = () => process.env.ADMIN_PASSWORD || '';
const key = () => createHmac('sha256', 'eye-admin-v1').update(password() + (process.env.ADMIN_SECRET || '')).digest();
const sign = (v: string) => createHmac('sha256', key()).update(v).digest('hex');

function sameText(a: string, b: string) {
  const ha = createHmac('sha256', 'cmp').update(a).digest();
  const hb = createHmac('sha256', 'cmp').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function sessionOk(req: Request) {
  if (!password()) return false;
  const raw = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return false;
  const [exp, mac] = decodeURIComponent(raw).split('.');
  return !!exp && !!mac && Number(exp) > Date.now() && sameText(mac, sign(exp));
}

/** A Google-signed-in admin or super admin (eye_staff cookie, api/auth.ts) counts as a logged-in admin; staff role: nothing. */
async function staffAdmin(req: Request): Promise<StaffSession | null> {
  const s = readStaff(req);
  // was (a deny-list; a guest would have passed): if (!s || s.role === 'staff' || s.role === 'client') return null;
  if (!s || (s.role !== 'admin' && s.role !== 'super')) return null;
  const u = await stillAllowed(dbOn() ? db() : null, s).catch((e: Error) => { console.error('admin staff session:', e.message); return null; });
  return u && (u.role === 'admin' || u.role === 'super') ? u : null;
}

function cookie(value: string, maxAge: number) {
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

// ---------- storage ----------
type Mode = 'local' | 'github' | 'readonly';
const repoRoot = () => resolve(process.cwd(), '..');
function mode(): Mode {
  if (process.env.EYECONIC_SERVER === '1') return 'local';
  if (process.env.GITHUB_TOKEN) return 'github';
  if (!process.env.VERCEL && existsSync(join(repoRoot(), 'studio', 'rooms', 'index.json'))) return 'local';
  return 'readonly';
}

async function gh(path: string, init: RequestInit = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function readText(path: string, origin: string): Promise<string> {
  const m = mode();
  if (m === 'local') return readFile(join(repoRoot(), path), 'utf8');
  if (m === 'github') {
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}`, {
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github.raw' },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} reading ${path}`);
    return res.text();
  }
  // read-only: the deployed copy of studio/ is served at /studio/
  const res = await fetch(`${origin}/${path.replace(/^studio\//, 'studio/')}`);
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`);
  return res.text();
}

/** Write several files at once: one commit on GitHub, plain files locally. */
type OutFile = { path: string; content: string } | { path: string; base64: string } | { path: string; sha: string };
async function writeFiles(files: OutFile[], message: string) {
  const m = mode();
  if (m === 'readonly') throw new HttpError(503, 'Saving on the live site needs GITHUB_TOKEN in the Vercel settings. You can still download the file.');
  if (m === 'local') {
    for (const f of files) {
      const p = join(repoRoot(), f.path);
      await mkdir(dirname(p), { recursive: true });
      if ('sha' in f) continue; // local batches are written when uploaded
      await writeFile(p, 'base64' in f ? Buffer.from(f.base64, 'base64') : f.content);
    }
    return;
  }
  const ref = await gh(`/git/ref/heads/${BRANCH}`);
  const parent = await gh(`/git/commits/${ref.object.sha}`);
  const entries = await Promise.all(
    files.map(async (f) => {
      if ('sha' in f) return { path: f.path, mode: '100644', type: 'blob', sha: f.sha };
      if (!('base64' in f)) return { path: f.path, mode: '100644', type: 'blob', content: f.content };
      const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: f.base64, encoding: 'base64' }) });
      return { path: f.path, mode: '100644', type: 'blob', sha: blob.sha };
    }),
  );
  const tree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree: entries }) });
  const commit = await gh('/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message: `${message}\n\nSaved from the 360Eye admin panel.`, tree: tree.sha, parents: [ref.object.sha] }),
  });
  await gh(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
}

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ---------- database (Supabase) ----------
// With DATABASE_URL set the catalogue lives in the database: GET dataset reads it, PUT dataset saves only the
// records that changed (refusing a stale save), then the visitor files are rewritten from it (the "publish").
// Without it (or while the tables are empty) the old file flow is used.
const dbOn = () => !!process.env.DATABASE_URL;
let pool: any;
const db = () => (pool ??= connect());
const imagesOn = () => !!process.env.S3_ENDPOINT && !!process.env.S3_BUCKET && !!process.env.S3_ACCESS_KEY_ID;
/** Copy a saved preview to the image server (img.360eye.tech). The local copy stays for the visitor app and offline mode. */
async function mirrorImage(path: string, b64: string) {
  if (!imagesOn()) return;
  try { await storage().put(path, Buffer.from(b64, 'base64')); } catch (e) { console.error('image server upload failed for', path, (e as Error).message); }
}
/** The stored showroom logo setting ({logoUrl}) or null: settings row 'branding' with a database, else dataset.json. */
async function storedBranding(origin: string): Promise<{ logoUrl: string } | null> {
  const ok = (v: any) => (v && typeof v.logoUrl === 'string' && v.logoUrl ? { logoUrl: v.logoUrl as string } : null);
  try {
    if (dbOn()) { const { dataset } = await readDataset(db()); if (dataset.categories.length) return ok(dataset.branding); }
    return ok(JSON.parse(await readText('studio/catalogue/dataset.json', origin)).branding);
  } catch { return null; }
}
async function saveCatalogue(dataset: any, rev?: number | null) {
  const out = await saveDataset(db(), dataset, rev);
  const text = JSON.stringify(dataset, null, 2) + '\n';
  await writeFiles(
    [{ path: 'studio/catalogue/dataset.json', content: text }, { path: 'web/public/studio/catalogue/dataset.json', content: text }],
    'Update dataset',
  );
  return out;
}

// ---------- data rules ----------
interface Opt { product: string; patch: string; model?: string; costUsd?: number; status?: string; approved?: boolean }
interface Obj { id: string; options: Opt[] }
interface RoomJson { id: string; photo: string; objects: Obj[] }

/** The website copy of room.json: same data, WebP file names, compact. */
function webRoom(room: RoomJson): string {
  const copy: RoomJson = JSON.parse(JSON.stringify(room));
  copy.photo = 'photo.webp';
  for (const o of copy.objects) for (const opt of o.options) opt.patch = opt.patch.replace(/\.png$/, '.webp');
  return JSON.stringify(copy);
}

function checkDataset(d: any) {
  const fail = (m: string) => { throw new HttpError(400, m); };
  if (!d || !Array.isArray(d.categories) || !Array.isArray(d.palettes) || !Array.isArray(d.finishes)) fail('The dataset is missing categories, palettes or finishes.');
  const typeIds = new Set<string>();
  if (d.version < 3 || !Array.isArray(d.optionGroups) || !Array.isArray(d.roomKinds) || !d.prompt) fail('This is an old dataset. Reload the admin page.');
  const groupIds = new Set(d.optionGroups.map((g: any) => g.id));
  const KINDS = new Set(['text', 'number', 'dimensions', 'select', 'yesno', 'price']);
  const checkFields = (list: any, where: string, taken: string[] = []) => {
    const ids = new Set(taken);
    for (const f of list ?? []) {
      if (!f.id || !f.label) fail(`A field of ${where} has no name.`);
      if (!KINDS.has(f.kind)) fail(`Field "${f.label}" of ${where} has an unknown kind.`);
      // DISABLED: internal-only prices. The showroom catalogue shows a product's price to visitors when its price field
      // is set to show (the admin's "show" switch decides). Restore by uncommenting the next line.
      // if (f.kind === 'price') f.show = false; // prices are internal: never shown to visitors
      if (ids.has(f.id)) fail(`${where} has two fields with the id "${f.id}".`);
      ids.add(f.id);
    }
  };
  const paletteIds = new Set(d.palettes.map((p: any) => p.id));
  const colourIds = new Set<string>();
  for (const p of d.palettes)
    for (const c of p.colours ?? []) {
      if (!/^#[0-9a-fA-F]{6}$/.test(c.hex)) fail(`Colour "${c.name}" needs a hex like #A3AD95.`);
      if (colourIds.has(c.id)) fail(`Two colours share the id "${c.id}".`);
      colourIds.add(c.id);
    }
  const allIds = new Set<string>();
  for (const c of d.categories) {
    if (!c.id || !c.name) fail('Every category needs a name.');
    const types = [...(c.types ?? []), ...(c.groups ?? []).flatMap((g: any) => g.types ?? [])];
    // temples: Add temple makes a new type for every temple
    const limit = c.id === 'temples' ? 200 : ['veneer', 'laminate', 'wall', 'ceiling', 'lighting', 'bathroom', 'floor', 'sofas', 'bed', 'chairs'].includes(c.id) ? 20 : 4; // categories with several brands, each with its own types
    if (types.length > limit) fail(`${c.name} has ${types.length} types. The limit is ${limit}: archive one first.`);
    for (const t of [...types, ...(c.archived ?? [])]) {
      if (!t.id || !t.name) fail(`A type in ${c.name} has no name.`);
      if (allIds.has(t.id)) fail(`Two types share the id "${t.id}".`);
      allIds.add(t.id);
      if (t.optionGroup !== 'none' && !groupIds.has(t.optionGroup)) fail(`${t.name} needs an option group: finish, fabric, material or none.`);
      checkFields(t.fields, t.name);
      const vids = new Set<string>();
      for (const v of t.variants ?? []) {
        if (!v.id || !v.name) fail(`A variant of ${t.name} has no name.`);
        if (vids.has(v.id)) fail(`${t.name} has two variants with the id "${v.id}".`);
        vids.add(v.id);
        for (const [g, list] of Object.entries(v.options ?? {})) {
          if (!groupIds.has(g)) fail(`${t.name} · ${v.name} uses an unknown option group "${g}".`);
          const oids = new Set<string>();
          for (const o of list as any[]) {
            if (!o.id || !o.name) fail(`A ${g} of ${t.name} · ${v.name} has no name.`);
            if (!/^#[0-9a-fA-F]{6}$/.test(o.hex)) fail(`${o.name} in ${t.name} · ${v.name} needs a hex like #A3AD95.`);
            if (oids.has(o.id)) fail(`${t.name} · ${v.name} lists "${o.name}" twice.`);
            oids.add(o.id);
          }
        }
        checkFields(v.extraFields, `${t.name} · ${v.name}`, (t.fields ?? []).map((f: any) => f.id));
        for (const p of v.libraries ?? []) if (!paletteIds.has(p)) fail(`${t.name} · ${v.name} uses an unknown palette "${p}".`);
        const cids = new Set<string>();
        for (const k of [...(v.palette ?? []), ...(v.archivedColours ?? [])]) {
          if (!k.id || !k.name) fail(`A colour of ${t.name} · ${v.name} has no name.`);
          if (!/^#[0-9a-fA-F]{6}$/.test(k.hex)) fail(`Colour "${k.name}" needs a hex like #A3AD95.`);
          if (cids.has(k.id)) fail(`${t.name} · ${v.name} lists the colour "${k.name}" twice.`);
          cids.add(k.id);
        }
      }
    }
    // archived types are kept (showroom catalogue): saved designs and the demo-room object map may still point at them
    for (const t of [...types, ...(c.archived ?? [])]) typeIds.add(t.id);
  }
  for (const [room, objs] of Object.entries(d.objectMap ?? {}))
    for (const [obj, t] of Object.entries(objs as Record<string, string>))
      if (!typeIds.has(t)) fail(`${obj} in ${room} uses type "${t}", which no longer exists. Keep that type or map the object to another one.`);
}

// ---------- previews ----------
const PREVIEW_PATH = /^previews\/[a-z0-9-]+(\/[a-z0-9_-]+){0,2}\.webp$/;
function previewBase64(path: unknown, image: unknown): string {
  if (typeof path !== 'string' || !PREVIEW_PATH.test(path)) throw new HttpError(400, 'Bad preview path.');
  const m = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(typeof image === 'string' ? image : '');
  if (!m) throw new HttpError(400, 'Send the preview as a WebP image.');
  if (m[1].length > 1_400_000) throw new HttpError(413, 'That preview is too large (max 1 MB).');
  return m[1];
}
const aiOn = () => !!process.env.AI_IMAGE_KEY || (process.env.AI_IMAGE_MOCK === '1' && !process.env.VERCEL);

/** Test only (AI_IMAGE_MOCK=1 on this computer): a flat PNG in the prompt's colour instead of a paid AI call. */
function mockPng(prompt: string): string {
  const hex = /#([0-9a-fA-F]{6})/.exec(prompt)?.[1] ?? '9a8f80';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const W = 64;
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const k = 0.85 + 0.15 * ((x + y) / (2 * W)); raw[o] = r * k; raw[o + 1] = g * k; raw[o + 2] = b * k; }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const v of buf) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// ---------- leads file (no database, on this computer) ----------
type FileLead = { id: string; createdAt: string; deletedAt?: string } & Record<string, unknown>;
const leadsFile = () => join(leadsDir(), 'leads.json');
/** leads/leads.json; with `purge`, leads deleted more than RESTORE_DAYS ago are removed for good first. */
async function fileLeads(purge: boolean): Promise<FileLead[]> {
  if (!existsSync(leadsFile())) return [];
  const all = JSON.parse(await readFile(leadsFile(), 'utf8')) as FileLead[];
  if (!purge) return all;
  const cut = new Date(Date.now() - RESTORE_DAYS * 864e5).toISOString();
  const keep = all.filter((l) => !l.deletedAt || l.deletedAt >= cut);
  if (keep.length !== all.length) await withLeadsFile(() => writeLeadsFile(keep));
  return keep;
}
async function writeLeadsFile(list: FileLead[]) {
  await writeFile(leadsFile() + '.tmp', JSON.stringify(list, null, 1), { mode: 0o600 });
  await rename(leadsFile() + '.tmp', leadsFile());
}

// ---------- handler ----------
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = url.pathname.split('/').pop();
  const origin = url.origin;
  if (req.method !== 'GET' && !(req.headers.get('content-type') || '').includes('application/json'))
    return json({ error: 'Send JSON.' }, 415);

  // Showrooms (FEATURE_SHOWROOMS=1, api/_showrooms.ts): roles, email logins and showroom scope. Off: nothing changes.
  let superViaShowrooms = false;
  const person = await staffAdmin(req);
  // was: legacyOk: sessionOk
  const legacyOk = (r: Request) => sessionOk(r) || !!person;
  if (showroomsOn()) {
    const r = await showroomsAdmin(req, action, {
      db, dbOn, legacyOk, googleSession: readStaff, checkDataset, clearLegacyCookie: cookie('', 0),
      savePhoto: async (path, b64) => {
        if (!PREVIEW_PATH.test(path)) throw new HttpError(400, 'Bad photo path.');
        await writeFiles([{ path: `studio/catalogue/${path}`, base64: b64 }, { path: `web/public/studio/catalogue/${path}`, base64: b64 }], `Temple photo ${path}`);
        await mirrorImage(path, b64);
      },
      sessionInfo: () => ({ storage: mode(), repo: mode() === 'github' ? REPO : null, ai: aiOn() }),
      masterDataset: async (o) => {
        if (dbOn()) { const { dataset } = await readDataset(db()); if (dataset.categories.length) return dataset; }
        return JSON.parse(await readText('studio/catalogue/dataset.json', o));
      },
    });
    if (r instanceof Response) return r;
    superViaShowrooms = r === 'super';
  } else if (action === 'config') return json({ showrooms: false });

  if (action === 'login' && req.method === 'POST') {
    if (!password()) return json({ error: 'ADMIN_PASSWORD is not set on the server.' }, 503);
    const { password: given } = (await req.json().catch(() => ({}))) as { password?: string };
    if (!given || !sameText(given, password())) {
      await new Promise((r) => setTimeout(r, 700)); // slow down guessing
      return json({ error: 'Wrong password.' }, 401);
    }
    const exp = String(Date.now() + SESSION_HOURS * 3600e3);
    return json({ ok: true, storage: mode(), ai: aiOn() }, 200, { 'Set-Cookie': cookie(`${exp}.${sign(exp)}`, SESSION_HOURS * 3600) });
  }
  if (action === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
  if (action === 'session') {
    // was: if (!sessionOk(req)) return json({ ok: false });
    if (!legacyOk(req)) return json({ ok: false });
    return json({ ok: true, storage: mode(), repo: mode() === 'github' ? REPO : null, ai: aiOn(),
      ...(person ? { person: { id: person.uid, email: person.email, name: person.name, role: person.role } } : {}) });
  }
  // was: if (!superViaShowrooms && !sessionOk(req)) return json({ error: 'Please log in.' }, 401);
  if (!superViaShowrooms && !legacyOk(req)) return json({ error: 'Please log in.' }, 401);

  if (action === 'dataset') {
    if (req.method === 'GET') {
      if (dbOn()) {
        const { dataset, rev } = await readDataset(db());
        if (dataset.categories.length) return json(dataset, 200, { 'X-Rev': String(rev) });
      }
      return json(JSON.parse(await readText('studio/catalogue/dataset.json', origin)));
    }
    if (req.method === 'PUT') {
      const { dataset, rev } = (await req.json()) as { dataset: any; rev?: number | null };
      checkDataset(dataset);
      // the showroom logo (dataset.branding) is changed only by the 'branding' action: a catalogue save keeps the stored one
      const kept = await storedBranding(origin);
      if (kept) dataset.branding = kept; else delete dataset.branding;
      if (dbOn()) {
        try {
          const out = await saveCatalogue(dataset, rev);
          return json({ ok: true, storage: mode(), rev: out.rev, saved: { added: out.inserted, changed: out.updated, removed: out.deleted } });
        } catch (e: any) {
          if (e?.status === 409 || e?.status === 422) return json({ error: e.message }, e.status);
          throw e;
        }
      }
      const text = JSON.stringify(dataset, null, 2) + '\n';
      await writeFiles(
        [{ path: 'studio/catalogue/dataset.json', content: text }, { path: 'web/public/studio/catalogue/dataset.json', content: text }],
        'Update dataset',
      );
      return json({ ok: true, storage: mode() });
    }
  }

  // Showroom logo (works with FEATURE_SHOWROOMS off): dataset.branding = {logoUrl}, i.e. the settings row 'branding' with a
  // database (published into dataset.json like every catalogue setting), else a key of studio/catalogue/dataset.json.
  // The studio reads it from the dataset it already loads (saved design image). GET {logoUrl} · POST {logoUrl} ('' = none).
  if (action === 'site-logo') {   // named site-logo, not 'branding': that name is the showroom action (api/_showrooms.ts) when FEATURE_SHOWROOMS is on
    if (req.method === 'GET') return json({ logoUrl: (await storedBranding(origin))?.logoUrl ?? '' });
    if (req.method === 'POST') {
      const { logoUrl } = (await req.json()) as { logoUrl?: unknown };
      const logo = typeof logoUrl === 'string' ? logoUrl.trim().slice(0, 500) : '';
      if (logo && !/^(https:\/\/|\/)[^\s"'<>]*$/.test(logo)) return json({ error: 'The logo must be an https:// address or a /path on this site.' }, 400);
      if (dbOn()) {
        const { dataset, rev } = await readDataset(db());
        if (dataset.categories.length) {
          if (logo) dataset.branding = { logoUrl: logo }; else delete dataset.branding;
          const out = await saveCatalogue(dataset, rev);
          return json({ ok: true, logoUrl: logo, rev: out.rev }, 200, { 'X-Rev': String(out.rev) });
        }
      }
      const dataset = JSON.parse(await readText('studio/catalogue/dataset.json', origin));
      if (logo) dataset.branding = { logoUrl: logo }; else delete dataset.branding;
      const text = JSON.stringify(dataset, null, 2) + '\n';
      await writeFiles([{ path: 'studio/catalogue/dataset.json', content: text }, { path: 'web/public/studio/catalogue/dataset.json', content: text }], 'Showroom logo');
      return json({ ok: true, logoUrl: logo });
    }
  }

  // the admin header: "Today: 12 AI edits · $0.18 of $5.00" (BUG-REPORT #20)
  if (action === 'ai-usage' && req.method === 'GET') return json(dbOn() ? await usageToday(db()) : { calls: 0, cost: 0 });

  if (action === 'leads' && req.method === 'GET') {
    try {
      if (leadsDbOn()) return json({ store: 'database', leads: await listLeads(leadsDb()), deleted: await listDeleted(leadsDb()), restoreDays: RESTORE_DAYS });
      if (sheetOn()) return json({ store: 'sheet', leads: (await sheet({ op: 'list' })).leads, deleted: [] });
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
    if (!localMode()) return json({ store: 'none', leads: [], deleted: [] });
    const all = await fileLeads(true);
    return json({ store: 'file', leads: all.filter((l) => !l.deletedAt), deleted: all.filter((l) => l.deletedAt).sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!)), restoreDays: RESTORE_DAYS });
  }

  // delete (soft, restorable for RESTORE_DAYS days) / restore / delete for good (only already deleted ones)
  if ((action === 'leads-delete' || action === 'leads-restore' || action === 'leads-purge') && req.method === 'POST') {
    const { ids } = (await req.json().catch(() => ({}))) as { ids?: unknown };
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && /^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(x)) : [];
    if (!list.length) return json({ error: 'Choose at least one lead.' }, 400);
    if (leadsDbOn()) {
      const f = action === 'leads-delete' ? deleteLeads : action === 'leads-restore' ? restoreLeads : purgeLeads;
      return json({ ok: true, changed: await f(leadsDb(), list) });
    }
    if (sheetOn()) return json({ error: 'Leads in the Google Sheet are deleted in the sheet itself.' }, 501);
    if (!localMode()) return json({ error: 'No lead store is set up on this server.' }, 503);
    const changed = await withLeadsFile(async () => {
      const all = await fileLeads(false), want = new Set(list), now = new Date().toISOString();
      let n = 0;
      const next = all.flatMap((l) => {
        if (!want.has(l.id)) return [l];
        if (action === 'leads-delete' && !l.deletedAt) { n++; return [{ ...l, deletedAt: now }]; }
        if (action === 'leads-restore' && l.deletedAt) { n++; const { deletedAt, ...rest } = l; return [rest]; }
        if (action === 'leads-purge' && l.deletedAt) { n++; return []; }
        return [l];
      });
      if (n) await writeLeadsFile(next);
      return n;
    });
    return json({ ok: true, changed });
  }

  // one client's rooms, AI pictures and prompts (the Leads tab opens this when a client is clicked)
  if (action === 'client-history' && req.method === 'POST') {
    if (!dbOn()) return json({ rooms: [], designs: [] });
    const { phone, email, ids } = (await req.json().catch(() => ({}))) as { phone?: string; email?: string; ids?: unknown };
    // designs synced from the visitor's device (api/designs.ts), for this client's lead ids; deleted leads left out
    const leadIds = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && /^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(x)) : [];
    // one timeline per room: AI pictures + versions synced from the visitor's device (designs), V1, V2… (db/history-admin.mjs)
    try { return json(await adminTimeline(db(), storage(), String(phone ?? ''), String(email ?? ''), leadIds)); }
    catch (e) {
      console.error('client-history', (e as Error).message);
      // the device versions still show when the rooms and pictures cannot be read
      const dev = await adminTimeline(db(), storage(), '', '', leadIds).catch(() => null);
      return dev?.rooms.length ? json({ ...dev, error: 'Could not read the rooms and pictures of this client.' }) : json({ error: 'Could not read the history of this client.' }, 502);
    }
  }

  // design kits (PDF) kept with these leads (api/kit.ts)
  if (action === 'kits' && req.method === 'GET') return json({ kits: await kitsFor((url.searchParams.get('ids') ?? '').split(',').slice(0, 200)).catch(() => []) });

  // Room pipeline (read only, api/_roomPipeline.ts): never calls a model
  if (action === 'room-pipeline' && req.method === 'GET') return json(await pipelineInfo(dbOn() ? db() : null));
  if (action === 'room-pipeline-preview' && req.method === 'POST') {
    try { return json(await pipelinePreview(dbOn() ? db() : null, await req.json().catch(() => ({})))); }
    catch (e: any) { if (e?.status) return json({ error: e.message }, e.status); throw e; }
  }

  if (action === 'rooms' && req.method === 'GET') {
    const index = JSON.parse(await readText('studio/rooms/index.json', origin)) as { id: string; name: string }[];
    const rooms = await Promise.all(index.map(async (r) => JSON.parse(await readText(`studio/rooms/${r.id}/room.json`, origin))));
    const catalogue = JSON.parse(await readText('studio/catalogue/catalogue.json', origin));
    return json({ rooms, products: catalogue.products });
  }

  if (action === 'approve' && req.method === 'POST') {
    const { roomId, objectId, product, approved } = (await req.json()) as { roomId: string; objectId: string; product: string; approved: boolean };
    if (!/^[a-z0-9-]+$/.test(roomId || '')) return json({ error: 'Unknown room.' }, 400);
    const path = `studio/rooms/${roomId}/room.json`;
    const room = JSON.parse(await readText(path, origin)) as RoomJson;
    const opt = room.objects.find((o) => o.id === objectId)?.options.find((o) => o.product === product);
    if (!opt) return json({ error: 'Unknown option.' }, 404);
    if (approved && opt.status !== 'ready' && opt.status !== undefined) return json({ error: 'Only a ready image can be approved.' }, 409);
    opt.approved = !!approved;
    await writeFiles(
      [{ path, content: JSON.stringify(room, null, 2) + '\n' }, { path: `web/public/studio/rooms/${roomId}/room.json`, content: webRoom(room) }],
      `${approved ? 'Approve' : 'Unapprove'} ${product} for ${objectId} in ${roomId}`,
    );
    return json({ ok: true, storage: mode() });
  }

  if (action === 'preview' && req.method === 'POST') {
    // Save one square preview image (WebP, made in the browser: AI result, upload or placeholder).
    const { path, image } = (await req.json()) as { path?: string; image?: string };
    const b64 = previewBase64(path, image);
    await writeFiles([{ path: `studio/catalogue/${path}`, base64: b64 }, { path: `web/public/studio/catalogue/${path}`, base64: b64 }], `Preview ${path}`);
    await mirrorImage(path!, b64);
    return json({ ok: true, storage: mode(), path: `${path}?v=${Date.now().toString(36)}` });
  }

  if (action === 'preview-batch' && req.method === 'POST') {
    // Part of a bulk run: store up to 30 images, no commit yet. Locally the files are written now;
    // on GitHub they become blobs, committed together by preview-commit.
    const { files } = (await req.json()) as { files?: { path: string; image: string }[] };
    if (!Array.isArray(files) || !files.length || files.length > 30) return json({ error: 'Send 1 to 30 previews.' }, 400);
    const m = mode();
    if (m === 'readonly') throw new HttpError(503, 'Saving on the live site needs GITHUB_TOKEN in the Vercel settings.');
    const items: { path: string; sha: string | null }[] = [];
    for (const f of files) {
      const b64 = previewBase64(f.path, f.image);
      if (m === 'local') {
        await writeFiles([{ path: `studio/catalogue/${f.path}`, base64: b64 }, { path: `web/public/studio/catalogue/${f.path}`, base64: b64 }], '');
        await mirrorImage(f.path, b64);
        items.push({ path: f.path, sha: null });
      } else {
        const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: b64, encoding: 'base64' }) });
        items.push({ path: f.path, sha: blob.sha });
      }
    }
    return json({ ok: true, items });
  }

  if (action === 'preview-commit' && req.method === 'POST') {
    // End of a bulk run: every image of the run plus dataset.json in ONE commit.
    const { items, dataset, message } = (await req.json()) as { items?: { path: string; sha: string | null }[]; dataset?: any; message?: string };
    if (!Array.isArray(items)) return json({ error: 'Missing items.' }, 400);
    checkDataset(dataset);
    if (dbOn() && mode() === 'local') {
      const out = await saveCatalogue(dataset);
      return json({ ok: true, storage: mode(), rev: out.rev });
    }
    const files: OutFile[] = [];
    for (const it of items) {
      if (!PREVIEW_PATH.test(it.path)) return json({ error: 'Bad preview path.' }, 400);
      if (it.sha) files.push({ path: `studio/catalogue/${it.path}`, sha: it.sha }, { path: `web/public/studio/catalogue/${it.path}`, sha: it.sha });
    }
    const text = JSON.stringify(dataset, null, 2) + '\n';
    files.push({ path: 'studio/catalogue/dataset.json', content: text }, { path: 'web/public/studio/catalogue/dataset.json', content: text });
    await writeFiles(files, (message || `Generate ${items.length} previews`).slice(0, 120));
    return json({ ok: true, storage: mode() });
  }

  if (action === 'ai-preview' && req.method === 'POST') {
    // Cloud AI image (OpenAI Images, commercial use allowed). The key stays on the server.
    const key = process.env.AI_IMAGE_KEY;
    if (!aiOn()) return json({ error: 'No AI image key is set yet. Placeholders are shown instead.' }, 503);
    const { prompt } = (await req.json()) as { prompt?: string };
    if (!prompt || prompt.length > 2000) return json({ error: 'Missing prompt.' }, 400);
    if (!key) {
      await new Promise((r) => setTimeout(r, Number(process.env.AI_IMAGE_MOCK_MS || 700)));
      return json({ ok: true, image: mockPng(prompt) });
    }
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.AI_IMAGE_MODEL || 'gpt-image-1', prompt, size: '1024x1024', quality: 'medium', n: 1 }),
    });
    const out = (await res.json().catch(() => ({}))) as { data?: { b64_json?: string }[]; error?: { message?: string } };
    if (!res.ok || !out.data?.[0]?.b64_json) return json({ error: `AI image failed: ${out.error?.message ?? res.status}` }, 502);
    return json({ ok: true, image: `data:image/png;base64,${out.data[0].b64_json}` });
  }

  if (action === 'muse-clean' && req.method === 'POST') {
    // PDF import, optional: ONE product picture (512 px WebP) -> the same product on a clean white background, redrawn by Meta Muse.
    // Costs one Muse call (about US$ 0.01). The browser shows the result next to the original and the person chooses which to keep.
    if (!muse.museKeys().length) return json({ error: 'No Muse key (META_MUSE) is set on the server.' }, 503);
    const { image } = (await req.json()) as { image?: string };
    const m = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(typeof image === 'string' ? image : '');
    if (!m || m[1].length > 1_400_000) return json({ error: 'Send one WebP picture (max 1 MB).' }, 400);
    const sharp = (await import('sharp')).default;
    const src = await sharp(Buffer.from(m[1], 'base64')).flatten({ background: '#ffffff' }).png().toBuffer();
    const prompt = 'Product photo clean-up. Keep the product EXACTLY as it is: same shape, proportions, colour, material, texture, pattern, viewing angle and every detail. Remove everything that is not the product: the background, other objects, shadows of other things, text, labels, logos, watermarks and borders. Put the product alone on a pure white (#FFFFFF) seamless background, centred with a little white margin, with only a soft natural contact shadow under it. Do not redesign, add, remove or recolour any part of the product.';
    try {
      const out = await muse.edit({ room: src, refs: [], prompt, width: 512, height: 512 });
      const webp = await sharp(out.image).resize(512, 512, { fit: 'contain', background: '#ffffff' }).webp({ quality: 86 }).toBuffer();
      return json({ ok: true, image: `data:image/webp;base64,${webp.toString('base64')}` });
    } catch (e) { return json({ error: `Muse could not clean this picture: ${(e as Error).message.slice(0, 160)}` }, 502); }
  }

  if (action === 'pdf-read' && req.method === 'POST') {
    // PDF import: ONE rendered page of a scanned PDF (JPEG, from the browser) -> the products on it, read by Gemini vision.
    // The browser only asks this for pages with no readable text. Answer: {items: [{name, size, box: [x0,y0,x1,y1] in 0..1000}]}.
    const key = process.env.GEMINI_KEY;
    if (!key) return json({ error: 'No GEMINI_KEY is set on the server, so scanned pages cannot be read.' }, 503);
    const { image } = (await req.json()) as { image?: string };
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(typeof image === 'string' ? image : '');
    if (!m || m[1].length > 4_000_000) return json({ error: 'Send one JPEG page (max 3 MB).' }, 400);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.PDF_MODEL || process.env.TAG_MODEL || 'gemini-3.5-flash-lite'}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: 'This is one page of a product catalogue. List every separate product that has its own photo on the page. Reply with a JSON array only: [{"name": the product name printed on the page (short, no brand), "size": the printed dimensions or "", "box": [x0, y0, x1, y1] a tight box around that product photo only (no text), numbers from 0 to 1000 relative to the image width and height, origin top-left}]. Skip logos, room scenes, icons and decoration. If the page has no product, reply [].' },
          { inline_data: { mime_type: 'image/jpeg', data: m[1] } },
        ] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 4000 },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) return json({ error: `The AI could not read this page (${res.status}).` }, 502);
    const out = (await res.json().catch(() => ({}))) as any;
    let list: any[] = [];
    try { list = JSON.parse(String(out?.candidates?.[0]?.content?.parts?.[0]?.text ?? '[]')); } catch { /* not JSON: no items */ }
    const num = (v: unknown) => Math.max(0, Math.min(1000, Number(v) || 0));
    const items = (Array.isArray(list) ? list : []).slice(0, 40).map((x) => ({ name: String(x?.name ?? '').slice(0, 80), size: String(x?.size ?? '').slice(0, 120), box: Array.isArray(x?.box) ? x.box.slice(0, 4).map(num) : [] }))
      .filter((x) => x.box.length === 4 && x.box[2] - x.box[0] > 20 && x.box[3] - x.box[1] > 20);
    return json({ ok: true, items });
  }

  if (action === 'catalogue-import' && req.method === 'POST') {
    // PDF import, last step: ADD products to a category of the main catalogue (showroomId empty) or of one workspace's active
    // catalogue copy. Pictures were stored before by preview-batch. Add-only: existing ids are never changed or removed.
    if (!dbOn() || mode() !== 'local') throw new HttpError(503, 'Import needs the server with its database.');
    const b = (await req.json()) as any;
    const brand = String(b.brand ?? '').trim().slice(0, 60);
    if (!brand || !Array.isArray(b.types) || !b.types.length) return json({ error: 'Give a brand and at least one product.' }, 400);
    const sid = b.showroomId ? String(b.showroomId) : null;
    let cfgId = 0, dataset: any, rev: number | null = null;
    if (sid) { const room = await getShowroom(db(), sid); if (room.activeConfigId == null) return json({ error: 'That workspace has no catalogue yet.' }, 404); cfgId = room.activeConfigId; dataset = structuredClone((await getConfig(db(), cfgId)).dataset); }
    else { const r = await readDataset(db()); dataset = r.dataset; rev = r.rev; if (!dataset.categories?.length) dataset = JSON.parse(await readText('studio/catalogue/dataset.json', origin)); }
    const cat = dataset.categories.find((c: any) => c.id === b.categoryId && Array.isArray(c.types));
    if (!cat) return json({ error: 'Unknown category.' }, 400);
    const taken = new Set<string>();
    const walk = (n: any) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if (n.id != null) taken.add(String(n.id)); Object.values(n).forEach(walk); } };
    walk(dataset.categories);
    const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
    const uniq = (base: string) => { let id = base || 'item', n = 2; while (taken.has(id)) id = `${base || 'item'}-${n++}`; taken.add(id); return id; };
    const surface = ['floor', 'wall', 'ceiling'].includes(cat.id);
    const prompt = surface ? `the ${cat.id} covered with {variant} exactly as in the reference, photorealistic, same camera angle, same lighting`
      : `a {variant} ${String(cat.name || cat.id).toLowerCase()} exactly as in the reference, same shape, material and colour, photorealistic, same camera angle, same lighting`;
    const hexOf = (v: unknown) => (/^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : '#B8AE9F');
    let added = 0;
    for (const t of b.types.slice(0, 40)) {
      const tname = String(t.name ?? '').trim().slice(0, 80);
      const vs = (Array.isArray(t.variants) ? t.variants : []).slice(0, 300);
      if (tname.length < 2 || !vs.length) continue;
      const variants = vs.map((v: any) => {
        const path = String(v.preview ?? '');
        if (!PREVIEW_PATH.test(path.split('?')[0])) throw new HttpError(400, 'Bad preview path.');
        const name = String(v.name ?? '').trim().slice(0, 80) || tname;
        const id = uniq(`${slug(brand)}-${slug(tname)}-${slug(name)}`);
        const fields: Record<string, string> = { brand };
        if (String(v.size ?? '').trim()) fields.size = String(v.size).trim().slice(0, 160);
        if (String(v.code ?? '').trim()) fields.code = String(v.code).trim().slice(0, 120);
        added++;
        return { id, name, spec: `${fields.size ? fields.size + ' · ' : ''}${brand}`, preview: path, swatch: path, previewApproved: true,
          palette: [{ id, name: 'As shown', hex: hexOf(v.hex), preview: path, previewApproved: true }], libraries: [], options: {}, fields };
      });
      cat.types.push({ id: uniq(`${slug(brand)}-${slug(tname)}`), name: tname, brand, preview: variants[0].preview, swatch: variants[0].preview, previewApproved: true, optionGroup: 'none',
        fields: [['size', 'Size'], ['code', 'Catalogue code'], ['brand', 'Brand']].map(([id, label]) => ({ id, label, kind: 'text', show: true })), roomPrompt: prompt, variants });
    }
    if (!added) return json({ error: 'Nothing to add.' }, 400);
    checkDataset(dataset);
    if (sid) await saveConfig(db(), cfgId, dataset);
    else {
      try { await saveCatalogue(dataset, rev); }
      catch (e: any) { if (e?.status === 409 || e?.status === 422) return json({ error: e.message }, e.status); throw e; }
    }
    return json({ ok: true, added, target: sid ?? 'main' });
  }

  if (action === 'generate' && req.method === 'POST') {
    // No AI image key yet: say so plainly and keep the current image.
    if (!process.env.AI_IMAGE_KEY)
      return json({ error: 'No AI image key is set yet, so nothing was generated. The current image is kept.' }, 503);
    return json({ error: 'AI generation is not connected yet.' }, 501);
  }

  return json({ error: 'Not found.' }, 404);
}

async function safe(req: Request) {
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}

export const GET = safe;
export const POST = safe;
export const PUT = safe;
