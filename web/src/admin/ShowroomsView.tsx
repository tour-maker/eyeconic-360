// Workspaces page (FEATURE_SHOWROOMS=1; "showroom" in the code and tables). Super admin: every workspace + "New workspace"
// (name + owner; the owner gets an admin login). Workspace admin: only theirs (configs, export, branding). People: UsersView.
// A config is edited in the Catalogue tab (onEdit).
import { ClientPanel, groupClients, type Client } from './LeadsView';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, type AdminUser, type AiHistory, type CatalogueConfig, type Showroom } from './api';
import { useDialog, type Dialogs } from './Dialog';
import type { Dataset } from '../types';

export interface Editing { showroomId: string; showroomName: string; configId: number | null; configName: string }
interface Props { user: AdminUser; editing: Editing | null; onEdit(e: Editing): void; notify(text: string, ok?: boolean): void; current?: Dataset | null }

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const row: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' };

export function ShowroomsView({ user, editing, onEdit, notify, current = null }: Props) {
  const [dlg, dialogNode] = useDialog();
  const [data, setData] = useState<{ showrooms: Showroom[]; configs: CatalogueConfig[]; users: AdminUser[]; master: string; aiUsed?: Record<string, { today: number; total: number }> } | null>(null);
  const load = useCallback(() => api.showrooms().then(setData).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { void load(); }, [load]);
  const isSuper = user.role === 'super';
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); notify(ok, true); await load(); } catch (e) { notify((e as Error).message); } };
  const [ns, setNs] = useState({ name: '', ownerName: '', phone: '', email: '', password: '' });
  if (!data) return <div className="view center">Loading</div>;
  const createWs = async () => {
    try {
      const out = await api.showroomCreate('', ns.name, { name: ns.ownerName, phone: ns.phone || undefined, email: ns.email, password: ns.password || undefined });
      setNs({ name: '', ownerName: '', phone: '', email: '', password: '' });
      await load();
      await dlg.info({ title: `Workspace ${out.showroom.name} added`, text: out.tempPassword
        ? `${ns.ownerName} can log in now as the workspace admin.\nEmail: ${ns.email}\nTemporary password: ${out.tempPassword}\nThis password is shown only once: copy it now.`
        : `${ns.ownerName} can log in now as the workspace admin with ${ns.email} and the password you typed.` });
    } catch (e) { notify((e as Error).message); }
  };

  return (
    <div style={{ height: '100%', overflow: 'auto' }} data-testid="showrooms-view"><div style={{ padding: 24, maxWidth: 980, margin: '0 auto' }}>
      {isSuper && (
        <div style={card}>
          <h2>New workspace</h2>
          <p className="hint">For a showroom, builder, architect, designer or expo. It starts with a copy of the main catalogue. The owner becomes its admin.</p>
          <form style={row} onSubmit={(e) => { e.preventDefault(); void createWs(); }}>
            <input placeholder="Workspace name, e.g. Expo" value={ns.name} onChange={(e) => setNs({ ...ns, name: e.target.value })} data-testid="new-showroom-name" />
            <input placeholder="Owner name" value={ns.ownerName} onChange={(e) => setNs({ ...ns, ownerName: e.target.value })} data-testid="new-owner-name" />
            <input placeholder="Owner phone" inputMode="numeric" value={ns.phone} onChange={(e) => setNs({ ...ns, phone: e.target.value })} data-testid="new-owner-phone" />
            <input type="email" placeholder="Owner email (their login)" value={ns.email} onChange={(e) => setNs({ ...ns, email: e.target.value })} data-testid="new-owner-email" autoComplete="off" />
            <input type="password" placeholder="Password (empty = make one)" value={ns.password} onChange={(e) => setNs({ ...ns, password: e.target.value })} data-testid="new-owner-password" autoComplete="new-password" />
            <button className="abtn primary" disabled={!ns.name || !ns.ownerName || !ns.email} data-testid="new-showroom">New workspace</button>
          </form>
        </div>
      )}
      {data.showrooms.map((s) => <ShowroomCard key={s.id} s={s} master={s.id === data.master} isSuper={isSuper} single={data.showrooms.length === 1}
        used={data.aiUsed?.[s.id]} configs={data.configs.filter((c) => c.showroomId === s.id)} owner={data.users.find((u) => u.showroomId === s.id && u.role === 'admin' && u.email === s.owner?.email) ?? data.users.find((u) => u.showroomId === s.id && u.role === 'admin')} editing={editing} onEdit={onEdit} run={run} reload={load} current={current} dlg={dlg} notify={notify} />)}
    </div>{dialogNode}</div>
  );
}

