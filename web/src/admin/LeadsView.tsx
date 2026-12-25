// Leads: one row per client (same mobile + email = same person, however many visits), newest first.
// Clicking a client opens their full history: every visit with its choices, and their rooms with the AI pictures (and prompts).
// CSV export keeps one line per visit (deleted leads are never in it). Admin only.
// Delete: one client (in their panel) or several (tick boxes), after a confirm. It is a soft delete: the client and
// their rooms are hidden at once and can be restored from "Recently deleted" for 30 days, then they are removed for good.
import { useEffect, useMemo, useState } from 'react';
import { deviceLeads, markDeviceLeads, sendPending, type Lead } from '../lead';
import { api, type ClientDesign, type ClientRoom, type LeadScore, type Score } from './api';
import { KitSection } from './KitSection';
import { tierName } from '../tier';
import { ActionMenu, useNarrow, type ActionItem } from './ActionMenu';

/** wa.me wants the number with its country code: a bare 10-digit Indian mobile gets 91 in front */
const waNumber = (phone: string) => { const n = String(phone).replace(/\D/g, ''); return n.length === 10 ? `91${n}` : n; };
const download = (name: string, text: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
/** distinct rooms named over a client's visits */
const roomCount = (c: Client) => new Set(c.visits.map((v) => v.room).filter(Boolean)).size;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
// Lead scoring (Hot / Warm / Cold, set by staff in the studio) and the staff member who took the lead; the CSV is built here.
export const SCORE_NAME: Record<Score, string> = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };
const SCORE_RANK: Record<string, number> = { hot: 0, warm: 1, cold: 2 };
const scoreName = (v?: Score | null) => (v ? SCORE_NAME[v] ?? v : '');
export const toCsv = (rows: (Lead & LeadScore)[]) => '\ufeff' + [['Name', 'Mobile', 'Email', 'Room', 'Choices', 'Consent', 'First seen', 'Last change', 'Budget', 'Room sizes', 'Score', 'Score note', 'Suggested score', 'Scored at', 'Staff name', 'Staff email'].map(cell).join(','), ...rows.map((l) => [l.name, l.phone, l.email, l.room, l.choices.join(' | '), 'Yes', l.createdAt, l.updatedAt, tierName(l.budget), (l.sizes ?? []).join(' | '), scoreName(l.score), l.scoreNote ?? '', scoreName(l.scoreSuggested), l.scoredAt ?? '', l.staffName ?? '', l.staffEmail ?? ''].map(cell).join(','))].join('\r\n') + '\r\n';

