// History: every AI picture, in tabs by who made it (the team, clients, guests, visitors). GET /api/auth/pictures
// (admin and super admin signed in with Google).
import { useEffect, useRef, useState } from 'react';
import { ROLE_NAME, staffApi, type HistoryPerson, type Picture, type PictureGroup, type PictureHistory } from './api';
import { StoryDialog } from './StoryDialog';
import { HistoryStats } from './HistoryStats';
import { HistoryLogs } from './HistoryLogs';

const GROUPS: [PictureGroup, string][] = [['team', 'Staff & Admin'], ['client', 'Clients'], ['guest', 'Guests'], ['visitor', 'Visitors']];
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

const groupOf = (role: HistoryPerson['role']): PictureGroup => (role === 'client' || role === 'guest' ? role : 'team');

export function HistoryView({ of }: { of?: HistoryPerson | null }) {
  const [group, setGroup] = useState<PictureGroup>(of ? groupOf(of.role) : 'team');
  const [who, setWho] = useState<HistoryPerson | null>(of ?? null);
  const person = who?.id ?? null;
  const [show, setShow] = useState<'pictures' | 'analytics' | 'logs'>('pictures');
  const [story, setStory] = useState<string | null>(null);   // the picture whose room is open
  const openPerson = (p: HistoryPerson) => { setStory(null); setShow('pictures'); setGroup(groupOf(p.role)); setWho(p); };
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
        <p className="hint">AI pictures made in the studio, newest first. Press a picture to see its room's full history, or a name to see all of that person's pictures.</p>
      </div>
      <div className="seg" role="group" aria-label="View">
        {(['pictures', 'analytics', 'logs'] as const).map((k) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} data-testid={`history-show-${k}`}>{k === 'pictures' ? 'Pictures' : k === 'analytics' ? 'Analytics' : 'Logs'}</button>)}
      </div>
      {show === 'analytics' ? <HistoryStats onPerson={openPerson} onGroup={(g) => { setGroup(g); setWho(null); setShow('pictures'); }} />
        : show === 'logs' ? <HistoryLogs onPerson={openPerson} onStory={setStory} /> : <>
      <div className="pic-bar">
        <div className="staff-filter" role="tablist" aria-label="Made by">
          {GROUPS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={group === k} className={`abtn${group === k ? ' primary' : ''}`} data-testid={`history-tab-${k}`}
            onClick={() => { setGroup(k); setWho(null); }}>{label}{data ? ` · ${data.counts[k]}` : ''}</button>)}
        </div>
        <div className="staff-filter">
          {group !== 'visitor' && data && (data.people.length > 0 || who) && (
            <select aria-label="Person" value={person ?? ''} onChange={(e) => setWho(data.people.find((p) => p.id === Number(e.target.value)) ?? null)} data-testid="history-person">
              <option value="">Everyone</option>
              {who && !data.people.some((p) => p.id === who.id) && <option value={who.id}>{who.name} (0)</option>}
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
            {p.resultUrl && <button type="button" className="pic-open" onClick={() => setStory(p.id)} data-testid="history-open"><img src={p.resultUrl} alt={`AI picture of ${p.room}: open its history`} loading="lazy" /></button>}
            <div className="pic-body">
              <span className="pic-who">{p.by ? <button type="button" className="name-link" onClick={() => openPerson(p.by!)} data-testid="history-name">{p.by.name}</button> : <b>{p.visitor ?? 'Visitor'}</b>}{p.by && <span className="badge">{ROLE_NAME[p.by.role] ?? p.by.role}</span>}</span>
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
      </>}
    </div>{story && <StoryDialog id={story} onClose={() => setStory(null)} onPerson={openPerson} />}</div>
  );
}