/** A showroom logo file -> a WebP (max 800 px wide / 400 px high, transparency kept) stored with the catalogue pictures;
 *  returns its address on this site (/studio/catalogue/previews/brand/logo-<id>-<time>.webp?v=…). */
export async function uploadLogo(id: string, f: File): Promise<string> {
  if (f.size > 8_000_000) throw new Error('That logo file is too large (max 8 MB).');
  const src = URL.createObjectURL(f);
  try {
    const im = new Image(); im.src = src;
    await im.decode().catch(() => { throw new Error('That file is not a picture we can read.'); });
    const w0 = im.naturalWidth || 400, h0 = im.naturalHeight || 200, k = Math.min(1, 800 / w0, 400 / h0);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/webp', 0.9);
    if (!data.startsWith('data:image/webp')) throw new Error('This browser cannot make WebP images. Please use Chrome or Edge for the admin.');
    const r = await api.savePreview(`previews/brand/logo-${id}-${Date.now().toString(36)}.webp`, data);
    return `/studio/catalogue/${r.path}`;
  } finally { URL.revokeObjectURL(src); }
}

function ShowroomCard({ s, master, isSuper, single, used, configs, owner, editing, onEdit, run, reload, current, dlg, notify }: {
  s: Showroom; master: boolean; isSuper: boolean; single: boolean; used?: { today: number; total: number }; configs: CatalogueConfig[]; owner?: AdminUser; editing: Editing | null; onEdit(e: Editing): void; run(fn: () => Promise<unknown>, ok: string): Promise<void>;
  reload(): unknown; current: Dataset | null; dlg: Dialogs; notify(text: string, ok?: boolean): void;
}) {
  const [b, setB] = useState({ name: s.name, logoUrl: s.branding.logoUrl ?? '', primary: s.branding.colours?.primary ?? '', accent: s.branding.colours?.accent ?? '', skin: s.branding.skin ?? '' });
  const link = `${location.origin}/s/${s.id}/`;
  // the catalogue open in the Dataset tab belongs to this showroom (then "Save config" can save it here)
  const openHere = current != null && (editing ? editing.showroomId === s.id : isSuper ? master : true);
  const saveCfg = async () => { if (current) await saveConfigFlow(dlg, s.id, current, notify, reload); };
  const copyCfg = async () => {
    const choices = [{ value: 'master', label: 'Master catalogue' }, ...configs.map((c) => ({ value: String(c.id), label: c.name }))];
    const r = await dlg.ask({ title: 'Copy config', text: 'Make a new config of this workspace from the main catalogue or one of its configs.', choiceLabel: 'Copy from', choices, label: 'Name of the copy', value: '', ok: 'Copy' });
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
    <details style={card} data-testid="showroom-card" data-id={s.id} open={single || undefined}>
      <summary style={{ cursor: 'pointer', listStyle: 'revert' }}><h2 style={{ margin: '0 0 4px', display: 'inline' }}>{s.name}{master ? ' (main)' : ''}</h2>
        {s.owner?.name && <span className="hint" style={{ marginLeft: 10 }} data-testid="showroom-owner">Owner: {s.owner.name}{s.owner.email ? ` · ${s.owner.email}` : ''}{s.owner.phone ? ` · ${s.owner.phone}` : ''}</span>}</summary>
      <div style={row}><span className="hint">Visitor link:</span><a href={link} target="_blank" rel="noreferrer" data-testid="showroom-link">{link}</a></div>
      {!master && isSuper && <OwnerBox s={s} owner={owner} name={b.name} setName={(name) => setB((x) => ({ ...x, name }))} run={run} />}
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
          title={openHere ? 'Save the catalogue open in the Catalogue tab as a config of this workspace' : 'Open one of this workspace\'s configs (Edit) to save it under a name'}>Save config</button>
        <button className="abtn" data-testid="config-copy" onClick={() => void copyCfg()}>Copy config</button>
        <span className="hint">{openHere ? `Save config saves what is open in the Catalogue tab${editing ? ` (${editing.configName})` : ''}.` : 'To save: open a config of this workspace first (Edit).'}</span>
      </div>
      {!master && <LayoutBox s={s} run={run} notify={notify} />}
      {!master && isSuper && <LimitsBox s={s} run={run} used={used} />}
      {!master && !isSuper && s.branding.ai?.total != null && <p className="hint" data-testid="limits-left"><b>AI pictures left: {Math.max(0, s.branding.ai.total - (used?.total ?? 0))}</b> of {s.branding.ai.total}</p>}
      <AiHistoryBox s={s} notify={notify} />
      <HistoryBox id={s.id} auto={single} />
      <ExportBox s={s} master={master} configs={configs} notify={notify} />
      <h3>Branding (design-kit PDF)</h3>
      <form style={row} onSubmit={(e) => { e.preventDefault(); void run(() => api.showroomUpdate(s.id, { name: b.name, branding: { logoUrl: b.logoUrl, skin: b.skin, colours: { primary: b.primary, accent: b.accent } } }), 'Branding saved.'); }}>
        <input value={b.logoUrl} onChange={(e) => setB({ ...b, logoUrl: e.target.value })} placeholder="Logo URL (https://… or /brand/…)" aria-label="Logo URL" style={{ minWidth: 260 }} data-testid="brand-logo" />
        {/* Showroom logo upload: stored like the catalogue pictures (admin 'preview' action, studio/catalogue/previews/brand/)
            and saved as branding.logoUrl at once. Used by the design-kit PDF and the saved design image. */}
        <label className="abtn brand-logo-up" data-testid="brand-logo-upload-label">
          {b.logoUrl ? <img src={b.logoUrl} alt="" className="brand-logo-thumb" data-testid="brand-logo-thumb" /> : null}Upload showroom logo
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style={{ display: 'none' }} data-testid="brand-logo-upload"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => {
              const url = await uploadLogo(s.id, f);
              setB((x) => ({ ...x, logoUrl: url }));
              await api.showroomUpdate(s.id, { name: b.name, branding: { logoUrl: url, skin: b.skin, colours: { primary: b.primary, accent: b.accent } } });
            }, 'Showroom logo saved.'); }} />
        </label>
        <input value={b.primary} onChange={(e) => setB({ ...b, primary: e.target.value })} placeholder="#Primary" aria-label="Primary colour" size={9} data-testid="brand-primary" />
        <input value={b.accent} onChange={(e) => setB({ ...b, accent: e.target.value })} placeholder="#Accent" aria-label="Accent colour" size={9} data-testid="brand-accent" />
        <select value={b.skin} onChange={(e) => setB({ ...b, skin: e.target.value })} aria-label="App look (skin)" data-testid="brand-skin" title="The look of this workspace's link: Standard, or Soft neumorphism (uses the logo and colours above)">
          <option value="">Look: Standard</option>
          <option value="neu">Look: Soft neumorphism</option>
        </select>
        <button className="abtn" data-testid="brand-save">Save branding</button>
      </form>
    </details>
  );
}

