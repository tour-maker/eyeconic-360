// Staff PIN check for the visitor app's staff mode (new visitor, finish visit). Vercel function; also in server.ts and Vite dev.
//   GET  -> {pin: true|false}  (is a STAFF_PIN set up on the server?)
//   POST {pin} -> {ok: true} | 401 wrong | 429 too many wrong tries | 503 no STAFF_PIN
// Staff mode only shows staff buttons on that device; it opens no data. Wrong PINs: at most 5 per 10 minutes per IP.
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_WRONG = 5;
const WINDOW_MS = 10 * 60e3;
const wrong = new Map<string, number[]>();   // ip -> times of wrong tries (in this process)

const pin = () => (process.env.STAFF_PIN || '').trim();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
function same(a: string, b: string) {
  const h = (s: string) => createHmac('sha256', 'eye-staff').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}
const ipOf = (req: Request) => req.headers.get('x-real-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';

export async function GET(): Promise<Response> {
  return json({ pin: !!pin() });
}

export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  if (!pin()) return json({ error: 'Staff PIN not set up.', code: 'unset' }, 503);
  const ip = ipOf(req), now = Date.now();
  const tries = (wrong.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (tries.length >= MAX_WRONG) return json({ error: 'Too many wrong PINs. Try again in a few minutes.', code: 'limit' }, 429);
  const { pin: given } = (await req.json().catch(() => ({}))) as { pin?: unknown };
  if (typeof given !== 'string' || !same(given.trim(), pin())) {
    tries.push(now); wrong.set(ip, tries);
    if (wrong.size > 5000) for (const [k, v] of wrong) if (!v.some((t) => now - t < WINDOW_MS)) wrong.delete(k);
    await new Promise((r) => setTimeout(r, 400));   // slow down guessing
    return json({ error: 'Wrong PIN.', left: MAX_WRONG - tries.length }, 401);
  }
  wrong.delete(ip);
  return json({ ok: true });
}
