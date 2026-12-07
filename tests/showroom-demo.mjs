// Demo data for trying showrooms by hand (LOCAL TEST DATA ONLY). Needs a running app with FEATURE_SHOWROOMS=1 and a
// database (tests/start-showroom-demo.sh starts both and runs this):
//   ADMIN_PASSWORD=<the app's> node tests/showroom-demo.mjs http://localhost:4400
// Seeds (safe to run again: existing workspaces/people are kept, the demo configs are overwritten):
//   workspace "Agneya Surat"  (agneya-surat)  owner/admin surat.admin@test.local  config "Surat catalogue" (master copy + prices)
//   workspace "Demo Showroom" (demo-showroom) owner/admin demo.admin@test.local   config "Demo catalogue"  (one type hidden, a tier changed)
//   workspace "Expo"          (expo)          owner/admin expo.admin@test.local   config "Catalogue" (master copy)
//   staff (no login; their phone or email in the visitor details form turns on staff mode): 1-2 per workspace, phones
//   90000 0000x, emails staffN@test.local (printed at the end)
// Passwords: SURAT_PASSWORD / DEMO_PASSWORD / EXPO_PASSWORD from the environment, else the readable defaults below. The
// super admin is the ADMIN_PASSWORD login (leave the email empty).
const BASE = (process.argv[2] ?? 'http://localhost:4400').replace(/\/$/, '');
const PW = process.env.ADMIN_PASSWORD;
if (!PW) { console.error('Set ADMIN_PASSWORD (the app\'s super admin password).'); process.exit(2); }
const SURAT_PW = process.env.SURAT_PASSWORD || 'surat-test-pass-1';
const DEMO_PW = process.env.DEMO_PASSWORD || 'demo-test-pass-1';
const EXPO_PW = process.env.EXPO_PASSWORD || 'expo-test-pass-1';

let cookie = '';
async function call(path, body, { okStatus = [] } = {}) {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => ({}));
  if (!r.ok && !okStatus.includes(r.status)) throw new Error(`${path}: ${r.status} ${out.error ?? ''}`);
  return { status: r.status, out, r };
}

const login = await fetch(BASE + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
if (!login.ok) { console.error(`Super admin login failed (${login.status}). Is ADMIN_PASSWORD the app's?`); process.exit(1); }
cookie = login.headers.getSetCookie()[0].split(';')[0];
if (!(await call('/api/admin/config')).out.showrooms) { console.error('The app runs without FEATURE_SHOWROOMS=1.'); process.exit(1); }
const master = (await call('/api/admin/dataset')).out;

const allTypes = (c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
/** price field values on the first variant of a few types (only where the type has a price field) */
function addPrices(d, list) {
  for (const [typeId, price] of list)
    for (const c of d.categories) for (const t of allTypes(c)) {
      if (t.id !== typeId) continue;
      const f = t.fields.find((x) => x.kind === 'price');
      if (f && t.variants[0]) t.variants[0].fields = { ...(t.variants[0].fields ?? {}), [f.id]: price };
    }
}

const showrooms = [
  { id: 'agneya-surat', name: 'Agneya Surat', owner: 'Surat Owner', phone: '90000 00101', email: 'surat.admin@test.local', password: SURAT_PW,
    staff: [{ name: 'Sita Surat', phone: '90000 00001', email: 'staff1@test.local' }, { name: 'Sunil Surat', phone: '90000 00002', email: 'staff2@test.local' }], config: 'Surat catalogue', branding: { colours: { primary: '#1C1C1E', accent: '#B08D57' } },
    change(d) { addPrices(d, [['vitrified-tile', 85], ['wooden-flooring', 240], ['sofa', 65000]]); return 'prices on 3 variants'; } },
  { id: 'demo-showroom', name: 'Demo Showroom', owner: 'Demo Owner', phone: '90000 00102', email: 'demo.admin@test.local', password: DEMO_PW,
    staff: [{ name: 'Dev Demo', phone: '90000 00003', email: 'staff3@test.local' }], config: 'Demo catalogue', branding: { colours: { primary: '#23395B', accent: '#C9A227' } },
    change(d) {
      const notes = [];
      const floor = d.categories.find((c) => c.id === 'floor');
      const hide = floor && allTypes(floor).at(-1);
      if (hide) { floor.types = (floor.types ?? []).filter((t) => t !== hide); floor.archived = [...(floor.archived ?? []), hide]; notes.push(`hid ${floor.name} › ${hide.name}`); }
      const t = floor && allTypes(floor)[0];
      if (t?.variants[0]) { t.variants[0].tier = 'luxury'; notes.push(`${t.name} › ${t.variants[0].name} tier = Luxury`); }
      addPrices(d, [['vitrified-tile', 99]]);
      return notes.join('; ');
    } },
  { id: 'expo', name: 'Expo', owner: 'Expo Owner', phone: '90000 00103', email: 'expo.admin@test.local', password: EXPO_PW, config: 'Catalogue', branding: { colours: {} },
    staff: [{ name: 'Esha Expo', phone: '90000 00004', email: 'staff4@test.local' }, { name: 'Eshan Expo', phone: '90000 00005', email: 'staff5@test.local' }],
    change() { return 'master copy'; } },
];

for (const s of showrooms) {
  const made = await call('/api/admin/showroom-create', { id: s.id, name: s.name, owner: { name: s.owner, phone: s.phone, email: s.email, password: s.password } }, { okStatus: [409] });
  await call('/api/admin/showroom-update', { id: s.id, name: s.name, branding: s.branding });
  if (made.status === 409) { // the workspace (or the owner's email) was there: keep it, make sure the owner login works
    const u = await call('/api/admin/user-create', { name: s.owner, phone: s.phone, email: s.email, password: s.password, role: 'admin', showroomId: s.id }, { okStatus: [409] });
    if (u.status === 409) {
      const me = (await call('/api/admin/showrooms')).out.users.find((x) => x.email === s.email);
      if (me) await call('/api/admin/user-reset', { userId: me.id, password: s.password });
    }
  }
  for (const st of s.staff) await call('/api/admin/user-create', { ...st, role: 'staff', showroomId: s.id }, { okStatus: [409] });
  const d = structuredClone(master);
  const what = s.change(d);
  const { out } = await call('/api/admin/config-save', { showroomId: s.id, name: s.config, dataset: d, overwrite: true });
  await call('/api/admin/config-activate', { showroomId: s.id, configId: out.config.id });
  console.log(`${made.status === 409 ? 'kept' : 'made'} ${s.name} (${s.id}): active config "${s.config}" (${what})`);
}

const host = BASE.replace('0.0.0.0', 'localhost');
console.log(`
Workspace demo ready (local test data only):
  Admin:           ${host}/admin
  Super admin:     leave Email empty, password = $ADMIN_PASSWORD
${showrooms.map((s) => `  ${(s.name + ':').padEnd(16)} admin ${s.email} / ${s.password}   visitor link ${host}/s/${s.id}/
${s.staff.map((st) => `                   staff ${st.name.padEnd(12)} ${st.phone}  ${st.email}`).join('\n')}`).join('\n')}
  Staff have no login: type a staff phone or email in the visitor details form (on that workspace's link) to turn on
  staff mode on that device (Staff menu top-right: New visitor, Leave staff mode). It is not saved as a lead.
`);
