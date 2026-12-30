// History: every AI picture, in tabs by who made it (the team, clients, guests, visitors). GET /api/auth/pictures
// (admin and super admin signed in with Google).
import { useEffect, useRef, useState } from 'react';
import { ROLE_NAME, staffApi, type Picture, type PictureGroup, type PictureHistory } from './api';

const GROUPS: [PictureGroup, string][] = [['team', 'Staff & Admin'], ['client', 'Clients'], ['guest', 'Guests'], ['visitor', 'Visitors']];
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function HistoryView() {
  const [group, setGroup] = useState<PictureGroup>('team');
  const [person, setPerson] = useState<number | null>(null);
  const [data, setData] = useState<PictureHistory | null>(null);
  const [items, setItems] = useState<Picture[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');
  const asked = useRef(0);   // only the answer to the newest question is shown

  const load = async (offset: number) => {
    const n = ++asked.current;
    setBusy(true); setErr('');
    try {
      const r = await staffApi.pictures(group, person, offset);
      if (n !== asked.current) return;
      setData(r);
      setItems((old) => (offset ? [...old, ...r.items.filter((x) => !old.some((o) => o.id === x.id))] : r.items));
    } catch (e) {
      if (n !== asked.current) return;
      const m = (e as Error).message;
      setErr(/sign in/i.test(m) ? 'To see the history, log out and sign in with Google.' : m);
    } finally { if (n === asked.current) setBusy(false); }
  };
  useEffect(() => { setItems([]); void load(0); }, [group, person]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="view staff-view" data-testid="history-view"><div className="staff-wrap">
      <div className="staff-head">
        <h2>History</h2>
        <p className="hint">AI pictures made in the studio, newest first. Press a picture to open it full size.</p>
      </div>
      <div className="pic-bar">
        <div className="staff-filter" role="tablist" aria-label="Made by">
          {GROUPS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={group === k} className={`abtn${group === k ? ' primary' : ''}`} data-testid={`history-tab-${k}`}
            onClick={() => { setGroup(k); setPerson(null); }}>{label}{data ? ` · ${data.counts[k]}` : ''}</button>)}
        </div>
        <div className="staff-filter">
          {group !== 'visitor' && data && data.people.length > 0 && (
            <select aria-label="Person" value={person ?? ''} onChange={(e) => setPerson(Number(e.target.value) || null)} data-testid="history-person">
              <option value="">Everyone</option>
              {data.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.count})</option>)}
            </select>
          )}
          <button type="button" className="abtn" disabled={busy} onClick={() => void load(0)}>Refresh</button>
        </div>
      </div>
      {err && <p className="hint err" role="alert">{err}</p>}
      {!err && !busy && !items.length && <p className="hint" data-testid="history-empty">No pictures here yet.</p>}
      <div className="pic-grid">
        {items.map((p) => (
          <article key={p.id} className="pic" data-testid="history-picture">
            {p.resultUrl && <a href={p.resultUrl} target="_blank" rel="noreferrer"><img src={p.resultUrl} alt={`AI picture of ${p.room}`} loading="lazy" /></a>}
            <div className="pic-body">
              <span className="pic-who"><b>{p.by?.name ?? p.visitor ?? 'Visitor'}</b>{p.by && <span className="badge">{ROLE_NAME[p.by.role] ?? p.by.role}</span>}</span>
              <p className="hint">{when(p.createdAt)} · {p.room} · V{p.version}</p>
              {p.by && p.visitor && <p className="hint">For {[p.visitor, p.phone].filter(Boolean).join(' · ')}</p>}
              {!p.by && p.phone && <p className="hint">{p.phone}</p>}
              {(p.changes.length > 0 || p.customText) && <p className="hint">{[...p.changes, p.customText].filter(Boolean).join(', ')}</p>}
              {p.originalUrl && <a href={p.originalUrl} target="_blank" rel="noreferrer">Original photo</a>}
            </div>
          </article>
        ))}
      </div>
      {busy && <p className="hint">Loading…</p>}
      {!busy && data?.more && <div className="pic-more"><button type="button" className="abtn" onClick={() => void load(items.length)} data-testid="history-more">Show more</button></div>}
    </div></div>
  );
}
