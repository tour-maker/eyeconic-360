// Leads: one row per client (same mobile + email = same person, however many visits), newest first.
// Clicking a client opens their full history: every visit with its choices, and their rooms with the AI pictures (and prompts).
// CSV export keeps one line per visit (deleted leads are never in it). Admin only.
// Delete: one client (in their panel) or several (tick boxes), after a confirm. It is a soft delete: the client and
// their rooms are hidden at once and can be restored from "Recently deleted" for 30 days, then they are removed for good.
import { useEffect, useMemo, useState } from 'react';
import { deviceLeads, markDeviceLeads, sendPending, type Lead } from '../lead';
import { api, type ClientDesign, type ClientRoom } from './api';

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

type Ask = { how: 'delete' | 'purge'; ids: string[]; what: string } | null;

export function LeadsView({ notify }: { notify(m: string, ok?: boolean): void }) {
  const [server, setServer] = useState<Lead[] | null>(null);
  const [gone, setGone] = useState<(Lead & { deletedAt: string })[]>([]);
  const [days, setDays] = useState(30);
  const [store, setStore] = useState<'database' | 'sheet' | 'file' | 'none' | 'error'>('none');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bin, setBin] = useState(false);          // showing "Recently deleted"
  const [ask, setAsk] = useState<Ask>(null);      // the confirm dialog
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);            // device leads changed
  const load = () => sendPending().then(() => api.leads()).then((r) => { setServer(r.leads); setGone(r.deleted ?? []); setDays(r.restoreDays ?? 30); setStore(r.store); }).catch((e) => { setServer([]); setStore('error'); notify(e.message); });
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const s = q.toLowerCase();
  const match = (l: Lead) => !s || `${l.name} ${l.phone} ${l.email} ${l.room}`.toLowerCase().includes(s);
  const visits = useMemo(() => {
    const m = new Map<string, Visit>(), deadIds = new Set(gone.map((l) => l.id));
    for (const l of server ?? []) m.set(l.id, l);
    for (const l of deviceLeads()) {
      if (l.deletedAt || deadIds.has(l.id)) continue;   // deleted here or on the server: never back as "this device only"
      if (!m.has(l.id) || m.get(l.id)!.updatedAt < l.updatedAt) m.set(l.id, { ...l, only: !m.has(l.id) });
    }
    return [...m.values()].filter(match).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [server, gone, q, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const deletedVisits = useMemo(() => {
    const m = new Map<string, Visit & { deletedAt: string }>();
    for (const l of gone) m.set(l.id, l);
    for (const l of deviceLeads()) if (l.deletedAt && !m.has(l.id) && !(server ?? []).some((x) => x.id === l.id)) m.set(l.id, { ...l, deletedAt: l.deletedAt, only: true });
    return [...m.values()].filter(match);
  }, [server, gone, q, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const clients = useMemo(() => groupClients(visits), [visits]);
  const binClients = useMemo(() => groupClients(deletedVisits).map((c) => ({ ...c, deletedAt: c.visits.map((v) => (v as Visit & { deletedAt: string }).deletedAt).sort().pop()! })).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)), [deletedVisits]);
  const shown = bin ? binClients : clients;
  const client = clients.find((c) => c.key === open);
  useEffect(() => { setPicked(new Set()); }, [bin, q]);
  const idsOf = (keys: Iterable<string>) => { const k = new Set(keys); return shown.filter((c) => k.has(c.key)).flatMap((c) => c.visits.map((v) => v.id)); };
  const toggle = (key: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(key)) n.add(key); return n; });
  const allOn = shown.length > 0 && shown.every((c) => picked.has(c.key));

  /** delete / restore / delete for good, on the server and on this device */
  async function change(how: 'delete' | 'restore' | 'purge', ids: string[], label: string) {
    setBusy(true);
    try {
      const onServer = ids.filter((id) => (how === 'delete' ? (server ?? []) : gone).some((l) => l.id === id));
      if (onServer.length && store !== 'none' && store !== 'error') await api.leadsChange(how, onServer);
      markDeviceLeads(ids, how); setTick((t) => t + 1);
      setPicked(new Set()); setAsk(null); setOpen(null);
      notify(how === 'delete' ? `${label} deleted. You can restore it from Recently deleted for ${days} days.` : how === 'restore' ? `${label} restored.` : `${label} deleted for good.`, true);
      await load();
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  }
  const nameOf = (keys: string[]) => { const list = shown.filter((c) => keys.includes(c.key)); return list.length === 1 ? list[0].name : `${list.length} clients`; };

  const text = { database: 'Stored in the database', sheet: 'Stored in your Google Sheet', file: 'Stored on this computer (leads/leads.json)', none: 'No shared store is set up yet: this shows only leads taken on this device', error: 'The lead store could not be read: showing leads taken on this device' }[store];
  return (
    <div className="view leads" data-testid="leads">
      <div className="leads-bar">
        <h2>{bin ? <>Recently deleted · {binClients.length}</> : <>Clients · {clients.length}</>}</h2>
        <span className="hint">{bin ? `Restore within ${days} days; after that they are removed for good.` : `${visits.length} ${visits.length === 1 ? 'visit' : 'visits'}`}</span>
        {!bin && <span className={`store-badge${store === 'database' || store === 'sheet' || store === 'file' ? ' local' : ''}`}>{text}</span>}
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        {picked.size > 0 && (bin
          ? <>
              <button className="abtn" disabled={busy} data-testid="leads-restore" onClick={() => void change('restore', idsOf(picked), nameOf([...picked]))}>Restore ({picked.size})</button>
              <button className="abtn danger" disabled={busy} data-testid="leads-purge" onClick={() => setAsk({ how: 'purge', ids: idsOf(picked), what: nameOf([...picked]) })}>Delete for good ({picked.size})</button>
            </>
          : <button className="abtn danger" disabled={busy} data-testid="leads-delete" onClick={() => setAsk({ how: 'delete', ids: idsOf(picked), what: nameOf([...picked]) })}>Delete ({picked.size})</button>)}
        <button className="abtn" data-testid="leads-bin" onClick={() => setBin(!bin)}>{bin ? '← Back to clients' : `Recently deleted${gone.length || deletedVisits.length ? ` · ${binClients.length}` : ''}`}</button>
        {!bin && <button className="abtn" onClick={() => void load()}>Refresh</button>}
        {!bin && <button className="abtn primary" disabled={!visits.length} data-testid="leads-csv" title="One line per visit; deleted leads are left out" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([toCsv(visits)], { type: 'text/csv;charset=utf-8' }));
          a.download = `360eye-leads-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }}>Export CSV</button>}
      </div>
      <div className="leads-scroll">
        <table>
          <thead><tr>
            <th className="pick"><input type="checkbox" aria-label="Select all" data-testid="leads-all" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((c) => c.key)))} /></th>
            <th>Name</th><th>Mobile</th><th>Email</th><th>Visits</th><th>{bin ? 'Deleted' : 'Latest choices'}</th><th>{bin ? '' : 'Last seen'}</th>
          </tr></thead>
          <tbody>
            {shown.map((c) => {
              const latest = c.visits.find((v) => v.choices.length);
              const pick = <td className="pick" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${c.name}`} data-testid="lead-pick" checked={picked.has(c.key)} onChange={() => toggle(c.key)} /></td>;
              if (bin) return (
                <tr key={c.key} data-testid="deleted-row">
                  {pick}
                  <td><b>{c.name}</b>{c.only && <span className="hint"> · this device only</span>}</td><td>{c.phone}</td><td>{c.email}</td><td>{c.visits.length}</td>
                  <td>{when((c as typeof c & { deletedAt: string }).deletedAt)}</td>
                  <td><button className="abtn" disabled={busy} data-testid="lead-restore" onClick={() => void change('restore', c.visits.map((v) => v.id), c.name)}>Restore</button></td>
                </tr>
              );
              return (
                <tr key={c.key} data-testid="lead-row" className="client-row" tabIndex={0} onClick={() => setOpen(c.key)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(c.key); }}>
                  {pick}
                  <td><b>{c.name}</b>{c.only && <span className="hint"> · this device only</span>}</td><td>{c.phone}</td><td>{c.email}</td>
                  <td>{c.visits.length}</td>
                  <td>{latest ? <>{latest.room && <span className="hint">{latest.room} · </span>}{latest.choices.length} {latest.choices.length === 1 ? 'choice' : 'choices'}<ul>{latest.choices.slice(0, 3).map((x) => <li key={x}>{x}</li>)}{latest.choices.length > 3 && <li className="hint">+{latest.choices.length - 3} more</li>}</ul></> : '–'}</td>
                  <td>{when(c.last)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {server && !shown.length && <p className="hint center-pad">{bin ? 'Nothing was deleted recently.' : 'No leads yet.'}</p>}
      </div>
      {client && <ClientPanel client={client} onClose={() => setOpen(null)} onDelete={() => setAsk({ how: 'delete', ids: client.visits.map((v) => v.id), what: client.name })} />}
      {ask && (
        <div className="confirm-layer" data-testid="confirm">
          <div className="client-dim" onClick={() => !busy && setAsk(null)} />
          <div className="confirm-box" role="alertdialog" aria-label="Confirm">
            <h3>{ask.how === 'delete' ? `Delete ${ask.what}?` : `Delete ${ask.what} for good?`}</h3>
            <p>{ask.how === 'delete'
              ? `${ask.ids.length} ${ask.ids.length === 1 ? 'visit' : 'visits'} and their rooms are hidden at once (also from the CSV). You can restore them from Recently deleted for ${days} days.`
              : 'This cannot be undone: the details, rooms and pictures are removed.'}</p>
            <div className="confirm-btns">
              <button className="abtn" disabled={busy} onClick={() => setAsk(null)} data-testid="confirm-cancel">Cancel</button>
              <button className="abtn danger" disabled={busy} onClick={() => void change(ask.how, ask.ids, ask.what)} data-testid="confirm-ok">{ask.how === 'delete' ? 'Delete' : 'Delete for good'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** A client's full history: their details, every visit, and their rooms with AI pictures (loaded from the server). */
function ClientPanel({ client, onClose, onDelete }: { client: Client; onClose(): void; onDelete(): void }) {
  const [rooms, setRooms] = useState<ClientRoom[] | null>(null);
  const [designs, setDesigns] = useState<ClientDesign[]>([]);
  const [err, setErr] = useState('');
  const [big, setBig] = useState<string | null>(null);
  useEffect(() => {
    setRooms(null); setErr(''); setDesigns([]);
    api.clientHistory(client.phone, client.email, client.visits.map((v) => v.id)).then((r) => { setRooms(r.rooms); setDesigns(r.designs ?? []); if (r.error) setErr(r.error); }).catch((e) => { setRooms([]); setErr(e.message); });
  }, [client.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[data-testid=confirm]')) (big ? setBig(null) : onClose()); };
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
          <div className="cp-btns">
            <button className="abtn danger" onClick={onDelete} data-testid="client-delete">Delete client</button>
            <button className="abtn" onClick={onClose} aria-label="Close">Close</button>
          </div>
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

        <section data-testid="client-designs">
          <h4>Designs</h4>
          {rooms && !designs.length && <p className="hint">No designs synced from the visitor's device yet.</p>}
          {designs.map((d) => {
            const changes = Object.keys(d.data?.choices ?? {}).length, vers = d.data?.versions ?? [], drawn = d.data?.drawn?.length ?? 0;
            return (
              <div className="client-visit" key={d.clientId + d.roomKey} data-testid="client-design">
                <b>{d.roomName || d.roomKey}</b>
                <span className="hint"> · {changes} {changes === 1 ? 'change' : 'changes'} · {vers.length} {vers.length === 1 ? 'version' : 'versions'}{drawn ? ` · ${drawn} drawn ${drawn === 1 ? 'area' : 'areas'}` : ''} · last change {when(d.updatedAt)}</span>
                {vers.length > 0 && <p className="hint">{vers.map((v) => v.label).filter(Boolean).join(' · ')}</p>}
              </div>
            );
          })}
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
