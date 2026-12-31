// History > Logs: AI pictures that failed, missed a part or met a model error. GET /api/auth/pictures?log=
import { useEffect, useRef, useState } from 'react';
import { ROLE_NAME, staffApi, type HistoryPerson, type LogEntry, type LogKind, type PictureLog } from './api';

const KINDS: [LogKind | 'all', string][] = [['all', 'All'], ['failed', 'Failed'], ['part', 'Part missed'], ['model', 'Model errors']];
const LABEL: Record<LogKind, string> = { failed: 'Failed', part: 'Part missed', model: 'Model error' };
const RANGES: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** The model's error in plain words; the raw text stays under "Technical details". */
function reason(e: LogEntry): string {
  const t = e.error ?? '';
  if (/server restarted/i.test(t)) return 'The server restarted while the picture was being made.';
  if (/nothing to change/i.test(t)) return 'The area to change could not be found in the photo.';
  if (/daily budget/i.test(t)) return "Today's AI budget was reached.";
  if (/barely changed/i.test(t)) return 'The AI model left the area almost unchanged.';
  if (/safety|blocked|moderation/i.test(t)) return 'The AI service refused this picture for safety reasons.';
  if (/\b429\b|quota|rate.?limit|exhausted/i.test(t)) return 'The AI service is over its usage limit.';
  if (/\b40[13]\b|api.?key|unauthori[sz]ed|permission/i.test(t)) return 'The AI service did not accept the key.';
  if (/timed? ?out|timeout|aborted/i.test(t)) return 'The AI service took too long to answer.';
  if (/could not read|fetch failed|ECONN|ENOTFOUND|network/i.test(t)) return 'A file or the AI service could not be reached.';
  return t ? 'The AI model returned an error.' : e.kind === 'part' ? '' : 'No reason was recorded.';
}

export function HistoryLogs({ onPerson, onStory }: { onPerson: (p: HistoryPerson) => void; onStory: (id: string) => void }) {
  const [days, setDays] = useState(30);
  const [kind, setKind] = useState<LogKind | 'all'>('all');
  const [data, setData] = useState<PictureLog | null>(null);
  const [items, setItems] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');
  const asked = useRef(0);   // only the answer to the newest question is shown

  const load = async (offset: number) => {
    const n = ++asked.current;
    setBusy(true); setErr('');
    try {
      const r = await staffApi.log(days, kind, offset);
      if (n !== asked.current) return;
      setData(r);
      setItems((old) => (offset ? [...old, ...r.items.filter((x) => !old.some((o) => o.id === x.id))] : r.items));
    } catch (e) {
      if (n !== asked.current) return;
      const m = (e as Error).message;
      setErr(/sign in/i.test(m) ? 'To see the logs, log out and sign in with Google.' : m);
    } finally { if (n === asked.current) setBusy(false); }
  };
  useEffect(() => { setItems([]); void load(0); }, [days, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = data ? data.counts.failed + data.counts.part + data.counts.model : 0;
  return (
    <div data-testid="history-logs">
      <div className="pic-bar">
        <div className="staff-filter" role="tablist" aria-label="What went wrong">
          {KINDS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={kind === k} className={`abtn${kind === k ? ' primary' : ''}`} data-testid={`log-tab-${k}`}
            onClick={() => setKind(k)}>{label}{data ? ` · ${k === 'all' ? total : data.counts[k]}` : ''}</button>)}
        </div>
        <div className="staff-filter">
          <select aria-label="Time range" value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="log-days">
            {RANGES.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
          </select>
          <button type="button" className="abtn" disabled={busy} onClick={() => void load(0)}>Refresh</button>
        </div>
      </div>
      {err && <p className="hint err" role="alert">{err}</p>}
      {!err && !busy && !items.length && <p className="hint" data-testid="log-empty">Nothing has gone wrong here.</p>}
      <ul className="log-list">
        {items.map((e) => {
          const thumb = e.resultUrl ?? e.originalUrl;
          return (
            <li key={e.id} className={`log ${e.kind}`} data-testid="log-entry">
              <div>{thumb && <button type="button" className="pic-open log-thumb" onClick={() => onStory(e.id)}><img src={thumb} alt={`${e.room}: open its history`} loading="lazy" /></button>}</div>
              <div className="log-body">
                <span className="pic-who"><span className="log-kind">{LABEL[e.kind]}</span>{e.by ? <button type="button" className="name-link" onClick={() => onPerson(e.by!)}>{e.by.name}</button> : <b>{e.visitor ?? 'Visitor'}</b>}{e.by && <span className="badge">{ROLE_NAME[e.by.role] ?? e.by.role}</span>}</span>
                <p className="hint">{[when(e.createdAt), e.room, `V${e.version}`, e.model, e.secs != null ? `${e.secs} s` : null].filter(Boolean).join(' · ')}</p>
                {e.by && e.visitor && <p className="hint">For {[e.visitor, e.phone].filter(Boolean).join(' · ')}</p>}
                {!e.by && e.phone && <p className="hint">{e.phone}</p>}
                {(e.changes.length > 0 || e.customText) && <p className="hint">Asked for: {[...e.changes, e.customText].filter(Boolean).join(', ')}</p>}
                {e.kind === 'part' && e.notes.map((t, i) => <p key={i}>{t}</p>)}
                {reason(e) && <p>{reason(e)}{e.kind !== 'failed' && ' A picture was still made.'}</p>}
                {e.error && <details><summary>Technical details</summary><pre>{e.error}</pre></details>}
              </div>
            </li>
          );
        })}
      </ul>
      {busy && <p className="hint">Loading…</p>}
      {!busy && data?.more && <div className="pic-more"><button type="button" className="abtn" onClick={() => void load(items.length)} data-testid="log-more">Show more</button></div>}
    </div>
  );
}
