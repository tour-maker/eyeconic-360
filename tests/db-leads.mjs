// Leads in the database: newest version wins, list shape. Needs an empty TEST database with schema.sql applied:
//   DATABASE_URL=postgres://... node tests/db-leads.mjs
import assert from 'node:assert/strict';
import { connect } from '../web/db/client.mjs';
import { saveLead, listLeads } from '../web/db/leads.mjs';

const sql = connect();
const lead = (o = {}) => ({ id: 's_20261205_abc12', name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', consent: true, room: 'Living room',
  choices: ['Sofa: L-shape · Velvet'], createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-05T10:00:00.000Z', ...o });
try {
  assert.equal((await sql`select count(*)::int c from leads`)[0].c, 0, 'test database must be empty');
  await saveLead(sql, lead());
  await saveLead(sql, lead({ name: 'Old retry', updatedAt: '2026-12-05T09:00:00.000Z' }));           // older: ignored
  await saveLead(sql, lead({ choices: ['Sofa: L-shape · Velvet', 'Floor: Marble'], updatedAt: '2026-12-05T11:00:00.000Z' })); // newer: wins
  await saveLead(sql, lead({ id: 's_20261205_zzz99', name: 'Ravi', phone: '9123456780', createdAt: '2026-12-05T12:00:00.000Z', updatedAt: '2026-12-05T12:00:00.000Z', choices: [] }));
  const list = await listLeads(sql);
  assert.deepEqual(list.map((l) => l.id), ['s_20261205_zzz99', 's_20261205_abc12'], 'newest first');
  const a = list[1];
  assert.equal(a.name, 'Asha Rao'); assert.deepEqual(a.choices, ['Sofa: L-shape · Velvet', 'Floor: Marble']);
  assert.equal(a.createdAt, '2026-12-05T10:00:00.000Z'); assert.equal(a.updatedAt, '2026-12-05T11:00:00.000Z');
  assert.deepEqual(list[0].choices, []);
  assert.equal((await sql`select count(*)::int c from leads`)[0].c, 2);
  console.log('Lead checks passed.');
} finally { await sql.end(); }
