// Versions as layers (BUG-REPORT #18): a version = the original photo + its choices. Generate preview starts from the version
// on show; editing an older version makes a new version built on it and later versions stay.
//   V1 -> floor -> V2; wall -> V3 (keeps the V2 floor); open V2, ceiling -> V4 = V2 floor + ceiling, NOT the V3 wall.
// Quick path (switch off) for the versions and pictures; then the same with the switch on: the AI request for V4 carries
// exactly floor + ceiling.   node tests/versions.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP versions: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();

async function run(on) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx);
  const posts = [];
  let n = 0;
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ json: { token: 't', room: { id: 'srv-room' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on } });
    const gen = (v) => ({ id: `g${v}`, roomId: 'srv-room', version: v, status: 'done', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: `${BASE}/studio/rooms/living-01/thumb.webp`, pastedBack: true, error: null, progress: { done: 1, total: 1, current: '' }, notes: [] });
    if (m === 'POST') { posts.push(r.request().postDataJSON()); n++; return r.fulfill({ status: 202, json: { generation: gen(n) } }); }
    if (/\/g\d+$/.test(u.pathname)) return r.fulfill({ json: { generation: gen(Number(u.pathname.match(/g(\d+)$/)[1])) } });
    return r.fulfill({ json: { generations: Array.from({ length: n }, (_, i) => gen(i + 1)) } });
  });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${on ? 'on' : 'off'}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1200);
  const st = (f) => p.evaluate(f);
  const pick = async (oid) => {
    await p.evaluate((id) => window.__agneya.store.getState().select(id), oid); await p.waitForSelector('[data-state=object] .grid .tile');
    await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
  };
  const generate = async () => { await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 3000 }); await p.waitForTimeout(on ? 1500 : 400); };
  // keys = the parts that differ from V1 (V1 is the photo with the starting theme)
  const versions = () => st(() => { const s = window.__agneya.store.getState(); const list = s.versions[s.roomId] ?? []; const v1 = list[0]?.choices ?? {};
    return list.map((v) => ({ keys: [...new Set([...Object.keys(v.choices), ...Object.keys(v1)])].filter((k) => JSON.stringify(v.choices[k]) !== JSON.stringify(v1[k])).sort(), base: v.base, ai: v.ai, choices: v.choices })); });
  const v1 = await st(() => { const s = window.__agneya.store.getState(); return s.versions[s.roomId]?.[0]?.choices ?? {}; });
  const sameAsV1 = (sel) => { const c = v1[sel.objectKey]; return !!c && c.variant === sel.variant && (c.colour ?? undefined) === (sel.colour ?? undefined) && (c.type ?? sel.type) === sel.type; };
  const pixels = () => p.evaluate(() => { const c = document.querySelector('[data-testid=composite]'); if (!(c instanceof HTMLCanvasElement)) return null; const x = c.getContext('2d'); const d = x.getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) >>> 0; return h; });

  const start = (await versions())[0]?.keys ?? [];
  await pick('floor-1'); await generate();                      // V2
  await pick('wall-1'); await generate();                       // V3
  let v = await versions();
  const tag = on ? 'on' : 'off';
  check(v.length === 3, `${tag}: after floor + wall ${v.length} versions`);
  check(v[1]?.keys.includes('floor-1') && !v[1]?.keys.includes('wall-1'), `${tag}: V2 = ${v[1]?.keys}`);
  check(v[2]?.keys.includes('floor-1') && v[2]?.keys.includes('wall-1'), `${tag}: V3 keeps the V2 floor: ${v[2]?.keys}`);
  check(JSON.stringify(v[2]?.choices['floor-1']) === JSON.stringify(v[1]?.choices['floor-1']), `${tag}: V3 floor is not the V2 floor`);
  const h3 = await pixels();
  await p.click('[data-testid=ver-2]'); await p.waitForTimeout(600);  // open V2
  const h2 = await pixels();
  // switch on: a demo room shows the original photo until each AI picture (no on-device quick patches), like an own photo
  check(on ? h2 === h3 : h2 !== h3, on ? `${tag}: quick patches drawn in a demo room with the AI on` : `${tag}: opening V2 did not change the quick picture`);
  check(await st(() => { const s = window.__agneya.store.getState(); return s.verCur[s.roomId]; }) === 1, `${tag}: V2 is not the version on show`);
  await pick('ceiling-1'); await generate();                    // V4, built on V2
  v = await versions();
  check(v.length === 4, `${tag}: after the ceiling ${v.length} versions`);
  check(v[3]?.keys.includes('floor-1') && v[3]?.keys.includes('ceiling-1') && !v[3]?.keys.includes('wall-1'), `${tag}: V4 = ${v[3]?.keys} (want V2 floor + ceiling, no V3 wall)`);
  check(JSON.stringify(v[3]?.choices['floor-1']) === JSON.stringify(v[1]?.choices['floor-1']), `${tag}: V4 floor is not the V2 floor`);
  check(v[3]?.base === 1, `${tag}: V4 is not marked as built on V2 (base ${v[3]?.base})`);
  check(v[2]?.keys.includes('wall-1'), `${tag}: V3 was changed by editing V2`);
  check(await st(() => { const s = window.__agneya.store.getState(); return s.verCur[s.roomId]; }) === 3, `${tag}: V4 is not on show`);
  const h4 = await pixels();
  check(on ? h4 === h2 : h4 !== h2 && h4 !== h3, on ? `${tag}: quick patches drawn in a demo room with the AI on` : `${tag}: the V4 quick picture is the same as V2 or V3`);
  // open V3 again: still floor + wall
  await p.click('[data-testid=ver-3]'); await p.waitForTimeout(600);
  check(await pixels() === h3, `${tag}: V3 picture changed after V4 was made`);
  if (on) {
    const keys = posts.map((b) => b.selections.filter((s) => !sameAsV1(s)).map((s) => s.objectKey).sort().join('+'));
    check(keys.join(' | ') === 'floor-1 | floor-1+wall-1 | ceiling-1+floor-1', `on: the AI requests per version: ${keys.join(' | ')}`);
    v = await versions();
    check(v.slice(1).every((x) => x.ai), `on: every version got its AI picture: ${v.map((x) => x.ai)}`);
    notes.push(`on: AI requests ${keys.join(' | ')}; links ${v.map((x) => x.ai ?? '-').join(' ')}`);
  } else {
    check(!posts.length, 'off: an AI request was sent');
    notes.push(`off: ${v.map((x, i) => `V${i + 1}[${x.keys.join('+')}]`).join(' ')}`);
  }
  await ctx.close();
}
await run(false);
await run(true);
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('versions ok');
