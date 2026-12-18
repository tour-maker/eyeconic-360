// GET /api/showroom/<slug>/dataset.json  the catalogue a showroom link (/s/<slug>/) serves: its active config, else the master.
// GET /api/showroom/<slug>               {id, name, branding} for the visitor page and the PDF.
// Only with FEATURE_SHOWROOMS=1 and a database; otherwise (or for an unknown/inactive showroom) 404, and the visitor app
// keeps the normal /studio/catalogue/dataset.json.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connect } from '../db/client.mjs';
import { readDataset } from '../db/sync.mjs';
import { getBranding, showroomDataset, showroomsOn } from '../db/showrooms.mjs';

const json = (body: unknown, status = 200, cache = 'no-store') => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache } });
let pool: any;
const db = () => (pool ??= connect());

async function master(origin: string) {
  const { dataset } = await readDataset(db());
  if (dataset.categories?.length) return dataset;
  try { return JSON.parse(await readFile(resolve(process.cwd(), 'public/studio/catalogue/dataset.json'), 'utf8')); }
  catch { return (await fetch(`${origin}/studio/catalogue/dataset.json`)).json(); }
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const m = /^\/api\/showroom\/([a-z0-9-]{2,40})(\/dataset\.json)?\/?$/.exec(url.pathname);
  if (!showroomsOn() || !process.env.DATABASE_URL || !m) return json({ error: 'Not found.' }, 404);
  const sql = db();
  if (m[2]) {
    const d = await showroomDataset(sql, m[1], () => master(url.origin));
    return d ? json(d, 200, 'no-cache') : json({ error: 'Not found.' }, 404);
  }
  const [s] = await sql`select id from showrooms where id = ${m[1]} and active`;
  if (!s) return json({ error: 'Not found.' }, 404);
  const b = await getBranding(sql, m[1]);
  return json({ id: b.showroomId, name: b.name, branding: { logoUrl: b.logoUrl, skin: b.skin, colours: b.colours } }, 200, 'no-cache');
}
