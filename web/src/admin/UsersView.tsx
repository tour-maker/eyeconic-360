// Users page (FEATURE_SHOWROOMS=1). Super admin: everyone; add Staff / Admin / Super admin to any workspace.
// Workspace admin: the people of their workspace; can add, edit and remove Staff only (the server checks this too).
// Staff have no login: their phone or email typed in the visitor details form turns on staff mode on that device.
// Admins and super admins log in with email + password (a temporary password is made when none is typed, shown once).
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { api, type AdminUser, type Role, type Showroom } from './api';
import { useDialog } from './Dialog';

const card: CSSProperties = { border: '1px solid var(--a-line)', borderRadius: 10, padding: 16, margin: '0 0 16px', background: 'var(--a-node)', color: 'var(--a-text)' };
const row: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' };
/** the words in the "Add a person" list: who they are and what they can do */
const PICK: Partial<Record<Role, string>> = { staff: 'Employee: shows the studio (no login)', editor: 'Temple editor: adds temples (login)', admin: 'Owner / admin: full control (login)', super: 'Super admin (360Eye)' };
const ROLE: Record<Role, string> = { editor: 'Temple editor', guest: 'Guest', client: 'Client', staff: 'Staff', admin: 'Admin', super: 'Super admin' };

export function UsersView({ user, notify, embedded = false, below }: { user: AdminUser; notify(text: string, ok?: boolean): void; embedded?: boolean; below?: ReactNode }) {
  const [dlg, dialogNode] = useDialog();
  const [data, setData] = useState<{ showrooms: Showroom[]; users: AdminUser[]; master: string } | null>(null);
  const load = useCallback(() => api.showrooms().then(setData).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { void load(); }, [load]);
  const isSuper = user.role === 'super';
  const blank = { name: '', phone: '', email: '', role: 'staff' as Role, showroomId: isSuper ? '' : user.showroomId ?? '', password: '' };
  const [nu, setNu] = useState(blank);
  if (!data) return <div className="view center">Loading</div>;
  const wsName = (id: string | null) => (id ? data.showrooms.find((s) => s.id === id)?.name ?? id : 'All workspaces');
  const canEdit = (u: AdminUser) => isSuper || ((u.role === 'staff' || u.role === 'editor') && u.showroomId === user.showroomId);

  const add = async () => {
    try {
      const out = await api.userCreate({ name: nu.name, phone: nu.phone || undefined, email: nu.email || undefined, role: nu.role,
        showroomId: nu.role === 'super' ? null : nu.showroomId || user.showroomId, password: nu.role === 'staff' ? undefined : nu.password || undefined });
      setNu(blank); await load();
      if (out.tempPassword) await dlg.info({ title: `${out.user.name ?? out.user.email} added`, text: `Email: ${out.user.email}\nTemporary password: ${out.tempPassword}\nThis password is shown only once: copy it now.` });
      else notify(`${out.user.name ?? 'Person'} added as ${ROLE[out.user.role]}.`, true);
    } catch (e) { notify((e as Error).message); }
  };
  const edit = async (u: AdminUser) => {
    const n = await dlg.ask({ title: `Edit ${u.name ?? u.email}`, label: 'Name', value: u.name ?? '', ok: 'Next' }); if (!n) return;
    const p = await dlg.ask({ title: `Phone of ${n.value}`, label: 'Phone (10 digits, or "-" for none)', value: u.phone ?? '-', ok: 'Next' }); if (!p) return;
    const e = await dlg.ask({ title: `Email of ${n.value}`, label: u.role === 'staff' ? 'Email (or "-" for none)' : 'Email (their login)', value: u.email ?? '-', ok: 'Save' }); if (!e) return;
    try { await api.userUpdate(u.id!, { name: n.value, phone: p.value === '-' ? '' : p.value, email: e.value === '-' ? '' : e.value }); notify('Saved.', true); await load(); }
    catch (err) { notify((err as Error).message); }
  };
  const remove = async (u: AdminUser) => {
    if (!(await dlg.confirm({ title: `Remove ${u.name ?? u.email}?`, text: u.role === 'staff' ? 'Their phone and email no longer turn on staff mode.' : 'Their login stops working now.', ok: 'Remove', danger: true }))) return;
    try { await api.userDelete(u.id!); notify('Removed.', true); await load(); } catch (err) { notify((err as Error).message); }
  };
  const reset = async (u: AdminUser) => {
    const r = await dlg.ask({ title: `New password for ${u.email}`, label: 'Password (10+ characters)', value: '', ok: 'Set password' });
    if (!r) return;
    try { await api.userReset(u.id!, r.value); notify('Password changed. Their old sessions ended.', true); } catch (err) { notify((err as Error).message); }
  };
  const roles: Role[] = isSuper ? ['staff', 'editor', 'admin', 'super'] : ['staff', 'editor'];

  return (
    <div style={embedded ? undefined : { height: '100%', overflow: 'auto' }} data-testid="users-view"><div style={{ padding: 24, maxWidth: 980, margin: '0 auto' }}>
      <div style={card}>
        <h2>Add a person</h2>
        <p className="hint">Employees need only a phone or an email (typed in the visitor details form they get the staff view). Everyone else signs in with email and password.</p>
        <form style={row} onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input placeholder="Name" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} data-testid="new-user-name" />
          <input placeholder="Phone" inputMode="numeric" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} data-testid="new-user-phone" />
          <input type="email" placeholder="Email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} data-testid="new-user-email" autoComplete="off" />
          <select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as Role })} data-testid="new-user-role" aria-label="Role">
            {roles.map((r) => <option key={r} value={r}>{PICK[r]}</option>)}
          </select>
          {isSuper && nu.role !== 'super' && (
            <select value={nu.showroomId} onChange={(e) => setNu({ ...nu, showroomId: e.target.value })} data-testid="new-user-showroom" aria-label="Workspace">
              <option value="">Workspace…</option>
              {data.showrooms.filter((s) => nu.role === 'staff' || nu.role === 'editor' || s.id !== data.master).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {nu.role !== 'staff' && <input type="password" placeholder="Password (empty = make one)" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} data-testid="new-user-password" autoComplete="new-password" />}
          <button className="abtn primary" data-testid="new-user" disabled={!nu.name || (!nu.phone && !nu.email) || (nu.role !== 'staff' && !nu.email) || (isSuper && nu.role !== 'super' && !nu.showroomId)}>Add</button>
        </form>
      </div>
      <div style={card}>
        <h2>{isSuper ? 'Everyone' : `People of ${wsName(user.showroomId)}`}</h2>
        {data.users.length === 0 && <p className="hint">Nobody yet.</p>}
        {data.users.map((u) => (
          <div key={u.id} style={row} data-testid="user-row" data-role={u.role}>
            <strong style={{ minWidth: 160 }}>{u.name ?? u.email}</strong>
            <span className="badge">{ROLE[u.role]}</span>
            <span className="hint" style={{ minWidth: 120 }}>{wsName(u.showroomId)}</span>
            <span className="hint">{[u.phone, u.email].filter(Boolean).join(' · ')}</span>
            {canEdit(u) && <button className="abtn" onClick={() => void edit(u)} data-testid="user-edit">Edit</button>}
            {isSuper && u.role !== 'staff' && <button className="abtn" onClick={() => void reset(u)} data-testid="user-reset">Reset password</button>}
            {canEdit(u) && u.id !== user.id && <button className="abtn" onClick={() => void remove(u)} data-testid="user-delete">Remove</button>}
          </div>
        ))}
      </div>
    </div>{below}{dialogNode}</div>
  );
}
