// Admin API (Vercel function; also mounted by the Vite dev server). Only the /admin page calls it.
//   POST login {password} · POST logout · GET session
//   GET dataset · PUT dataset {dataset}
//   POST preview {path, image} (square WebP) · POST ai-preview {prompt} (needs AI_IMAGE_KEY)
//   GET rooms · POST approve {roomId, objectId, product, approved} · POST generate {roomId, objectId, product}
// The password comes from ADMIN_PASSWORD (.env locally, Vercel environment variables live). It never
// reaches the browser: the browser gets a signed, HttpOnly session cookie.
//
// Where saves go:
//   local  - running on this computer: writes the files in the repo directly.
//   github - live, with GITHUB_TOKEN set: one commit to main per save, so Vercel redeploys (about a minute).
//   readonly - live without GITHUB_TOKEN: can view, cannot save.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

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

function cookie(value: string, maxAge: number) {
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

// ---------- storage ----------
type Mode = 'local' | 'github' | 'readonly';
const repoRoot = () => resolve(process.cwd(), '..');
function mode(): Mode {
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
type OutFile = { path: string; content: string } | { path: string; base64: string };
async function writeFiles(files: OutFile[], message: string) {
  const m = mode();
  if (m === 'readonly') throw new HttpError(503, 'Saving on the live site needs GITHUB_TOKEN in the Vercel settings. You can still download the file.');
  if (m === 'local') {
    for (const f of files) {
      const p = join(repoRoot(), f.path);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, 'base64' in f ? Buffer.from(f.base64, 'base64') : f.content);
    }
    return;
  }
  const ref = await gh(`/git/ref/heads/${BRANCH}`);
  const parent = await gh(`/git/commits/${ref.object.sha}`);
  const entries = await Promise.all(
    files.map(async (f) => {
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
  const finishIds = new Set(d.finishes.map((f: any) => f.id));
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
    if (types.length > 4) fail(`${c.name} has ${types.length} types. The limit is 4: archive one first.`);
    for (const t of [...types, ...(c.archived ?? [])]) {
      if (!t.id || !t.name) fail(`A type in ${c.name} has no name.`);
      if (allIds.has(t.id)) fail(`Two types share the id "${t.id}".`);
      allIds.add(t.id);
      const vids = new Set<string>();
      for (const v of t.variants ?? []) {
        if (!v.id || !v.name) fail(`A variant of ${t.name} has no name.`);
        if (vids.has(v.id)) fail(`${t.name} has two variants with the id "${v.id}".`);
        vids.add(v.id);
        for (const f of v.finishes ?? []) if (!finishIds.has(f)) fail(`${t.name} · ${v.name} uses an unknown finish "${f}".`);
        for (const p of v.libraries ?? []) if (!paletteIds.has(p)) fail(`${t.name} · ${v.name} uses an unknown palette "${p}".`);
        const cids = new Set<string>();
        for (const k of v.palette ?? []) {
          if (!k.id || !k.name) fail(`A colour of ${t.name} · ${v.name} has no name.`);
          if (!/^#[0-9a-fA-F]{6}$/.test(k.hex)) fail(`Colour "${k.name}" needs a hex like #A3AD95.`);
          if (cids.has(k.id)) fail(`${t.name} · ${v.name} lists the colour "${k.name}" twice.`);
          cids.add(k.id);
        }
      }
    }
    for (const t of types) typeIds.add(t.id);
  }
  for (const [room, objs] of Object.entries(d.objectMap ?? {}))
    for (const [obj, t] of Object.entries(objs as Record<string, string>))
      if (!typeIds.has(t)) fail(`${obj} in ${room} uses type "${t}", which no longer exists. Keep that type or map the object to another one.`);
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

  if (action === 'login' && req.method === 'POST') {
    if (!password()) return json({ error: 'ADMIN_PASSWORD is not set on the server.' }, 503);
    const { password: given } = (await req.json().catch(() => ({}))) as { password?: string };
    if (!given || !sameText(given, password())) {
      await new Promise((r) => setTimeout(r, 700)); // slow down guessing
      return json({ error: 'Wrong password.' }, 401);
    }
    const exp = String(Date.now() + SESSION_HOURS * 3600e3);
    return json({ ok: true, storage: mode(), ai: !!process.env.AI_IMAGE_KEY }, 200, { 'Set-Cookie': cookie(`${exp}.${sign(exp)}`, SESSION_HOURS * 3600) });
  }
  if (action === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
  if (action === 'session') {
    if (!sessionOk(req)) return json({ ok: false });
    return json({ ok: true, storage: mode(), repo: mode() === 'github' ? REPO : null, ai: !!process.env.AI_IMAGE_KEY });
  }
  if (!sessionOk(req)) return json({ error: 'Please log in.' }, 401);

  if (action === 'dataset') {
    if (req.method === 'GET') return json(JSON.parse(await readText('studio/catalogue/dataset.json', origin)));
    if (req.method === 'PUT') {
      const { dataset } = (await req.json()) as { dataset: any };
      checkDataset(dataset);
      const text = JSON.stringify(dataset, null, 2) + '\n';
      await writeFiles(
        [{ path: 'studio/catalogue/dataset.json', content: text }, { path: 'web/public/studio/catalogue/dataset.json', content: text }],
        'Update dataset',
      );
      return json({ ok: true, storage: mode() });
    }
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
    if (!path || !/^previews\/[a-z0-9-]+(\/[a-z0-9_-]+){0,2}\.webp$/.test(path)) return json({ error: 'Bad preview path.' }, 400);
    const m = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
    if (!m) return json({ error: 'Send the preview as a WebP image.' }, 400);
    if (m[1].length > 1_400_000) return json({ error: 'That preview is too large (max 1 MB).' }, 413);
    await writeFiles(
      [{ path: `studio/catalogue/${path}`, base64: m[1] }, { path: `web/public/studio/catalogue/${path}`, base64: m[1] }],
      `Preview ${path}`,
    );
    return json({ ok: true, storage: mode(), path: `${path}?v=${Date.now().toString(36)}` });
  }

  if (action === 'ai-preview' && req.method === 'POST') {
    // Cloud AI image (OpenAI Images, commercial use allowed). The key stays on the server.
    const key = process.env.AI_IMAGE_KEY;
    if (!key) return json({ error: 'No AI image key is set yet. Placeholders are shown instead.' }, 503);
    const { prompt } = (await req.json()) as { prompt?: string };
    if (!prompt || prompt.length > 600) return json({ error: 'Missing prompt.' }, 400);
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.AI_IMAGE_MODEL || 'gpt-image-1', prompt, size: '1024x1024', quality: 'medium', n: 1 }),
    });
    const out = (await res.json().catch(() => ({}))) as { data?: { b64_json?: string }[]; error?: { message?: string } };
    if (!res.ok || !out.data?.[0]?.b64_json) return json({ error: `AI image failed: ${out.error?.message ?? res.status}` }, 502);
    return json({ ok: true, image: `data:image/png;base64,${out.data[0].b64_json}` });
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
