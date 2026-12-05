// Leads: one row per client (same mobile + email = same person, however many visits), newest first.
// Clicking a client opens their full history: every visit with its choices, and their rooms with the AI pictures (and prompts).
// CSV export keeps one line per visit. Admin only.
import { useEffect, useMemo, useState } from 'react';
import { deviceLeads, sendPending, type Lead } from '../lead';
import { api, type ClientRoom } from './api';

const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
export const toCsv = (rows: Lead[]) => '﻿' + [['Name', 'Mobile', 'Email', 'Room', 'Choices', 'Consent', 'First seen', 'Last change'].map(cell).join(','), ...rows.map((l) => [l.name, l.phone, l.email, l.room, l.choices.join(' | '), 'Yes', l.createdAt, l.updatedAt].map(cell).join(','))].join('\r\n') + '\r\n';

type Visit = Lead & { only?: boolean };
export interface Client { key: string; name: string; phone: string; email: string; visits: Visit[]; first: string; last: string; only: boolean }

/** Same person = same mobile (last 10 digits) and same email (any case). Visits newest first. */
export function groupClients(visits: Visit[]): Client[] {
  const m = new Map<string, Client>();
  for (const v of visits) {
    const key = `${String(v.phone).replace(/\D/g, '').slice(-10)}|${String(v.email).trim().toLowerCase()}`;
    const c = m.get(key) ?? { key, name: v.name, phone: v.phone, email: v.email, visits: [], first: v.createdAt, last: v.createdAt, only: true };
    c.visits.push(v);
    if (v.createdAt < c.first) c.first = v.createdAt;
    if (v.createdAt >= c.last) { c.last = v.createdAt; c.name = v.name; }
    c.only &&= !!v.only;
    m.set(key, c);
  }
  for (const c of m.values()) c.visits.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...m.values()].sort((a, b) => b.last.localeCompare(a.last));
}

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const ROOM_NAME: Record<string, string> = { living_room: 'Living room', bedroom: 'Bedroom', kitchen: 'Kitchen', bathroom: 'Bathroom', dining_room: 'Dining room', balcony: 'Balcony', other: 'Other room' };

