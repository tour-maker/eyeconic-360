// Returning-visitor history without a database. Run: node tests/history.mjs
import assert from 'node:assert/strict';
const web = new URL('../web/', import.meta.url);
const { roomToken, hashToken, createRoom } = await import(new URL('db/rooms.mjs', web));
const { findHistory, cleanPhone } = await import(new URL('db/history.mjs', web));

// 1. room keys: same room -> same key; other room or other server secret -> different key; only the hash is stored
process.env.ROOM_TOKEN_SECRET = 'secret-one';
const a = roomToken('11111111-1111-4111-8111-111111111111');
assert.equal(a, roomToken('11111111-1111-4111-8111-111111111111'));
assert.notEqual(a, roomToken('22222222-2222-4222-8222-222222222222'));
process.env.ROOM_TOKEN_SECRET = 'secret-two';
assert.notEqual(a, roomToken('11111111-1111-4111-8111-111111111111'));
process.env.ROOM_TOKEN_SECRET = 'secret-one';
const inserts = [];
const files = {};
const sqlC = Object.assign(async (s, ...v) => {
  const q = s.join('?').replace(/\s+/g, ' ');
  if (q.startsWith('select id from leads')) return [{ id: v[0] }];
  if (q.startsWith('select gen_random_uuid')) return [{ id: '11111111-1111-4111-8111-111111111111' }];
  if (q.startsWith('insert into images')) return [{ id: 'i' + Object.keys(files).length }];
  if (q.startsWith('insert into client_rooms')) inserts.push(v);
  return [];
}, {});
const made = await createRoom(sqlC, { put: async (k, b) => { files[k] = b; } }, { clientId: 's_20261205_abc123', source: 'upload', tagSource: 'none', original: Buffer.from('o'), originalExt: 'jpg', work: Buffer.from('w'), width: 1, height: 1 });
assert.equal(made.token, a, 'a new room is opened with its derived key');
assert.ok(inserts[0].includes(hashToken(a)) && !inserts[0].includes(a));

// 2. history: needs phone AND email; both are cleaned; the rooms come back with their key and their pictures
assert.equal(cleanPhone('+91 91736-76680'), '9173676680');
const queries = [];
const room = (id, when) => ({ id, client_id: 's_a', source: 'upload', room_type: 'living_room', tag_source: 'client', width: 10, height: 10, created_at: when, original_key: 'o/' + id, work_key: 'w/' + id, zones: [] });
const sql = new Proxy(Object.assign(async (s, ...v) => {
  const q = s.join('?').replace(/\s+/g, ' ');
  queries.push({ q, v });
  if (q.includes('from client_rooms r')) return JSON.stringify(v).includes('9173676680') && JSON.stringify(v).includes('meet360eye@gmail.com') ? [room('r1', '2026-12-05'), room('r2', '2026-12-04')] : [];
  if (q.includes('from generations g')) return [
    { id: 'g2', room_id: 'r1', version: 2, status: 'done', provider: 'muse', provider_used: 'nano-banana-2', result_key: 'gen/v2.jpg', pasted_back: true },
    { id: 'g1', room_id: 'r1', version: 1, status: 'failed', provider: 'muse', provider_used: null, result_key: null, error: 'secret model error' }];
  return [];
}, {}), { apply: (t, _, a) => (a[0]?.raw ? (a[0][0].trim().startsWith('r.client_id') || a[0][0] === '' ? { frag: a.slice(1) } : t(...a)) : { list: a[0] }) }); // a nested fragment is plain data: the real driver merges its values into the parent
const store = { url: (k) => 'https://img.test/' + k };

const h = await findHistory(sql, store, '+91 9173676680', ' Meet360eye@gmail.com ');
assert.deepEqual(h.map((r) => r.id), ['r1', 'r2']);
assert.equal(h[0].token, roomToken('r1'));
assert.equal(h[0].workUrl, 'https://img.test/w/r1');
assert.deepEqual(h[0].generations.map((g) => [g.version, g.status, g.fellBack]), [[2, 'done', true], [1, 'failed', false]]);
assert.equal(h[0].generations[0].resultUrl, 'https://img.test/gen/v2.jpg');
assert.ok(!JSON.stringify(h).includes('secret model error'), 'internal errors are never shown');
assert.deepEqual(h[1].generations, []);
// email is compared in lower case
assert.ok(queries.some((x) => JSON.stringify(x.v).includes('meet360eye@gmail.com')));
// wrong email or phone, or bad input: nothing, and no database question asked for bad input
assert.deepEqual(await findHistory(sql, store, '9173676680', 'someone@else.com'), []);
const n = queries.length;
assert.deepEqual(await findHistory(sql, store, '12345', 'meet360eye@gmail.com'), []);
assert.deepEqual(await findHistory(sql, store, '9173676680', 'not-an-email'), []);
assert.equal(queries.length, n);
console.log('history: all checks passed');
