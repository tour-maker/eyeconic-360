// The logo on the visitor screens. In staff mode (src/staff.ts: a staff phone/email in the details form, or an admin
// login on this device) a small "Staff" menu shows top-right: New visitor, Leave staff mode. Visitors never see it.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Logo } from './Logo';
import { leaveStaff, staffByAdmin, staffName, useStaff } from '../staff';
import { canAdmin, isClient, signOut, useAuth } from '../auth';
import { useStore } from '../store';

export function StaffLogo(props: { h?: number; className?: string }) {
  const staff = useStaff();
  return (
    <>
      <span className="logo-hold"><Logo {...props} /></span>
      {staff && <StaffMenu />}
    </>
  );
}

/** The staff menu: fixed top-right on the logo screens; `inline` in the room screen's top bar (next to Finish visit). */
export function StaffMenu({ inline = false }: { inline?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const host = document.getElementById('app') ?? document.body;
  const name = staffName();
  const user = useAuth((s) => s.user);
  const lead = useStore((s) => s.lead);
  const home = useAuth((s) => s.home);
  const screen = useStore((s) => s.screen);
  // a staff member signed in with Google (auth.ts): their name, Finish visit, Admin / Staff list, Sign out
  if (user) {
    const atHome = home && screen === 'details';
    const client = isClient(user);   // a Client: their name, email and Sign out only (no Finish visit, no Staff home)
    const um = (
      <div className="staff-menu" style={inline ? { position: 'relative', zIndex: 60 } : { position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', right: 12, zIndex: 60 }} data-testid="staff-menu">
        <button className="btn sec um-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" data-testid="staff-menu-button">
          {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="um-av" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>}
          <span className="um-name">{inline ? user.name.split(' ')[0] : user.name}</span>
        </button>
        {open && (
          <div className="sheet um-sheet" role="menu" data-testid="staff-sheet">
            <div className="um-who"><b data-testid="staff-user-name">{user.name}</b><span>{user.email}</span><span className="um-role">{user.role === 'super' ? 'Super admin' : user.role === 'admin' ? 'Admin' : client ? 'Client' : 'Staff'}</span></div>
            {/* DISABLED: client-home — for a Client: Finish visit and Staff home. Was: {lead && <button … data-testid="finish-visit">…} and {!lead && !atHome && <button … data-testid="staff-home-link">…} */}
            {!client && lead && <button className="btn pri" role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('eye:new-visitor')); }} data-testid="finish-visit">Finish visit</button>}
            {!client && !lead && !atHome && <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); useAuth.setState({ home: true }); useStore.getState().go('details'); }} data-testid="staff-home-link">Staff home</button>}
            {user.role === 'super' && <a className="btn sec" role="menuitem" href="/admin#staff" data-testid="staff-list-link">Staff list</a>}
            {user.manages && <a className="btn sec" role="menuitem" href="/admin" data-testid="workspace-admin-link">Add temple</a>}
            {canAdmin(user) && <a className="btn sec" role="menuitem" href="/admin" data-testid="admin-link">Admin</a>}
            <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); void signOut(); if (useStore.getState().lead) window.dispatchEvent(new CustomEvent('eye:end-visit')); }} data-testid="sign-out">Sign out</button>
          </div>
        )}
      </div>
    );
    return inline ? um : createPortal(um, host);
  }
  const menu = (
    <div style={inline ? { position: 'relative', zIndex: 60 } : { position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', right: 12, zIndex: 60 }} data-testid="staff-menu">
      <button className="btn sec" style={{ padding: '6px 12px', minHeight: 0, fontSize: 13, whiteSpace: 'nowrap' }} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="staff-menu-button">Staff{name && !inline ? ` · ${name.split(' ')[0]}` : ''}</button>
      {open && (
        <div className="sheet" role="menu" style={{ position: 'absolute', right: 0, top: 40, width: 220, padding: 10, display: 'grid', gap: 8 }} data-testid="staff-sheet">
          <p className="sub" data-testid="staff-on" style={{ margin: 0 }}>Staff mode is on{staffByAdmin() ? ' (admin logged in)' : ''}.</p>
          <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('eye:new-visitor')); }} data-testid="staff-new-visitor">New visitor</button>
          {staffByAdmin()
            ? <p className="note" style={{ margin: 0 }}>Log out of the admin to leave staff mode.</p>
            : <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); leaveStaff(); }} data-testid="staff-leave">Leave staff mode</button>}
        </div>
      )}
    </div>
  );
  return inline ? menu : createPortal(menu, host);
}
