// Deleting leads in the database (BUG-REPORT.md #15): soft delete hides the lead and its rooms, a late retry from the
// visitor's device does not bring it back, restore brings both back, "delete for good" only removes deleted leads, and
// leads deleted more than 30 days ago are removed when the Recently deleted list is read.
// Needs an empty TEST database with schema.sql + migrations:   DATABASE_URL=postgres://... node tests/db-leads-delete.mjs
import assert from 'node:assert/strict';
import { connect } from '../web/db/client.mjs';
import { saveLead, listLeads, listDeleted, deleteLeads, restoreLeads, purgeLeads } from '../web/db/leads.mjs';
import { roomsForVisitor } from '../web/db/rooms.mjs';

const sql = connect();
const store = { url: (k) => `https://img.test/${k}` };
const lead = (o = {}) => ({ id: 's_20261206_del01', name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', consent: true, room: 'Living room',
  choices: ['Sofa: Velvet'], createdAt: '2026-12-06T10:00:00.000Z', updatedAt: '2026-12-06T10:00:00.000Z', ...o });
try {
  assert.equal((await sql`select count(*)::int c from leads`)[0].c, 0, 'test database must be empty');
  await saveLead(sql, lead());
  await saveLead(sql, lead({ id: 's_20261206_del02', name: 'Ravi', phone: '9123456780', email: 'ravi@example.com' }));
  await saveLead(sql, lead({ id: 's_20261206_del03', name: 'Old one', phone: '9000000001', email: 'old@example.com' }));
  await sql`insert into client_rooms (client_id, token_hash, source, demo_room) values ('s_20261206_del01', 'x', 'demo', 'living-01')`;
  assert.equal((await roomsForVisitor(sql, store, '9876543210', 'asha@example.com')).length, 1, 'room visible before delete');

  assert.equal(await deleteLeads(sql, ['s_20261206_del01', 'not-an-id', "'; drop table leads; --"]), 1, 'one deleted, bad ids ignored');
  assert.deepEqual((await listLeads(sql)).map((l) => l.id).sort(), ['s_20261206_del02', 's_20261206_del03'], 'deleted lead hidden from the list (and so the CSV)');
  assert.equal((await roomsForVisitor(sql, store, '9876543210', 'asha@example.com')).length, 0, 'their rooms are hidden too');
  // the visitor's device sends a newer copy later: details update, the lead stays deleted
  await saveLead(sql, lead({ updatedAt: '2026-12-06T11:00:00.000Z', choices: ['Floor: Marble'] }));
  assert.ok(!(await listLeads(sql)).some((l) => l.id === 's_20261206_del01'), 'a late retry does not bring a deleted lead back');
  const gone = await listDeleted(sql);
  assert.equal(gone.length, 1); assert.equal(gone[0].id, 's_20261206_del01'); assert.ok(gone[0].deletedAt, 'deletedAt shown');
  assert.equal(await deleteLeads(sql, ['s_20261206_del01']), 0, 'deleting twice changes nothing');

  assert.equal(await purgeLeads(sql, ['s_20261206_del02']), 0, 'delete for good refuses a lead that is not deleted');
  assert.equal(await restoreLeads(sql, ['s_20261206_del01']), 1, 'restored');
  assert.equal((await listLeads(sql)).length, 3); assert.equal((await listDeleted(sql)).length, 0);
  assert.equal((await roomsForVisitor(sql, store, '9876543210', 'asha@example.com')).length, 1, 'rooms back after restore');
  assert.deepEqual((await listLeads(sql)).find((l) => l.id === 's_20261206_del01').choices, ['Floor: Marble'], 'the newer details were kept');

  await deleteLeads(sql, ['s_20261206_del01', 's_20261206_del03']);
  assert.equal(await purgeLeads(sql, ['s_20261206_del01']), 1, 'deleted for good');
  assert.equal((await sql`select count(*)::int c from client_rooms`)[0].c, 0, 'its room went with it');
  // older than 30 days: removed when the list is read
  await sql`update leads set deleted_at = now() - interval '31 days' where id = 's_20261206_del03'`;
  assert.equal((await listDeleted(sql)).length, 0, 'expired deletion removed');
  assert.equal((await sql`select count(*)::int c from leads`)[0].c, 1, 'only the untouched lead is left');
  console.log('db-leads-delete: all checks passed');
} finally {
  await sql.end();
}