export function LeadsView({ notify }: { notify(m: string, ok?: boolean): void }) {
  const [server, setServer] = useState<Lead[] | null>(null);
  const [store, setStore] = useState<'database' | 'sheet' | 'file' | 'none' | 'error'>('none');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const load = () => sendPending().then(() => api.leads()).then((r) => { setServer(r.leads); setStore(r.store); }).catch((e) => { setServer([]); setStore('error'); notify(e.message); });
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const visits = useMemo(() => {
    const m = new Map<string, Visit>();
    for (const l of server ?? []) m.set(l.id, l);
    for (const l of deviceLeads()) if (!m.has(l.id) || m.get(l.id)!.updatedAt < l.updatedAt) m.set(l.id, { ...l, only: !m.has(l.id) });
    const s = q.toLowerCase();
    return [...m.values()].filter((l) => !s || `${l.name} ${l.phone} ${l.email} ${l.room}`.toLowerCase().includes(s)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [server, q]);
  const clients = useMemo(() => groupClients(visits), [visits]);
  const client = clients.find((c) => c.key === open);
  const text = { database: 'Stored in the database', sheet: 'Stored in your Google Sheet', file: 'Stored on this computer (leads/leads.json)', none: 'No shared store is set up yet: this shows only leads taken on this device', error: 'The lead store could not be read: showing leads taken on this device' }[store];
  return (
    <div className="view leads" data-testid="leads">
      <div className="leads-bar">
        <h2>Clients · {clients.length}</h2>
        <span className="hint">{visits.length} {visits.length === 1 ? 'visit' : 'visits'}</span>
        <span className={`store-badge${store === 'database' || store === 'sheet' || store === 'file' ? ' local' : ''}`}>{text}</span>
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        <button className="abtn" onClick={() => void load()}>Refresh</button>
        <button className="abtn primary" disabled={!visits.length} data-testid="leads-csv" title="One line per visit" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([toCsv(visits)], { type: 'text/csv;charset=utf-8' }));
          a.download = `360eye-leads-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }}>Export CSV</button>
      </div>
      <div className="leads-scroll">
        <table>
          <thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Visits</th><th>Latest choices</th><th>Last seen</th></tr></thead>
          <tbody>
            {clients.map((c) => {
              const latest = c.visits.find((v) => v.choices.length);
              return (
                <tr key={c.key} data-testid="lead-row" className="client-row" tabIndex={0} onClick={() => setOpen(c.key)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(c.key); }}>
                  <td><b>{c.name}</b>{c.only && <span className="hint"> · this device only</span>}</td><td>{c.phone}</td><td>{c.email}</td>
                  <td>{c.visits.length}</td>
                  <td>{latest ? <>{latest.room && <span className="hint">{latest.room} · </span>}{latest.choices.length} {latest.choices.length === 1 ? 'choice' : 'choices'}<ul>{latest.choices.slice(0, 3).map((x) => <li key={x}>{x}</li>)}{latest.choices.length > 3 && <li className="hint">+{latest.choices.length - 3} more</li>}</ul></> : '–'}</td>
                  <td>{when(c.last)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {server && !clients.length && <p className="hint center-pad">No leads yet.</p>}
      </div>
      {client && <ClientPanel client={client} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** A client's full history: their details, every visit, and their rooms with AI pictures (loaded from the server). */
function ClientPanel({ client, onClose }: { client: Client; onClose(): void }) {
  const [rooms, setRooms] = useState<ClientRoom[] | null>(null);
  const [err, setErr] = useState('');
  const [big, setBig] = useState<string | null>(null);
  useEffect(() => {
    setRooms(null); setErr('');
    api.clientHistory(client.phone, client.email).then((r) => setRooms(r.rooms)).catch((e) => { setRooms([]); setErr(e.message); });
  }, [client.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') (big ? setBig(null) : onClose()); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });
  const pics = rooms?.reduce((n, r) => n + r.generations.filter((g) => g.status === 'done').length, 0) ?? 0;
  return (
    <div className="client-layer" data-testid="client-panel">
      <div className="client-dim" onClick={onClose} />
      <aside className="client-panel" role="dialog" aria-label={`History of ${client.name}`}>
        <header>
          <div>
            <h3>{client.name}</h3>
            <p className="hint">{client.phone} · {client.email}</p>
            <p className="hint">{client.visits.length} {client.visits.length === 1 ? 'visit' : 'visits'} · first {when(client.first)} · last {when(client.last)}{rooms ? ` · ${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} · ${pics} AI ${pics === 1 ? 'picture' : 'pictures'}` : ''}</p>
          </div>
          <button className="abtn" onClick={onClose} aria-label="Close">Close</button>
        </header>

        <section>
          <h4>Rooms and AI pictures</h4>
          {!rooms && <p className="hint">Loading…</p>}
          {err && <p className="hint">{err}</p>}
          {rooms && !rooms.length && !err && <p className="hint">No rooms saved for this client yet.</p>}
          {rooms?.map((r) => (
            <div className="client-room" key={r.id} data-testid="client-room">
              <div className="cr-head">
                <img src={r.workUrl} alt="" onClick={() => setBig(r.workUrl)} />
                <div>
                  <b>{r.source === 'upload' ? 'Own photo' : `Sample room${r.demoRoom ? ` (${r.demoRoom})` : ''}`}{r.roomType ? ` · ${ROOM_NAME[r.roomType] ?? r.roomType}` : ''}</b>
                  <p className="hint">{when(r.createdAt)} · {r.generations.length} {r.generations.length === 1 ? 'picture' : 'pictures'} · <a href={r.originalUrl} target="_blank" rel="noopener noreferrer">original</a></p>
                </div>
              </div>
              <div className="cr-gens">
                {r.generations.slice().sort((a, b) => a.version - b.version).map((g) => (
                  <div className="cr-gen" key={g.id}>
                    {g.resultUrl ? <img src={g.resultUrl} alt={`AI ${g.version}`} onClick={() => setBig(g.resultUrl)} /> : <div className="cr-none">{g.status}</div>}
                    <b>AI {g.version}</b>
                    <p className="hint">{g.providerUsed ?? g.provider}{g.secs ? ` · ${g.secs}s` : ''} · {when(g.createdAt)}</p>
                    {!!g.changes?.length && <ul>{g.changes.map((c, i) => <li key={i}>{c.hex && <i className="sw" style={{ background: c.hex }} />}<b>{c.label}</b> {c.line}</li>)}</ul>}
                    {g.customText && <p className="hint">Note: “{g.customText}”</p>}
                    {g.status === 'failed' && g.error && <p className="hint err">Failed: {g.error.slice(0, 200)}</p>}
                    {g.prompt && <details><summary>Prompt</summary><pre>{g.prompt}</pre></details>}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section>
          <h4>Visits</h4>
          {client.visits.map((v) => (
            <div className="client-visit" key={v.id}>
              <b>{when(v.createdAt)}</b>{v.room && <span className="hint"> · {v.room}</span>}{v.name !== client.name && <span className="hint"> · as “{v.name}”</span>}
              {v.choices.length ? <ul>{v.choices.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="hint">No choices saved on this visit.</p>}
            </div>
          ))}
        </section>
      </aside>
      {big && <div className="client-big" onClick={() => setBig(null)}><img src={big} alt="" /></div>}
    </div>
  );
}
