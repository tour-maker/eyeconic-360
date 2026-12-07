// Design kit PDFs (src/kit), kept with the lead so the admin can open them from the client panel.
//   POST /api/kit?leadId=…&pages=…&rooms=…   body: the PDF (application/pdf, 25 MB) -> {stored, id, url}
//   GET  /api/kit?id=…                        the PDF (the id is long and random, like a design link)
// Stores (first that is set up): DATABASE_URL -> `design_kits` (migration 011), the PDF in image storage (S3) or, when
// that is not set up, in the row; on this computer -> leads/kits/<leadId>__<id>.pdf; neither -> 202 {stored:false}
// and the kit stays on the visitor's device. Admin list: kitsFor() (api/admin/[action].ts, "kits").
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getKit, listKits, saveKit, type KitListItem } from '../db/kits.mjs';
import { storage } from '../db/storage.mjs';
import { dbOn, leadsDb, leadsDir, localMode } from './lead';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const LEAD_ID = /^s_[0-9]{8}_[a-z0-9]{3,10}$/, KIT_ID = /^[A-Za-z0-9_-]{24}$/;
const MAX = 25 * 1024 * 1024;
const kitsDir = () => join(leadsDir(), 'kits');
const pdf = (body: Buffer, name = 'design-kit.pdf') => new Response(new Uint8Array(body), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });

const hits = new Map<string, { n: number; t: number }>();
function guard(req: Request, max: number): Response | null {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > max) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  return null;
}

export async function POST(req: Request): Promise<Response> {
  const g = guard(req, 20); if (g) return g;
  if (!(req.headers.get('content-type') || '').includes('application/pdf')) return json({ error: 'Send the PDF.' }, 415);
  const q = new URL(req.url).searchParams;
  const clientId = q.get('leadId') ?? '';
  if (!LEAD_ID.test(clientId)) return json({ error: 'Bad id.' }, 400);
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length > MAX) return json({ error: 'Too large.' }, 413);
  if (body.subarray(0, 5).toString('latin1') !== '%PDF-') return json({ error: 'Not a PDF.' }, 400);
  const id = randomBytes(18).toString('base64url');
  const pages = Math.max(0, Math.min(500, Number(q.get('pages')) || 0));
  const rooms = (q.get('rooms') ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);
  const local = `/api/kit?id=${id}`;
  try {
    if (dbOn()) {
      let url: string | null = null, storageKey: string | null = null;
      try { const st = storage(); storageKey = `kits/${clientId}/${id}.pdf`; await st.put(storageKey, body); url = st.url(storageKey); }
      catch { storageKey = null; url = null; } // no image storage here: the PDF is kept in the row
      const r = await saveKit(leadsDb(), { id, clientId, pages, rooms, size: body.length, storageKey, url, pdf: url ? null : body });
      if (r === 'no-lead') return json({ ok: true, stored: false, why: 'Unknown visitor.' }, 202); // its lead is still on its way
      if (r === 'deleted') return json({ error: 'This visitor was deleted.' }, 410);
      return json({ ok: true, stored: true, id, url: url ?? local });
    }
    if (localMode()) {
      await mkdir(kitsDir(), { recursive: true });
      await writeFile(join(kitsDir(), `${clientId}__${id}.pdf`), body, { mode: 0o600 });
      return json({ ok: true, stored: true, id, url: local });
    }
  } catch (e) {
    console.error('kit not stored:', (e as Error).message);
    return json({ ok: true, stored: false }, 202);
  }
  return json({ ok: true, stored: false }, 202);
}

export async function GET(req: Request): Promise<Response> {
  const g = guard(req, 60); if (g) return g;
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!KIT_ID.test(id)) return json({ error: 'Not found.' }, 404);
  try {
    if (dbOn()) {
      const k = await getKit(leadsDb(), id);
      if (!k) return json({ error: 'Not found.' }, 404);
      if (k.pdf) return pdf(k.pdf);
      if (k.url) return new Response(null, { status: 302, headers: { Location: k.url } });
      return json({ error: 'Not found.' }, 404);
    }
    if (localMode() && existsSync(kitsDir())) {
      const f = (await readdir(kitsDir())).find((n) => n.endsWith(`__${id}.pdf`));
      if (f) return pdf(await readFile(join(kitsDir(), f)));
    }
  } catch (e) { console.error('kit:', (e as Error).message); }
  return json({ error: 'Not found.' }, 404);
}

/** The kits of some leads, newest first, for the admin (an empty list when nothing is stored). */
export async function kitsFor(ids: string[]): Promise<KitListItem[]> {
  const want = ids.filter((x) => LEAD_ID.test(x));
  if (!want.length) return [];
  if (dbOn()) return (await listKits(leadsDb(), want)).map((k) => ({ ...k, url: k.url ?? `/api/kit?id=${k.id}` }));
  if (!localMode() || !existsSync(kitsDir())) return [];
  const out: KitListItem[] = [];
  for (const n of await readdir(kitsDir())) {
    const m = /^(s_[0-9]{8}_[a-z0-9]{3,10})__([A-Za-z0-9_-]{24})\.pdf$/.exec(n);
    if (!m || !want.includes(m[1])) continue;
    const s = await stat(join(kitsDir(), n));
    out.push({ id: m[2], clientId: m[1], createdAt: s.mtime.toISOString(), pages: 0, rooms: '', size: s.size, url: `/api/kit?id=${m[2]}` });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
}