/** Everyone who used this workspace's link, newest first; a click opens their pictures and choices. Loaded on demand. */
function HistoryBox({ id, auto }: { id: string; auto?: boolean }) {
  const [list, setList] = useState<Client[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<Client | null>(null);
  const load = async () => {
    setBusy(true); setErr('');
    try { setList(groupClients((await api.workspaceLeads(id)).leads ?? [])); } catch (e: any) { setErr(e?.message || 'Could not load the history.'); }
    setBusy(false);
  };
  useEffect(() => { if (auto) void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<>
    <h3>History</h3>
    <div style={row}>
      <button type="button" className="abtn primary" disabled={busy} onClick={() => void load()} data-testid="workspace-history">{busy ? 'Loading…' : list ? 'Refresh' : 'Show history'}</button>
      {list && <span className="hint">{list.length ? `${list.length} ${list.length === 1 ? 'person' : 'people'}` : 'Nobody has used this workspace yet.'}</span>}
      {err && <span className="hint err" role="alert">{err}</span>}
    </div>
    {list?.map((c) => (
      <div key={c.key} style={row}>
        <strong style={{ minWidth: 220 }}>{c.name}</strong>
        <span className="hint">{c.phone} · {c.email} · {c.visits.length} {c.visits.length === 1 ? 'visit' : 'visits'} · last {new Date(c.last).toLocaleString()}</span>
        <button type="button" className="abtn" onClick={() => setOpen(c)} data-testid="workspace-history-open">Open</button>
      </div>
    ))}
    {open && <ClientPanel client={open} onClose={() => setOpen(null)} />}
  </>);
}

/** Super admin: change the workspace's name and its owner's name, phone and email (the owner logs in with the email). */
function OwnerBox({ s, owner, name, setName, run }: { s: Showroom; owner?: AdminUser; name: string; setName(v: string): void; run(fn: () => Promise<unknown>, ok: string): Promise<void> }) {
  const [o, setO] = useState({ name: owner?.name ?? s.owner?.name ?? '', phone: owner?.phone ?? s.owner?.phone ?? '', email: owner?.email ?? s.owner?.email ?? '' });
  const save = () => run(async () => {
    if (name.trim() !== s.name) await api.showroomUpdate(s.id, { name });
    if (o.name !== (s.owner?.name ?? '') || o.phone !== (s.owner?.phone ?? '') || o.email !== (s.owner?.email ?? '')) await api.showroomOwner(s.id, o);
  }, 'Workspace and owner saved.');
  return (<>
    <h3>Workspace and owner</h3>
    <form style={row} onSubmit={(e) => { e.preventDefault(); void save(); }} data-testid="owner-form">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workspace name" aria-label="Workspace name" data-testid="brand-name" />
      <input value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} placeholder="Owner name" aria-label="Owner name" data-testid="owner-name" />
      <input value={o.phone} inputMode="numeric" onChange={(e) => setO({ ...o, phone: e.target.value })} placeholder="Owner phone" aria-label="Owner phone" data-testid="owner-phone" />
      <input type="email" value={o.email} onChange={(e) => setO({ ...o, email: e.target.value })} placeholder="Owner email (their login)" aria-label="Owner email" style={{ minWidth: 240 }} data-testid="owner-email" autoComplete="off" />
      <button className="abtn primary" data-testid="owner-save">Save</button>
    </form>
    <p className="hint">A new email becomes their login (and their Google sign-in); they are signed out once. The password stays.</p>
  </>);
}

/** History: how many AI pictures are left and every picture made here: who, the original photo, what they picked, the result. */
function AiHistoryBox({ s, notify }: { s: Showroom; notify(text: string, ok?: boolean): void }) {
  const [h, setH] = useState<AiHistory | null>(null), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); try { setH(await api.aiHistory(s.id)); } catch (e) { notify((e as Error).message); } finally { setBusy(false); } };
  const toggle = () => { const o = !open; setOpen(o); if (o) void load(); };
  const img: CSSProperties = { width: 150, height: 110, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--a-line)', background: '#0001', display: 'block' };
  return (<>
    <h3>AI picture history</h3>
    <div style={row}>
      <button className="abtn" onClick={toggle} data-testid="history-toggle">{open ? 'Hide history' : 'History'}</button>
      {open && <button className="abtn" onClick={() => void load()} disabled={busy} data-testid="history-refresh">{busy ? 'Loading…' : 'Refresh'}</button>}
      {h && open && <span className="hint" data-testid="history-left">Made so far: <b>{h.used}</b>{h.total != null ? <> of <b>{h.total}</b> · left: <b>{h.left}</b></> : ' · no limit set'}</span>}
    </div>
    {open && h && (h.items.length === 0 ? <p className="hint" data-testid="history-empty">No AI pictures made in this workspace yet.</p> : (
      <div style={{ display: 'grid', gap: 10, margin: '8px 0' }} data-testid="history-list">
        {h.items.map((g) => (
          <div key={g.id} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', border: '1px solid var(--a-line)', borderRadius: 8, padding: 10 }} data-testid="history-item" data-status={g.status}>
            <figure style={{ margin: 0 }}>{g.originalUrl ? <a href={g.originalUrl} target="_blank" rel="noreferrer"><img src={g.originalUrl} alt="Original" style={img} loading="lazy" /></a> : <div style={img} />}<figcaption className="hint">Original</figcaption></figure>
            <figure style={{ margin: 0 }}>{g.resultUrl ? <a href={g.resultUrl} target="_blank" rel="noreferrer"><img src={g.resultUrl} alt="AI picture" style={img} loading="lazy" /></a> : <div style={{ ...img, display: 'grid', placeItems: 'center' }} className="hint">{g.status === 'failed' ? 'Failed' : g.status === 'done' ? 'No picture' : 'Making…'}</div>}<figcaption className="hint">AI picture</figcaption></figure>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div><strong>{g.visitor}</strong> <span className="hint">{g.phone} · {g.room} · V{g.version} · {new Date(g.createdAt).toLocaleString()}</span></div>
              {(g.status === 'failed' || g.reused) && <div className="hint">{g.status === 'failed' ? `Failed${g.error ? `: ${g.error}` : ''}` : 'Re-used an earlier picture'} · not counted</div>}
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {g.changes.map((c, i) => <li key={i}>{c.label}{c.line ? `: ${c.line}` : ''}{c.hex ? <span style={{ display: 'inline-block', width: 10, height: 10, background: c.hex, marginLeft: 6, border: '1px solid #8886', borderRadius: 2 }} /> : null}</li>)}
                {g.customText && <li>“{g.customText}”</li>}
                {!g.changes.length && !g.customText && <li className="hint">No choices recorded</li>}
              </ul>
            </div>
          </div>
        ))}
      </div>
    ))}
  </>);
}

