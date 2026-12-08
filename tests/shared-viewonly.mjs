// The client's shared design page is VIEW-ONLY, and every take-home path carries it (item 9). Also item 8: no design kit.
//   cd web && npm run build && npm run build:server && ADMIN_PASSWORD=super-test-pass-1 PORT=4323 node dist-server/server.mjs
//   node tests/shared-viewonly.mjs [baseUrl]          (default http://localhost:4323)
// A. signed out (no staff): a shared link (…?s=1&n=Riya) shows the design page (before/after, chosen products) and NO edit
//    controls at all: no category dock, editor, generate, upload / file input, draw, compare, open-and-edit (counts 0)
// B. the server refuses AI and room writes without a staff session: POST /api/generate, /api/compare (?action=run|keep),
//    /api/rooms, PATCH /api/rooms -> 401 {error:'Please sign in.'}; GET /api/generate/providers still answers
// C. signed-in staff, Finish sheet: no "Design kit (PDF)"; the link, Copy link, WhatsApp and QR all carry the ?s=1 design
//    link with the name, for every room with choices, also when the visitor is on their own photo (never the bare site)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4323';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const b = await chromium.launch();

// ---- A. shared page, signed out ----
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`A: ${e.message}`));
  const writes = [];
  p.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/(generate|compare|rooms)/.test(r.url())) writes.push(`${r.method()} ${r.url()}`); });
  await p.goto(BASE + '/living?wall=sage-paint&floor=oak-planks&sofa=emerald-velvet&s=1&n=Riya');
  check(await p.waitForSelector('[data-testid=shared-page]', { timeout: 20000 }).catch(() => null), 'A: no shared page');
  await p.waitForTimeout(2000);
  check((await p.textContent('[data-testid=shared-title]').catch(() => '')) === 'Riya’s design', 'A: title');
  check(await p.locator('[data-testid=shared-compare] img').count() === 2, 'A: no before/after');
  check(await p.locator('[data-testid^=shared-item-]').count() === 3, `A: products list ${await p.locator('[data-testid^=shared-item-]').count()}`);
  const before = writes.length;
  for (const sel of ['[data-testid^=cat-]', '.catbar', '.editor', '[data-testid=composite]', '[data-testid=generate]', 'input[type=file]', '[data-testid^=tool-]',
    '[data-testid^=draw-]', '[data-testid^=mark-]', '[data-testid^=compare-]', '[data-testid=design-compare]', '[data-testid^=option-]', '[data-testid^=colour-]',
    '[data-testid=shared-open]', '[data-testid=top-share]', '[data-testid=custom-card]', '[data-testid=file-photo]'])
    check(await p.locator(sel).count() === 0, `A: edit control on the shared page: ${sel} x${await p.locator(sel).count()}`);
  check(!before, `A: the shared page wrote to the server: ${writes.join(', ')}`);
  // B. the server, without a staff cookie
  const res = await p.evaluate(async () => {
    const out = async (label, r) => [label, r.status, (await r.json().catch(() => ({}))).error];
    const post = (u, body) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => out(u, r));
    const form = new FormData(); form.set('leadId', 's_20261208_abc12'); form.set('file', new Blob(['x'], { type: 'image/jpeg' }), 'a.jpg');
    return [
      await post('/api/generate', { roomId: 'x', selections: [] }),
      await post('/api/compare?action=run', { roomId: 'x', selections: [] }),
      await post('/api/compare?action=keep', { roomId: 'x', generationId: 'y' }),
      await post('/api/compare', { roomId: 'x', category: 'Floor', items: [] }),
      await fetch('/api/rooms', { method: 'POST', body: form }).then((r) => out('POST /api/rooms', r)),
      await fetch('/api/rooms/x', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"roomType":"bedroom"}' }).then((r) => out('PATCH /api/rooms/x', r)),
      await fetch('/api/generate/providers').then((r) => ['GET providers', r.status, null]),
    ];
  });
  for (const [u, st, err] of res) {
    if (u === 'GET providers') check(st === 200, `B: ${u} ${st}`);
    else check(st === 401 && err === 'Please sign in.', `B: ${u} without staff -> ${st} ${err}`);
  }
  await ctx.close();
}

// ---- C. Finish sheet, signed-in staff, on the visitor's own photo with a catalogue room chosen too ----
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await stubLeads(ctx);
  await ctx.addInitScript(() => { window.open = (u) => { window.__opened = String(u); return null; }; });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`C: ${e.message}`));
  await p.goto(BASE + '/'); await details(p, { name: 'Asha Mehta' });
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  // a catalogue room's design too (as from an earlier room): it must be in the link
  await p.evaluate(() => { const st = window.__agneya.store; st.setState({ choices: { ...st.getState().choices, 'living-01': { 'wall-1': { product: 'wall-sage-paint' } } } }); });
  await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome] .qr svg'); await p.waitForTimeout(400);
  const sheet = await p.textContent('[data-testid=takehome]');
  check(!/Design kit/i.test(sheet) && await p.locator('[data-testid^=kit-]').count() === 0, 'C: the Finish sheet still offers the design kit');
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  const u = new URL(link);
  check(u.searchParams.get('s') === '1' && u.searchParams.get('n') === 'Asha' && u.pathname === '/living' && u.searchParams.get('wall') === 'sage-paint', `C: link ${link}`);
  check(!/9876|visitor@|Mehta/i.test(link), `C: personal data in the link ${link}`);
  check((await p.getAttribute('[data-testid=takehome] .qr', 'data-qr')) === link, 'C: QR is not the design link');
  await p.click('[data-testid=copy-link]'); await p.waitForTimeout(300);
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  check(clip === link && /[?&]s=1/.test(clip), `C: copied ${clip}`);
  await p.click('[data-testid=share]'); await p.waitForTimeout(200);
  const wa = await p.evaluate(() => window.__opened ?? '');
  const text = wa ? new URL(wa).searchParams.get('text') ?? '' : '';
  check(wa.includes('wa.me') && text.includes(link) && /[?&]s=1/.test(text), `C: WhatsApp ${wa.slice(0, 200)}`);
  // the link opens the view-only design page in a signed-out browser
  const c2 = await b.newContext({ serviceWorkers: 'block' }); const q = await c2.newPage();
  await q.goto(link); check(await q.waitForSelector('[data-testid=shared-page]', { timeout: 20000 }).catch(() => null), 'C: link does not open the design page');
  await q.waitForTimeout(1000);
  check(await q.locator('[data-testid^=shared-item-]').count() === 1 && await q.locator('[data-testid=shared-open], [data-testid^=cat-]').count() === 0, 'C: shared page from the link');
  await c2.close(); await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('shared view-only: all passed');
