// Leads: every visitor who left their details, newest first, with CSV export. Admin only.
import { useEffect, useMemo, useState } from 'react';
import { deviceLeads, sendPending, type Lead } from '../lead';
import { api } from './api';

const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
export const toCsv = (rows: Lead[]) => '﻿' + [['Name', 'Mobile', 'Email', 'Room', 'Choices', 'Consent', 'First seen', 'Last change'].map(cell).join(','), ...rows.map((l) => [l.name, l.phone, l.email, l.room, l.choices.join(' | '), 'Yes', l.createdAt, l.updatedAt].map(cell).join(','))].join('\r\n') + '\r\n';

export function LeadsView({ notify }: { notify(m: string, ok?: boolean): void }) {
  const [server, setServer] = useState<Lead[] | null>(null);
  const [store, setStore] = useState<'database' | 'sheet' | 'file' | 'none' | 'error'>('none');
  const [q, setQ] = useState('');
  const load = () => sendPending().then(() => api.leads()).then((r) => { setServer(r.leads); setStore(r.store); }).catch((e) => { setServer([]); setStore('error'); notify(e.message); });
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => {
    const m = new Map<string, Lead & { only?: boolean }>();
    for (const l of server ?? []) m.set(l.id, l);
    for (const l of deviceLeads()) if (!m.has(l.id) || m.get(l.id)!.updatedAt < l.updatedAt) m.set(l.id, { ...l, only: !m.has(l.id) });
    const s = q.toLowerCase();
    return [...m.values()].filter((l) => !s || `${l.name} ${l.phone} ${l.email} ${l.room}`.toLowerCase().includes(s)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [server, q]);
  const text = { database: 'Stored in the database', sheet: 'Stored in your Google Sheet', file: 'Stored on this computer (leads/leads.json)', none: 'No shared store is set up yet: this shows only leads taken on this device', error: 'The lead store could not be read: showing leads taken on this device' }[store];
  return (
    <div className="view leads" data-testid="leads">
      <div className="leads-bar">
        <h2>Leads · {rows.length}</h2>
        <span className={`store-badge${store === 'database' || store === 'sheet' || store === 'file' ? ' local' : ''}`}>{text}</span>
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        <button className="abtn" onClick={() => void load()}>Refresh</button>
        <button className="abtn primary" disabled={!rows.length} data-testid="leads-csv" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
          a.download = `360eye-leads-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }}>Export CSV</button>
      </div>
      <div className="leads-scroll">
        <table>
          <thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Room</th><th>Choices</th><th>Time</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} data-testid="lead-row">
                <td>{l.name}{l.only && <span className="hint"> · this device only</span>}</td><td>{l.phone}</td><td>{l.email}</td><td>{l.room || '–'}</td>
                <td>{l.choices.length ? <ul>{l.choices.map((c) => <li key={c}>{c}</li>)}</ul> : '–'}</td>
                <td>{new Date(l.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {server && !rows.length && <p className="hint center-pad">No leads yet.</p>}
      </div>
    </div>
  );
}