/** Super admin: the total number of AI pictures this workspace's visitors may make (on top of the site's settings in the AI menu). */
function LimitsBox({ s, run, used }: { s: Showroom; run(fn: () => Promise<unknown>, ok: string): Promise<void>; used?: { today: number; total: number } }) {
  const [v, setV] = useState(s.branding.ai?.total != null ? String(s.branding.ai.total) : '');
  const made = used?.total ?? 0, left = v.trim() !== '' ? Math.max(0, Number(v) - made) : null;
  const save = (total: number | null, ok: string) => run(() => api.showroomUpdate(s.id, { branding: { ...s.branding, ai: total == null ? null : { total } } }), ok);
  return (<>
    <h3>AI picture limit</h3>
    <form style={row} onSubmit={(e) => { e.preventDefault(); void save(v.trim() === '' ? null : Number(v), v.trim() === '' ? 'No limit for this workspace.' : 'AI picture limit saved.'); }} data-testid="limits-form">
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><strong>Total AI pictures</strong>
        <input type="number" min={0} value={v} onChange={(e) => setV(e.target.value)} placeholder="no limit" style={{ width: 130 }} data-testid="limit-total" /></label>
      <button className="abtn primary" data-testid="limits-save">Save</button>
    </form>
    <p className="hint" data-testid="limits-used">Made so far: <b>{made}</b>{left != null ? <> · left: <b>{left}</b></> : null}. All visitors of this workspace together, ever. When it is used up they keep the quick preview and see no error. Empty = no limit.</p>
  </>);
}

