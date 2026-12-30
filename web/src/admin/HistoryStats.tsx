// History > Analytics: the pictures History lists, as numbers and charts. GET /api/auth/pictures?stats=<days>.
// Plain HTML charts, one hue (one series). Press a person or a group to see their pictures.
import { useEffect, useState } from 'react';
import { ROLE_NAME, staffApi, type HistoryPerson, type PictureGroup, type PictureStats } from './api';

const RANGES: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];
const GROUP_NAME: Record<PictureGroup, string> = { team: 'Staff & Admin', client: 'Clients', guest: 'Guests', visitor: 'Visitors' };
const label = (key: string, unit: PictureStats['unit']) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', ...(unit === 'month' ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }) });
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const pictures = (n: number) => many(n, 'picture');

/** the next round number above the biggest value, even so the half line is whole */
const roundUp = (max: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(max, 1))); return [2, 4, 6, 8, 10, 20].map((m) => m * p).find((v) => v >= max)!; };

function Columns({ series, unit, noun, testid }: { series: PictureStats['series']; unit: PictureStats['unit']; noun: string; testid: string }) {
  const [on, setOn] = useState<number | null>(null);
  const top = roundUp(Math.max(...series.map((s) => s.count)));
  return (
    <>
      <div className="cols" onMouseLeave={() => setOn(null)} data-testid={testid}>
        {[1, 0.5].map((f) => <div key={f} className="cols-line" style={{ bottom: `${f * 100}%` }}><i>{top * f}</i></div>)}
        {series.map((s, i) => (
          <div key={s.key} className="col" tabIndex={0} role="img" aria-label={`${label(s.key, unit)}: ${many(s.count, noun)}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}>
            <span style={{ height: `${(s.count / top) * 100}%` }} />
          </div>
        ))}
        {on !== null && series[on] && <div className="cols-tip" style={{ left: `clamp(60px, ${((on + 0.5) / series.length) * 100}%, calc(100% - 60px))` }} data-testid="stats-tip">{label(series[on].key, unit)} · {many(series[on].count, noun)}</div>}
      </div>
      <div className="cols-x"><span>{label(series[0].key, unit)}</span>{series.length > 1 && <span>{label(series[series.length - 1].key, unit)}</span>}</div>
      <details>
        <summary>Show as table</summary>
        <table><thead><tr><th>{unit === 'day' ? 'Day' : 'Month'}</th><th>{noun[0].toUpperCase() + noun.slice(1)}s</th></tr></thead>
          <tbody>{series.filter((s) => s.count > 0).map((s) => <tr key={s.key}><td>{label(s.key, unit)}</td><td>{s.count}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

function Bars({ title, rows, testid }: { title: string; testid: string; rows: { key: string; name: string; count: number; hint?: string; onClick?(): void }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="chart-card" data-testid={testid}>
      <h3>{title}</h3>
      {!rows.length && <p className="hint">Nothing in this range.</p>}
      {rows.map((r) => {
        const inside = <><span className="hbar-name">{r.name}{r.hint && <span className="hint"> · {r.hint}</span>}</span><span className="hbar-track"><i style={{ width: `${(r.count / max) * 100}%` }} /></span><b>{r.count}</b></>;
        const tip = `${r.name}: ${pictures(r.count)}`;
        return r.onClick ? <button key={r.key} type="button" className="hbar" title={tip} onClick={r.onClick}>{inside}</button> : <div key={r.key} className="hbar" title={tip}>{inside}</div>;
      })}
    </section>
  );
}

export function HistoryStats({ onPerson, onGroup }: { onPerson(p: HistoryPerson): void; onGroup(g: PictureGroup): void }) {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<PictureStats | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;   // only the answer for the range now chosen is shown
    setStats(null); setErr('');
    staffApi.stats(days).then((s) => live && setStats(s)).catch((e) => { const m = (e as Error).message; if (live) setErr(/sign in/i.test(m) ? 'To see the history, log out and sign in with Google.' : m); });
    return () => { live = false; };
  }, [days]);
  const change = stats?.previous == null ? null : stats.total - stats.previous;
  return (
    <div className="stats" data-testid="stats">
      <div className="staff-filter" role="group" aria-label="Range">
        {RANGES.map(([d, name]) => <button key={d} type="button" className={`abtn${days === d ? ' primary' : ''}`} aria-pressed={days === d} onClick={() => setDays(d)} data-testid={`stats-range-${d}`}>{name}</button>)}
      </div>
      {err && <p className="hint err" role="alert">{err}</p>}
      {!stats && !err && <p className="hint">Loading…</p>}
      {stats && (<>
        <h3 className="stats-title">Sign-ups</h3>
        <div className="stat-tiles">
          <div className="stat-tile" data-testid="stats-visitors"><span>Visitors signed up</span><b>{stats.signups.visitors}</b><small>{many(stats.signups.forms, 'details form')} filled in</small></div>
          <div className="stat-tile" data-testid="stats-guests"><span>New Google guests</span><b>{stats.signups.guests}</b><small>Signed in with Google, not on the team</small></div>
        </div>
        <h3 className="stats-title">Pictures made by</h3>
        <div className="stat-tiles">
          {(Object.keys(GROUP_NAME) as PictureGroup[]).map((g) => <button key={g} type="button" className="stat-tile" onClick={() => onGroup(g)} data-testid={`stats-by-${g}`}>
            <span>{GROUP_NAME[g]}</span><b>{stats.groups[g]}</b><small>{g === 'visitor' ? 'Not signed in' : 'See pictures'}</small></button>)}
        </div>
        <h3 className="stats-title">Overall</h3>
        <div className="stat-tiles">
          <div className="stat-tile" data-testid="stats-total"><span>Pictures made</span><b>{stats.total}</b>{change !== null && <small>{change === 0 ? 'Same as' : `${Math.abs(change)} ${change > 0 ? 'more' : 'fewer'} than`} the {stats.days} days before</small>}</div>
          <div className="stat-tile"><span>People who made them</span><b>{stats.people}</b><small>Signed in; visitors not counted</small></div>
          <div className="stat-tile"><span>Clients designed for</span><b>{stats.clients}</b></div>
          <div className="stat-tile"><span>AI cost</span><b>${stats.cost.toFixed(2)}</b><small>Of the pictures counted here</small></div>
        </div>
        <section className="chart-card wide"><h3>Visitor sign-ups per {stats.unit}</h3><Columns series={stats.signups.series} unit={stats.unit} noun="visitor" testid="stats-signups" /></section>
        {stats.total === 0 ? <p className="hint">No pictures in this range.</p> : (<>
          <section className="chart-card wide"><h3>Pictures per {stats.unit}</h3><Columns series={stats.series} unit={stats.unit} noun="picture" testid="stats-time" /></section>
          <div className="chart-grid">
            <Bars title="Top people" testid="stats-people" rows={stats.topPeople.map((p) => ({ key: String(p.id), name: p.name, hint: ROLE_NAME[p.role] ?? p.role, count: p.count, onClick: () => onPerson(p) }))} />
            <Bars title="Most chosen products" testid="stats-products" rows={stats.products.map((p) => ({ key: p.name, name: p.name, count: p.count }))} />
            <Bars title="Most changed parts" testid="stats-parts" rows={stats.parts.map((p) => ({ key: p.name, name: p.name, count: p.count }))} />
          </div>
        </>)}
      </>)}
    </div>
  );
}
