// A new version of the app has taken over this page (the service worker, offline.ts: 'eye:app-updated'). The page still
// runs the old code until it reloads: mid-design a small bar "Updated, tap to reload" (the visitor's work is kept on the
// device, session.ts); on the sign-in, staff home or Start screen it reloads at once.
import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { useStore } from '../store';

export function UpdateBar() {
  const [shown, setShown] = useState(() => !!(window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate);
  const user = useAuth((s) => s.user);
  const home = useAuth((s) => s.home);
  const screen = useStore((s) => s.screen);
  // not mid-design: signed out (sign-in screen), the staff home, or Start (Upload / History) with no sheet open
  const calm = !user || (screen === 'details' && home) || screen === 'how';
  useEffect(() => {
    const on = () => setShown(true);
    window.addEventListener('eye:app-updated', on);
    return () => window.removeEventListener('eye:app-updated', on);
  }, []);
  useEffect(() => {
    if (shown && calm && !document.querySelector('.layer, [role=dialog]')) location.reload();
  }, [shown, calm]);
  if (!shown) return null;
  return (
    <button type="button" className="update-bar" onClick={() => location.reload()} aria-live="polite" data-testid="update-bar">
      Updated, tap to reload
    </button>
  );
}
