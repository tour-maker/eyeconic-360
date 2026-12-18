// Throwaway Postgres for tests: an in-memory PGlite (dev dependency) on a local port, with web/db/schema.sql and every
// migration applied. The real server then connects with its normal driver:
//   node tests/pglite-server.mjs 5439      -> DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5439/postgres
// Prints "ready" when it accepts connections. Nothing is kept on disk.
// PGlite is one session, so this small wire server lets one client connection at a time run a whole batch (up to its
// Sync / Flush / Query), and keeps it exclusive while a transaction is open. (@electric-sql/pglite-socket interleaves single
// messages of several connections, which mixes up the server's connection pool now and then.)
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PGlite } from '../web/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../web/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';

const port = Number(process.argv[2] || 5439);
const DB = fileURLToPath(new URL('../web/db/', import.meta.url)); // was .pathname (breaks on Windows)
const db = await PGlite.create({ extensions: { pgcrypto } });
await db.exec(readFileSync(DB + 'schema.sql', 'utf8'));
for (const f of readdirSync(DB + 'migrations').filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(DB + 'migrations/' + f, 'utf8'));

// one owner at a time
let owner = null; const waiters = [];
const acquire = (id) => (owner === id ? Promise.resolve() : owner === null ? ((owner = id), Promise.resolve()) : new Promise((ok) => waiters.push({ id, ok })));
const release = () => { const n = waiters.shift(); owner = n ? n.id : null; n?.ok(); };

/** messages of a backend reply, without the first ParseComplete ('1') */
function dropParseComplete(out) {
  for (let i = 0; i + 5 <= out.length; ) {
    const len = out.readInt32BE(i + 1) + 1;
    if (out[i] === 0x31) return Buffer.concat([out.subarray(0, i), out.subarray(i + len)]);
    i += len;
  }
  return out;
}

// The startup reply is made here: a startup message sent to PGlite in the middle of another connection's batch breaks it.
const msg = (type, body) => { const b = Buffer.alloc(5 + body.length); b.write(type, 0, 'latin1'); b.writeInt32BE(4 + body.length, 1); body.copy(b, 5); return b; };
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const param = (k, v) => msg('S', Buffer.from(`${k}\0${v}\0`));
const HELLO = Buffer.concat([
  msg('R', int32(0)),
  param('server_version', '17.4'), param('server_encoding', 'UTF8'), param('client_encoding', 'UTF8'), param('DateStyle', 'ISO, MDY'),
  param('integer_datetimes', 'on'), param('standard_conforming_strings', 'on'), param('TimeZone', 'UTC'), param('IntervalStyle', 'postgres'),
  msg('K', Buffer.concat([int32(1), int32(1)])), msg('Z', Buffer.from('I')),
]);

let nextId = 1;
const server = createServer((sock) => {
  const id = nextId++;
  // parses: unnamed Parses described but not run yet. postgres.js sends Parse + Describe, then later (possibly after
  // other queries, pipelined) Bind + Execute of that statement; another connection may have parsed in between, so the
  // Parse is sent again with its Bind (and its ParseComplete taken out of the reply).
  let buf = Buffer.alloc(0), started = false, batch = [], chain = Promise.resolve(), closed = false;
  const parses = [];
  const run = (msgs) => (chain = chain.then(async () => {
    if (closed) return;
    const types = msgs.map((m) => String.fromCharCode(m[0])).join('');
    const parse = msgs.find((m) => m[0] === 0x50 && m[5] === 0);
    if (parse && !types.includes('E')) parses.push(parse);
    const replay = types[0] === 'B' ? parses.shift() : null;
    await acquire(id);
    try {
      let out = Buffer.from(await db.execProtocolRaw(Buffer.concat(replay ? [replay, ...msgs] : msgs)));
      if (replay) out = dropParseComplete(out);
      if (process.env.PGDEBUG) { let t = ''; for (let i = 0; i + 5 <= out.length; i += out.readInt32BE(i + 1) + 1) t += String.fromCharCode(out[i]); console.log(id, types, replay ? 'replay' : '', out.length, t, t.includes('E') ? out.toString('latin1').replace(/[^ -~]/g, '.').slice(0, 300) : ''); }
      if (!closed && out.length) sock.write(out);
    } finally {
      if (!db.isInTransaction()) release();
    }
  }).catch((e) => { console.error('pglite:', e.message); sock.destroy(); }));
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (!started) {
        if (buf.length < 8) return;
        const len = buf.readInt32BE(0);
        if (buf.length < len) return;
        const msg = buf.subarray(0, len); buf = buf.subarray(len);
        if (len === 8 && msg.readInt32BE(4) === 80877103) { sock.write('N'); continue; } // no SSL
        started = true; sock.write(HELLO); continue;
      }
      if (buf.length < 5) return;
      const len = buf.readInt32BE(1) + 1;
      if (buf.length < len) return;
      const msg = Buffer.from(buf.subarray(0, len)); buf = buf.subarray(len);
      const type = String.fromCharCode(msg[0]);
      if (type === 'X') { sock.end(); return; }
      batch.push(msg);
      if (type === 'S' || type === 'Q' || type === 'H' || type === 'p') { run(batch); batch = []; }
    }
  });
  const gone = () => {
    if (closed) return; closed = true;
    chain = chain.then(async () => {
      if (owner === id) { if (db.isInTransaction()) await db.exec('rollback').catch(() => {}); release(); }
      const i = waiters.findIndex((w) => w.id === id); if (i >= 0) waiters.splice(i, 1);
    });
  };
  sock.on('close', gone); sock.on('error', gone);
});
server.listen(port, '127.0.0.1', () => console.log('ready'));
const stop = async () => { server.close(); await db.close().catch(() => {}); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
