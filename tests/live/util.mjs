// Shared by the live tests (tests/live/*.mjs): test identities, the record of created leads (for cleanup by
// admin-live.mjs), checks that screenshot only on failure, and the network watcher.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
export const ROOT = new URL('../../', import.meta.url).pathname;
export const OUT = ROOT + 'test-output/live/';
mkdirSync(OUT, { recursive: true });
export const SIZES = { '390x844': [390, 844, true], '844x390': [844, 390, true], '768x1024': [768, 1024, true], '1024x768': [1024, 768, true], '1440x900': [1440, 900, false] };
export const host = (base) => new URL(base).host.replace(/[^\w.-]/g, '_');
export const recordFile = (base) => `${ROOT}test-output/live-created-${host(base)}.json`;
export const RUN = Date.now().toString(36);
let seq = Number(String(Date.now()).slice(-3));
/** An obviously-test identity: name "E2E TEST <tag>", phone 9000000xyz (new each call), e2e-test+<run>@example.com. */
export function identity(tag) {
  const phone = '9000000' + String(seq++ % 1000).padStart(3, '0');
  return { name: `E2E TEST ${tag}`.slice(0, 60), phone, email: `e2e-test+${RUN}@example.com` };
}
/** Add created lead ids to test-output/live-created-<host>.json (kept across runs until admin-live.mjs cleans up). */
export function record(base, entry) {
  const f = recordFile(base);
  const all = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { leads: [] };
  if (!all.leads.some((l) => l.id === entry.id)) all.leads.push({ ...entry, at: new Date().toISOString() });
  writeFileSync(f, JSON.stringify(all, null, 1));
}
export const readRecord = (base) => (existsSync(recordFile(base)) ? JSON.parse(readFileSync(recordFile(base), 'utf8')) : { leads: [] });
export const writeRecord = (base, all) => writeFileSync(recordFile(base), JSON.stringify(all, null, 1));
/** Checker: pushes the message and screenshots the page only when the check fails. */
export function checker(problems, prefix) {
  let n = 0;
  return async (p, ok, m) => {
    if (ok) return true;
    problems.push(`${prefix}: ${m}`);
    if (p) await p.screenshot({ path: `${OUT}${prefix.replace(/[^\w.-]+/g, '_')}-fail-${++n}.png` }).catch(() => {});
    return false;
  };
}
/** Page errors and HTTP >= 400 from the site under test (other hosts ignored); /api/generate 503 is expected with AI off. */
export function watch(p, base, problems, tag, notes = []) {
  const h = new URL(base).host;
  p.on('pageerror', (e) => problems.push(`${tag}: page error ${e.message}`));
  p.on('response', (r) => {
    const u = new URL(r.url()); if (u.host !== h || r.status() < 400) return;
    if (u.pathname === '/api/generate' && r.status() === 503) return;
    if (u.pathname === '/api/generate/providers' && r.status() === 404) { if (!notes.includes('AI providers endpoint 404')) notes.push('AI providers endpoint 404'); return; }
    problems.push(`${tag}: HTTP ${r.status()} ${r.request().method()} ${u.pathname}`);
  });
}
export const leadId = (p) => p.evaluate(() => window.__agneya?.store.getState().lead?.id ?? null).catch(() => null);
export function report(name, problems, notes) {
  for (const n of notes) console.log('·', n);
  if (problems.length) { console.log(`\n${name}: ${problems.length} problems`); for (const m of [...new Set(problems)]) console.log('✗', m); process.exitCode = 1; } else console.log(`\n${name}: all passed`);
}
