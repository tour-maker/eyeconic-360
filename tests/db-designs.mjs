// Designs in the database (BUG-REPORT.md #16): one row per visitor and room, the newest copy wins, a resend or a late
// retry from an offline device never makes a duplicate or overwrites a newer design, a deleted visitor is refused and hidden.
// Needs an empty TEST database with schema.sql + migrations:   DATABASE_URL=postgres://... node tests/db-designs.mjs
import assert from 'node:assert/strict';
import { connect } from '../web/db/client.mjs';
import { saveLead, deleteLeads, restoreLeads } from '../web/db/leads.mjs';
import { saveDesign, listDesigns } from '../web/db/designs.mjs';

const sql = connect();
const lead = (o = {}) => ({ id: 's_20261206_des01', name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', consent: true, room: 'Living room',
  choices: [], createdAt: '2026-12-06T10:00:00.000Z', updatedAt: '2026-12-06T10:00:00.000Z', ...o });
const design = (o = {}) => ({ clientId: 's_20261206_des01', roomKey: 'living-01', roomName: 'Living room',
  data: { choices: { 'sofa-1': { variant: 'velvet' } }, versions: [{ label: 'Original', choices: {} }] }, updatedAt: '2026-12-06T10:01:00.000Z', ...o });
const rows = async () => (await sql`select count(*)::int c from designs`)[0].c;
try {
  assert.equal((await sql`select count(*)::int c from leads`)[0].c, 0, 'test database must be empty');
  assert.equal(await saveDesign(sql, design()), 'no-lead', 'a design for an unknown visitor is refused');
  await saveLead(sql, lead());
  await saveLead(sql, lead({ id: 's_20261206_des02', phone: '9123456780', email: 'two@example.com' }));

  assert.equal(await saveDesign(sql, design()), 'saved');
  assert.equal(await saveDesign(sql, design()), 'old', 'the same copy again changes nothing');
  assert.equal(await rows(), 1, 'a resend makes no duplicate');
  const newer = { choices: { 'sofa-1': { variant: 'linen' }, 'floor-1': { variant: 'oak' } }, versions: [{ label: 'Original', choices: {} }, { label: 'V2', choices: { 'sofa-1': { variant: 'linen' } } }] };
  assert.equal(await saveDesign(sql, design({ data: newer, updatedAt: '2026-12-06T10:05:00.000Z' })), 'saved', 'newer copy replaces it');
  assert.equal(await saveDesign(sql, design({ data: { choices: {} }, updatedAt: '2026-12-06T10:03:00.000Z' })), 'old', 'an older late retry is ignored');
  await saveDesign(sql, design({ roomKey: 'kitchen-01', roomName: 'Kitchen', updatedAt: '2026-12-06T10:06:00.000Z' }));
  await saveDesign(sql, design({ clientId: 's_20261206_des02', updatedAt: '2026-12-06T10:07:00.000Z' }));
  assert.equal(await rows(), 3, 'one row per visitor and room');

  const mine = await listDesigns(sql, 's_20261206_des01');
  assert.deepEqual(mine.map((d) => d.roomKey), ['kitchen-01', 'living-01'], 'newest change first');
  assert.deepEqual(mine[1].data, newer, 'the newest copy was kept');
  assert.equal(mine[1].updatedAt, '2026-12-06T10:05:00.000Z');
  assert.equal((await listDesigns(sql, ['s_20261206_des01', 's_20261206_des02'])).length, 3, 'several lead ids of one client');
  assert.deepEqual(await listDesigns(sql, []), []);

  await deleteLeads(sql, ['s_20261206_des01']);
  assert.equal(await saveDesign(sql, design({ updatedAt: '2026-12-06T11:00:00.000Z' })), 'deleted', 'a deleted visitor is refused');
  assert.equal((await listDesigns(sql, ['s_20261206_des01', 's_20261206_des02'])).length, 1, 'designs of a deleted visitor are hidden');
  await restoreLeads(sql, ['s_20261206_des01']);
  assert.equal((await listDesigns(sql, 's_20261206_des01')).length, 2, 'back after restore, unchanged');
  assert.equal((await listDesigns(sql, 's_20261206_des01'))[1].updatedAt, '2026-12-06T10:05:00.000Z', 'the refused copy was not stored');
  await sql`delete from leads where id = 's_20261206_des01'`;
  assert.equal(await rows(), 1, 'removed with the lead (cascade)');
  console.log('db-designs: all checks passed');
} finally {
  await sql.end();
}
