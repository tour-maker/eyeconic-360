// Visitor's first name on the screens, and the shared design page (…&s=1&n=Riya) at 390x844 and 1440x900, light and dark.
//   node tests/names-shared.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP names-shared: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [w, h, scheme] of [[390, 844, 'light'], [1440, 900, 'dark']]) {
  const n = `${w}-${scheme}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, colorScheme: scheme, acceptDownloads: true });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]');
  await p.fill('[data-testid=lead-name]', 'Riya Shah'); await p.fill('[data-testid=lead-phone]', '9876543210'); await p.fill('[data-testid=lead-email]', 'riya@example.com'); await p.check('[data-testid=lead-consent]'); await p.click('[data-testid=lead-continue]');
  await p.waitForSelector('[data-screen=how]'); await s(300);
  check((await p.textContent('[data-screen=how] h1')).startsWith('Hey Riya 👋 How do you want to start?'), `${n}: start ${await p.textContent('[data-screen=how] h1')}`);
  await p.click('[data-testid=how-demo]'); await p.waitForSelector('[data-screen=rooms]'); await s(300);
  check((await p.textContent('.top .title')) === 'Riya, pick a room', `${n}: rooms title`);
  await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=open-room]'); await s(300);
  check((await p.textContent('.top .title')).includes('Riya’s living room'), `${n}: setup title ${await p.textContent('.top .title')}`);
  await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1500);
  check((await p.textContent('.edits .eh b')).startsWith('Riya’s designs'), `${n}: designs title`);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]'); await s(800);
  check((await p.textContent('[data-testid=takehome] .sub')).includes('Share Riya’s design'), `${n}: finish text`);
  const link = await p.textContent('[data-testid=design-link]');
  check(/[?&]s=1/.test(link) && /[?&]n=Riya(&|$)/.test(link) && !/9876|riya@|example|Shah/i.test(link), `${n}: share link ${link}`);
  // the shared page in a fresh browser
  const c2 = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, colorScheme: scheme, acceptDownloads: true }); const q = await c2.newPage();
  q.on('pageerror', (e) => problems.push(`${n} shared: ${e.message}`));
  await q.goto(link); await q.waitForSelector('[data-testid=shared-page]'); await q.waitForTimeout(1500);
  check((await q.textContent('[data-testid=shared-title]')) === 'Riya’s design', `${n}: shared title`);
  check((await q.textContent('[data-testid=shared-rooms]')).includes('Living room'), `${n}: shared rooms`);
  check(await q.locator('[data-testid=shared-page] .logo').count() === 1 && await q.locator('[data-testid=shared-compare] img').count() === 2, `${n}: logo / before-after`);
  check(await q.locator('[data-testid^=shared-item-]').count() >= 3, `${n}: designs list`);
  const body = await q.textContent('body'); check(!/9876|riya@|Shah/i.test(body), `${n}: personal data on the page`);
  check(await q.evaluate(() => window.__agneya.store.getState().lead) === null, `${n}: shared page carried a lead`);
  await q.screenshot({ path: `${OUT}shared-${n}.png`, fullPage: true });
  const [pop] = await Promise.all([c2.waitForEvent('page'), q.click('[data-testid=shared-wa]')]);
  check(pop.url().includes('wa.me') || pop.url().includes('whatsapp'), `${n}: WhatsApp ${pop.url()}`); await pop.close();
  const [dl] = await Promise.all([q.waitForEvent('download'), q.click('[data-testid=shared-save]')]); check(dl.suggestedFilename().endsWith('.jpg'), `${n}: save image`);
  await q.click('[data-testid=shared-open]'); await q.waitForSelector('[data-testid=composite]'); await q.waitForTimeout(800);
  check(await q.getAttribute('#app', 'data-screen') === 'room' && !/[?&](s|n)=/.test(q.url()), `${n}: open and edit ${q.url()}`);
  await c2.close();
  // New visitor clears the name
  p.on('dialog', (d) => d.accept()); await p.click('[data-testid=tool-new]'); await p.waitForSelector('[data-testid=details-form]');
  await p.fill('[data-testid=lead-name]', ''); 
  check(await p.evaluate(() => window.__agneya.store.getState().lead) === null, `${n}: name kept after New visitor`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('names + shared ok');
