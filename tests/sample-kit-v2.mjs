// Sample design kit with three saved versions (V2, V3, V4 on the original V1), made from existing pictures only (the
// demo room's pre-made look pictures stand in for each version's AI picture; no AI call). Drives the built app
// (leads stubbed), sets the versions in the store, makes the kit from the Finish sheet and saves the PDF.
//   node tests/sample-kit-v2.mjs [baseUrl] [out.pdf]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { homedir } from 'node:os';
import { stubLeads, details, openRoom } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP sample-kit-v2: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }

const BASE = process.argv[2] ?? 'http://127.0.0.1:4303';
const OUT = process.argv[3] ?? `${homedir()}/Downloads/test-photos/sample-kit-v2.pdf`;
mkdirSync(dirname(OUT), { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await stubLeads(ctx);
await ctx.route('**/api/kit?**', (r) => r.fulfill({ json: { ok: true, stored: false } }));
const p = await ctx.newPage();
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.goto(BASE + '/');
await details(p, { name: 'Riya Sharma' });
await p.click('[data-testid=how-demo]');
await openRoom(p, 'living-01');
await p.waitForTimeout(800);
await p.evaluate(() => {
  const st = window.__agneya.store, s = st.getState(), d = s.data, id = 'living-01';
  const pick = (oid) => { const t = d.typeOf(id, oid); const v = t?.variants[0]; return t && v ? { type: t.id, variant: v.id, colour: v.palette[0]?.id } : null; };
  const floor = { type: 'marble', variant: 'indian', surface: 'polished', colour: 'udaipur_green' };
  const v2 = { 'floor-1': floor, ...(pick('wall-1') ? { 'wall-1': pick('wall-1') } : {}) };
  const v3 = { ...v2, 'sofa-1': pick('sofa-1'), 'chair-1': pick('chair-1') };
  const v4 = { ...v3, 'curtains-1': pick('curtains-1'), 'chandelier-1': pick('chandelier-1'), 'table-1': pick('table-1') };
  for (const v of [v3, v4]) for (const k of Object.keys(v)) if (!v[k]) delete v[k];
  const gen = (n, look) => ({ id: `g${n}`, roomId: 'r1', version: n, status: 'done', provider: 'demo', providerUsed: 'demo', fellBack: false, resultUrl: `/studio/rooms/${id}/looks/${look}.webp`, pastedBack: null, error: null });
  st.setState((x) => ({
    ai: { ...x.ai, [id]: [gen(1, 'royal'), gen(2, 'warm'), gen(3, 'modern')] },
    versions: { ...x.versions, [id]: [
      { label: 'Original', choices: {}, id: 'v1' },
      { label: 'Floor and wall', choices: v2, ai: 'ai1', id: 'v2', base: 0 },
      { label: 'Seating', choices: v3, ai: 'ai2', id: 'v3', base: 1 },
      { label: 'Lighting and soft furnishing', choices: v4, ai: 'ai3', id: 'v4', base: 2 },
    ] },
    choices: { ...x.choices, [id]: v4 },
    verCur: { ...x.verCur, [id]: 3 },
    roomSizes: { ...(x.roomSizes ?? {}), [id]: 'Large' },
  }));
});
await p.waitForTimeout(400);
await p.click('[data-testid=top-share]');
await p.click('[data-testid=kit-make]');
await p.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
const pages = await p.getAttribute('[data-testid=kit-ready]', 'data-pages');
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=kit-download]')]);
copyFileSync(await dl.path(), OUT);
console.log(`sample kit: ${pages} pages -> ${OUT}`);
await b.close();
