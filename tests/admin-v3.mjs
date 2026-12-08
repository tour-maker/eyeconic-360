// Admin v3 at 1440 px: titles, Material & colour box, Edit icon, option groups, custom fields, prompt inheritance, leads + CSV.
// Writes data: run it in a copy of the project (see README). Needs the dev server.
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname, OUT = ROOT + 'test-output/';
const PW = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [], notes = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const p = await ctx.newPage(); const s = (ms = 500) => p.waitForTimeout(ms);
p.on('pageerror', (e) => problems.push(e.message)); p.on('dialog', (d) => d.accept());
const click = (sel) => p.$eval(sel, (e) => e.click());
const data = () => JSON.parse(readFileSync(ROOT + 'studio/catalogue/dataset.json', 'utf8'));
const T = (d, id) => d.categories.flatMap((c) => c.types).find((t) => t.id === id);
const save = async () => { await p.click('[data-testid=save-dataset]'); await p.waitForFunction(() => /Saved/.test(document.querySelector('.admin-toast.ok')?.textContent ?? '')); await s(300); };
// leads are private: no login, no list
check((await (await fetch(BASE + '/api/admin/leads')).json()).error === 'Please log in.', 'leads readable without login');
const post = (o, h = {}) => fetch(BASE + '/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(o) });
const good = { id: 's_20261203_test1', name: '=HYPERLINK("x")', phone: '9876543210', email: 'a@b.co', consent: true, createdAt: '2026-12-03T10:00:00Z', updatedAt: '2026-12-03T10:00:00Z', room: 'Living room', choices: ['Sofa: Velvet'] };
for (const [k, v] of [['phone', '1234567890'], ['email', 'nope'], ['consent', false], ['name', ''], ['id', '../x']]) check((await post({ ...good, [k]: v })).status === 400, `API accepted bad ${k}`);
check((await post(good, { Origin: 'https://evil.example' })).status === 403, 'API accepted another site');
const r1 = await (await post(good)).json(); check(r1.stored === true && Object.keys(r1).length === 2, `lead reply ${JSON.stringify(r1)}`);
await post({ ...good, updatedAt: '2026-12-03T10:05:00Z', choices: ['Sofa: Velvet · Navy velvet'] }); // same visitor: updated, not doubled
await post({ ...good, updatedAt: '2026-12-03T10:01:00Z', choices: ['old'] }); // late, older copy: ignored
await post({ ...good, id: 's_20261203_test2', name: 'Second', phone: '9123456780' });
check((await fetch(BASE + '/api/lead')).status >= 400, 'GET /api/lead should not work');

await p.goto(BASE + '/admin?open=all'); await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PW); await p.click('[data-testid=login]'); await p.waitForSelector('[data-testid=node-variant]'); await s(1200);
const d0 = data();
const titles = await p.$$eval('[data-testid=node-variant] .node-title', (e) => e.map((x) => x.textContent));
check(titles.includes('Marble · Italian') && titles.includes('Sofa · 3 seater'), 'variant titles miss the type');
check(await p.locator('.node button:text-is("Generate preview"), .node button:text-is("Upload")').count() === 0, 'old buttons on boxes');
const variants = d0.categories.flatMap((c) => c.types).flatMap((t) => t.variants);
check(await p.locator('.node-edit').count() === variants.length + d0.categories.flatMap((c) => c.types).length, 'one Edit icon per image');
const box = (k) => p.textContent(`[data-testid=node-colours][data-key="${k}"] [data-testid=colours-count]`);
check(await box('marble/italian') === 'Colours · 3', `marble box ${await box('marble/italian')}`);
check(/^Colours · 3 · \d+ hidden$/.test(await box('sofa/3-seater')), `sofa box ${await box('sofa/3-seater')}`);
check(/^Colours · 2( · \d+ hidden)?$/.test(await box('indoor-plant/floor-plant')), `plant box ${await box('indoor-plant/floor-plant')}`);
await p.screenshot({ path: OUT + 'admin-30-boxes.png' });
// Material & colour: two sections; add, reorder, remove an option
await click('[data-testid=node-colours][data-key="sofa/3-seater"]'); await s();
check(await p.locator('[data-testid=options-section]').count() === 1 && await p.locator('[data-testid=colours-section]').count() === 1, 'two sections');
const optNames = () => p.$$eval('[data-testid=option-item] input[aria-label="Option name"]', (e) => e.map((x) => x.value));
check((await optNames()).join() === 'Linen,Velvet,Boucle,Leather', `fabrics ${await optNames()}`);
await p.locator('[data-testid=option-item]').first().locator('button[aria-label$=" down"]').click(); check((await optNames())[1] === 'Linen', 'option reorder');
await p.click('[data-testid=add-option]'); check((await optNames()).length === 5, 'option add');
await p.locator('[data-testid=option-item]').last().locator('input[aria-label="Option name"]').fill('Chenille');
await p.locator('[data-testid=remove-option]').nth(3).click(); check((await optNames()).join() === 'Velvet,Linen,Boucle,Chenille', `options ${await optNames()}`);
await p.screenshot({ path: OUT + 'admin-31-material-panel.png' });
// hide and restore a colour; no empty boxes
const cols = () => p.locator('[data-testid=colour-item]').count();
const n0 = await cols(); await p.locator('[data-testid=hide-colour]').first().click(); await s(200); check(await cols() === n0 - 1, 'hide colour');
await p.locator('[data-testid=hidden-colours] summary').click(); await p.locator('[data-testid=restore-colour]').last().click(); await s(200); check(await cols() === n0, 'restore colour');
await click('[data-testid="edit-paint/emulsion"]'); await s();
check(await cols() === 0 && (await p.textContent('[data-testid=hidden-colours] summary')) === 'Hidden · 20', 'emulsion: 20 hidden');
await p.locator('[data-testid=hidden-colours] summary').click(); await p.locator('[data-testid=restore-colour]').first().click(); await s(300);
check(await cols() === 1 && await p.locator('[data-testid=colour-item] .flat').evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && e.offsetWidth > 30), 'a colour without an image needs a clean swatch');
await p.locator('[data-testid=colours-section]').scrollIntoViewIfNeeded(); await p.screenshot({ path: OUT + 'admin-37-hidden-colours.png' });
// Edit icon -> panel with everything
await click('[data-testid="edit-marble/italian"]'); await s();
check((await p.textContent('[data-testid=drawer] h2')) === 'Marble · Italian', 'Edit icon panel');
for (const id of ['drawer-upload', 'prompt-variant', 'field-values', 'options-section', 'colours-section']) check(await p.locator(`[data-testid=${id}]`).count() >= 1, `Edit panel misses ${id}`);
check((await p.textContent('[data-testid=drawer-upload]')) === 'Replace image', 'Replace image button');
// field values
await p.fill('[data-testid=value-size-L]', '1200'); await p.fill('[data-testid=value-size-W]', '600'); await p.fill('[data-testid=value-thickness]', '18'); await p.fill('[data-testid=value-brand]', 'Test brand'); await p.fill('[data-testid=value-price]', '450');
await p.screenshot({ path: OUT + 'admin-32-edit-fields.png' });
// variant-only field
await p.fill('[data-testid=new-field]', 'Origin'); await p.click('[data-testid=add-field]'); await p.fill('[data-testid=value-origin]', 'Carrara');
// prompts: studio -> type -> variant -> colour
const src = () => p.textContent('[data-testid=prompt-variant] [data-testid=prompt-source]');
check(await src() === 'Inherited from Studio default', `variant prompt source ${await src()}`);
const res = await p.textContent('[data-testid=prompt-variant] [data-testid=prompt-result]');
check(res.includes('Marble') && res.includes('Italian') && res.includes('Polished') && !/[{}]/.test(res), `prompt result ${res}`);
await click('[data-testid="edit-marble"]'); await s();
await p.fill('[data-testid=prompt-type] [data-testid=prompt-text]', 'TYPE {type} / {variant} / {finish} / {colour}');
// type template field, each kind
await p.fill('[data-testid=new-field]', 'Slip rating'); await p.click('[data-testid=add-field]');
for (const k of ['number', 'dimensions', 'yesno', 'price', 'text', 'select']) await p.selectOption('[data-testid=fielddef-slip-rating] select[aria-label="Field kind"]', k);
await p.fill('[data-testid=fielddef-slip-rating] input[aria-label=Options]', 'R9, R10, R11'); await p.locator('[data-testid=fielddef-slip-rating] input[aria-label=Options]').blur();
await p.check('[data-testid=show-slip-rating]');
await p.screenshot({ path: OUT + 'admin-33-type-prompt-fields.png' });
for (const v of ['italian', 'indian']) {
  await click(`[data-testid="edit-marble/${v}"]`); await s(300);
  check(await src() === 'Inherited from Type', `${v} should inherit the type prompt: ${await src()}`);
  check(await p.locator('[data-testid=value-slip-rating]').count() === 1, `${v} should inherit the new field`);
  check(await p.locator('[data-testid=value-origin]').count() === (v === 'italian' ? 1 : 0), `${v}: variant-only field`);
}
await p.selectOption('[data-testid=value-slip-rating]', 'R10');
await p.fill('[data-testid=prompt-variant] [data-testid=prompt-text]', 'VARIANT {variant} {colour}');
await p.locator('[data-testid=colour-prompt]').first().click(); await s(200);
const csrc = p.locator('[data-testid=prompt-colour]').first();
check((await csrc.locator('[data-testid=prompt-source]').textContent()) === 'Inherited from Variant', 'colour should inherit the variant prompt');
check((await csrc.locator('[data-testid=prompt-result]').textContent()) === 'VARIANT Indian Makrana white #EDE9E1', `colour result ${await csrc.locator('[data-testid=prompt-result]').textContent()}`);
await csrc.locator('[data-testid=prompt-text]').fill('COLOUR {colour}');
check((await csrc.locator('[data-testid=prompt-source]').textContent()) === 'Own prompt (overrides Variant)', 'colour override');
await p.screenshot({ path: OUT + 'admin-34-prompt-inheritance.png' });
await p.locator('[data-testid=prompt-variant] [data-testid=prompt-inherit]').click(); check(await src() === 'Inherited from Type', 'Use inherited');
// option group switch keeps the list
await click('[data-testid="edit-wardrobe"]'); await s(300);
const fin = (k) => p.$eval(`[data-testid=node-finish][data-key="${k}"]`, (e) => e.textContent);
await p.selectOption('[data-testid=option-group]', 'material'); await s(500); check(/MATERIALNone yet/.test(await fin('wardrobe/hinged')), await fin('wardrobe/hinged'));
await p.selectOption('[data-testid=option-group]', 'none'); await s(500); check(await p.locator('[data-testid=node-finish][data-key^="wardrobe/"]').count() === 0, 'no group: no box');
await p.selectOption('[data-testid=option-group]', 'finish'); await s(500); check(/FINISHMattSatinGloss/.test(await fin('wardrobe/hinged')), await fin('wardrobe/hinged'));
await save();
const d = data(); const it = T(d, 'marble').variants.find((v) => v.id === 'italian');
check(it.fields.size.L === 1200 && it.fields.size.W === 600 && it.fields.thickness === 18 && it.fields.brand === 'Test brand' && it.fields.origin === 'Carrara' && it.extraFields[0].id === 'origin', `saved fields ${JSON.stringify(it.fields)}`);
check(T(d, 'marble').prompt.startsWith('TYPE') && T(d, 'marble').variants[1].prompt === undefined && T(d, 'marble').variants[1].palette[0].prompt === 'COLOUR {colour}' && T(d, 'marble').variants[1].palette[0].id === 'makrana_white', 'saved prompts');
check(T(d, 'marble').fields.find((f) => f.id === 'slip-rating').options.join() === 'R9,R10,R11' && T(d, 'marble').variants[1].fields['slip-rating'] === 'R10', 'saved template field');
check(d.categories.flatMap((c) => c.types).length === d0.categories.flatMap((c) => c.types).length && JSON.stringify(d.objectMap) === JSON.stringify(d0.objectMap), 'data lost on save');
// visitor sees fields marked "show to visitors" only
const v = await ctx.newPage(); await v.goto(BASE + '/living'); await v.waitForSelector('[data-testid=composite]'); await v.waitForTimeout(900);
await v.evaluate(() => window.__agneya.store.getState().select('floor-1')); await v.waitForTimeout(600); await v.$eval('[data-testid=type-marble]', (e) => e.click()); await v.waitForTimeout(500);
const spec = await v.textContent('[data-testid=variant-italian] [data-testid=specs]');
check(/1200 × 600 mm/.test(spec) && /18 mm/.test(spec) && !/Test brand|450|Carrara/.test(spec), `visitor card ${spec}`);
notes.push(`visitor card: ${spec}`);
await v.$eval('[data-testid=variant-italian]', (e) => e.scrollIntoView({ block: 'center' })); await v.screenshot({ path: OUT + 'admin-35-visitor-fields.png' }); await v.close();
// leads tab + CSV
await p.click('[data-testid=tab-leads]'); await p.waitForFunction(() => document.querySelectorAll('[data-testid=lead-row]').length === 2);
const rows = await p.$$eval('[data-testid=lead-row]', (e) => e.map((x) => x.textContent));
check(rows.some((r) => r.includes('Navy velvet')) && !rows.some((r) => r.includes('old')), `lead rows ${rows}`);
await p.screenshot({ path: OUT + 'admin-36-leads.png' });
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=leads-csv]')]);
const csv = readFileSync(await dl.path(), 'utf8');
check(csv.split('\r\n').length === 4 && csv.includes('"9876543210"') && csv.includes('"\'=HYPERLINK(""x"")"'), `csv ${csv}`);
notes.push(`CSV: ${dl.suggestedFilename()}, ${csv.split('\r\n').length - 2} leads, formula made safe`);
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll v3 admin checks passed');
