// Local demo of the temple-brand workspace (LOCAL ONLY, nothing is kept): an in-memory Postgres (PGlite) + the app on
// http://localhost:4400 with FEATURE_SHOWROOMS=1, then a "Designo Temple" workspace (neumorphism skin, logo, saffron colours),
// its owner and a Temple editor. Never touches web/.env, the live database or the image server.
//   cd web && npm run build && npm run build:server && cd ..
//   node tests/start-temple-demo.mjs            (Ctrl+C stops it and everything is gone)   APP_PORT=4400 PG_PORT=5440
import { spawn } from 'node:child_process';
const APP = process.env.APP_PORT || '4400', PG = process.env.PG_PORT || '5440';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ADMIN_PW = 'demo-super-pass-1', OWNER_PW = 'owner-demo-pass-1', EDITOR_PW = 'editor-demo-pass-1';
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k); let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
const stop = () => { kids.forEach((k) => k.kill()); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('exit', () => kids.forEach((k) => k.kill()));

await start([ROOT + 'tests/pglite-server.mjs', PG], {}, /ready/);
await start(['dist-server/server.mjs'], {
  PORT: APP, HOST: '127.0.0.1', FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: ADMIN_PW,
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PG}/postgres`,
  // never the real image server or AI keys
  S3_ENDPOINT: '', S3_BUCKET: '', S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '', IMAGES_PUBLIC_URL: '', HF_KEY: '', GEMINI_KEY: '', META_MUSE: '', AI_IMAGE_KEY: '',
}, /studio on http/);
const BASE = `http://localhost:${APP}`;
const call = async (path, body, cookie) => {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};
const sup = (await call('/api/admin/login', { password: ADMIN_PW })).r.headers.getSetCookie()[0].split(';')[0];
const ws = await call('/api/admin/showroom-create', {
  name: 'Designo Temple', branding: { logoUrl: 'https://designotemplestore.com/wp-content/uploads/2026/09/2026-designo-temple-store-new-logo.png', skin: 'neu', colours: { primary: '#D86B19', accent: '#CF4E0E' } },
  owner: { name: 'Designo Owner', email: 'owner@designo.local', password: OWNER_PW },
}, sup);
if (ws.status !== 200) throw new Error('create workspace: ' + JSON.stringify(ws.j));
const ed = await call('/api/admin/user-create', { name: 'Designo Editor', email: 'editor@designo.local', role: 'editor', showroomId: 'designo-temple', password: EDITOR_PW }, sup);
if (ed.status !== 200) throw new Error('create editor: ' + JSON.stringify(ed.j));
console.log(`
TEMPLE DEMO READY  (local only, in-memory: Ctrl+C and it is gone)

  Admin (temple owner)   ${BASE}/admin/      owner@designo.local   / ${OWNER_PW}
  Admin (temple editor)  ${BASE}/admin/      editor@designo.local  / ${EDITOR_PW}
  Admin (360Eye super)   ${BASE}/admin/      leave email empty     / ${ADMIN_PW}
  Visitor link (skin)    ${BASE}/s/designo-temple/    (studio sign-in there needs Google; admin does not)
`);
setInterval(() => {}, 1 << 30);
