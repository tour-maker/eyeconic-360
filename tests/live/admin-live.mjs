// Admin on a LIVE site: login, Dataset (every category column opens), Review mode toggles, Leads lists the E2E
// leads; then CLEANUP of the test leads only: Leads -> search -> tick -> Delete (confirm) -> Recently deleted -> tick ->
// Delete for good (confirm). Falls back to the admin API (leads-delete, leads-purge {ids}) with the same cookie.
// Only leads named "E2E TEST ..." (with a recorded id or the test phone/email) or "TEST server check" are touched.
//   node tests/live/admin-live.mjs <baseUrl>          (password: ADMIN_PASSWORD in web/.env, never printed)
import { readFileSync } from 'node:fs';
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { ROOT, host, readRecord, writeRecord, checker, watch, report } from './util.mjs';
const BASE = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.log('Usage: node tests/live/admin-live.mjs <baseUrl>'); process.exit(2); }
const PW = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))?.[1].trim().replace(/^["']|["']$/g, '');
if (!PW) { console.log('ADMIN_PASSWORD missing in web/.env'); process.exit(2); }
const H = host(BASE), problems = [], notes = [], ck = checker(problems, `${H}-admin`);
const rec = readRecord(BASE), ids = new Set(rec.leads.map((l) => l.id));
// a lead is ours only if its name says so AND (its id was recorded, or it carries the test phone/email); or it is the server check
const isTest = (l) => (/^E2E TEST /.test(l.name ?? '') && (ids.has(l.id) || /^9000000\d{3}$/.test(l.phone ?? '') || /^e2e-test\+[\w]+@example\.com$/.test(l.email ?? ''))) || (l.name ?? '').trim() === 'TEST server check';
const nameIsTest = (n) => /^E2E TEST /.test(n) || n.trim() === 'TEST server check';
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage(); p.on('dialog', (d) => d.accept()); watch(p, BASE, problems, 'admin', notes);
const api = (path, body) => p.evaluate(async ([u, b]) => { const r = await fetch(u, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {}); return { status: r.status, json: await r.json().catch(() => null) }; }, [path, body]);
const list = async () => (await api('/api/admin/leads')).json ?? { leads: [], deleted: [] };
const names = (sel) => p.$$eval(`${sel} td:nth-child(2) b`, (e) => e.map((x) => x.textContent ?? ''));
try {
  await p.goto(BASE + '/admin'); await p.fill('[data-testid=password]', PW); await p.click('[data-testid=login]');
  await ck(p, await p.waitForSelector('[data-testid=tab-leads]', { timeout: 20000 }).then(() => true, () => false), 'login failed');
  // ---- Dataset: every category column opens (chips above the columns)
  if (await p.locator('[data-testid=tab-dataset]').count()) await p.click('[data-testid=tab-dataset]');
  await p.waitForSelector('[data-testid=column-chips] [data-testid^=chip-]', { timeout: 20000 }).catch(() => {});
  const chips = await p.$$eval('[data-testid=column-chips] [data-testid^=chip-]', (e) => e.map((x) => ({ id: x.dataset.testid.slice(5), name: x.textContent.trim() })));
  await ck(p, chips.length >= 3, `only ${chips.length} category chips`);
  for (const c of chips) {
    await p.click(`[data-testid=column-chips] [data-testid=chip-${c.id}]`); await p.waitForTimeout(900);
    const open = await p.$$eval('[data-testid=node-cat] [data-testid=node-toggle][aria-expanded=true]', (els) => els.map((e) => e.closest('[data-testid=node-cat]').dataset.title));
    await ck(p, open.length === 1 && c.name.toLowerCase().startsWith(open[0]?.toLowerCase() ?? '\0'), `chip ${c.id}: open columns ${JSON.stringify(open)}`);
    await ck(p, await p.locator('[data-testid=node-type]').count() > 0, `chip ${c.id}: no type boxes`);
  }
  notes.push(`dataset: ${chips.length} category columns opened`);
  // ---- Review mode toggles
  if (await p.locator('[data-testid=review-open]').count()) {
    await p.click('[data-testid=tools]'); await p.click('[data-testid=review-open]');
    await ck(p, await p.waitForSelector('[data-testid=review]', { timeout: 8000 }).then(() => true, () => false), 'Review mode did not open');
    notes.push(`review: ${await p.locator('.review-tile').count()} tiles waiting${await p.locator('[data-testid=review-empty]').count() ? ' (empty)' : ''}`);
    await p.click('[data-testid=review-close]').catch(() => p.keyboard.press('Escape')); await p.waitForTimeout(500);
    await ck(p, !(await p.locator('[data-testid=review]').count()), 'Review mode did not close');
  } else await ck(p, false, 'no Review button');
  // ---- Leads lists the E2E leads
  await p.click('[data-testid=tab-leads]'); await p.waitForTimeout(1500);
  const all = await list();
  notes.push(`leads store: ${all.store ?? '?'}; ${all.leads?.length ?? 0} leads, ${all.deleted?.length ?? 0} recently deleted`);
  const ours = (all.leads ?? []).filter(isTest);
  const storedIds = rec.leads.filter((l) => l.stored === true).map((l) => l.id);
  const missing = storedIds.filter((id) => !(all.leads ?? []).some((l) => l.id === id) && !(all.deleted ?? []).some((l) => l.id === id));
  await ck(p, !missing.length, `${missing.length} recorded E2E leads not in Leads: ${missing.slice(0, 5)}`);
  const search = p.locator('input[aria-label="Search leads"]');
  if (ours.length) {
    await search.fill('E2E TEST'); await p.waitForTimeout(600);
    const shown = await names('[data-testid=lead-row]');
    await ck(p, shown.length >= ours.filter((l) => /^E2E TEST /.test(l.name)).length && shown.every((n) => /E2E TEST/.test(n)), `search "E2E TEST" shows ${shown.length} rows, expected ${ours.length}`);
  }
  // ---- CLEANUP 1: delete (UI), both name searches
  for (const q of ['E2E TEST', 'TEST server check']) {
    const want = new Set((await list()).leads.filter(isTest).filter((l) => (l.name ?? '').startsWith(q)).map((l) => l.name));
    if (!want.size) continue;
    await search.fill(q); await p.waitForTimeout(700);
    const rows = p.locator('[data-testid=lead-row]'); let ticked = 0;
    for (let i = 0; i < await rows.count(); i++) {
      const n = (await rows.nth(i).locator('td:nth-child(2) b').textContent().catch(() => '')) ?? '';
      if (nameIsTest(n) && want.has(n)) { await rows.nth(i).locator('[data-testid=lead-pick]').check().catch(() => rows.nth(i).locator('[data-testid=lead-pick]').click()); ticked++; }
    }
    if (ticked) { await p.click('[data-testid=leads-delete]'); await p.waitForSelector('[data-testid=confirm]'); await p.click('[data-testid=confirm-ok]'); await p.waitForTimeout(1500); }
    notes.push(`UI: deleted ${ticked} "${q}" lead(s)`);
  }
  await search.fill('').catch(() => {});
  // API fallback for anything still listed (rows the search/ticks missed)
  let left = (await list()).leads.filter(isTest).map((l) => l.id);
  if (left.length) { const r = await api('/api/admin/leads-delete', { ids: left }); notes.push(`API fallback: leads-delete ${left.length} -> ${r.status}`); }
  // ---- CLEANUP 2: Recently deleted -> Delete for good (UI)
  const binWant = (await list()).deleted?.filter(isTest) ?? [];
  if (binWant.length && await p.locator('[data-testid=leads-bin]').count()) {
    await p.reload(); await p.click('[data-testid=tab-leads]'); await p.waitForTimeout(1200);
    await p.click('[data-testid=leads-bin]'); await p.waitForSelector('[data-testid=deleted-row]', { timeout: 10000 }).catch(() => {});
    const want = new Set(binWant.map((l) => l.name));
    const rows = p.locator('[data-testid=deleted-row]'); let ticked = 0;
    for (let i = 0; i < await rows.count(); i++) {
      const n = (await rows.nth(i).locator('td:nth-child(2) b').textContent().catch(() => '')) ?? '';
      if (nameIsTest(n) && want.has(n)) { await rows.nth(i).locator('[data-testid=lead-pick]').check().catch(() => rows.nth(i).locator('[data-testid=lead-pick]').click()); ticked++; }
    }
    if (ticked) { await p.click('[data-testid=leads-purge]'); await p.waitForSelector('[data-testid=confirm]'); await p.click('[data-testid=confirm-ok]'); await p.waitForTimeout(1500); }
    notes.push(`UI: deleted for good ${ticked} lead(s)`);
    await p.click('[data-testid=leads-bin]').catch(() => {});
  }
  left = ((await list()).deleted ?? []).filter(isTest).map((l) => l.id);
  if (left.length) { const r = await api('/api/admin/leads-purge', { ids: left }); notes.push(`API fallback: leads-purge ${left.length} -> ${r.status}`); }
  // ---- verify gone from both lists
  const end = await list();
  const still = [...(end.leads ?? []), ...(end.deleted ?? [])].filter(isTest);
  await ck(p, !still.length, `${still.length} test leads still listed: ${still.map((l) => l.name).slice(0, 5)}`);
  if (end.store === 'none') notes.push('no lead store on this deployment: nothing to clean up');
  if (!still.length) { writeRecord(BASE, { leads: [], cleaned: new Date().toISOString(), cleanedIds: rec.leads.map((l) => l.id) }); notes.push(`cleanup done: ${rec.leads.length} recorded id(s) cleared from ${H} record`); }
} catch (e) { await ck(p, false, `stopped: ${e.message.split('\n')[0]}`); }
await b.close();
report(`admin-live ${H}`, problems, notes);
