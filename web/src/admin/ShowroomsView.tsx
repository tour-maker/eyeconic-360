// Showrooms page (FEATURE_SHOWROOMS=1). Super admin: every showroom, new showrooms, admin logins, configs.
// Showroom admin: only their showroom (configs + branding). A config is edited in the Dataset tab (onEdit).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, type AdminUser, type CatalogueConfig, type Showroom } from './api';

export interface Editing { showroomId: string; showroomName: string; configId: number | null; configName: string }
interface Props { user: AdminUser; editing: Editing | null; onEdit(e: Editing): void; notify(text: string, ok?: boolean): void }

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const row: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' };

export function ShowroomsView({ user, editing, onEdit, notify }: Props) {
  const [data, setData] = useState<{ showrooms: Showroom[]; configs: CatalogueConfig[]; users: AdminUser[]; master: string } | null>(null);
  const load = useCallback(() => api.showrooms().then(setData).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { void load(); }, [load]);
  const isSuper = user.role === 'super';
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); notify(ok, true); await load(); } catch (e) { notify((e as Error).message); } };
  const [ns, setNs] = useState({ id: '', name: '' });
  const [nu, setNu] = useState({ email: '', password: '', showroomId: '' });
  if (!data) return <div className="view center">Loading</div>;
  const others = data.showrooms.filter((s) => s.id !== data.master);

  return (
    <div style={{ height: '100%', overflow: 'auto' }} data-testid="showrooms-view"><div style={{ padding: 24, maxWidth: 980, margin: '0 auto' }}>
      {isSuper && (
        <div style={card}>
          <h2>New showroom</h2>
          <form style={row} onSubmit={(e) => { e.preventDefault(); void run(() => api.showroomCreate(ns.id, ns.name), `Showroom ${ns.name} added with a copy of the master catalogue.`).then(() => setNs({ id: '', name: '' })); }}>
            <input placeholder="Link name, e.g. mumbai-west" value={ns.id} onChange={(e) => setNs({ ...ns, id: e.target.value.toLowerCase() })} data-testid="new-showroom-id" />
            <input placeholder="Showroom name" value={ns.name} onChange={(e) => setNs({ ...ns, name: e.target.value })} data-testid="new-showroom-name" />
            <button className="abtn primary" disabled={!ns.id || !ns.name} data-testid="new-showroom">Add showroom</button>
          </form>
          <h2>New showroom admin</h2>
          <form style={row} onSubmit={(e) => { e.preventDefault(); void run(() => api.userCreate(nu.email, nu.password, nu.showroomId), `Login for ${nu.email} added.`).then(() => setNu({ email: '', password: '', showroomId: '' })); }}>
            <input type="email" placeholder="Email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} data-testid="new-user-email" autoComplete="off" />
            <input type="password" placeholder="Password (10+ characters)" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} data-testid="new-user-password" autoComplete="new-password" />
            <select value={nu.showroomId} onChange={(e) => setNu({ ...nu, showroomId: e.target.value })} data-testid="new-user-showroom">
              <option value="">Showroom…</option>
              {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button className="abtn primary" disabled={!nu.email || !nu.password || !nu.showroomId} data-testid="new-user">Add login</button>
          </form>
          {data.users.length > 0 && (<>
            <h2>Logins</h2>
            {data.users.map((u) => (
              <div key={u.id} style={row} data-testid="user-row">
                <span style={{ minWidth: 260 }}>{u.email}</span><span className="hint">{u.role === 'super' ? 'Super admin' : data.showrooms.find((s) => s.id === u.showroomId)?.name}</span>
                <button className="abtn" data-testid="user-reset" onClick={() => { const pw = prompt(`New password for ${u.email} (10+ characters)`); if (pw) void run(() => api.userReset(u.id!, pw), 'Password changed. Their old sessions ended.'); }}>Reset password</button>
              </div>
            ))}
          </>)}
        </div>
      )}
      {data.showrooms.map((s) => <ShowroomCard key={s.id} s={s} master={s.id === data.master} isSuper={isSuper}
        configs={data.configs.filter((c) => c.showroomId === s.id)} editing={editing} onEdit={onEdit} run={run} />)}
    </div></div>
  );
}

