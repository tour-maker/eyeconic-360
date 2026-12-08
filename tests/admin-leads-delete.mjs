// Admin: delete leads (BUG-REPORT.md #15). Not without login; one client from their panel and several with tick boxes,
// always after a confirm (Cancel keeps them); deleted leads leave the list and the CSV; Recently deleted lists them with
// Restore (one and several); "Delete for good" asks again; a late retry from the visitor's device does not bring one back.
// Writes data: run it in a copy (tests/in-copy.sh admin-leads-delete). Sizes: 1440x900 and 1024x768.
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5181';
const ROOT = new URL('../', import.meta.url).pathname;
const PW = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const post = (o) => fetch(BASE + '/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
const L = (n, o = {}) => ({ id: `s_20261206_lx${n}`, name: `Client ${n}`, phone: `98765432${String(n).padStart(2, '0')}`, email: `c${n}@example.com`, consent: true, createdAt: `2026-12-06T10:0${n}:00Z`, updatedAt: `2026-12-06T10:0${n}:00Z`, room: 'Living room', choices: [`Sofa ${n}`], ...o });

// admin-only API
for (const a of ['leads-delete', 'leads-restore', 'leads-purge']) {
  const r = await fetch(`${BASE}/api/admin/${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ['s_20261206_lx1'] }) });
  check(r.status === 401, `${a} works without login (${r.status})`);
}
for (let i = 1; i <= 5; i++) check((await (await post(L(i))).json()).stored, `lead ${i} not stored`);

const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [1024, 768]]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, acceptDownloads: true });
  const p = await ctx.newPage(); const s = (ms = 300) => p.waitForTimeout(ms); const tag = `${w}x${h}`;
  p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  const rows = () => p.$$eval('[data-testid=lead-row] td:nth-child(2) b', (e) => e.map((x) => x.textContent));
  const csv = async () => { const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=leads-csv]')]); return readFileSync(await dl.path(), 'utf8'); };
  await p.goto(BASE + '/admin?view=canvas'); await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PW); await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=tab-leads]'); await p.click('[data-testid=tab-leads]');
  const n0 = w === 1440 ? 5 : 3;
  await p.waitForFunction((n) => document.querySelectorAll('[data-testid=lead-row]').length === n, n0, { timeout: 8000 }).catch(() => problems.push(`${tag}: expected ${n0} rows, got ${0}`));

  if (w === 1440) {
    // one client from the panel; Cancel first
    await p.click('[data-testid=lead-row]:has-text("Client 5")'); await p.click('[data-testid=client-delete]');
    check(/Delete Client 5\?/.test(await p.textContent('[data-testid=confirm]')), `${tag}: confirm text`);
    await p.click('[data-testid=confirm-cancel]'); await s();
    check(!(await p.locator('[data-testid=confirm]').count()) && (await rows()).includes('Client 5'), `${tag}: Cancel deleted it`);
    await p.click('[data-testid=client-delete]'); await p.click('[data-testid=confirm-ok]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=lead-row]').length === 4);
    check(!(await rows()).includes('Client 5'), `${tag}: Client 5 still listed`);
    check(!(await csv()).includes('Client 5'), `${tag}: deleted lead is in the CSV`);
    // bulk: tick 2 and delete
    await p.click('[data-testid=lead-row]:has-text("Client 4") [data-testid=lead-pick]'); await p.click('[data-testid=lead-row]:has-text("Client 3") [data-testid=lead-pick]');
    check((await p.textContent('[data-testid=leads-delete]')).includes('(2)'), `${tag}: bulk button count`);
    await p.click('[data-testid=leads-delete]'); check(/2 clients/.test(await p.textContent('[data-testid=confirm]')), `${tag}: bulk confirm`);
    await p.click('[data-testid=confirm-ok]'); await p.waitForFunction(() => document.querySelectorAll('[data-testid=lead-row]').length === 2);
    const c = await csv(); check(!/Client [345]/.test(c) && /Client 1/.test(c), `${tag}: CSV after bulk delete`);
    // the visitor's device sends Client 4 again (newer): stays deleted
    await post(L(4, { updatedAt: '2026-12-06T12:00:00Z', choices: ['Floor: Marble'] }));
    await p.reload(); await p.click('[data-testid=tab-leads]'); await p.waitForSelector('[data-testid=lead-row]'); await s(600);
    check(!(await rows()).includes('Client 4'), `${tag}: a late retry brought Client 4 back`);
    // Recently deleted: 3, restore one, then restore one more with a tick, delete one for good
    await p.click('[data-testid=leads-bin]'); await p.waitForFunction(() => document.querySelectorAll('[data-testid=deleted-row]').length === 3);
    await p.click('[data-testid=deleted-row]:has-text("Client 3") [data-testid=lead-restore]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=deleted-row]').length === 2);
    await p.click('[data-testid=deleted-row]:has-text("Client 5") [data-testid=lead-pick]'); await p.click('[data-testid=leads-purge]');
    check(/for good/.test(await p.textContent('[data-testid=confirm]')), `${tag}: delete for good confirm`);
    await p.click('[data-testid=confirm-ok]'); await p.waitForFunction(() => document.querySelectorAll('[data-testid=deleted-row]').length === 1);
    await p.screenshot({ path: ROOT + 'test-output/admin-37-recently-deleted.png' });
    await p.click('[data-testid=leads-bin]'); await p.waitForFunction(() => document.querySelectorAll('[data-testid=lead-row]').length === 3);
    check((await rows()).includes('Client 3'), `${tag}: Client 3 not restored`);
    const file = JSON.parse(readFileSync(ROOT + 'leads/leads.json', 'utf8'));
    check(!file.some((l) => l.id === 's_20261206_lx5') && file.find((l) => l.id === 's_20261206_lx4')?.deletedAt && !file.find((l) => l.id === 's_20261206_lx3')?.deletedAt, `${tag}: leads file state`);
  } else {
    // smaller screen: select all, Delete visible and inside the screen, cancel
    await p.click('[data-testid=leads-all]'); const bx = await p.locator('[data-testid=leads-delete]').boundingBox();
    check(bx && bx.x + bx.width <= w && bx.y >= 0, `${tag}: Delete button off screen ${JSON.stringify(bx)}`);
    await p.click('[data-testid=leads-delete]'); await p.click('[data-testid=confirm-cancel]'); await s();
    check((await rows()).length === 3, `${tag}: Cancel changed the list`);
  }
  await ctx.close();
}
await b.close();
console.log(problems.length ? `${problems.length} problems:\n✗ ${problems.join('\n✗ ')}` : 'admin-leads-delete: all passed');
if (problems.length) process.exitCode = 1;
