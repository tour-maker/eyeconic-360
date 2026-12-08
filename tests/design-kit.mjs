// Design kit PDF from the Finish sheet, at 390x844 and 1440x900: demo flow (leads stubbed), choices in living-01,
// Finish -> Design kit (PDF) -> Download. The PDF: expected page count, landscape 16:9, the visitor's name, item codes
// (LR-FL floor, LR-SF sofa), the original photo on the cover, a V2 page (its changes + a before picture) and the note line (text read with pdfjs-dist). It is sent to /api/kit to be kept with the
// lead (stubbed here), and "Send kit on WhatsApp" opens wa.me with the kit's link. A copy of each PDF goes to
// test-output/ (render it with: node tests/pdf-to-png.mjs test-output/design-kit-1440x900.pdf test-output/kit-png).
//   node tests/design-kit.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { getDocument } from '../web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { stubLeads, details, openRoom, openSavedRoom, withArchived, designStyleDisabled, choosePath } from './flow-util.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const NAME = 'Riya Sharma', NOTE = 'AI concept visuals; exact products confirmed later.';
const MISMATCH = 'Render shows your latest saved version; it may differ from the list.';
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const b = await chromium.launch();

for (const [tag, w, h, touch] of [['390x844', 390, 844, true], ['1440x900', 1440, 900, false]]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, acceptDownloads: true });
  await stubLeads(ctx); await withArchived(ctx, BASE); // saved designs use archived catalogue items
  const posted = [];
  await ctx.route('**/api/kit?**', (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    posted.push({ type: r.request().headers()['content-type'], size: r.request().postDataBuffer()?.length ?? 0, url: r.request().url() });
    return r.fulfill({ status: 200, json: { ok: true, stored: true, id: 'abcdefghijklmnopqrstuvwx', url: '/api/kit?id=abcdefghijklmnopqrstuvwx' } });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/');
  await details(p, { name: NAME });
  // DISABLED: Demo Room — the saved design is opened straight (no demo room list)
  await openSavedRoom(p, 'living-01');
  await p.waitForTimeout(900);
  // choices: a marble floor (through the editor) and a sofa (first variant and colour, through the store)
  await choosePath(p, 'floor-1', ['type-marble', 'variant-indian', 'surface-polished', 'colour-udaipur_green']);
  await p.evaluate(() => {
    const s = window.__agneya.store.getState(), t = s.data.types.get('sofa'), v = t.variants[0];
    s.setChoice('sofa-1', { variant: v.id, colour: v.palette[0]?.id }, 'Sofa');
  });
  // an AI picture of an earlier saved version (floor only): it differs from the choices, so the kit notes it
  await p.evaluate(() => {
    const st = window.__agneya.store, s = st.getState(), id = 'living-01', floor = s.choices[id]['floor-1'];
    const gen = { id: 'g1', roomId: 'r1', version: 1, status: 'done', provider: 'demo', providerUsed: 'demo', fellBack: false, resultUrl: `/studio/rooms/${id}/looks/royal.webp`, pastedBack: null, error: null };
    st.setState((x) => ({ ai: { ...x.ai, [id]: [gen] }, versions: { ...x.versions, [id]: [...(x.versions[id] ?? []), { label: 'Floor', choices: { 'floor-1': floor }, ai: 'ai1', id: 'vt' }] } }));
  });
  await p.waitForTimeout(400);
  const items =await p.evaluate(() => Object.keys(window.__agneya.store.getState().choices['living-01'] ?? {}).length);
  // Finish -> Design kit
  await p.click('[data-testid=top-share]');
  await p.waitForSelector('[data-testid=takehome]');
  const t0 = Date.now();
  if (!(await p.locator('[data-testid=kit-make]').count())) { console.log('SKIP design-kit: DISABLED: Design kit PDF (switched off on the Finish sheet; see DISABLED_FEATURES.md)'); await b.close(); process.exit(0); }
  await p.click('[data-testid=kit-make]');
  await p.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
  await p.waitForSelector('[data-testid=kit-ready][data-stored="1"]', { timeout: 15000 }).catch(() => problems.push(`${tag}: the kit was not kept with the lead`));
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const pages = Number(await p.getAttribute('[data-testid=kit-ready]', 'data-pages'));
  await p.screenshot({ path: `${OUT}design-kit-finish-${tag}.png` });
  // the buttons fit in the sheet
  const fit = await p.evaluate(() => { const s = document.querySelector('[data-testid=takehome]').getBoundingClientRect(); return [...document.querySelectorAll('[data-testid=kit-ready] button')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= s.right + 1 && x.scrollWidth <= x.clientWidth + 1; }); });
  check(fit, `${tag}: the kit buttons overflow the sheet`);
  // Download
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=kit-download]')]);
  const file = await dl.path(), buf = readFileSync(file);
  copyFileSync(file, `${OUT}design-kit-${tag}.pdf`);
  check(buf.subarray(0, 5).toString() === '%PDF-' && /\.pdf$/.test(dl.suggestedFilename()), `${tag}: download is not a PDF (${dl.suggestedFilename()})`);
  check(posted.length === 1 && posted[0].type === 'application/pdf' && posted[0].size === buf.length && /leadId=s_/.test(posted[0].url), `${tag}: kit not sent to /api/kit ${JSON.stringify(posted)}`);
  // read it
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, isEvalSupported: false, standardFontDataUrl: new URL('../web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  // 1 room (living-01) with one saved version that changed something (Floor): cover, before/after, V2, final
  check(doc.numPages === pages && pages === 4, `${tag}: ${doc.numPages} pages in the PDF, ${pages} said, 4 expected`);
  let text = '', ratioOk = true;
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 1 });
    if (Math.abs(vp.width / vp.height - 16 / 9) > 0.01 || vp.width < vp.height) ratioOk = false;
    text += (await pg.getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  }
  check(ratioOk, `${tag}: pages are not landscape 16:9`);
  check(text.includes(NAME), `${tag}: visitor name not in the PDF`);
  for (const code of ['LR-FL', 'LR-SF']) check(text.includes(code), `${tag}: item code ${code} not in the PDF`);
  check(text.includes(NOTE), `${tag}: note line not in the PDF`);
  check(/Udaipur/i.test(text) && /Marble/.test(text), `${tag}: the floor choice is not in the item table`);
  check(/#[0-9A-F]{6}/.test(text), `${tag}: no hex codes in the palette`);
  check(!/agneya/i.test(text) && !/agneya/i.test(dl.suggestedFilename()), `${tag}: "Agneya" in the kit`);
  check(text.includes('360Eye') && /^360eye-design-kit-/.test(dl.suggestedFilename()), `${tag}: 360Eye not in the kit or file name (${dl.suggestedFilename()})`);
  check(text.includes(MISMATCH), `${tag}: no note that the render differs from the choices`);
  check(/Your room today/i.test(text) && /Before › after/i.test(text), `${tag}: no original photo on the cover or no before/after page`);
  check(/V2[\s\S]*Built on V1[\s\S]*LR-FL/.test(text) && /Before · V1/i.test(text), `${tag}: no V2 page with its changes and a before picture`);
  const raw = buf.toString('latin1');
  check(text.includes('studio.360eye.tech') && !/localhost|127\.0\.0\.1|192\.168\./.test(text) && !/\/URI\s*\((https?:\/\/)?(localhost|127\.|192\.168\.|10\.)/.test(raw), `${tag}: QR/link is not the public site`);
  // WhatsApp: the share sheet where it takes files, else wa.me with the kit's link
  const pop = p.waitForEvent('popup', { timeout: 5000 }).catch(() => null);
  await p.click('[data-testid=kit-share]');
  const wa = await pop;
  if (wa) {
    const u = new URL(wa.url()), txt = u.searchParams.get('text') ?? '';
    check(txt.includes('/api/kit?id=abcdefghijklmnopqrstuvwx'), `${tag}: WhatsApp message has no kit link: ${txt.slice(0, 160)}`);
    await wa.close();
  } else notes.push(`${tag}: share sheet used (no wa.me popup)`);
  notes.push(`${tag}: ${items} choices, ${pages} pages, ${Math.round(buf.length / 1024)} KB, made in ${secs}s`);
  await ctx.close();
}
// Admin, client panel (admin API stubbed: no password or database needed): the kept kit opens, and "Make design kit"
// builds one from the client's synced design and keeps it with the lead.
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const lead = { id: 's_20261207_kit01', name: NAME, phone: '9876543210', email: 'riya@example.com', consent: true, createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:05:00Z', room: 'Living room', choices: ['Living room › Floor: Marble'] };
  const design = { clientId: lead.id, roomKey: 'living-01', roomName: 'Living room', updatedAt: '2026-12-07T10:05:00Z', data: { choices: { 'floor-1': { type: 'marble', variant: 'indian', surface: 'polished', colour: 'udaipur_green' } } } };
  const kept = [];
  await ctx.route('**/api/admin/**', async (r) => {
    const a = new URL(r.request().url()).pathname.split('/').pop();
    if (a === 'session') return r.fulfill({ json: { ok: true, storage: 'local' } });
    if (a === 'dataset') return r.fulfill({ json: JSON.parse(await (await fetch(BASE + '/studio/catalogue/dataset.json')).text()) });
    if (a === 'leads') return r.fulfill({ json: { store: 'database', leads: [lead], deleted: [], restoreDays: 30 } });
    if (a === 'client-history') return r.fulfill({ json: { rooms: [], designs: [design] } });
    if (a === 'kits') return r.fulfill({ json: { kits: [{ id: 'abcdefghijklmnopqrstuvwx', clientId: lead.id, createdAt: '2026-12-07T10:06:00Z', pages: 7, rooms: 'Living room', size: 1200000, url: '/api/kit?id=abcdefghijklmnopqrstuvwx' }] } });
    return r.fulfill({ json: { calls: 0, cost: 0 } });
  });
  await ctx.route('**/api/kit?**', (r) => { kept.push(r.request().url()); return r.fulfill({ json: { ok: true, stored: true, id: 'bcdefghijklmnopqrstuvwxy', url: '/api/kit?id=bcdefghijklmnopqrstuvwxy' } }); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`admin: ${e.message}`));
  await p.goto(BASE + '/admin?view=canvas');
  await p.click('[data-testid=tab-leads]');
  await p.click('[data-testid=lead-row]');
  await p.waitForSelector('[data-testid=client-kits] [data-testid=kit-open]');
  check((await p.getAttribute('[data-testid=kit-open]', 'href')) === '/api/kit?id=abcdefghijklmnopqrstuvwx', 'admin: the kept kit has no link');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('[data-testid=kit-admin-make]')]);
  const buf = readFileSync(await dl.path());
  await p.waitForSelector('[data-testid=kit-admin-msg]');
  const doc = await getDocument({ data: new Uint8Array(buf), isEvalSupported: false, standardFontDataUrl: new URL('../web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
  check(text.includes(NAME) && text.includes('LR-FL') && text.includes(NOTE), 'admin: the kit made in the admin lacks the name, LR-FL or the note');
  check(kept.some((u) => u.includes(`leadId=${lead.id}`)), 'admin: the kit made in the admin was not kept with the lead');
  check((await p.textContent('[data-testid=kit-admin-msg]')).includes('kept with the client'), 'admin: no message that the kit was kept');
  notes.push(`admin: kept kit link, made a ${doc.numPages}-page kit from the synced design`);
  await ctx.close();
}
// DISABLED: Interior Design Style — the Royal look block below needs the theme picker (switched off); set THEMES_ON=1 to run it.
// Royal look: the kit's colours follow it (the cover panel is emerald), and the Royal picture registered as the AI
// picture of exactly those choices is the render with no note.
if (process.env.THEMES_ON !== "1") console.log("SKIP design-kit royal look: DISABLED: Interior Design Style");
else
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await stubLeads(ctx); await withArchived(ctx, BASE); // saved designs use archived catalogue items
  await ctx.route('**/api/kit?**', (r) => r.fulfill({ json: { ok: true, stored: false } }));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`royal: ${e.message}`));
  await p.goto(BASE + '/');
  await details(p, { name: 'Riya Shah' });
  await p.click('[data-testid=how-demo]');
  await p.click('[data-testid=welcome-room-living-01]');
  await p.click('[data-testid=theme-royal]');
  await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]');
  await p.waitForTimeout(600);
  await p.evaluate(() => {
    const st = window.__agneya.store, id = 'living-01', v1 = st.getState().versions[id][0];
    const gen = { id: 'g1', roomId: 'r1', version: 1, status: 'done', provider: 'demo', providerUsed: 'demo', fellBack: false, resultUrl: `/studio/rooms/${id}/looks/royal.webp`, pastedBack: null, error: null };
    st.setState((x) => ({ ai: { ...x.ai, [id]: [gen] }, versions: { ...x.versions, [id]: [{ ...v1, ai: 'ai1', id: 'v1' }] } }));
  });
  await p.click('[data-testid=top-share]');
  await p.click('[data-testid=kit-make]');
  await p.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=kit-download]')]);
  const buf = readFileSync(await dl.path());
  copyFileSync(await dl.path(), `${OUT}design-kit-royal.pdf`);
  const doc = await getDocument({ data: new Uint8Array(buf), isEvalSupported: false, standardFontDataUrl: new URL('../web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  check(/royal look/i.test(text) && !text.includes(MISMATCH) && !text.includes('Studio preview of your choices'), 'royal: look not named, or a note although the render matches');
  // the cover is the first JPEG in the file: sample the left panel
  const s = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff])), e = buf.indexOf(Buffer.from('endstream'), s);
  const rgb = await p.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), im = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0);
    return [...g.getImageData(Math.round(im.width * 0.03), Math.round(im.height * 0.6), 1, 1).data.slice(0, 3)];
  }, buf.subarray(s, e).toString('base64'));
  check(rgb[1] > rgb[0] + 20 && rgb[1] > rgb[2] && rgb[1] < 120, `royal: cover panel is not emerald (rgb ${rgb})`);
  notes.push(`royal: ${doc.numPages} pages, cover panel rgb(${rgb})`);
  await ctx.close();
}
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of problems) console.log('✗', m); process.exitCode = 1; } else console.log('\ndesign-kit: all passed');