function ShowroomCard({ s, master, isSuper, configs, editing, onEdit, run }: {
  s: Showroom; master: boolean; isSuper: boolean; configs: CatalogueConfig[]; editing: Editing | null; onEdit(e: Editing): void; run(fn: () => Promise<unknown>, ok: string): Promise<void>;
}) {
  const [b, setB] = useState({ name: s.name, logoUrl: s.branding.logoUrl ?? '', primary: s.branding.colours?.primary ?? '', accent: s.branding.colours?.accent ?? '' });
  const link = `${location.origin}/s/${s.id}/`;
  const ask = (q: string, d = '') => prompt(q, d)?.trim();
  return (
    <div style={card} data-testid="showroom-card" data-id={s.id}>
      <h2 style={{ margin: '0 0 4px' }}>{s.name}{master ? ' (master)' : ''}</h2>
      <div style={row}><span className="hint">Visitor link:</span><a href={link} target="_blank" rel="noreferrer" data-testid="showroom-link">{link}</a></div>
      <h3>Catalogue configs</h3>
      {master && (
        <div style={row} data-testid="config-row" data-name="Master catalogue">
          <strong style={{ minWidth: 220 }}>Master catalogue</strong>
          {s.activeConfigId == null ? <span className="hint" data-testid="config-active">Active</span>
            : <button className="abtn" onClick={() => void run(() => api.configActivate(s.id, null), 'The master catalogue is active again.')}>Make active</button>}
          {isSuper && <button className="abtn" disabled={editing == null || editing.configId == null} onClick={() => onEdit({ showroomId: s.id, showroomName: s.name, configId: null, configName: 'Master catalogue' })} data-testid="config-edit">Edit</button>}
        </div>
      )}
      {configs.map((c) => (
        <div key={c.id} style={row} data-testid="config-row" data-name={c.name}>
          <strong style={{ minWidth: 220 }}>{c.name}</strong>
          <span className="hint">saved {new Date(c.updatedAt).toLocaleString()}</span>
          {s.activeConfigId === c.id ? <span className="hint" data-testid="config-active">Active</span>
            : <button className="abtn" data-testid="config-activate" onClick={() => void run(() => api.configActivate(s.id, c.id), `${c.name} is now what visitors of ${s.name} see.`)}>Make active</button>}
          <button className="abtn" disabled={editing?.configId === c.id} data-testid="config-edit" onClick={() => onEdit({ showroomId: s.id, showroomName: s.name, configId: c.id, configName: c.name })}>{editing?.configId === c.id ? 'Editing' : 'Edit'}</button>
          <button className="abtn" data-testid="config-duplicate" onClick={() => { const n = ask('Name of the copy', `${c.name} copy`); if (n) void run(() => api.configCreate(s.id, n, c.id), `Copied as ${n}.`); }}>Duplicate</button>
          <button className="abtn" data-testid="config-rename" onClick={() => { const n = ask('New name', c.name); if (n) void run(() => api.configRename(c.id, n), 'Renamed.'); }}>Rename</button>
        </div>
      ))}
      <div style={row}>
        <button className="abtn" data-testid="config-copy-master" onClick={() => { const n = ask('Name of the new config', 'Master copy'); if (n) void run(() => api.configCreate(s.id, n, 'master'), `Master catalogue copied as ${n}.`); }}>Copy master catalogue</button>
      </div>
      <h3>Branding (design-kit PDF)</h3>
      <form style={row} onSubmit={(e) => { e.preventDefault(); void run(() => api.showroomUpdate(s.id, { name: b.name, branding: { logoUrl: b.logoUrl, colours: { primary: b.primary, accent: b.accent } } }), 'Branding saved.'); }}>
        <input value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} placeholder="Showroom name" aria-label="Showroom name" data-testid="brand-name" />
        <input value={b.logoUrl} onChange={(e) => setB({ ...b, logoUrl: e.target.value })} placeholder="Logo URL (https://… or /brand/…)" aria-label="Logo URL" style={{ minWidth: 260 }} data-testid="brand-logo" />
        <input value={b.primary} onChange={(e) => setB({ ...b, primary: e.target.value })} placeholder="#Primary" aria-label="Primary colour" size={9} data-testid="brand-primary" />
        <input value={b.accent} onChange={(e) => setB({ ...b, accent: e.target.value })} placeholder="#Accent" aria-label="Accent colour" size={9} data-testid="brand-accent" />
        <button className="abtn" data-testid="brand-save">Save branding</button>
      </form>
    </div>
  );
}
