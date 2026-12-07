// The logo on the visitor screens. In staff mode (src/staff.ts: a staff phone/email in the details form, or an admin
// login on this device) a small "Staff" menu shows top-right: New visitor, Leave staff mode. Visitors never see it.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Logo } from './Logo';
import { leaveStaff, staffByAdmin, staffName, useStaff } from '../staff';

export function StaffLogo(props: { h?: number; className?: string }) {
  const staff = useStaff();
  return (
    <>
      <span className="logo-hold"><Logo {...props} /></span>
      {staff && <StaffMenu />}
    </>
  );
}

function StaffMenu() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const host = document.getElementById('app') ?? document.body;
  const name = staffName();
  return createPortal(
    <div style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', right: 12, zIndex: 60 }} data-testid="staff-menu">
      <button className="btn sec" style={{ padding: '6px 12px', minHeight: 0, fontSize: 13 }} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="staff-menu-button">Staff{name ? ` · ${name.split(' ')[0]}` : ''}</button>
      {open && (
        <div className="sheet" role="menu" style={{ position: 'absolute', right: 0, top: 40, width: 220, padding: 10, display: 'grid', gap: 8 }} data-testid="staff-sheet">
          <p className="sub" data-testid="staff-on" style={{ margin: 0 }}>Staff mode is on{staffByAdmin() ? ' (admin logged in)' : ''}.</p>
          <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('eye:new-visitor')); }} data-testid="staff-new-visitor">New visitor</button>
          {staffByAdmin()
            ? <p className="note" style={{ margin: 0 }}>Log out of the admin to leave staff mode.</p>
            : <button className="btn sec" role="menuitem" onClick={() => { setOpen(false); leaveStaff(); }} data-testid="staff-leave">Leave staff mode</button>}
        </div>
      )}
    </div>,
    host,
  );
}
