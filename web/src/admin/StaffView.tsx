// Staff page: the people who may sign in to the studio with Google (api/auth/staff).
// Super admin: add a person, change role, disable / enable (nobody is ever deleted: "Disable" keeps them, "Enable" undoes it).
// Admin (or the old password login): read only. The server checks this too.
// Same look as the Users page (UsersView, which is tied to FEATURE_SHOWROOMS workspaces).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ROLE_NAME, staffApi, type HistoryPerson, type Role, type StaffPerson, type StaffUser } from './api';
import { useDialog } from './Dialog';
import { BrandingCard } from './BrandingCard';

// was: const ROLES: Role[] = ['client', 'staff', 'admin', 'super'];
const ROLES: Role[] = ['guest', 'client', 'staff', 'admin', 'super'];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

// The page is in parts (tabs): Team, Guests, Showroom logo, and (FEATURE_SHOWROOMS) the workspace logins (UsersView).
type Part = 'team' | 'guest' | 'logo' | 'accounts';
export function StaffView({ me, notify, accounts, onHistory }: { me: StaffUser | null; notify(text: string, ok?: boolean): void; accounts?: ReactNode; onHistory?(p: HistoryPerson): void }) {
  const [dlg, dialogNode] = useDialog();
  const [staff, setStaff] = useState<StaffPerson[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const blank = { name: '', email: '', role: 'staff' as Role, limit: '15', phone: '' };
  const [nu, setNu] = useState(blank);
  const isSuper = me?.role === 'super';
  const load = useCallback(() => staffApi.list().then((r) => { setStaff(r.staff ?? []); setErr(''); }).catch((e) => { setStaff([]); setErr(/sign in/i.test(e.message) ? 'To see and manage the team, log out and sign in with Google.' : e.message); }), []);
  useEffect(() => { void load(); }, [load]);
  // GUEST ACCESS: the free AI designs per guest (admin setting, default 3), a Guests / Team filter, Reset count
  const [guestLimit, setGuestLimit] = useState<number | null>(null);
  const [show, setShow] = useState<Part>(accounts ? 'accounts' : 'team');
  useEffect(() => { staffApi.guestSettings().then((r) => setGuestLimit(r.limit)).catch(() => setGuestLimit(null)); }, []);
  const saveGuestLimit = (raw: string) => {
    const v = Number(raw);
    if (!Number.isInteger(v) || v < 0 || v > 1000) { notify('Free designs must be a whole number from 0 to 1000.'); return; }
    if (v === guestLimit) return;
    void run(() => staffApi.saveGuestSettings(v).then((r) => setGuestLimit(r.limit)), `Guests now get ${v} free AI ${v === 1 ? 'design' : 'designs'}.`);
  };
  const resetCount = async (s: StaffPerson) => {
    if (!(await dlg.confirm({ title: `Reset ${s.name ?? s.email}'s count?`, text: 'Their earlier AI pictures stop counting, so they get their free designs again. Their pictures are kept.', ok: 'Reset count' }))) return;
    void run(() => staffApi.update({ id: s.id, resetCount: true }), `${s.name ?? s.email}: count reset.`);
  };
  const guests = staff?.filter((s) => s.role === 'guest').length ?? 0;
  const shown = staff?.filter((s) => (show === 'guest' ? s.role === 'guest' : s.role !== 'guest')) ?? null;
  const parts: [Part, string][] = [...(accounts ? [['accounts', 'Workspace logins'] as [Part, string]] : []), ['team', staff ? `Team · ${staff.length - guests}` : 'Team'], ['guest', staff ? `Guests · ${guests}` : 'Guests'], ['logo', 'Showroom logo']];

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); notify(ok, true); await load(); return true; } catch (e) { notify((e as Error).message); return false; } finally { setBusy(false); }
  };
  const add = async () => {
    const p = { name: nu.name.trim(), email: nu.email.trim().toLowerCase(), role: nu.role, imageLimit: nu.role !== 'client' || nu.limit.trim() === '' ? null : Number(nu.limit),
      phone: nu.role === 'client' && nu.phone.trim() ? nu.phone.trim() : null };   // CLIENT PHONE
    if (await run(() => staffApi.add(p), `${p.name} added as ${ROLE_NAME[p.role]}.`)) setNu(blank);
  };
  const setRole = (s: StaffPerson, role: Role) => void run(() => staffApi.update({ id: s.id, role }), `${s.name ?? s.email} is now ${ROLE_NAME[role]}.`);
  const setLimit = (s: StaffPerson, raw: string) => {
    const v = raw.trim() === '' ? null : Number(raw);
    if (v !== null && (!Number.isInteger(v) || v < 0)) { notify('Picture limit must be a whole number, or empty for no limit.'); return; }
    if (v === (s.imageLimit ?? null)) return;
    void run(() => staffApi.update({ id: s.id, imageLimit: v }), `${s.name ?? s.email}: ${v === null ? 'no picture limit' : `${v} AI pictures`}.`);
  };
  // CLIENT PHONE: a Client's phone, for their own lead and the WhatsApp share ('' = none)
  const PHONE = /^(\+?91|0)?\d{10}$/;
  const setPhone = (s: StaffPerson, raw: string) => {
    const v = raw.replace(/[\s()-]/g, '');
    if (v && !PHONE.test(v)) { notify('Phone must be a 10-digit mobile number.'); return; }
    if ((v || null) === (s.phone ?? null)) return;
    void run(() => staffApi.update({ id: s.id, phone: v || null }), `${s.name ?? s.email}: ${v ? 'phone saved' : 'phone removed'}.`);
  };
  const toggle = async (s: StaffPerson) => {
    if (!s.disabled && !(await dlg.confirm({ title: `Disable ${s.name ?? s.email}?`, text: 'They can no longer sign in to the studio. Nothing is deleted: press Enable to undo.', ok: 'Disable', danger: true }))) return;
    void run(() => staffApi.update({ id: s.id, disabled: !s.disabled }), `${s.name ?? s.email} ${s.disabled ? 'enabled' : 'disabled'}.`);
  };

  return (
    <div className="view staff-view" data-testid="staff-view"><div className="staff-wrap">
      <div className="staff-head">
        <h2>{accounts ? 'People' : 'Staff'}</h2>
        {show !== 'accounts' && <p className="hint" data-testid="staff-google-line">People sign in to the studio with Google using this email.</p>}
        {!isSuper && show !== 'accounts' && <p className="hint" data-testid="staff-readonly">Only a super admin can add people or change them.</p>}
      </div>
      <div className="staff-filter" role="tablist" aria-label="Show" data-testid="staff-filter">
        {parts.map(([k, label]) => <button key={k} type="button" role="tab" className={`abtn${show === k ? ' primary' : ''}`} aria-selected={show === k} onClick={() => setShow(k)} data-testid={`staff-filter-${k}`}>{label}</button>)}
      </div>
      {show === 'accounts' && accounts}
      {show === 'guest' && <div className="staff-card guest-settings" data-testid="guest-settings">
        <h3>Guests (live-demo QR)</h3>
        <p className="hint">Anyone who signs in with Google and is not on the team becomes a Guest. Each AI picture counts, also each picture of a compare.</p>
        <label>Free AI designs per guest{isSuper
          ? <input type="number" min={0} max={1000} step={1} defaultValue={guestLimit ?? 20} key={`gl-${guestLimit}`} disabled={busy || guestLimit === null} data-testid="guest-limit"
              onBlur={(e) => saveGuestLimit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          : <b data-testid="guest-limit-text"> {guestLimit ?? '–'}</b>}</label>
      </div>}
      {/* the showroom logo on the saved design image (BrandingCard; works with workspaces off) */}
      {show === 'logo' && <BrandingCard notify={notify} />}
      {show === 'team' && isSuper && (
        <form className="staff-card staff-add" data-testid="staff-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <h3>Add person</h3>
          <label>Name<input value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} data-testid="staff-new-name" autoComplete="off" /></label>
          <label>Google email<input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} data-testid="staff-new-email" autoComplete="off" placeholder="name@gmail.com" /></label>
          <label>Role<select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as Role })} data-testid="staff-new-role">
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
          </select></label>
          {nu.role === 'client' && <label>Phone<input type="tel" inputMode="tel" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} data-testid="staff-new-phone" autoComplete="off" placeholder="98765 43210" /></label>}
          {nu.role === 'client' && <label>AI picture limit<input type="number" min={0} max={100000} step={1} value={nu.limit} onChange={(e) => setNu({ ...nu, limit: e.target.value })} data-testid="staff-new-limit" placeholder="No limit" /></label>}
          <button className="abtn primary" data-testid="staff-new-add" disabled={busy || nu.name.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nu.email.trim()) || (nu.role === 'client' && !!nu.phone.trim() && !PHONE.test(nu.phone.replace(/[\s()-]/g, '')))}>Add person</button>
        </form>
      )}
      {(show === 'team' || show === 'guest') && <div className="staff-card">
        {!staff && <p className="hint">Loading…</p>}
        {err && <p className="hint err" role="alert">{err}</p>}
        {staff && !staff.length && !err && <p className="hint">Nobody yet.</p>}
        {staff && staff.length > 0 && !shown!.length && <p className="hint">{show === 'guest' ? 'No guests yet.' : 'Nobody yet.'}</p>}
        {shown && shown.length > 0 && (
          <table className="staff-table">
            <thead><tr><th>Name</th><th>Google email</th><th>Role</th><th>Phone</th><th>AI pictures</th><th>Last seen</th><th>Status</th>{isSuper && <th />}</tr></thead>
            <tbody>
              {/* was: {staff.map((s) => ( */}
              {shown!.map((s) => (
                <tr key={s.id} data-testid="staff-row" data-role={s.role} className={s.disabled ? 'off' : ''}>
                  <td data-label="Name">{onHistory && (me?.role === 'admin' || me?.role === 'super')
                    ? <button type="button" className="name-link" title="See their pictures" onClick={() => onHistory({ id: Number(s.id), name: s.name ?? s.email, role: s.role })} data-testid="staff-history">{s.name ?? s.email}</button>
                    : <b>{s.name ?? '–'}</b>}{me && String(me.id) === String(s.id) && <span className="hint"> · you</span>}</td>
                  <td data-label="Google email" className="staff-email">{s.email}</td>
                  <td data-label="Role">{isSuper
                    ? <select value={s.role} disabled={busy} aria-label={`Role of ${s.name ?? s.email}`} data-testid="staff-role" onChange={(e) => setRole(s, e.target.value as Role)}>
                        {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
                      </select>
                    : <span className="badge" data-testid="staff-role-text">{ROLE_NAME[s.role] ?? s.role}</span>}</td>
                  <td data-label="Phone" data-testid="staff-phone-cell">{s.role !== 'client'
                    ? <span className="hint">–</span>
                    : isSuper
                    ? <input type="tel" inputMode="tel" className="staff-phone" defaultValue={s.phone ?? ''} key={`${s.id}-${s.phone ?? ''}`} placeholder="No phone" disabled={busy} aria-label={`Phone of ${s.name ?? s.email}`} data-testid="staff-phone"
                        onBlur={(e) => setPhone(s, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                    : <span className="hint">{s.phone ?? '–'}</span>}</td>
                  <td data-label="AI pictures" data-testid="staff-images">{s.role === 'guest'
                    ? <span className="staff-limit"><span className="hint" data-testid="guest-used">{s.imageUsed ?? 0} of {s.imageLimit ?? guestLimit ?? 20} free</span>
                        {isSuper && <button className="abtn" disabled={busy || !s.imageUsed} onClick={() => void resetCount(s)} data-testid="staff-reset-count">Reset count</button>}</span>
                    : s.role !== 'client'
                    ? <span className="hint">Unlimited</span>
                    : isSuper
                    ? <span className="staff-limit"><span className="hint">{s.imageUsed ?? 0} of</span>
                        <input type="number" min={0} max={100000} step={1} defaultValue={s.imageLimit ?? ''} key={`${s.id}-${s.imageLimit ?? ''}`} placeholder="No limit" disabled={busy} aria-label={`AI picture limit of ${s.name ?? s.email}`} data-testid="staff-limit"
                          onBlur={(e) => setLimit(s, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /></span>
                    : <span className="hint">{s.imageUsed ?? 0} of {s.imageLimit ?? '∞'}</span>}</td>
                  <td data-label="Last seen" className="hint">{when(s.lastSeenAt)}</td>
                  <td data-label="Status"><span className={`tag status ${s.disabled ? 'off' : 'on'}`} data-testid="staff-status">{s.disabled ? 'Disabled' : 'Active'}</span></td>
                  {isSuper && <td className="staff-act"><button className={`abtn${s.disabled ? '' : ' danger'}`} disabled={busy} data-testid="staff-toggle" onClick={() => void toggle(s)}>{s.disabled ? 'Enable' : 'Disable'}</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>}
    </div>{dialogNode}</div>
  );
}