type Where = 'primary' | 'secondary' | 'off';
/** Which categories this workspace's visitors see, and whether each is under Primary or Secondary in the category bar. */
function LayoutBox({ s, run, notify }: { s: Showroom; run(fn: () => Promise<unknown>, ok: string): Promise<void>; notify(text: string, ok?: boolean): void }) {
  const [cats, setCats] = useState<{ id: string; name: string; n: number }[] | null>(null);
  const [rows, setRows] = useState<Record<string, Where>>({});
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/dataset${s.activeConfigId != null ? `?config=${s.activeConfigId}` : ''}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Could not read the catalogue (${res.status}).`);
      const ds = (await res.json()) as Dataset;
      const list = ds.categories.map((c) => ({ id: c.id, name: c.name, n: (c.types ?? []).length }));
      const l = s.branding.layout;
      setRows(Object.fromEntries(list.map((c) => [c.id, l ? (l.primary.includes(c.id) ? 'primary' : l.secondary.includes(c.id) ? 'secondary' : 'off') : c.id === 'temples' ? 'primary' : 'secondary'] as [string, Where])));
      setCats(list);
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  const save = (layout: { primary: string[]; secondary: string[] } | null, ok: string) => run(() => api.showroomUpdate(s.id, { branding: { ...s.branding, layout } }), ok);
  const apply = () => {
    const primary = cats!.filter((c) => rows[c.id] === 'primary').map((c) => c.id), secondary = cats!.filter((c) => rows[c.id] === 'secondary').map((c) => c.id);
    if (!primary.length && !secondary.length) { notify('Choose at least one category for visitors.'); return; }
    void save({ primary, secondary }, 'Categories saved. Visitors see them on the next reload.');
  };
  return (<>
    <h3>Categories visitors see</h3>
    <div data-testid="layout-box">
      {!cats ? (
        <div style={row}>
          <button className="abtn" disabled={busy} onClick={() => void open()} data-testid="layout-open">{busy ? 'Loading' : 'Choose categories'}</button>
          <span className="hint">{s.branding.layout ? `Custom: ${s.branding.layout.primary.length} Primary, ${s.branding.layout.secondary.length} Secondary.` : 'Now: every category (Temple is Primary when there is one).'}</span>
        </div>
      ) : (<>
        <p className="hint">Primary and Secondary are the two tabs at the top of the category bar. Hidden categories stay in the catalogue but visitors do not see them. With only one group there are no tabs.</p>
        {cats.map((c) => (
          <div key={c.id} style={row} data-testid="layout-row" data-id={c.id}>
            <strong style={{ minWidth: 220 }}>{c.name}</strong>
            <select value={rows[c.id]} onChange={(e) => setRows({ ...rows, [c.id]: e.target.value as Where })} aria-label={`${c.name}: where`} data-testid="layout-where" style={{ width: 160, flex: "none" }}>
              <option value="primary">Primary</option><option value="secondary">Secondary</option><option value="off">Hidden</option>
            </select>
            <span className="hint">{c.n} {c.n === 1 ? 'type' : 'types'}</span>
          </div>
        ))}
        <div style={row}>
          <button className="abtn primary" onClick={apply} data-testid="layout-save">Save categories</button>
          <button className="abtn" onClick={() => void save(null, 'Back to every category.').then(() => setCats(null))} data-testid="layout-reset">Show every category</button>
          <button className="abtn" onClick={() => setCats(null)}>Close</button>
        </div>
      </>)}
    </div>
  </>);
}

/** Save a dataset under a name in a showroom; an existing name asks before it is overwritten. */
export async function saveConfigFlow(dlg: Dialogs, showroomId: string, dataset: Dataset, notify: (t: string, ok?: boolean) => void, after?: () => unknown): Promise<CatalogueConfig | null> {
  const r = await dlg.ask({ title: 'Save config', text: 'Save the catalogue open in the Catalogue tab under a name.', label: 'Config name', value: '', ok: 'Save' });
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
