// One button: the floating "Generate preview" uses the AI (the admin's default model) when it is available, shows
// "Making your preview…" while it works, saves ONE version linked to the AI picture and opens it in Compare;
// with the AI down, skipped, or offline it saves the instant composite instead. Visitors never see an AI or model button.
// The AI server is answered here (no keys, no cost).   node tests/generate-preview.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();

/** mode: 'ok' (done after one poll), 'down' (no models), 'slow' (never finishes) */
async function fakeAi(ctx, mode, seen) {
  const gen = (status) => ({ id: 'g1', roomId: 'srv-room', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}/studio/rooms/living-01/thumb.webp` : null, pastedBack: true, error: null });
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ json: { token: 't', room: { id: 'srv-room' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    seen.push(`${m} ${u.pathname}${u.search}`);
    if (u.pathname.endsWith('/providers')) return mode === 'down' ? r.fulfill({ status: 503, json: { error: 'AI is off' } }) : r.fulfill({ json: { providers: [{ id: 'nano-banana-2', name: 'Nano Banana 2', default: true }, { id: 'muse', name: 'Meta Muse', default: false }] } });
    if (m === 'POST') return r.fulfill({ status: 202, json: { generation: gen('running') } });
    if (u.pathname.endsWith('/g1')) return r.fulfill({ json: { generation: gen(mode === 'ok' ? 'done' : 'running') } });
    return r.fulfill({ json: { generations: mode === 'ok' && seen.some((x) => x.endsWith('/g1')) ? [gen('done')] : [] } });
  });
}

async function room(vp, mode, { offline = false } = {}) {
  const opts = vp === 'phone' ? { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } } : { viewport: { width: 1440, height: 900 } };
  const ctx = await b.newContext({ serviceWorkers: 'block', ...opts });
  await stubLeads(ctx); const seen = []; await fakeAi(ctx, mode, seen);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${vp} ${mode}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1200);
  // one button only: no AI picture / Generate with AI buttons for visitors
  check(!(await p.locator('[data-testid=ai-preview], [data-testid=tool-ai], [data-testid=ai-model]').count()), `${vp} ${mode}: an AI button or model choice is visible to the visitor`);
  // a change -> pending
  await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('[data-state=object] .grid .tile');
  await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
  if (offline) await ctx.setOffline(true);
  const vers = () => p.$$eval('.vers button', (e) => e.map((x) => x.textContent.replace(/\s+/g, '') + (x.classList.contains('on') ? '*' : '') + (x.classList.contains('ai') ? '(ai)' : '')).join(' '));
  return { p, ctx, seen, vers };
}

// 1. AI available: "Making your preview…", one version linked to the AI picture, opened in Compare
for (const vp of ['phone', 'desktop']) {
  const { p, ctx, seen, vers } = await room(vp, 'ok');
  await p.click('[data-testid=generate]');
  await p.waitForSelector('[data-testid=making]', { timeout: 3000 }).catch(() => problems.push(`${vp}: no "Making your preview…"`));
  check((await p.textContent('[data-testid=making]').catch(() => ''))?.includes('Making your preview'), `${vp}: making text`);
  await p.screenshot({ path: `${OUT}generate-${vp}-making.png` });
  await p.waitForSelector('[data-testid=compare-ui]', { timeout: 15000 }).catch(() => problems.push(`${vp}: Compare did not open on the AI picture`));
  await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}generate-${vp}-ai-compare.png` });
  check(!(await p.locator('[data-testid=making]').count()), `${vp}: "Making your preview…" stuck`);
  check(seen.some((x) => x.startsWith('POST /api/generate')) && JSON.stringify(seen).includes('providers'), `${vp}: the AI was not called: ${seen}`);
  await p.click('[data-testid=compare-close]'); await p.waitForTimeout(400);
  const v = await vers();
  check(v === 'V1 V2✦*(ai)' || v === 'V1 V2*(ai)', `${vp}: versions after AI ${v}`);
  check(!(await p.locator('[data-testid^=ver-ai-]').count()), `${vp}: the AI picture is listed twice (V2 and AI 1)`);
  check(!(await p.locator('[data-testid=generate]').count()), `${vp}: changes still pending after Generate`);
  notes.push(`${vp} AI: ${v}; calls ${[...new Set(seen.map((x) => x.split('?')[0]))].join(', ')}`);
  await ctx.close();
}
// 2. AI down: instant preview, a clear message, still exactly one version
{
  const { p, ctx, vers } = await room('desktop', 'down');
  await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 8000 });
  const t = await p.textContent('.toast').catch(() => '');
  check(/Saved as V2 \(instant preview: AI not available/.test(t ?? ''), `AI down: toast "${t}"`);
  check(await vers() === 'V1 V2*', `AI down: versions ${await vers()}`);
  check(!(await p.locator('[data-testid=making], [data-testid=compare-ui]').count()), 'AI down: a screen stayed open');
  await ctx.close();
}
// 3. AI slow: the visitor takes the instant preview
{
  const { p, ctx, vers } = await room('phone', 'slow');
  await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=making]');
  await p.waitForTimeout(1500); await p.click('[data-testid=making-skip]');
  await p.waitForSelector('[data-testid=making]', { state: 'detached', timeout: 3000 }).catch(() => problems.push('skip: "Making your preview…" did not close'));
  check(await vers() === 'V1 V2*', `skip: versions ${await vers()}`);
  await ctx.close();
}
// 4. offline: no AI call, the instant preview, the message says why
{
  const { p, ctx, seen, vers } = await room('phone', 'ok', { offline: true });
  await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 8000 });
  check((await p.textContent('.toast').catch(() => ''))?.includes('AI needs internet'), 'offline: no "needs internet" message');
  check(!seen.some((x) => x.startsWith('POST')), 'offline: the AI was called');
  check(await vers() === 'V1 V2*', `offline: versions ${await vers()}`);
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('generate preview ok');
