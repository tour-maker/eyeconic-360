// Design kit accuracy: every product line of the PDF against the catalogue (dataset.json, by id) and against the saved AI
// request (the generation's selections, i.e. what was sent with that picture). A saved session (lead, designs.data,
// generations) is loaded into the studio (leads and AI stubbed: no AI call), Finish -> Design kit is made, and each line
// is checked: name, type > variant > finish > colour, hex, item code, picture (the chosen variant in the chosen colour;
// else the variant's photo + colour chip + "photo shows a similar colour"; never another variant's picture), and the
// cover rows (room, size, budget, date: never "—"). Version pages: a theme version lists exactly the products sent.
//   node tests/kit-accuracy.mjs [baseUrl] [--session file.json] [--images dir] [--out file.pdf] [--audit file.md] [--title "…"]
// Default session: tests/kit-fixtures/session-anon.json (a real session, name/phone/email replaced by fake values).
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { getDocument } from '../web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stubLeads, details, openRoom, openSavedRoom, withArchived, designStyleDisabled } from './flow-util.mjs';

const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const BASE = args[0] && !args[0].startsWith('--') ? args[0] : 'http://localhost:4173';
const SESSION = opt('--session') ?? new URL('./kit-fixtures/session-anon.json', import.meta.url).pathname;
const IMAGES = opt('--images');            // a folder of the session's pictures (storage keys with / -> _); else a demo look picture
const OUTPDF = opt('--out'), AUDIT = opt('--audit'), TITLE = opt('--title') ?? 'Audit';
const OUT = new URL('../test-output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const S = JSON.parse(readFileSync(SESSION, 'utf8'));
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

// ---------- the catalogue, straight from dataset.json ----------
const dataset = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const types = new Map(), libColours = new Map();
for (const c of dataset.categories) for (const t of [...c.types, ...(c.archived ?? [])]) if (!types.has(t.id)) types.set(t.id, { ...t, cat: c.id });
for (const p of dataset.palettes ?? []) for (const k of p.colours ?? []) if (!libColours.has(k.id)) libColours.set(k.id, k);
const src = (p) => (!p ? null : /^(https?:|data:|blob:|\/)/.test(p) ? p : `/studio/catalogue/${p}`);
const goodPic = (k) => !!k?.preview && !k.previewPlaceholder && !k.previewBad;
const roomKey = S.design.roomKey;
const ownType = (oid) => dataset.objectMap?.[roomKey]?.[oid];
/** What the catalogue says a choice is. */
function fromCatalogue(oid, c) {
  const t = types.get(c.type ?? ownType(oid)), v = t?.variants.find((x) => x.id === c.variant);
  if (!t || !v) return { missing: `${c.type ?? ownType(oid)}/${c.variant} not in the catalogue` };
  const own = v.palette.find((k) => k.id === c.colour);
  const other = t.variants.flatMap((x) => x.palette).find((k) => k.id === c.colour)
    ?? [...(v.archivedColours ?? []), ...t.variants.flatMap((x) => x.archivedColours ?? [])].find((k) => k.id === c.colour) ?? libColours.get(c.colour);
  const col = own ? { ...libColours.get(c.colour), ...own, hex: own.hex || libColours.get(c.colour)?.hex } : other;
  const fin = c.surface ? Object.values(v.options ?? {}).flat().find((o) => o.id === c.surface)?.name ?? dataset.finishes.find((f) => f.id === c.surface)?.name
    ?? dataset.optionGroups.flatMap((g) => g.options).find((o) => o.id === c.surface)?.name ?? c.surface : null;
  const exact = goodPic(own);
  const varPic = src(v.preview) ?? src(v.palette.find(goodPic)?.preview);
  return { type: t.name, typeId: t.id, variant: v.name, variantId: v.id, finish: fin, colour: col?.name ?? null, colourId: c.colour ?? null, hex: col?.hex?.toUpperCase() ?? null,
    pic: exact ? src(own.preview) : varPic, chip: !exact && !!c.colour, chain: [t.name, v.name, fin, col?.name].filter(Boolean).join(' › ') };
}
/** What the AI request said about a product (a saved selection: label, line, hex, variantId, colourId). */
function fromRequest(sel) {
  const ids = S.catalogueIds ?? { variants: {}, colours: {} };
  const v = ids.variants[sel.variantId], k = sel.colourId ? ids.colours[sel.colourId] : null;
  return { line: sel.line, hex: sel.hex?.toUpperCase() ?? null, typeId: v?.type, variantId: v?.variant, colourId: k?.colour ?? null, colourOfVariant: k?.variant ?? null };
}

// ---------- the session into the studio ----------
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await stubLeads(ctx); const appDataset = await withArchived(ctx, BASE); // saved designs use archived catalogue items
await ctx.route('**/api/generate**', (r) => r.fulfill({ status: 200, json: { providers: [], ready: false, on: false, generations: [], pictures: {} } }));   // no AI call, ever
await ctx.route('**/api/kit?**', (r) => r.fulfill({ status: 200, json: { ok: true, stored: false } }));
const lookFile = new URL('../web/public/studio/rooms/living-01/looks/royal.webp', import.meta.url).pathname;
const imageRoute = (r) => {
  const key = decodeURIComponent(new URL(r.request().url()).pathname.slice(1)).replace(/\//g, '_');
  const f = IMAGES && existsSync(`${IMAGES}/${key}`) ? `${IMAGES}/${key}` : lookFile;
  return r.fulfill({ status: 200, contentType: /\.png$/.test(f) ? 'image/png' : /\.webp$/.test(f) ? 'image/webp' : 'image/jpeg', body: readFileSync(f) });
};
await ctx.route('https://img.360eye.tech/**', imageRoute);
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(`page: ${e.message}`));
await p.goto(BASE + '/');
await details(p, { name: S.lead.name, phone: String(S.lead.phone).replace(/\D/g, '').slice(-10), email: S.lead.email });
// DISABLED: Demo Room — the saved design is opened straight (no demo room list)
await openSavedRoom(p, roomKey);
await p.waitForTimeout(800);
const D = S.design.data;
const gens = S.generations.filter((g) => g.status === 'done' && g.resultKey).map((g) => ({
  id: `g${g.version}`, roomId: 'srv', version: g.version, status: 'done', provider: g.provider, providerUsed: g.provider, fellBack: false, pastedBack: null, error: null,
  resultUrl: `https://img.360eye.tech/${g.resultKey === 'look' ? `themes/${roomKey}/look.jpg` : g.resultKey}`,
  // as the server gives it (db/generate.mjs): the saved selections as label / line / hex
  changes: (g.selections ?? []).filter((x) => x?.label || x?.line).map((x) => ({ label: x.label ?? '', line: x.line ?? '', hex: x.hex ?? null })),
}));
const sizeOf = (s) => (/small/i.test(s) ? 'Small' : /large/i.test(s) ? 'Large' : 'Medium');
await p.evaluate(({ roomKey, D, gens, budget, size, look }) => {
  const st = window.__agneya.store;
  st.setState((x) => ({
    budget: ['value', 'premium', 'luxury'].includes(budget) ? budget : x.budget,
    roomSizes: { ...x.roomSizes, [roomKey]: size },
    choices: { ...x.choices, [roomKey]: D.choices ?? {} }, drawn: { ...x.drawn, [roomKey]: D.drawn ?? [] },
    versions: { ...x.versions, [roomKey]: D.versions ?? [] }, verCur: { ...x.verCur, [roomKey]: D.current ?? 0 },
    requests: { ...x.requests, [roomKey]: D.requests ?? [] }, ai: { ...x.ai, [roomKey]: gens },
    ...(look ? { look } : {}),   // the theme the visitor picked (the whole-room line of the AI request)
  }));
}, { roomKey, D, gens, budget: S.lead.budget, size: sizeOf(D.size ?? (S.lead.room_sizes ?? [])[0] ?? ''),
  look: (S.generations.flatMap((g) => g.selections ?? []).find((x) => x.label === 'Whole room')?.line ?? '').split(' · ')[0].toLowerCase() || null });
await p.waitForTimeout(400);
await p.click('[data-testid=top-share]');
await p.waitForSelector('[data-testid=takehome]');
if (!(await p.locator('[data-testid=kit-make]').count())) { console.log('SKIP kit-accuracy: DISABLED: Design kit PDF (switched off on the Finish sheet; see DISABLED_FEATURES.md)'); await b.close(); process.exit(0); }
await p.click('[data-testid=kit-make]');
await p.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
const readKit = (pg) => pg.evaluate(() => { const k = window.__agneya.kit; return { pages: k.pages, rooms: k.rooms.map((r) => ({ name: r.name, size: r.size, items: r.items, versions: r.versions.map((v) => ({ n: v.n, label: v.label, theme: v.theme, source: v.source, items: v.items })) })) }; });
const readPdf = async (file) => {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, standardFontDataUrl: new URL('../web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  const pageText = [];
  for (let i = 1; i <= doc.numPages; i++) pageText.push((await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' '));
  return { numPages: doc.numPages, pageText };
};
const reports = [];
// 1. the visitor's Finish sheet
{
  const kit = await readKit(p);
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=kit-download]')]);
  copyFileSync(await dl.path(), OUTPDF ?? `${OUT}kit-accuracy.pdf`);
  reports.push(compareKit('Visitor kit (Finish sheet)', kit, await readPdf(await dl.path())));
}
await ctx.close();
// 2. the admin's client panel: "Make design kit" from the synced design and the AI timeline (admin API stubbed)
{
  const actx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const L = S.lead, visit = { id: L.id, name: L.name, phone: String(L.phone), email: L.email, consent: true, createdAt: L.created_at ?? '2026-12-07T10:00:00Z', updatedAt: L.created_at ?? '2026-12-07T10:00:00Z',
    room: L.room ?? 'Living room', choices: [], budget: L.budget, sizes: L.room_sizes ?? [] };
  const aiVersions = gens.map((g) => ({ kind: 'ai', id: g.id, label: `V${g.version}`, aiVersion: g.version, status: 'done', createdAt: null, imageUrl: g.resultUrl, changes: g.changes,
    customText: null, prompt: null, model: null, provider: g.provider, providerUsed: g.provider, secs: null, cost: null, notes: [], error: null }));
  const room = { id: 'srv', source: 'demo', demoRoom: roomKey, roomType: null, name: S.design.roomName, createdAt: null, workUrl: null, originalUrl: null, roomKey, versions: aiVersions };
  const design = { clientId: L.id, roomKey, roomName: S.design.roomName, updatedAt: '2026-12-07T17:27:30Z', data: D };
  await actx.route('**/api/admin/**', async (r) => {
    const a = new URL(r.request().url()).pathname.split('/').pop();
    if (a === 'session') return r.fulfill({ json: { ok: true, storage: 'local' } });
    if (a === 'dataset') return r.fulfill({ json: appDataset }); // archived types active (saved designs use them)
    if (a === 'leads') return r.fulfill({ json: { store: 'database', leads: [visit], deleted: [], restoreDays: 30 } });
    if (a === 'client-history') return r.fulfill({ json: { rooms: [room], designs: [design] } });
    if (a === 'kits') return r.fulfill({ json: { kits: [] } });
    return r.fulfill({ json: { calls: 0, cost: 0 } });
  });
  await actx.route('**/api/kit?**', (r) => r.fulfill({ json: { ok: true, stored: false } }));
  await withArchived(actx, BASE); // saved designs use archived catalogue items
  await actx.route('**/api/generate**', (r) => r.fulfill({ status: 200, json: { providers: [], ready: false, on: false } }));
  await actx.route('https://img.360eye.tech/**', imageRoute);
  const ap = await actx.newPage();
  ap.on('pageerror', (e) => problems.push(`admin page: ${e.message}`));
  await ap.goto(BASE + '/admin?view=canvas');
  await ap.click('[data-testid=tab-leads]');
  await ap.click('[data-testid=lead-row]');
  await ap.waitForSelector('[data-testid=kit-admin-make]:not([disabled])', { timeout: 20000 });
  const [dl] = await Promise.all([ap.waitForEvent('download', { timeout: 90000 }), ap.click('[data-testid=kit-admin-make]')]);
  const file = await dl.path();
  copyFileSync(file, `${OUT}kit-accuracy-admin.pdf`);
  reports.push(compareKit('Admin kit (client panel)', await readKit(ap), await readPdf(file)));
  await actx.close();
}

// 3. new saves: a version keeps what it changed when it is made (Version.changed) and the products sent with its AI
// picture (Version.sent, via noteSent); the kit's version page lists exactly those, whatever happens to the versions later.
{
  const nctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await stubLeads(nctx); await withArchived(nctx, BASE); // saved designs use archived catalogue items
  await nctx.route('**/api/generate**', (r) => r.fulfill({ status: 200, json: { providers: [], ready: false, on: false, generations: [], pictures: {} } }));
  await nctx.route('**/api/kit?**', (r) => r.fulfill({ status: 200, json: { ok: true, stored: false } }));
  const np = await nctx.newPage();
  np.on('pageerror', (e) => problems.push(`new-save page: ${e.message}`));
  await np.goto(BASE + '/');
  await details(np, { name: 'Test Visitor' });
  // DISABLED: Demo Room — the saved design is opened straight (no demo room list)
  await openSavedRoom(np, 'living-01');
  await np.waitForTimeout(600);
  const r = await np.evaluate(() => {
    const st = window.__agneya.store, id = 'living-01';
    st.setState((x) => ({ choices: { ...x.choices, [id]: {} }, versions: { ...x.versions, [id]: [{ label: 'Original', choices: {} }] }, verCur: { ...x.verCur, [id]: 0 }, ai: { ...x.ai, [id]: [] } }));
    st.getState().setChoice('sofa-1', { variant: 'l-shape', surface: 'linen', colour: 'beige_linen' }, 'Sofa');
    st.getState().saveVersion('Sofa');
    const v2 = st.getState().versions[id][1];
    st.getState().setChoice('floor-1', { type: 'wooden-flooring', variant: 'engineered', surface: 'natural', colour: 'teak' }, 'Floor');
    st.getState().saveVersion('Floor');
    const v3 = st.getState().versions[id][2];
    // the AI request of V3 (as aiClient.startAi notes it): the floor only
    st.getState().noteSent(id, v3.id, [{ objectKey: 'floor-1', type: 'wooden-flooring', variant: 'engineered', colour: 'teak', colourName: 'Teak', hex: '#8B5B34', surfaceName: 'Natural' }]);
    // later, V2's choices are edited in place (an older bug path): its saved "changed" must still win
    st.setState((x) => { const l = [...x.versions[id]]; l[1] = { ...l[1], choices: { ...l[1].choices, 'chair-1': { variant: 'cane', colour: 'rust_velvet' } } }; return { versions: { ...x.versions, [id]: l } }; });
    return { v2changed: Object.keys(v2.changed ?? {}), v3changed: Object.keys(v3.changed ?? {}), v3sent: (st.getState().versions[id][2].sent ?? []).length };
  });
  check(r.v2changed.join() === 'sofa-1', `new save: V2 changed ${JSON.stringify(r.v2changed)}, expected sofa-1`);
  check(r.v3changed.join() === 'floor-1', `new save: V3 changed ${JSON.stringify(r.v3changed)}, expected floor-1`);
  check(r.v3sent === 1, 'new save: the products sent were not kept on V3');
  await np.click('[data-testid=top-share]');
  await np.waitForSelector('[data-testid=takehome]');
  await np.click('[data-testid=kit-make]');
  await np.waitForSelector('[data-testid=kit-ready]', { timeout: 90000 });
  const k = await readKit(np);
  const vv = Object.fromEntries(k.rooms[0].versions.map((v) => [v.n, v]));
  check(vv[2]?.source === 'changed' && vv[2].items.map((x) => x.oid).join() === 'sofa-1', `new save: V2 page lists ${JSON.stringify(vv[2]?.items.map((x) => x.oid))} (${vv[2]?.source}), expected its saved change sofa-1`);
  check(vv[3]?.source === 'sent' && vv[3].items.length === 1 && vv[3].items[0].oid === 'floor-1' && vv[3].items[0].hex?.toUpperCase() === '#8B5B34', `new save: V3 page lists ${JSON.stringify(vv[3]?.items.map((x) => x.oid))} (${vv[3]?.source}), expected the sent floor`);
  notes.push(`new saves: V2 lists its saved change (${vv[2]?.items.length}), V3 the products sent (${vv[3]?.items.length})`);
  await nctx.close();
}

function compareKit(where0, kit, { numPages, pageText }) {
const text = pageText.join('\n');
const doc = { numPages };
const local = [];
const rows = [];
const room = kit.rooms[0];
// the AI picture of the saved version on show, and what was sent with it
const shownVer = (D.versions ?? [])[D.current ?? 0];
const aiN = Number(String(shownVer?.ai ?? shownVer?.from ?? '').replace(/^ai/, '')) || null;
const sent = S.generations.find((g) => g.version === aiN)?.selections ?? [];
const sentProducts = sent.filter((x) => x.variantId);
const row = (where, it, exp, req) => {
  const bad = [];
  if (exp.missing) bad.push(exp.missing);
  else {
    if (it.part === '—' || !it.part) bad.push('no name');
    const pdfChain = [it.type, it.variant, it.finish, it.colour].filter((x) => x && x !== '—').join(' › ');
    if (pdfChain !== exp.chain) bad.push(`chain "${pdfChain}" ≠ catalogue "${exp.chain}"`);
    if ((it.hex ?? '').toUpperCase() !== (exp.hex ?? '')) bad.push(`hex ${it.hex ?? '—'} ≠ ${exp.hex ?? '—'}`);
    const pic = (it.pic ?? '').replace(/^https?:\/\/[^/]+/, '');
    if (pic !== (exp.pic ?? '')) bad.push(`picture ${pic.split('/catalogue/').pop() || '—'} ≠ ${String(exp.pic ?? '—').split('/catalogue/').pop()}`);
    if (!!it.chip !== exp.chip) bad.push(exp.chip ? 'no colour chip / similar-colour note (no exact photo)' : 'shown as chip though an exact photo exists');
    if (!/^[A-Z]{2}\d?-[A-Z]{2}\d*$/.test(it.code ?? '')) bad.push(`item code "${it.code}"`);
    if (!text.includes(it.code)) bad.push(`code ${it.code} not in the PDF text`);
    if (exp.colour && !text.includes(exp.colour)) bad.push(`colour "${exp.colour}" not in the PDF text`);
    if (exp.hex && !text.includes(exp.hex)) bad.push(`hex ${exp.hex} not in the PDF text`);
    if (exp.chip && !/photo shows a similar colour/i.test(text)) bad.push('no "photo shows a similar colour" note in the PDF');
    if (req) {
      const want = [exp.type, exp.variant, exp.finish, exp.colour].filter(Boolean).join(' · ');
      if (req.line.replace(/^Whole room · /, '') !== want) bad.push(`AI line "${req.line}" ≠ "${want}"`);
      if (req.hex !== exp.hex) bad.push(`AI hex ${req.hex} ≠ ${exp.hex}`);
      if (req.typeId !== exp.typeId || req.variantId !== exp.variantId) bad.push(`AI variant ${req.typeId}/${req.variantId} ≠ ${exp.typeId}/${exp.variantId}`);
      if (req.colourId && req.colourId !== exp.colourId) bad.push(`AI colour ${req.colourId} ≠ ${exp.colourId}`);
      if (!req.colourId && exp.colourId) notes.push(`${it.code}: the AI request has no colour id (sent by name/hex only: ${req.hex})`);
    } else if (sentProducts.length && where === 'final') bad.push('not in the AI request of the picture on show');
  }
  rows.push({ where: `${where0.split(' ')[0]} ${where}`, code: it.code, part: it.part, pdf: `${[it.type, it.variant, it.finish, it.colour].filter((x) => x && x !== '—').join(' › ')} · ${it.hex ?? '—'} · ${(it.pic ?? '—').split('/').slice(-2).join('/').replace(/\?.*/, '')}${it.chip ? ' +chip' : ''}`,
    cat: exp.missing ?? `${exp.chain} · ${exp.hex ?? '—'} · ${(exp.pic ?? '—').split('/').slice(-2).join('/').replace(/\?.*/, '')}${exp.chip ? ' +chip' : ''}`,
    ai: req ? `${req.line} · ${req.hex ?? '—'}${req.colourId ? '' : ' (no colour id)'}` : '—', bad });
  for (const m of bad) problems.push(`${where0.split(' ')[0]} ${where} ${it.code} ${it.part}: ${m}`);
};
const reqFor = (exp) => { const s = sentProducts.map(fromRequest).find((r) => r.typeId === exp.typeId && r.variantId === exp.variantId); return s; };
for (const it of room.items) { const exp = fromCatalogue(it.oid, (D.choices ?? {})[it.oid] ?? {}); row('final', it, exp, reqFor(exp)); }
check2(room.items.length === Object.keys(D.choices ?? {}).length, `final list has ${room.items.length} lines, the design has ${Object.keys(D.choices ?? {}).length} choices`);
for (const r of sentProducts.map(fromRequest)) check2(room.items.some((it) => { const e = fromCatalogue(it.oid, D.choices[it.oid]); return e.typeId === r.typeId && e.variantId === r.variantId; }), `AI request product "${r.line}" is not in the PDF`);
// version pages: an AI version lists exactly the products sent with its picture
for (const [i, sv] of (D.versions ?? []).entries()) if (sv.ai && S.generations.some((g) => `ai${g.version}` === sv.ai && (g.selections ?? []).length))
  check2(room.versions.some((v) => v.n === i + 1), `no page for V${i + 1} (${sv.label}), the version with AI picture ${sv.ai}`);
for (const v of room.versions) {
  const sv = (D.versions ?? [])[v.n - 1];
  const g = S.generations.find((x) => `ai${x.version}` === (sv?.ai ?? sv?.from));
  const prods = (g?.selections ?? []).filter((x) => x.variantId).map(fromRequest);
  for (const it of v.items) {
    const c = sv?.choices?.[it.oid] ?? {};
    const exp = it.oid ? fromCatalogue(it.oid, c) : { missing: 'no part' };
    row(`V${v.n}`, it, exp, prods.find((r) => r.typeId === exp.typeId && r.variantId === exp.variantId));
  }
  if (g) {
    check2(v.items.length === prods.length, `V${v.n}: ${v.items.length} products listed, ${prods.length} sent with its AI picture`);
    const whole = (g.selections ?? []).find((x) => x.label === 'Whole room');
    if (whole) check2(text.includes(whole.line), `V${v.n}: the theme line "${whole.line}" is not in the PDF`);
  }
}
// cover: room, size, budget, date always filled
const cover = pageText[0];
for (const k of ['Room', 'Size', 'Budget', 'Date']) check2(new RegExp(`${k}\\s`, 'i').test(cover), `cover: no ${k} row`);
check2(!cover.includes('—'), `cover: a "—" on the cover: ${cover.slice(0, 300)}`);
check2(/Living room|Room/.test(cover) && /Medium|Small|Large/.test(cover) && /Luxury|Premium|Value|High|Mid|Low/i.test(cover), `cover: size/budget not filled: ${cover.replace(/\s+/g, ' ').slice(0, 400)}`);
check2(doc.numPages === kit.pages, `${doc.numPages} pages in the PDF, ${kit.pages} said`);

const cover2 = cover.replace(/\s+/g, ' ').replace(S.lead.name, '[name]').slice(0, 300);
return [`### ${where0}: ${doc.numPages} pages`, '',
  `AI picture on show: ${aiN ? `ai${aiN}` : 'none'}; products sent with it: ${sentProducts.length}${sent.find((x) => x.label === 'Whole room') ? ` + "${sent.find((x) => x.label === 'Whole room').line}"` : ''}`, '',
  '| Page | Code | Item | PDF (type › variant › finish › colour · hex · picture) | Catalogue by id | AI request | Result |', '|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.where} | ${r.code} | ${r.part} | ${r.pdf} | ${r.cat} | ${r.ai} | ${r.bad.length ? `MISMATCH: ${r.bad.join('; ')}` : 'OK'} |`),
  '', `Cover: ${cover2}`, '', ...local.map((m) => `- ${m}`), ''].join('\n');
function check2(ok, m) { if (!ok) { problems.push(`${where0.split(' ')[0]} ${m}`); local.push(m); } return ok; }
}

// ---------- report ----------
const table = [`## ${TITLE} (${new Date().toISOString().slice(0, 16)}Z)`, '', ...reports, notes.length ? [...new Set(notes)].map((m) => `- note: ${m}`).join('\n') : '', ''].join('\n');
if (AUDIT) appendFileSync(AUDIT, table + '\n');
await b.close();
console.log(table.split(S.lead.name).join('[name]'));
if (problems.length) { console.log(`\nFAIL kit-accuracy: ${problems.length} problem(s)`); for (const m of problems) console.log(`- ${m}`.split(S.lead.name).join('[name]')); process.exit(1); }
console.log('\nPASS kit-accuracy: every PDF line matches the catalogue and the saved AI request (visitor and admin kits)');
