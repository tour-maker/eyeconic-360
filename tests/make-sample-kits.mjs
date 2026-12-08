// Sample design kits with realistic demo data, made through the app (leads stubbed, nothing sent):
//   royal: Riya Shah, Living room, Medium, Premium, ready look Royal; warm: Arjun Mehta, Living room, Large, Value, Warm;
//   mismatch: the Royal design with the sofa changed afterwards (the AI picture no longer matches: the note line shows).
// The pre-made look picture (rooms/living-01/looks/<look>.webp) was made from exactly the look's choices, so it is
// registered as the AI picture of the version holding those choices.
//   node tests/make-sample-kits.mjs [baseUrl] [outDir]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { copyFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Interior Design Style — themes / ready looks are switched off for visitors (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP make-sample-kits: DISABLED: Interior Design Style (themes / ready looks are switched off for visitors)'); process.exit(0); }

const BASE = process.argv[2] ?? 'http://127.0.0.1:4311';
const OUT = process.argv[3] ?? `${homedir()}/Downloads/test-photos`;
mkdirSync(OUT, { recursive: true });
const KITS = [
  { tag: 'royal', name: 'Riya Shah', look: 'royal', size: 'Medium', budget: 'premium' },
  { tag: 'warm', name: 'Arjun Mehta', look: 'warm', size: 'Large', budget: 'value' },
  { tag: 'mismatch', name: 'Riya Shah', look: 'royal', size: 'Medium', budget: 'premium', change: true },
];
const b = await chromium.launch();
for (const k of KITS) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await stubLeads(ctx);
  await ctx.route('**/api/kit?**', (r) => r.fulfill({ status: 200, json: { ok: true, stored: false } }));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(`${k.tag}: ${e.message}`));
  await p.goto(BASE + '/');
  await details(p, { name: k.name });
  await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]');
  await p.waitForSelector('[data-testid=open-room]');
  await p.click(`[data-testid=theme-${k.look}]`);
  await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]');
  await p.waitForTimeout(800);
  await p.evaluate(({ look, size, budget, change }) => {
    const st = window.__agneya.store, s = st.getState(), id = 'living-01';
    s.setRoomSize(id, size); s.setBudget(budget);
    const v1 = s.versions[id]?.[0];
    if (!v1) throw new Error('no V1');
    const gen = { id: 'g1', roomId: 'r1', version: 1, status: 'done', provider: 'demo', providerUsed: 'demo', fellBack: false, resultUrl: `/studio/rooms/${id}/looks/${look}.webp`, pastedBack: null, error: null };
    st.setState((x) => ({ ai: { ...x.ai, [id]: [gen] }, versions: { ...x.versions, [id]: [{ ...v1, ai: 'ai1', id: 'v1' }] } }));
    if (change) { // a later change, not generated: the AI picture is of the saved version only
      const t = s.data.types.get('sofa'), v = t.variants.find((x) => x.id === '3-seater') ?? t.variants[0];
      st.getState().setChoice('sofa-1', { variant: v.id, colour: v.palette[0]?.id }, 'Sofa');
    }
  }, k);
  await p.waitForTimeout(300);
  await p.click('[data-testid=top-share]');
  await p.waitForSelector('[data-testid=takehome]');
  await p.click('[data-testid=kit-make]');
  await p.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=kit-download]')]);
  const file = `${OUT}/sample-design-kit-${k.tag}.pdf`;
  copyFileSync(await dl.path(), file);
  console.log(`${k.tag}: ${await p.getAttribute('[data-testid=kit-ready]', 'data-pages')} pages -> ${file} (${dl.suggestedFilename()})`);
  await ctx.close();
}
await b.close();
