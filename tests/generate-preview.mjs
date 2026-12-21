// One button: "Generate preview" ALWAYS saves the quick (instant, on-device) preview first as ONE new version.
// Only when the admin switched "AI previews" on does the AI then work in the background ("AI · 2 of 4 changes") and its picture is
// swapped in for that version when ready. Switch off (the default): no AI request at all. Visitors never see a model choice.
// Any AI error, timeout or refusal: the quick preview stays and the visitor sees NO error (BUG-REPORT #20). A limit (429) says why in one plain sentence.
// The AI server is answered here (no keys, no cost).   node tests/generate-preview.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP generate-preview: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();

/** mode: 'off' (switch off), 'on' (done after two polls, progress 1/4 then 4/4), 'down' (no models / 503), 'cap' (daily budget reached),
 *  'visitor' (hourly limit), 'error' (server error on start), 'failed' (the job fails while polling) */
async function fakeAi(ctx, mode, seen, bodies) {
  let polls = 0;
  const gen = (status, done) => ({ id: 'g1', roomId: 'srv-room', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}/studio/rooms/living-01/thumb.webp` : null, pastedBack: true, error: null, progress: { done, total: 4, current: ['Floor', 'Wall', 'Ceiling', 'Sofa'][done] ?? '' }, notes: status === 'done' ? ['The ceiling kept the quick preview'] : [] });
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ json: { token: 't', room: { id: 'srv-room' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    seen.push(`${m} ${u.pathname}${u.search}`);
    if (u.pathname.endsWith('/providers')) return mode === 'down' ? r.fulfill({ status: 503, json: { error: 'AI is off' } }) : r.fulfill({ json: { providers: [{ id: 'nano-banana-2', name: 'Nano Banana 2', default: true }, { id: 'muse', name: 'Meta Muse', default: false }], on: mode !== 'off' } });
    if (m === 'POST') {
      bodies.push(r.request().postDataJSON());
      if (mode === 'cap') return r.fulfill({ status: 429, json: { error: 'AI pictures are resting for today. Please try again tomorrow. Your quick preview is saved.', code: 'cap' } });
      if (mode === 'visitor') return r.fulfill({ status: 429, json: { error: 'You have made a lot of AI pictures just now. Please try again in an hour. Your quick preview is saved.', code: 'visitor' } });
      if (mode === 'error') return r.fulfill({ status: 500, json: { error: 'Something went wrong. Please try again.' } });
      return r.fulfill({ status: 202, json: { generation: gen('running', 0) } });
    }
    if (u.pathname.endsWith('/g1')) { polls++; return r.fulfill({ json: { generation: mode === 'failed' && polls >= 2 ? { ...gen('failed', 1), error: 'We could not make this picture. Please try again or choose another model.' } : polls >= 2 ? gen('done', 4) : gen('running', 1) } }); }
    return r.fulfill({ json: { generations: polls >= 2 && mode !== 'failed' ? [gen('done', 4)] : [] } });
  });
}

async function room(vp, mode) {
  const opts = vp === 'phone' ? { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } } : { viewport: { width: 1440, height: 900 } };
  const ctx = await b.newContext({ serviceWorkers: 'block', ...opts });
  await stubLeads(ctx); const seen = [], bodies = []; await fakeAi(ctx, mode, seen, bodies);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${vp} ${mode}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1200);
  // one button only: no AI picture / Generate with AI buttons for visitors
  check(!(await p.locator('[data-testid=ai-preview], [data-testid=tool-ai], [data-testid=ai-model]').count()), `${vp} ${mode}: an AI button or model choice is visible to the visitor`);
  // a change -> pending
  await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('[data-state=object] .grid .tile');
  await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
  const vers = () => p.$$eval('.vers button:not([data-testid=history-open])', (e) => e.map((x) => x.textContent.replace(/\s+/g, '') + (x.classList.contains('on') ? '*' : '') + (x.classList.contains('ai') ? '(ai)' : '')).join(' '));
  const toast = () => p.textContent('.toast', { timeout: 1500 }).catch(() => '');
  /** Generate preview: the quick version must be there at once (well under 3 s) */
  const generate = async (label) => {
    const t0 = Date.now();
    await p.click('[data-testid=generate]');
    await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 3000 }).catch(() => problems.push(`${label}: the quick version was not saved at once`));
    check(Date.now() - t0 < 3000, `${label}: quick preview took ${Date.now() - t0} ms`);
    check(!(await p.locator('[data-testid=making]').count()), `${label}: a blocking "Making your preview" screen is shown`);
  };
  return { p, ctx, seen, bodies, vers, toast, generate };
}

// 1. switch OFF (default): the quick preview only, "Saved as V2", and NO AI request at all
for (const vp of ['phone', 'desktop']) {
  const { p, ctx, seen, vers, toast, generate } = await room(vp, 'off');
  await generate(`${vp} off`);
  check(/^Saved as V2$/.test((await toast())?.trim() ?? ''), `${vp} off: toast "${await toast()}"`);
  check(await vers() === 'V1 V2*', `${vp} off: versions ${await vers()}`);
  await p.waitForTimeout(1500);
  check(!seen.some((x) => x.startsWith('POST')), `${vp} off: an AI request was sent: ${seen}`);
  check(!(await p.locator('[data-testid=ai-progress], [data-testid=ai-shot]').count()), `${vp} off: AI progress or picture shown`);
  notes.push(`${vp} off: ${await vers()}; calls ${[...new Set(seen.map((x) => x.split('?')[0]))].join(', ') || 'none'}`);
  await ctx.close();
}
// 2. switch ON: quick version at once, then "AI · 2 of 4 changes" in the versions row, then the AI picture swapped in for V2
for (const vp of ['phone', 'desktop']) {
  const { p, ctx, seen, bodies, vers, toast, generate } = await room(vp, 'on');
  await generate(`${vp} on`);
  check(/Saved as V2/.test(await toast() ?? ''), `${vp} on: no quick "Saved as V2" (${await toast()})`);
  await p.waitForSelector('[data-testid=ai-progress]', { timeout: 4000 }).catch(() => problems.push(`${vp} on: no AI progress`));
  const texts = new Set();
  for (let i = 0; i < 40 && !(await p.locator('[data-testid=ai-shot]').count()); i++) { const t = await p.textContent('[data-testid=ai-progress]', { timeout: 500 }).catch(() => null); if (t) texts.add(t.trim()); await p.waitForTimeout(250); }
  check([...texts].some((t) => /^AI · 1 of 4 changes$/.test(t)) && [...texts].some((t) => /^AI · 2 of 4 changes$/.test(t)), `${vp} on: progress texts ${[...texts]}`);
  await p.screenshot({ path: `${OUT}generate-${vp}-progress.png` }).catch(() => {});
  await p.waitForSelector('[data-testid=ai-shot]', { timeout: 15000 }).catch(() => problems.push(`${vp} on: the AI picture was not swapped in`));
  await p.waitForTimeout(400);
  check(!(await p.locator('[data-testid=ai-progress]').count()), `${vp} on: progress stuck`);
  const v = await vers();
  check(v === 'V1 V2✦*(ai)', `${vp} on: versions after AI ${v}`);
  check(!(await p.locator('[data-testid^=ver-ai-]').count()), `${vp} on: the AI picture is listed twice (V2 and AI 1)`);
  check(/AI preview ready for V2/.test(await toast() ?? '') && !/kept the quick preview/.test(await toast() ?? ''), `${vp} on: toast "${await toast()}" (per-part notes stay in the database, not shown)`);
  const body = bodies[0] ?? {};
  check(seen.filter((x) => x.startsWith('POST')).length === 1, `${vp} on: POSTs ${seen.filter((x) => x.startsWith('POST')).length}`);
  check(/^data:image\/jpeg;base64,/.test(body.quick ?? '') && body.quick.length < 3_000_000, `${vp} on: the quick preview was not sent along (${String(body.quick).slice(0, 30)})`);
  check(Array.isArray(body.selections) && body.selections.some((s) => s.objectKey === 'wall-1'), `${vp} on: picks ${JSON.stringify(body.selections)}`);
  await p.screenshot({ path: `${OUT}generate-${vp}-ai-main.png` });
  notes.push(`${vp} on: ${v}; progress ${[...texts].join(' -> ')}; quick ${Math.round((body.quick?.length ?? 0) / 1024)} KB`);
  await ctx.close();
}
// 3. switch ON but the AI cannot help (daily budget, hourly limit, server error, job failed): the quick version stays and
//    NOTHING about the failure is shown; at most the neutral "Saved as V2"
const BAD = /resting|limit|could not|try again|not available|error|fail|kept the quick/i;
for (const mode of ['cap', 'visitor', 'error', 'failed']) {
  const { p, ctx, seen, vers, toast, generate } = await room('desktop', mode);
  await generate(mode);
  const shown = new Set();
  for (let i = 0; i < 24; i++) {
    const t = (await toast())?.trim(); if (t) shown.add(t);
    for (const a of await p.$$eval('[role=alert], .err', (e) => e.map((x) => x.textContent ?? ''))) if (a.trim()) shown.add(a.trim());
    await p.waitForTimeout(250);
  }
  check(seen.some((x) => x.startsWith('POST')), `${mode}: the AI was not asked`);
  check(mode === 'cap' || mode === 'visitor' || ![...shown].some((t) => BAD.test(t)), `${mode}: an error was shown to the visitor: ${[...shown].join(' | ')}`);
  check([...shown].every((t) => /^Saved as V2$/.test(t)), `${mode}: unexpected messages ${[...shown].join(' | ')}`);
  check(await vers() === 'V1 V2*', `${mode}: versions ${await vers()}`);
  check(!(await p.locator('[data-testid=ai-progress]').count()), `${mode}: progress left on screen`);
  notes.push(`${mode}: quiet (${[...shown].join(' | ') || 'no message'})`);
  await ctx.close();
}
// 4. AI down (no models): quick version, no POST, no error
{
  const { p, ctx, seen, vers, toast, generate } = await room('desktop', 'down');
  await generate('down'); await p.waitForTimeout(1200);
  check(!BAD.test((await toast()) ?? ''), `down: toast "${await toast()}"`);
  check(await vers() === 'V1 V2*', `down: versions ${await vers()}`);
  check(!seen.some((x) => x.startsWith('POST')), 'down: the AI was called');
  await ctx.close();
}
// 5. offline with the switch ON: the quick version now, the AI request waits on the device and is sent when back online
{
  const { p, ctx, seen, vers, toast, generate } = await room('phone', 'on');
  await p.waitForFunction(() => localStorage.getItem('eye_ai_on') === '1', null, { timeout: 8000 }).catch(() => {});   // remembered by the first server check (design sync)
  check(await p.evaluate(() => localStorage.getItem('eye_ai_on')) === '1', 'offline: the studio did not remember the switch is on');
  await ctx.setOffline(true);
  await generate('offline');
  await p.waitForTimeout(800);
  check(!seen.some((x) => x.startsWith('POST')), 'offline: the AI was called');
  check(await vers() === 'V1 V2*', `offline: versions ${await vers()}`);
  check(/back online/.test(await toast() ?? ''), `offline: toast "${await toast()}"`);
  check((await p.textContent('[data-testid=ai-progress]').catch(() => ''))?.includes('AI when online'), 'offline: no "AI when online" chip');
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('eye_ai_queue') ?? '[]').length) === 1, 'offline: the request is not saved on the device');
  await ctx.setOffline(false);
  await p.waitForSelector('[data-testid=ai-shot]', { timeout: 20000 }).catch(() => problems.push('offline: the AI picture did not arrive after going online'));
  check(seen.filter((x) => x.startsWith('POST')).length === 1, `offline: POSTs after online ${seen.filter((x) => x.startsWith('POST')).length}`);
  check(await vers() === 'V1 V2✦*(ai)', `offline: versions after online ${await vers()}`);
  notes.push(`offline -> online: ${await vers()}`);
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('generate preview ok');
