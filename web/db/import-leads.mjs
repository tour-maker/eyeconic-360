// Copy existing leads into the database (safe to repeat: the newest version of each lead wins).
//   node db/import-leads.mjs leads.json     a leads.json made by the old file store
//   node db/import-leads.mjs                from the Google Sheet, when LEADS_WEBHOOK_URL and LEADS_SECRET are set
//   add --dry to only count
import { readFileSync } from 'node:fs';
import { connect, loadEnv } from './client.mjs';
import { saveLead } from './leads.mjs';

loadEnv();
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const file = args.find((a) => !a.startsWith('--'));
let leads;
if (file) leads = JSON.parse(readFileSync(file, 'utf8'));
else if (process.env.LEADS_WEBHOOK_URL && process.env.LEADS_SECRET) {
  const res = await fetch(process.env.LEADS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ op: 'list', secret: process.env.LEADS_SECRET }), signal: AbortSignal.timeout(30000) });
  const out = await res.json();
  if (!out?.ok) throw new Error('The lead sheet did not accept the request.');
  leads = out.leads;
} else { console.error('Give a leads.json file, or set LEADS_WEBHOOK_URL and LEADS_SECRET in web/.env.'); process.exit(1); }

const ok = leads.filter((l) => l && /^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(l.id) && l.name && l.phone && l.email);
console.log(`${leads.length} leads found, ${ok.length} valid.`);
if (dry) process.exit(0);
const sql = connect();
try {
  for (const l of ok) await saveLead(sql, { consent: true, room: '', choices: [], ...l,
    createdAt: new Date(l.createdAt ?? Date.now()).toISOString(), updatedAt: new Date(l.updatedAt ?? l.createdAt ?? Date.now()).toISOString() });
  console.log(`Saved. The leads table now has ${(await sql`select count(*)::int c from leads`)[0].c} leads.`);
} finally { await sql.end(); }
