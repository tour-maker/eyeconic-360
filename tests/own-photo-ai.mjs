// The visitor's own photo with the AI on (BUG-REPORT #22), the exact steps: upload -> tap Floor -> its editor opens at once
// (no outline, no "change all / mark one" sheet) -> pick -> Generate preview -> the ORIGINAL photo with "Making your design…"
// (never the grey quick patches) -> the AI picture. Also: outline first without a category -> "What do you want here?" ->
// Electric -> its editor opens on that part. Every category tap opens something. AI answered here (no keys, no cost).
//   node tests/own-photo-ai.mjs [baseUrl]      sizes 390x844 and 1440x900
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4300';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();

async function fakeAi(ctx, posts) {
  let polls = 0;
  const gen = (status) => ({ id: 'g1', roomId: 'test-room', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}/studio/rooms/living-01/thumb.webp` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (m === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ status: 202, json: { generation: gen('running') } }); }
    if (u.pathname.endsWith('/g1')) { polls++; return r.fulfill({ json: { generation: polls >= 6 ? gen('done') : gen('running') } }); }
    return r.fulfill({ json: { generations: polls >= 6 ? [gen('done')] : [] } });
  });
}

for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx); const posts = []; await fakeAi(ctx, posts);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  const pixels = () => p.$eval('[data-testid=composite]', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 4097) h = (h * 31 + d[i]) >>> 0; return h; });
  const original = await pixels();

  // every category tap opens its editor at once (never a dead tap, never the sheet)
  const cats = await p.$$eval('[data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  for (const c of cats) {
    const t0 = Date.now(); await p.click(`[data-testid=cat-${c}]`);
    const ok = await p.waitForSelector('[data-testid=panel]', { timeout: 2000 }).catch(() => null);
    check(ok, `${tag} ${c}: tap opened nothing`);
    check(!(await p.locator('[data-testid=mark-sheet]').count()), `${tag} ${c}: the change-all/mark sheet opened instead of the editor`);
    if (c === 'floor') notes.push(`${tag} floor editor in ${Date.now() - t0} ms`);
    await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(350);
  }

  // Floor: pick through every step -> the photo stays the original (no quick patches)
  await p.click('[data-testid=cat-floor]'); await p.waitForSelector('[data-state=object] .grid .tile');
  const open = () => p.locator('.editor:not(.out)[data-state=object]').count();
  for (let i = 0; i < 6 && await open(); i++) { await p.locator('.editor:not(.out)[data-state=object] .grid .tile:not(.on)').first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(700); }
  check(!(await p.locator('[data-state=object]').count()), `${tag}: the floor editor did not close after the last step`);
  await p.waitForTimeout(500);
  check(await pixels() === original, `${tag}: the photo changed before the AI picture (quick patches shown on an own photo)`);

  // Generate preview -> "Making your design…" over the original -> the AI picture
  await p.click('[data-testid=generate]');
  const making = await p.waitForSelector('[data-testid=making-design]', { timeout: 5000 }).catch(() => null);
  check(making, `${tag}: no "Making your design…" while the AI works`);
  check(await pixels() === original, `${tag}: the quick preview was drawn while the AI works`);
  await p.waitForSelector('[data-testid=ai-shot]', { timeout: 20000 }).catch(() => problems.push(`${tag}: the AI picture never showed`));
  check(!(await p.locator('[data-testid=making-design]').count()), `${tag}: "Making your design…" stayed after the AI picture`);
  check(posts.length === 1 && posts[0]?.selections?.length >= 1, `${tag}: AI requests ${posts.length}`);

  // outline first, no category -> "What do you want here?" -> Electric -> its editor on that part
  await p.click('[data-testid=tool-draw]'); await p.waitForTimeout(300);
  const fr = await p.$eval('.frame', (f) => { const r = f.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
  for (const [fx, fy] of [[0.55, 0.2], [0.8, 0.2], [0.8, 0.3], [0.55, 0.3]]) { await p.mouse.click(fr[0] + fx * fr[2], fr[1] + fy * fr[3]); await p.waitForTimeout(90); }
  await p.click('[data-testid=draw-done]');
  const what = await p.waitForSelector('[data-testid=what-sheet]', { timeout: 3000 }).catch(() => null);
  check(what, `${tag}: no "What do you want here?" after outlining`);
  if (what) {
    await p.click('[data-testid=what-lighting]');   // showroom catalogue: Lighting (was Electric)
    await p.waitForSelector('[data-state=object]', { timeout: 3000 }).catch(() => problems.push(`${tag}: no editor after choosing Lighting`));
    const head = await p.textContent('[data-state=object]').catch(() => '');
    check(/Lighting/.test(head ?? ''), `${tag}: the editor is not Lighting's ("${(head ?? '').slice(0, 60)}")`);
  }
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\nown photo + AI: all passed');
