// GET /api/catalogue/options?zone=floor -> what can be picked for that part of a room (types > variants > colours, with picture URLs).
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { optionsFor } from '../db/options.mjs';

let pool: any;
export async function GET(req: Request): Promise<Response> {
  const u = new URL(req.url);
  if (u.pathname !== '/api/catalogue/options') return new Response('Not found', { status: 404 });
  try {
    pool ??= connect();
    const types = await optionsFor(pool, storage(), u.searchParams.get('zone') ?? '');
    return new Response(JSON.stringify({ types }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } });
  } catch (e: any) {
    console.error('catalogue:', e?.message);
    return new Response(JSON.stringify({ error: 'Could not load the choices.' }), { status: 500, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
}
