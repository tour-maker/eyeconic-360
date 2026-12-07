// Showrooms page (FEATURE_SHOWROOMS=1). Super admin: every showroom, new showrooms, admin logins, configs.
// Showroom admin: only their showroom (configs + branding). A config is edited in the Dataset tab (onEdit).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, type AdminUser, type CatalogueConfig, type Showroom } from './api';
import { useDialog, type Dialogs } from './Dialog';
import type { Dataset } from '../types';

export interface Editing { showroomId: string; showroomName: string; configId: number | null; configName: string }
interface Props { user: AdminUser; editing: Editing | null; onEdit(e: Editing): void; notify(text: string, ok?: boolean): void; current?: Dataset | null }

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const row: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' };

export function ShowroomsView({ user, editing, onEdit, notify, current = null }: Props) {
  const [dlg, dialogNode] = useDialog();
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
        configs={data.configs.filter((c) => c.showroomId === s.id)} editing={editing} onEdit={onEdit} run={run} reload={load} current={current} dlg={dlg} notify={notify} />)}
    </div>{dialogNode}</div>
  );
}

function ShowroomCard({ s, master, isSuper, configs, editing, onEdit, run, reload, current, dlg, notify }: {
  s: Showroom; master: boolean; isSuper: boolean; configs: CatalogueConfig[]; editing: Editing | null; onEdit(e: Editing): void; run(fn: () => Promise<unknown>, ok: string): Promise<void>;
  reload(): unknown; current: Dataset | null; dlg: Dialogs; notify(text: string, ok?: boolean): void;
}) {
  const [b, setB] = useState({ name: s.name, logoUrl: s.branding.logoUrl ?? '', primary: s.branding.colours?.primary ?? '', accent: s.branding.colours?.accent ?? '' });
  const link = `${location.origin}/s/${s.id}/`;
  // the catalogue open in the Dataset tab belongs to this showroom (then "Save config" can save it here)
  const openHere = current != null && (editing ? editing.showroomId === s.id : isSuper ? master : true);
  const saveCfg = async () => { if (current) await saveConfigFlow(dlg, s.id, current, notify, reload); };
  const copyCfg = async () => {
    const choices = [{ value: 'master', label: 'Master catalogue' }, ...configs.map((c) => ({ value: String(c.id), label: c.name }))];
    const r = await dlg.ask({ title: 'Copy config', text: 'Make a new config of this showroom from the master catalogue or one of its configs.', choiceLabel: 'Copy from', choices, label: 'Name of the copy', value: '', ok: 'Copy' });
    if (!r) return;
    if (configs.some((c) => c.name.toLowerCase() === r.value.toLowerCase()) && !(await dlg.confirm({ title: 'Name taken', text: `A config called “${r.value}” already exists. Make another one with the same name?`, ok: 'Copy anyway' }))) return;
    await run(() => api.configCreate(s.id, r.value, r.choice === 'master' ? 'master' : Number(r.choice)), `Copied as ${r.value}.`);
  };
  const renameCfg = async (c: CatalogueConfig) => {
    const r = await dlg.ask({ title: `Rename “${c.name}”`, label: 'New name', value: c.name, ok: 'Rename' });
    if (r && r.value !== c.name) await run(() => api.configRename(c.id, r.value), `Renamed to ${r.value}.`);
  };
  const deleteCfg = async (c: CatalogueConfig) => {
    if (s.activeConfigId === c.id) { await dlg.info({ title: 'This config is active', text: `“${c.name}” is what visitors of ${s.name} see, so it can't be deleted. Make another config active first.` }); return; }
    if (await dlg.confirm({ title: `Delete “${c.name}”?`, text: 'This config is deleted for good. Visitors are not affected (it is not the active one).', ok: 'Delete', danger: true }))
      await run(() => api.configDelete(c.id), `${c.name} deleted.`);
  };
  const activate = async (id: number | null, name: string) => {
    if (await dlg.confirm({ title: `Make “${name}” active?`, text: `Visitors of ${s.name} (${link}) will see this catalogue from now on.`, ok: 'Set active' }))
      await run(() => api.configActivate(s.id, id), `${name} is now what visitors of ${s.name} see.`);
  };
  return (
    <div style={card} data-testid="showroom-card" data-id={s.id}>
      <h2 style={{ margin: '0 0 4px' }}>{s.name}{master ? ' (master)' : ''}</h2>
      <div style={row}><span className="hint">Visitor link:</span><a href={link} target="_blank" rel="noreferrer" data-testid="showroom-link">{link}</a></div>
      <h3>Catalogue configs</h3>
      {master && (
        <div style={row} data-testid="config-row" data-name="Master catalogue">
          <strong style={{ minWidth: 220 }}>Master catalogue</strong>
          {s.activeConfigId == null ? <span className="badge" data-testid="config-active">Active</span>
            : <button className="abtn" data-testid="config-activate" onClick={() => void activate(null, 'Master catalogue')}>Set active</button>}
          {isSuper && <button className="abtn" disabled={editing == null || editing.configId == null} onClick={() => onEdit({ showroomId: s.id, showroomName: s.name, configId: null, configName: 'Master catalogue' })} data-testid="config-edit">Edit</button>}
        </div>
      )}
      {configs.map((c) => (
        <div key={c.id} style={row} data-testid="config-row" data-name={c.name}>
          <strong style={{ minWidth: 220 }}>{c.name}</strong>
          {s.activeConfigId === c.id ? <span className="badge" data-testid="config-active">Active</span>
            : <button className="abtn" data-testid="config-activate" onClick={() => void activate(c.id, c.name)}>Set active</button>}
          <span className="hint" data-testid="config-saved">Last saved {new Date(c.updatedAt).toLocaleString()}</span>
          <button className="abtn" disabled={editing?.configId === c.id} data-testid="config-edit" onClick={() => onEdit({ showroomId: s.id, showroomName: s.name, configId: c.id, configName: c.name })}>{editing?.configId === c.id ? 'Editing' : 'Edit'}</button>
          <button className="abtn" data-testid="config-rename" onClick={() => void renameCfg(c)}>Rename</button>
          <button className="abtn" data-testid="config-delete" onClick={() => void deleteCfg(c)}>Delete</button>
        </div>
      ))}
      <div style={row}>
        <button className="abtn primary" disabled={!openHere} data-testid="config-save" onClick={() => void saveCfg()}
          title={openHere ? 'Save the catalogue open in the Dataset tab as a config of this showroom' : 'Open one of this showroom\'s configs (Edit) to save it under a name'}>Save config</button>
        <button className="abtn" data-testid="config-copy" onClick={() => void copyCfg()}>Copy config</button>
        <span className="hint">{openHere ? `Save config saves what is open in the Dataset tab${editing ? ` (${editing.configName})` : ''}.` : 'To save: open a config of this showroom first (Edit).'}</span>
      </div>
      <ExportBox s={s} master={master} configs={configs} notify={notify} />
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

/** Save a dataset under a name in a showroom; an existing name asks before it is overwritten. */
export async function saveConfigFlow(dlg: Dialogs, showroomId: string, dataset: Dataset, notify: (t: string, ok?: boolean) => void, after?: () => unknown): Promise<CatalogueConfig | null> {
  const r = await dlg.ask({ title: 'Save config', text: 'Save the catalogue open in the Dataset tab under a name.', label: 'Config name', value: '', ok: 'Save' });
  if (!r) return null;
  try {
    let out;
    try { out = await api.configSave(showroomId, r.value, dataset); }
    catch (e) {
      if ((e as { status?: number }).status !== 409) throw e;
      if (!(await dlg.confirm({ title: 'Overwrite config?', text: `A config called “${r.value}” already exists. Replace it with what is open now?`, ok: 'Overwrite', danger: true }))) return null;
      out = await api.configSave(showroomId, r.value, dataset, true);
    }
    notify(out.overwritten ? `${r.value} overwritten.` : `Saved as ${r.value}.`, true);
    await after?.();
    return out.config;
  } catch (e) { notify((e as Error).message); return null; }
}

function ExportBox({ s, master, configs, notify }: { s: Showroom; master: boolean; configs: CatalogueConfig[]; notify(text: string, ok?: boolean): void }) {
  const choices = [...(master ? [{ id: '', name: 'Master catalogue' }] : []), ...configs.map((c) => ({ id: String(c.id), name: c.name }))];
  const activeId = s.activeConfigId == null ? '' : String(s.activeConfigId);
  const [pick, setPick] = useState(activeId);
  const [prices, setPrices] = useState(false);
  const [busy, setBusy] = useState('');
  const go = async (kind: 'pdf' | 'zip') => {
    setBusy('Loading the catalogue…');
    try {
      const res = await fetch(`/api/admin/dataset${pick ? `?config=${pick}` : ''}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Could not read the catalogue (${res.status}).`);
      const dataset = (await res.json()) as Dataset;
      const m = await import('../kit/catalogue');
      const input = { dataset, prices, showroom: { name: s.name, logoUrl: s.branding.logoUrl }, configName: choices.find((c) => c.id === pick)?.name,
        onProgress: (d: number, t: number) => setBusy(`Loading pictures ${d} of ${t}…`) };
      const out = kind === 'pdf' ? await m.buildCatalogue(input) : await m.buildBoards(input);
      setBusy('Saving…');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(out.blob); a.download = out.fileName;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      notify('pages' in out ? `Catalogue PDF ready (${out.pages} pages).` : `Board images ready (${out.files.length} PNG).`, true);
    } catch (e) { notify((e as Error).message); }
    finally { setBusy(''); }
  };
  return (<>
    <h3>Export catalogue</h3>
    <div style={row} data-testid="export-box">
      <select value={pick} onChange={(e) => setPick(e.target.value)} data-testid="export-config" aria-label="Config to export">
        {choices.map((c) => <option key={c.id} value={c.id}>{c.name}{c.id === activeId ? ' (active)' : ''}</option>)}
      </select>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} data-testid="export-prices" />Include prices</label>
      <button className="abtn primary" disabled={!!busy} onClick={() => void go('pdf')} data-testid="export-pdf">Catalogue PDF</button>
      <button className="abtn" disabled={!!busy} onClick={() => void go('zip')} data-testid="export-zip">Board images (ZIP)</button>
      {busy && <span className="hint" data-testid="export-busy">{busy}</span>}
    </div>
  </>);
}
