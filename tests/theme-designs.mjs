// "Your designs" after a theme picture: the room opens with the AI theme picture (V2, Meet's restyle from a theme + budget)
// and the visitor's selection holds the catalogue products that theme + budget used (src/themes.json; at High the admin
// ready look in dataset.json replaces the list, as src/themeItems.ts does), so the design kit gets item codes and boards.
// The AI is answered here (no keys, no cost): exactly ONE picture request (the theme picture itself); filling the
// selection and changing a product afterwards send nothing more.
//   node tests/theme-designs.mjs [baseUrl]
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Interior Design Style — themes / ready looks are switched off for visitors (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP theme-designs: DISABLED: Interior Design Style (themes / ready looks are switched off for visitors)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://127.0.0.1:4301';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const THEMES = JSON.parse(readFileSync(new URL('../web/src/themes.json', import.meta.url), 'utf8'));
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };

/** What the theme uses for a slot at a budget (High: the ready look's item wins). */
function expected(theme, budget, slot) {
  const row = THEMES.find((t) => t.id === theme);
  const look = budget === 'luxury' ? ds.looks?.find((l) => l.id === theme)?.items ?? [] : [];
  return look.find((i) => i.slot === slot) ?? row[budget === 'luxury' ? 'high' : budget].find((i) => i.slot === slot);
}
const same = (c, e) => !!c && !!e && c.variant === e.variant && c.colour === e.colour && (!c.type || c.type === e.type);

async function fakeAi(ctx, posts, shot) {
  let polls = 0;
  const gen = (status) => ({ id: 'g1', roomId: 'test-room', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? shot : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ json: { token: 'test', room: { id: 'test-room' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (u.pathname.endsWith('/themes')) return r.fulfill({ json: { pictures: {} } });
    if (m === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ status: 202, json: { generation: gen('running') } }); }
    if (u.pathname.endsWith('/g1')) { polls++; return r.fulfill({ json: { generation: polls >= 1 ? gen('done') : gen('running') } }); }
    return r.fulfill({ json: { generations: polls >= 1 ? [gen('done')] : [] } });
  });
}
const state = (p, id) => p.evaluate((id) => { const s = window.__agneya.store.getState(), l = s.versions[id] ?? [];
  return { choices: s.choices[id] ?? {}, drawn: s.drawn[id] ?? [], vers: l.map((v) => v.label), v2: l[1]?.choices ?? {} }; }, id);

const b = await chromium.launch();
// ---- demo room, Low and High ----
for (const budget of ['value', 'luxury']) {
  const tag = `living-01 ${budget}`, room = 'living-01';
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx); const posts = []; await fakeAi(ctx, posts, `${BASE}/studio/rooms/${room}/thumb.webp`);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate((t) => { localStorage.setItem('eye_ai_on', '1'); window.__agneya.store.getState().setBudget(t); }, budget);
  await p.click('[data-testid=how-demo]');
  await p.click(`[data-testid=welcome-room-${room}]`); await p.waitForSelector('[data-testid=open-room]');
  await p.click('[data-testid=theme-modern]');
  await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]');
  await p.waitForSelector('[data-testid=look-shot]', { timeout: 15000 }).catch(() => problems.push(`${tag}: the theme picture never showed`));
  await p.waitForTimeout(500);
  const st = await state(p, room);
  check(st.vers.join() === 'Original,Modern', `${tag}: versions ${st.vers}`);
  for (const [oid, slot] of [['floor-1', 'floor'], ['wall-1', 'wall'], ['sofa-1', 'sofa'], ['curtains-1', 'curtains']]) {
    const e = expected('modern', budget, slot);
    check(same(st.choices[oid], e), `${tag}: ${oid} is ${JSON.stringify(st.choices[oid])}, want ${e?.variant}/${e?.colour}`);
    check(same(st.v2[oid], e), `${tag}: V2 lacks ${oid}`);
  }
  check(posts.length === 1 && posts[0].selections?.[0]?.restyle?.budget === budget, `${tag}: ${posts.length} picture requests (want the one theme picture at ${budget})`);
  // every product the AI was given is in the selection (by its variant + colour)
  const sent = (posts[0]?.selections ?? []).slice(1);
  const mine = Object.values(st.choices);
  for (const s of sent) check(mine.some((c) => c.variant === s.variant && c.colour === s.colour), `${tag}: ${s.type} ${s.variant}/${s.colour} was sent to the AI but is not under Your designs`);
  // Your designs lists them
  await p.click('[data-testid=design-all]').catch(() => {});
  const sheet = await p.waitForSelector('[data-testid=design-sheet]', { timeout: 3000 }).catch(() => null);
  const rows = sheet ? await p.locator('[data-testid=design-sheet] [data-testid^=dr-]').count() : 0;
  check(rows >= 4, `${tag}: Your designs shows ${rows} rows`);
  if (sheet) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
  // the visitor can still change any of them: a new sofa colour is a pending change, no new picture request
  await p.evaluate(() => window.__agneya.store.getState().select('sofa-1'));
  await p.waitForSelector('[data-state=object] .grid .tile');
  if (await p.locator('[data-testid=step-colour]').isEnabled().catch(() => false)) { await p.locator('[data-testid=step-colour]').click(); await p.waitForTimeout(300); }
  await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await p.waitForTimeout(800);
  const after = await state(p, room);
  check(JSON.stringify(after.choices['sofa-1']) !== JSON.stringify(st.choices['sofa-1']), `${tag}: the sofa could not be changed`);
  check(posts.length === 1, `${tag}: changing a product sent ${posts.length - 1} more picture requests`);
  notes.push(`${tag}: ${Object.keys(st.choices).length} products in Your designs (${Object.entries(st.choices).map(([k, c]) => `${k}=${c.variant}/${c.colour}`).join(', ')})`);
  await ctx.close();
}

// ---- own photo (High, Modern): each product is a "change all" area under Your designs ----
{
  const tag = 'own photo luxury';
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx); const posts = []; await fakeAi(ctx, posts, `${BASE}/studio/rooms/living-01/thumb.webp`);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => { localStorage.setItem('eye_ai_on', '1'); window.__agneya.store.getState().setBudget('luxury'); });
  await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]');
  await p.click('[data-testid=upload-theme-modern]').catch(() => {});
  await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(3000);
  const id = await p.evaluate(() => window.__agneya.store.getState().roomId);
  const st = await state(p, id);
  for (const slot of ['floor', 'wall', 'sofa', 'curtains']) {
    const e = expected('modern', 'luxury', slot);
    check(st.drawn.some((a) => a.id === `theme-${slot}` && a.whole), `${tag}: no "All ${slot}" area`);
    check(same(st.choices[`theme-${slot}`], e), `${tag}: theme-${slot} is ${JSON.stringify(st.choices[`theme-${slot}`])}, want ${e?.variant}/${e?.colour}`);
  }
  check(posts.length === 1 && posts[0].selections?.[0]?.restyle?.theme === 'modern', `${tag}: ${posts.length} picture requests (want the one theme picture)`);
  notes.push(`${tag}: ${st.drawn.length} areas (${st.drawn.map((a) => a.id).join(', ')})`);
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('theme-designs: all OK');