type Visit = Lead & LeadScore & { only?: boolean };
/** the client's score = the newest visit with a score; staff = the newest visit with a staff member */
export const scoreOf = (c: Client) => c.visits.find((v) => v.score) ?? null;
// GUEST ACCESS: a guest's own lead (live-demo QR): the owner's role is 'guest' or the source says so; qr = came through ?src=qr
export const guestOf = (c: Client) => { const v = c.visits.find((x) => x.staffRole === 'guest' || x.source === 'Live demo QR'); return v ? { qr: c.visits.some((x) => x.ref === 'qr') } : null; };
export function GuestTag({ c }: { c: Client }) { const g = guestOf(c); return g ? <span className="tag guest-tag" data-testid="lead-guest">{g.qr ? 'Guest · QR' : 'Guest'}</span> : null; }
export const staffOf = (c: Client) => { const v = c.visits.find((x) => x.staffName || x.staffEmail); return v ? v.staffName || v.staffEmail || null : null; };
export function ScoreTag({ score }: { score?: Score | null }) {
  return <span className={`score-tag ${score ?? 'none'}`} data-testid="lead-score" data-score={score ?? 'none'}>{score ? SCORE_NAME[score] ?? score : 'Not scored'}</span>;
}
type ScoreFilter = 'all' | Score | 'none';
type Sort = 'newest' | 'oldest' | 'score' | 'staff';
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
  const [server, setServer] = useState<Visit[] | null>(null);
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
  const [fScore, setFScore] = useState<ScoreFilter>('all');
  const [fStaff, setFStaff] = useState('all');
  const [fFrom, setFFrom] = useState<'all' | 'guest' | 'staff'>('all');   // GUEST ACCESS
  const [sort, setSort] = useState<Sort>('newest');
  /** phones: staff / sort sit in a Filters sheet, rows are cards */
  const narrow = useNarrow(700);
  const [sheet, setSheet] = useState(false);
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
  const allClients = useMemo(() => groupClients(visits), [visits]);
  const staffNames = useMemo(() => [...new Set(allClients.map(staffOf).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b)), [allClients]);
  const clients = useMemo(() => {
    const out = allClients.filter((c) => {
      const sc = scoreOf(c)?.score ?? null, st = staffOf(c);
      // was: return (fScore === 'all' || (fScore === 'none' ? !sc : sc === fScore)) && (fStaff === 'all' || st === fStaff);
      return (fScore === 'all' || (fScore === 'none' ? !sc : sc === fScore)) && (fStaff === 'all' || st === fStaff)
        && (fFrom === 'all' || (fFrom === 'guest') === !!guestOf(c));
    });
    const byLast = (a: Client, b: Client) => b.last.localeCompare(a.last);
    if (sort === 'oldest') out.sort((a, b) => a.last.localeCompare(b.last));
    else if (sort === 'score') out.sort((a, b) => (SCORE_RANK[scoreOf(a)?.score ?? ''] ?? 3) - (SCORE_RANK[scoreOf(b)?.score ?? ''] ?? 3) || byLast(a, b));
    else if (sort === 'staff') out.sort((a, b) => { const x = staffOf(a), y = staffOf(b); return x && y ? x.localeCompare(y) || byLast(a, b) : x ? -1 : y ? 1 : byLast(a, b); });
    else out.sort(byLast);
    return out;
  }, [allClients, fScore, fStaff, fFrom, sort]);
  // the CSV follows the filters (one line per visit of the clients shown)
  const csvVisits = useMemo(() => clients.flatMap((c) => c.visits), [clients]);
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

  /** the "⋯" actions of one client: open, call, WhatsApp, email, CSV of this client, delete */
  const clientActions = (c: Client): ActionItem[] => [
    { label: 'Open history', testId: 'lead-act-open', onClick: () => setOpen(c.key) },
    { label: `Call ${c.phone}`, testId: 'lead-act-call', href: `tel:${String(c.phone).replace(/[^\d+]/g, '')}`, hidden: !c.phone },
    { label: 'WhatsApp', testId: 'lead-act-whatsapp', href: `https://wa.me/${waNumber(c.phone)}`, hidden: !c.phone },
    { label: 'Email', testId: 'lead-act-email', href: `mailto:${c.email}`, hidden: !c.email },
    { label: 'Export CSV (this client)', testId: 'lead-act-csv', onClick: () => download(`360eye-lead-${c.name.replace(/[^\w]+/g, '-').toLowerCase() || 'client'}.csv`, toCsv(c.visits)) },
    { label: 'Delete client', testId: 'lead-act-delete', danger: true, disabled: busy, onClick: () => setAsk({ how: 'delete', ids: c.visits.map((v) => v.id), what: c.name }) },
  ];
  const binActions = (c: Client): ActionItem[] => [
    { label: 'Restore', testId: 'lead-act-restore', disabled: busy, onClick: () => void change('restore', c.visits.map((v) => v.id), c.name) },
    { label: 'Delete for good', testId: 'lead-act-purge', danger: true, disabled: busy, onClick: () => setAsk({ how: 'purge', ids: c.visits.map((v) => v.id), what: c.name }) },
  ];
  const activeFilters = (fStaff !== 'all' ? 1 : 0) + (sort !== 'newest' ? 1 : 0);
  const text = { database: 'Stored in the database', sheet: 'Stored in your Google Sheet', file: 'Stored on this computer (leads/leads.json)', none: 'No shared store is set up yet: this shows only leads taken on this device', error: 'The lead store could not be read: showing leads taken on this device' }[store];
  return (
    <div className={`view leads${narrow ? ' narrow' : ''}`} data-testid="leads">
      <div className={`leads-bar${narrow ? ' compact' : ''}`}>
        <h2>{bin ? <>Recently deleted · {binClients.length}</> : <>Clients · {clients.length}</>}</h2>
        <span className="hint">{bin ? `Restore within ${days} days; after that they are removed for good.` : `${visits.length} ${visits.length === 1 ? 'visit' : 'visits'}`}</span>
        {!bin && <span className={`store-badge${store === 'database' || store === 'sheet' || store === 'file' ? ' local' : ''}`}>{text}</span>}
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        {narrow && !bin && <button type="button" className={`abtn lb-filters${sheet ? ' active' : ''}`} aria-expanded={sheet} aria-controls="leads-more-filters" onClick={() => setSheet(!sheet)} data-testid="leads-filters-toggle">Filters{activeFilters ? ` · ${activeFilters}` : ''}</button>}
        {picked.size > 0 && (bin
          ? <>
              <button className="abtn" disabled={busy} data-testid="leads-restore" onClick={() => void change('restore', idsOf(picked), nameOf([...picked]))}>Restore ({picked.size})</button>
              <button className="abtn danger" disabled={busy} data-testid="leads-purge" onClick={() => setAsk({ how: 'purge', ids: idsOf(picked), what: nameOf([...picked]) })}>Delete for good ({picked.size})</button>
            </>
          : <button className="abtn danger" disabled={busy} data-testid="leads-delete" onClick={() => setAsk({ how: 'delete', ids: idsOf(picked), what: nameOf([...picked]) })}>Delete ({picked.size})</button>)}
        {(!narrow || bin) && <button className="abtn lb-bin" data-testid="leads-bin" onClick={() => setBin(!bin)}>{bin ? '← Back to clients' : `Recently deleted${gone.length || deletedVisits.length ? ` · ${binClients.length}` : ''}`}</button>}
        {!bin && !narrow && <button className="abtn" onClick={() => void load()}>Refresh</button>}
        {!bin && <button className="abtn primary lb-csv" disabled={!csvVisits.length} data-testid="leads-csv" title="One line per visit of the clients shown; deleted leads are left out" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([toCsv(csvVisits)], { type: 'text/csv;charset=utf-8' }));
          a.download = `360eye-leads-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }}>{narrow ? 'CSV' : 'Export CSV'}</button>}
        {narrow && !bin && <span className="lb-more"><ActionMenu testId="leads-more" label="More" items={[
          { label: `Recently deleted${binClients.length ? ` · ${binClients.length}` : ''}`, testId: 'leads-bin-menu', onClick: () => setBin(true) },
          { label: 'Refresh', testId: 'leads-refresh', onClick: () => void load() },
          { label: text, disabled: true },
        ]} /></span>}
      </div>
      {!bin && <div className="leads-filters" data-testid="leads-filters">
        <div className="chips" role="group" aria-label="Filter by score">
          <span className="hint">Score</span>
          {(['all', 'hot', 'warm', 'cold', 'none'] as const).map((k) => (
            <button key={k} type="button" className={`chip${fScore === k ? ' on' : ''}${k !== 'all' ? ` s-${k}` : ''}`} aria-pressed={fScore === k} data-testid={`score-filter-${k}`} onClick={() => setFScore(k)}>
              {k === 'all' ? 'All' : k === 'none' ? 'Not scored' : SCORE_NAME[k]}
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Filter by where the lead came from" data-testid="from-filter">
          <span className="hint">From</span>
          {(['all', 'guest', 'staff'] as const).map((k) => (
            <button key={k} type="button" className={`chip${fFrom === k ? ' on' : ''}`} aria-pressed={fFrom === k} data-testid={`from-filter-${k}`} onClick={() => setFFrom(k)}>
              {k === 'all' ? 'All' : k === 'guest' ? 'Guests' : 'Showroom'}
            </button>
          ))}
        </div>
        <div className="lf-more" id="leads-more-filters" hidden={narrow && !sheet} data-testid="leads-more-filters">
        <label className="lf-sel">Staff
          <select value={fStaff} onChange={(e) => setFStaff(e.target.value)} data-testid="staff-filter">
            <option value="all">All</option>
            {staffNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="lf-sel">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} data-testid="leads-sort">
            <option value="newest">Newest</option><option value="oldest">Oldest</option><option value="score">Score (Hot first)</option><option value="staff">Staff name</option>
          </select>
        </label>
        {narrow && <button type="button" className="abtn" onClick={() => setSheet(false)} data-testid="leads-filters-done">Done</button>}
        </div>
      </div>}
      <div className="leads-scroll">
        {narrow ? (
          <ul className="lead-cards" data-testid="lead-cards">
            {shown.map((c) => {
              const pick = <input type="checkbox" className="lc-pick" aria-label={`Select ${c.name}`} data-testid="lead-pick" checked={picked.has(c.key)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.key)} />;
              const rooms = roomCount(c), staff = staffOf(c);
              if (bin) return (
                <li key={c.key} className="lead-card" data-testid="deleted-row">
                  {pick}
                  <div className="lc-main">
                    <div className="lc-top"><b>{c.name}</b></div>
                    <div className="lc-line">{c.phone}{c.only && <span className="hint"> · this device only</span>}</div>
                    <div className="lc-line hint">Deleted {day((c as typeof c & { deletedAt: string }).deletedAt)} · {c.visits.length} {c.visits.length === 1 ? 'visit' : 'visits'}</div>
                  </div>
                  <ActionMenu testId="lead-menu" label={`Actions for ${c.name}`} items={binActions(c)} />
                </li>
              );
              return (
                <li key={c.key} className="lead-card client-row" data-testid="lead-row" tabIndex={0} onClick={() => setOpen(c.key)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(c.key); }}>
                  {pick}
                  <div className="lc-main">
                    <div className="lc-top"><b>{c.name}</b><GuestTag c={c} /><ScoreTag score={scoreOf(c)?.score} /></div>
                    <div className="lc-line">{c.phone ? <a href={`tel:${String(c.phone).replace(/[^\d+]/g, '')}`} onClick={(e) => e.stopPropagation()} data-testid="lead-phone">{c.phone}</a> : <span className="hint">No mobile</span>}<span className="hint"> · {day(c.last)}</span></div>
                    <div className="lc-line hint">
                      <span data-testid="lead-staff">{staff ? <span className="lead-staff">Staff: {staff}</span> : 'No staff'}</span>
                      {' · '}<span data-testid="lead-rooms">{rooms} {rooms === 1 ? 'room' : 'rooms'}</span>
                      {' · '}{c.visits.length} {c.visits.length === 1 ? 'visit' : 'visits'}{c.only && ' · this device only'}
                    </div>
                  </div>
                  <ActionMenu testId="lead-menu" label={`Actions for ${c.name}`} items={clientActions(c)} />
                </li>
              );
            })}
          </ul>
        ) : (
        <table>
          <thead><tr>
            <th className="pick"><input type="checkbox" aria-label="Select all" data-testid="leads-all" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((c) => c.key)))} /></th>
            <th>Name</th>{!bin && <th>Score</th>}{!bin && <th>Staff</th>}<th>Mobile</th><th>Email</th><th>Visits</th><th>{bin ? 'Deleted' : 'Latest choices'}</th><th>{bin ? '' : 'Last seen'}</th>
            {!bin && <th className="act"><span className="sr">Actions</span></th>}
          </tr></thead>
          <tbody>
            {shown.map((c) => {
              const latest = c.visits.find((v) => v.choices.length);
              const budget = c.visits.find((v) => v.budget)?.budget, sizes = c.visits.find((v) => v.sizes?.length)?.sizes ?? [];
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
                  <td><b>{c.name}</b>{c.only && <span className="hint"> · this device only</span>}</td>
                  <td><ScoreTag score={scoreOf(c)?.score} /> <GuestTag c={c} /></td>
                  <td data-testid="lead-staff">{staffOf(c) ? <span className="lead-staff">Staff: {staffOf(c)}</span> : <span className="hint">–</span>}</td>
                  <td className="nowrap">{c.phone}</td><td className="email">{c.email}</td>
                  <td>{c.visits.length}</td>
                  <td>{budget && <span className="tag" data-testid="lead-budget">{tierName(budget)} budget</span>}{sizes.length > 0 && <ul data-testid="lead-sizes">{sizes.slice(0, 3).map((x) => <li key={x} className="hint">{x}</li>)}</ul>}{latest ? <>{latest.room && <span className="hint">{latest.room} · </span>}{latest.choices.length} {latest.choices.length === 1 ? 'choice' : 'choices'}<ul>{latest.choices.slice(0, 3).map((x) => <li key={x}>{x}</li>)}{latest.choices.length > 3 && <li className="hint">+{latest.choices.length - 3} more</li>}</ul></> : '–'}</td>
                  <td>{when(c.last)}</td>
                  <td className="act" onClick={(e) => e.stopPropagation()}><ActionMenu testId="lead-menu" label={`Actions for ${c.name}`} items={clientActions(c)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        )}
        {server && !shown.length && <p className="hint center-pad">{bin ? 'Nothing was deleted recently.' : allClients.length ? 'No clients match these filters.' : 'No leads yet.'}</p>}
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

/** A client's full history: details, a timeline per room (V1, V2, V3… with picture, changes, prompt, model, time, cost and
 *  the auto-check notes; device-only versions marked "quick preview"), and every visit. Click a picture: big view with
 *  before/after against the version before it. */
export function ClientPanel({ client, onClose, onDelete }: { client: Client; onClose(): void; onDelete?(): void }) {
  const [rooms, setRooms] = useState<ClientRoom[] | null>(null);
  const [designs, setDesigns] = useState<ClientDesign[]>([]);
  const [err, setErr] = useState('');
  const [big, setBig] = useState<{ room: ClientRoom; i: number } | null>(null);
  useEffect(() => {
    setRooms(null); setErr(''); setBig(null);
    api.clientHistory(client.phone, client.email, client.visits.map((v) => v.id)).then((r) => { setRooms(r.rooms ?? []); setDesigns(r.designs ?? []); if (r.error) setErr(r.error); }).catch((e) => { setRooms([]); setErr(e.message); });
  }, [client.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[data-testid=confirm]')) (big ? setBig(null) : onClose()); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });
  const pics = rooms?.reduce((n, r) => n + r.versions.filter((v) => v.imageUrl).length, 0) ?? 0;
  return (
    <div className="client-layer" data-testid="client-panel">
      <div className="client-dim" onClick={onClose} />
      <aside className="client-panel" role="dialog" aria-label={`History of ${client.name}`}>
        <header>
          <div>
            <h3>{client.name}</h3>
            <p className="hint">{client.phone} · {client.email}</p>
            <ScoreBlock client={client} />
            <p className="hint">{client.visits.length} {client.visits.length === 1 ? 'visit' : 'visits'} · first {when(client.first)} · last {when(client.last)}{rooms ? ` · ${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} · ${pics} AI ${pics === 1 ? 'picture' : 'pictures'}` : ''}</p>
          </div>
          <div className="cp-btns">
            {onDelete && <button className="abtn danger" onClick={onDelete} data-testid="client-delete">Delete client</button>}
            <button className="abtn" onClick={onClose} aria-label="Close">Close</button>
          </div>
        </header>

        <KitSection client={client} rooms={rooms} designs={designs} />

        <section data-testid="client-timeline">
          <h4>Rooms and versions</h4>
          {!rooms && <p className="hint">Loading…</p>}
          {err && <p className="hint">{err}</p>}
          {rooms && !rooms.length && !err && <p className="hint">No rooms saved for this client yet.</p>}
          {rooms?.map((r) => (
            <div className="client-room" key={r.id} data-testid="client-room">
              <div className="cr-head">
                {r.workUrl ? <img src={r.workUrl} alt="" /> : <div className="cr-none sm">no photo here</div>}
                <div>
                  <b data-testid="room-name">{r.name}</b>
                  <p className="hint">{r.source === 'upload' ? 'Own photo' : 'Sample room'}{r.roomType ? ` · ${ROOM_NAME[r.roomType] ?? r.roomType}` : ''}{r.createdAt ? ` · ${when(r.createdAt)}` : ''} · {r.versions.length} {r.versions.length === 1 ? 'version' : 'versions'}
                    {r.deviceOnly && ' · only on the visitor’s device'}{r.originalUrl && <> · <a href={r.originalUrl} target="_blank" rel="noopener noreferrer">original</a></>}</p>
                </div>
              </div>
              {!r.versions.length && <p className="hint">No versions yet.</p>}
              <ol className="cr-line">
                {r.versions.map((v, i) => (
                  <li className={`cr-ver ${v.kind}`} key={v.id} data-testid="client-version">
                    <div className="cr-pic">
                      {v.imageUrl ? <img src={v.imageUrl} alt={`${v.label}`} data-testid="version-img" onClick={() => setBig({ room: r, i })} />
                        : <div className="cr-none">{v.kind === 'quick' ? 'Quick preview · no AI picture' : v.status}</div>}
                    </div>
                    <div className="cr-info">
                      <div className="cr-title">
                        <b data-testid="version-label">{v.label}</b>
                        {v.kind === 'original' ? <span className="tag" data-testid="original-tag">Original photo</span> : v.kind === 'quick' ? <span className="tag quick" data-testid="quick-tag">Quick preview</span> : <span className="tag">AI {v.aiVersion}</span>}
                        {v.status === 'failed' && <span className="tag err">Failed</span>}
                        <span className="hint">{v.createdAt ? when(v.createdAt) : 'on the visitor’s device'}</span>
                      </div>
                      {v.kind === 'ai' && <p className="hint cr-meta" data-testid="version-meta">
                        {[v.model || v.providerUsed || v.provider, v.providerUsed && v.provider && v.providerUsed !== v.provider ? `asked ${v.provider}` : '', v.secs != null ? `${v.secs}s` : '', v.cost != null ? `$${v.cost.toFixed(3)}` : ''].filter(Boolean).join(' · ')}
                      </p>}
                      {v.changes.length ? <ul className="cr-changes">{v.changes.map((c, k) => <li key={k}>{c.hex && <i className="sw" style={{ background: c.hex }} />}<b>{c.label}</b>{c.line && <> → {c.line}</>}</li>)}</ul>
                        : <p className="hint">No changes listed.</p>}
                      {v.customText && <p className="hint">Note: “{v.customText}”</p>}
                      {v.notes.map((n, k) => <p className="cr-note" key={k} data-testid="version-note">{n}</p>)}
                      {v.error && <p className="hint err">Failed: {v.error.slice(0, 200)}</p>}
                      {v.prompt && <details data-testid="version-prompt"><summary>AI prompt sent</summary><pre>{v.prompt}</pre></details>}
                    </div>
                  </li>
                ))}
              </ol>
              {r.compares?.length ? <CompareSets sets={r.compares} /> : null}
            </div>
          ))}
        </section>

        <section>
          <h4>Visits</h4>
          {client.visits.map((v) => (
            <div className="client-visit" key={v.id}>
              <b>{when(v.createdAt)}</b>{v.room && <span className="hint"> · {v.room}</span>}{v.name !== client.name && <span className="hint"> · as “{v.name}”</span>}{v.score && <> <ScoreTag score={v.score} /></>}{v.staffName && <span className="hint"> · Staff: {v.staffName}</span>}
              {v.budget && <p className="hint" data-testid="visit-budget">Budget: {tierName(v.budget)}</p>}
              {v.sizes?.length ? <ul data-testid="visit-sizes">{v.sizes.map((x) => <li key={x}>{x}</li>)}</ul> : null}
              {v.choices.length ? <ul>{v.choices.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="hint">No choices saved on this visit.</p>}
            </div>
          ))}
        </section>
      </aside>
      {big && <BigView room={big.room} i={big.i} onMove={(i) => setBig({ room: big.room, i })} onClose={() => setBig(null)} />}
    </div>
  );
}

/** score, note and "by <staff> · <when>" in the client panel */
function ScoreBlock({ client }: { client: Client }) {
  const v = scoreOf(client), staff = staffOf(client);
  return (
    <div className="score-block" data-testid="client-score">
      <ScoreTag score={v?.score} />
      {v?.scoreSuggested && v.scoreSuggested !== v.score && <span className="hint"> · suggested {SCORE_NAME[v.scoreSuggested]}</span>}
      {v?.score && <span className="hint" data-testid="client-score-by"> · by {v.staffName || v.staffEmail || 'staff'}{v.scoredAt ? ` · ${when(v.scoredAt)}` : ''}</span>}
      {v?.scoreNote && <p className="score-note" data-testid="client-score-note">“{v.scoreNote}”</p>}
      {staff && <p className="hint" data-testid="client-staff">Staff: {staff}</p>}
    </div>
  );
}

const rupees = (n: number | null) => (n == null ? '' : `₹${n.toLocaleString('en-IN')}`);
/** A room's compare sets: the options the visitor compared side by side (thumb, label, price) and which one was kept. */
function CompareSets({ sets }: { sets: NonNullable<ClientRoom['compares']> }) {
  return (
    <div className="cr-compares" data-testid="compare-sets">
      {sets.map((cs) => (
        <div className="cr-compare" key={cs.id} data-testid="compare-set">
          <p className="hint"><b>Compared{cs.category ? ` · ${cs.category}` : ''}</b> · {cs.items.length} options{cs.createdAt ? ` · ${when(cs.createdAt)}` : ''}
            {cs.keptGenerationId || cs.keptVersion != null ? <> · <span className="tag" data-testid="compare-kept">Kept → {cs.keptLabel ?? (cs.keptVersion != null ? `V${cs.keptVersion}` : 'yes')}</span></> : <span className="hint"> · none kept yet</span>}</p>
          <ul className="cr-cands">
            {cs.items.map((it, k) => (
              <li key={it.generationId ?? k} className={it.kept ? 'kept' : ''} data-testid="compare-item" style={{ display: 'inline-block', width: 120, marginRight: 10, verticalAlign: 'top', opacity: it.kept || !cs.keptGenerationId ? 1 : 0.8 }}>
                {it.imageUrl ? <img src={it.imageUrl} alt={it.label} style={{ width: 120, height: 80, objectFit: 'cover', borderRadius: 6, outline: it.kept ? '3px solid var(--accent, #2f7d5b)' : undefined }} />
                  : <div className="cr-none sm">{it.status ?? 'no picture'}</div>}
                <div style={{ fontSize: 12 }}><b>{it.label}</b>{it.price != null && <> · {rupees(it.price)}</>}</div>
                <div className="hint" style={{ fontSize: 11 }}>{it.kept ? <span className="tag" data-testid="compare-item-kept">Kept{it.versionLabel ? ` → ${it.versionLabel}` : ''}</span> : it.versionLabel ?? ''}</div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Big view of one version, with before/after against the previous version that has a picture (or the room photo for V1). */
function BigView({ room, i, onMove, onClose }: { room: ClientRoom; i: number; onMove(i: number): void; onClose(): void }) {
  const v = room.versions[i];
  const [mode, setMode] = useState<'slider' | 'side' | 'one'>('slider');
  const [cut, setCut] = useState(50);
  let p = i - 1; while (p >= 0 && !room.versions[p].imageUrl) p--;
  const before = p >= 0 ? { url: room.versions[p].imageUrl!, label: room.versions[p].label } : room.workUrl ? { url: room.workUrl, label: 'Room photo' } : null;
  const withPic = room.versions.map((x, k) => (x.imageUrl ? k : -1)).filter((k) => k >= 0);
  const at = withPic.indexOf(i), prev = withPic[at - 1], next = withPic[at + 1];
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'ArrowLeft' && prev != null) onMove(prev); if (e.key === 'ArrowRight' && next != null) onMove(next); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const m = before ? mode : 'one';
  return (
    <div className="client-big" data-testid="lightbox" onClick={onClose}>
      <div className="cb-box" onClick={(e) => e.stopPropagation()}>
        <div className="cb-bar">
          <b>{room.name} · {v.label}</b>
          <span className="hint">{before ? `before: ${before.label} · after: ${v.label}` : 'nothing earlier to compare with'}</span>
          <span className="cb-grow" />
          {before && (['slider', 'side', 'one'] as const).map((k) => <button key={k} className={`abtn${m === k ? ' primary' : ''}`} data-testid={`lb-mode-${k}`} onClick={() => setMode(k)}>{k === 'slider' ? 'Slider' : k === 'side' ? 'Side by side' : 'Only this'}</button>)}
          <button className="abtn" disabled={prev == null} onClick={() => prev != null && onMove(prev)} aria-label="Previous version">←</button>
          <button className="abtn" disabled={next == null} onClick={() => next != null && onMove(next)} aria-label="Next version">→</button>
          <button className="abtn" onClick={onClose} data-testid="lb-close">Close</button>
        </div>
        {m === 'one' && <img className="cb-one" src={v.imageUrl!} alt={v.label} />}
        {m === 'side' && before && <div className="cb-side" data-testid="lb-side">
          <figure><img src={before.url} alt={before.label} /><figcaption>Before · {before.label}</figcaption></figure>
          <figure><img src={v.imageUrl!} alt={v.label} /><figcaption>After · {v.label}</figcaption></figure>
        </div>}
        {m === 'slider' && before && <div className="cb-slide" data-testid="lb-slider">
          <img src={before.url} alt={before.label} />
          <img className="cb-after" src={v.imageUrl!} alt={v.label} style={{ clipPath: `inset(0 0 0 ${cut}%)` }} />
          <i className="cb-handle" style={{ left: `${cut}%` }} />
          <span className="cb-tag l">Before · {before.label}</span><span className="cb-tag r">After · {v.label}</span>
          <input type="range" min={0} max={100} value={cut} onChange={(e) => setCut(Number(e.target.value))} aria-label="Before and after" data-testid="lb-range" />
        </div>}
      </div>
    </div>
  );
}
