// The AI switch on a LIVE site. GET /api/generate/providers: if {on} is missing or false, Generate preview must make
// NO POST /api/generate and say "Saved as V…". With --expect-on, one real AI picture in living-01 (a wall change):
// waits up to 170 s for [data-testid=ai-shot], printing the progress text seen. Real lead, test identity, recorded.
//   node tests/live/ai-switch.mjs <baseUrl> [--expect-on]
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { details } from '../flow-util.mjs';
import { OUT, host, identity, record, checker, watch, leadId, report } from './util.mjs';
const BASE = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.log('Usage: node tests/live/ai-switch.mjs <baseUrl> [--expect-on]'); process.exit(2); }
const EXPECT_ON = process.argv.includes('--expect-on');
const H = host(BASE), problems = [], notes = [], ck = checker(problems, `${H}-ai`);
const pr = await fetch(BASE + '/api/generate/providers').then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }), (e) => ({ status: 0, json: null, e }));
const on = pr.json?.on === true;
notes.push(`providers: HTTP ${pr.status}, on=${pr.json?.on ?? '(missing)'}${pr.json?.providers ? `, ${pr.json.providers.length} provider(s)` : ''}`);
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage(); p.on('dialog', (d) => d.accept()); watch(p, BASE, problems, 'ai', notes);
const gens = []; p.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/generate') gens.push(r.url()); });
try {
  const who = identity('ai-switch');
  await p.goto(BASE + '/'); await details(p, who); await p.waitForTimeout(1500);
  const id = await leadId(p); await ck(p, !!id, 'no lead id'); if (id) record(BASE, { id, ...who, size: '1440x900', script: 'ai-switch' });
  await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
  await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('.editor .grid .tile');
  await p.locator('.editor .grid .tile:not(.on)').first().click(); await p.waitForTimeout(500);
  for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]').count(); i++) { await p.locator('.editor .grid .tile').first().click(); await p.waitForTimeout(500); }
  if (await p.locator('.editor').count()) await p.click('[data-testid=panel-close]').catch(() => {});
  await p.waitForSelector('[data-testid=generate]'); await p.click('[data-testid=generate]');
  if (!EXPECT_ON) {
    await ck(p, !on, `providers says on=true but --expect-on was not given`);
    const toast = await p.waitForFunction(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ').match(/Saved as V\d+[^|]*/)?.[0], null, { timeout: 15000 }).then((h) => h.jsonValue(), () => null);
    await p.waitForTimeout(2500);
    await ck(p, !!toast, 'no "Saved as V…" message after Generate preview');
    await ck(p, gens.length === 0, `AI is off but Generate preview POSTed /api/generate ${gens.length}x`);
    notes.push(`AI off: "${toast}", POST /api/generate: ${gens.length}`);
  } else {
    await ck(p, on, `--expect-on but providers says on=${pr.json?.on}`);
    const seen = new Set(), t0 = Date.now(); let shot = false;
    while (Date.now() - t0 < 170000) {
      if (await p.locator('[data-testid=ai-shot]').count()) { shot = true; break; }
      const txt = (await p.locator('[data-testid=preview-status], .toast, [data-testid^=ai-chip-]').allTextContents().catch(() => [])).map((x) => x.trim()).filter(Boolean).join(' | ');
      if (txt && !seen.has(txt)) { seen.add(txt); console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)} s: ${txt}`); }
      await p.waitForTimeout(2000);
    }
    await ck(p, gens.length >= 1, 'no POST /api/generate');
    await ck(p, shot, 'no AI picture within 170 s');
    if (shot) { notes.push(`AI picture after ${((Date.now() - t0) / 1000).toFixed(0)} s`); await p.waitForTimeout(800); await p.screenshot({ path: `${OUT}${H}-ai-shot.png` }); }
  }
} catch (e) { await ck(p, false, `stopped: ${e.message.split('\n')[0]}`); }
await b.close();
report(`ai-switch ${H}`, problems, notes);
