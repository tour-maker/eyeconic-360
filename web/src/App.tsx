import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Flow } from './components/Flow';
import { keepLead, saveLead, sendPending, summarise } from './lead';
import { roomSizeLine } from './roomSize';
// the room screen's code loads when a room opens (the first screens stay light); the offline cache keeps it too
const studio = () => import('./components/Studio');
const RoomScreen = lazy(() => studio().then((m) => ({ default: m.RoomScreen })));
const RoomTop = lazy(() => studio().then((m) => ({ default: m.RoomTop })));
const Stage = lazy(() => import('./components/Stage').then((m) => ({ default: m.Stage })));
const Panel = lazy(() => import('./components/Panel').then((m) => ({ default: m.Panel })));
const SharedPage = lazy(() => import('./components/Shared').then((m) => ({ default: m.SharedPage })));
/** Fetch the room screen's code early (on the details screen), so opening a room never waits for it. */
export const warmRoomCode = () => { void studio(); void import('./components/Stage'); void import('./components/Panel'); };
import { decodeDesign } from './link';
import { restoreSession } from './session';
import { loadRoom, loadRoomIndex, loadStudioData, setCustomAssets, type RoomAssets } from './loader';
import { onRetry } from './net';
import { firstName, useStore, type Screen } from './store';
import { Logo } from './components/Logo';
import { isClient, signedIn, useAuth } from './auth';
import { skinActive } from './skin';
import { SignIn } from './components/StaffHome';

export const BRAND = '360Eye';

export function App() {
  const data = useStore((s) => s.data);
  const rooms = useStore((s) => s.rooms);
  const roomId = useStore((s) => s.roomId);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const screen = useStore((s) => s.screen);
  const staffUser = useAuth((s) => s.user);   // the sign-in gate below
  const selectedId = useStore((s) => s.selectedId);
  const chooser = useStore((s) => s.chooser);
  const panelOpen = !!(selectedId || chooser);
  const [assets, setAssets] = useState<RoomAssets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0); // bumped by Try again
  const [retry, setRetry] = useState(0);
  useEffect(() => onRetry(setRetry), []);
  // the welcome screen needs only the room list, so it shows before the catalogue and dataset arrive
  const [index, setIndex] = useState<{ id: string; name: string }[] | null>(null);
  const [isHome] = useState(() => location.pathname === '/' && !location.search);

  useEffect(() => {
    document.documentElement.dataset.theme = skinActive() ? 'light' : theme; // a workspace skin is light (src/skin.ts)
    if (!skinActive()) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0E0E10');
  }, [theme]);

  useEffect(() => {
    if (useStore.getState().data) return;
    const idx = loadRoomIndex();
    idx.then(setIndex).catch(() => {});
    Promise.all([loadStudioData(), idx])
      .then(async ([d, r]) => {
        const url = new URL(location.href);
        const design = await decodeDesign(url, r, d);
        init(d, r, design.roomId, design.choices);
        await restoreSession(url.searchParams.get('s') === '1');   // a reload (same tab = same visitor) brings back their versions and rooms; a shared design page does not
        // a link from Finish (s=1) opens the design page first; n = the first name only
        if (design.roomId && url.searchParams.get('s') === '1') useStore.setState({ screen: 'shared', sharedName: firstName((url.searchParams.get('n') ?? '').replace(/[^\p{L} '-]/gu, '').trim().slice(0, 20)) });
      })
      .catch((e) => setError(String(e.message ?? e)));
  }, [init, tries]);

  useEffect(() => {
    if (!roomId) return;
    let live = true;
    const t0 = performance.now();
    // the welcome screen warms the first room in the background, so Start opens instantly
    const go = () =>
      loadRoom(roomId) // other rooms load only when the visitor opens them
        .then((a) => {
          if (!live) return;
          setAssets(a);
          ((window as any).__agneya ??= {}).roomOpenMs = performance.now() - t0;
        })
        .catch((e) => live && useStore.getState().screen === 'room' && setError(String(e.message ?? e)));
    if (screen === 'room' || screen === 'shared') go();
    else {
      const t = window.setTimeout(go, 1500);
      return () => { live = false; window.clearTimeout(t); };
    }
    return () => { live = false; };
  }, [roomId, screen, tries]);

  // the lead follows the design: saved a moment after each change
  const choices = useStore((s) => s.choices);
  const requests = useStore((s) => s.requests);
  const roomSizes = useStore((s) => s.roomSizes);
  useEffect(() => { void sendPending(); }, []);
  useEffect(() => { if (screen !== 'details') warmRoomCode(); }, [screen]);
  useEffect(() => {
    const t = window.setTimeout(() => void updateLead(), 1500);
    return () => window.clearTimeout(t);
  }, [choices, requests, roomSizes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) useStore.getState().redoStep();
        else useStore.getState().undoStep();
      }
      if (e.key === 'Escape') useStore.getState().select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // SIGN-IN GATE (whole app): with no Google staff session every screen, also a restored room, opens on sign-in.
  // Only a shared design link (screen 'shared') stays open. The old admin-password / phone staff mode does not count.
  // (a shared link, …&s=1, is still being opened while the data loads: no sign-in flash before its page)
  const sharedLink = new URLSearchParams(location.search).get('s') === '1';
  if (!staffUser && screen !== 'shared' && !(sharedLink && !data)) return <Shell screen="details"><SignIn /></Shell>;
  if (error) return (
    <Shell screen={screen}>
      <div className="scr pad fatal" role="alert" data-testid="load-failed" style={{ justifyContent: 'center', textAlign: 'center' }}>
        <h1>Almost there</h1>
        <p className="sub" style={{ margin: '6px 0 16px' }}>{error} Your choices are safe.</p>
        <div className="stack">
          <button className="btn pri" onClick={() => { setError(null); setTries((n) => n + 1); }} data-testid="try-again">Try again</button>
          {data && <button className="btn sec" onClick={() => { setError(null); useStore.getState().go(useStore.getState().lead ? 'rooms' : 'details'); }} data-testid="load-back">Back</button>}
        </div>
      </div>
    </Shell>
  );
  if (screen === 'shared') return (
    <Shell screen="shared">
      {data && assets && assets.room.id === roomId
        ? <Suspense fallback={<div className="scr app-loading"><Loading retry={retry} /></div>}><SharedPage assets={assets} data={data} /></Suspense>
        : <div className="scr app-loading" aria-busy="true"><Loading retry={retry} /></div>}
    </Shell>
  );
  if (screen !== 'room' && (data || isHome) && (rooms.length || index)) return <Shell screen={screen}><Flow rooms={rooms.length ? rooms : index!} /><Toast /></Shell>;
  if (!data) return <Shell screen={screen}><div className="scr app-loading" aria-busy="true"><Loading retry={retry} /></div></Shell>;
  const ready = assets && assets.room.id === roomId;
  const roomName = rooms.find((r) => r.id === roomId)?.name ?? '';
  return (
    <Shell screen="room" testid="studio" panel={panelOpen}>
      <Suspense fallback={<div className="photo"><Loading retry={retry} /></div>}>
        {ready ? (
          <RoomScreen assets={assets} data={data} rooms={rooms}
            stage={<Suspense fallback={<Loading retry={retry} />}><Stage assets={assets} data={data} /></Suspense>}
            editor={<Suspense fallback={null}><Panel assets={assets} data={data} /></Suspense>} />
        ) : (
          <><RoomTop title={roomName} /><div className="photo" data-testid="stage-loading"><Loading retry={retry} /></div></>
        )}
      </Suspense>
    </Shell>
  );
}

const ORDER: Screen[] = ['details', 'how', 'rooms', 'setup', 'shared', 'room'];
/** The prototype's #app frame: the screen name as its class, and a slide when the screen changes. */
function Shell({ screen, children, testid, panel }: { screen: Screen; children: ReactNode; testid?: string; panel?: boolean }) {
  const prev = useRef(screen);
  const [anim, setAnim] = useState('');
  useEffect(() => {
    if (prev.current === screen) return;
    const back = ORDER.indexOf(screen) < ORDER.indexOf(prev.current);
    prev.current = screen;
    setAnim(back ? ' anim back' : ' anim');
    const t = window.setTimeout(() => setAnim(''), 400);
    return () => window.clearTimeout(t);
  }, [screen]);
  return <div id="app" className={`${screen}${anim}${panel ? ' panel-open' : ''}`} data-testid={testid} data-screen={screen}>{children}</div>;
}

/** "Loading…", with a kind word when the connection is slow and a file is being tried again. */
function Loading({ retry }: { retry: number }) {
  return (
    <div className="load-box" role="status" data-testid="loading" data-retry={retry}>
      <Logo h={44} />
      <span className="load-dots" aria-hidden="true"><i /><i /><i /></span>
      <span>Loading…</span>
      {retry > 0 && <span className="meta">The connection is a little slow. Trying again ({retry} of 3).</span>}
    </div>
  );
}

/** Save the visitor's room and choices with their details (only when something changed). */
async function updateLead() {
  const { lead, choices, rooms, data, requests, roomSizes } = useStore.getState();
  if (!lead || !data) return;
  const sum = await summarise(choices, rooms, data, requests);
  // the size of every room the visitor set or opened (Small / Medium / Large with feet and metres)
  const sizes = Object.entries(roomSizes).map(([id, z]) => { const n = rooms.find((r) => r.id === id)?.name ?? id; return `${n}: ${roomSizeLine(id, n, z)}`.slice(0, 120); }).slice(0, 20);
  if (sum.room === lead.room && sum.choices.join('|') === lead.choices.join('|') && sizes.join('|') === (lead.sizes ?? []).join('|')) return;
  const next = { ...lead, ...sum, ...(sizes.length ? { sizes } : {}), updatedAt: new Date().toISOString() };
  keepLead(next);
  if (useStore.getState().lead?.id === lead.id) {
    useStore.setState({ lead: next });
    saveLead(next);
  }
}

/** New visitor (from the island menu): clears everything after a confirm. */
async function newVisitor() {
  const s = useStore.getState();
  // DISABLED: client-home — a Client has no next visitor and no score sheet (they are their own visitor; clientHome.ts)
  if (isClient(useAuth.getState().user)) return;
  // a staff member signed in with Google: the visit ends with the lead score sheet (StaffHome.tsx), which then clears it
  if (signedIn()) {
    if (s.lead) { useAuth.setState({ scoring: true }); return; }
    return void endVisit();
  }
  if (Object.keys(s.choices).length && !window.confirm('Start fresh for a new visitor? This clears all choices.')) return;
  await updateLead();
  s.newVisitor();
  setCustomAssets(null);
  // a newer version arrived while the last visitor was here: start the next one on it
  if ((window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate) return location.replace('/');
  s.notify('Ready for the next visitor');
}
window.addEventListener('eye:new-visitor', () => void newVisitor());

/** After the lead score (saved or skipped): clear the visitor and go back to the staff home. */
async function endVisit() {
  const s = useStore.getState();
  useAuth.setState({ scoring: false });
  await updateLead();
  s.newVisitor();
  setCustomAssets(null);
  useAuth.setState({ home: true });
  if ((window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate) return location.replace('/');
}
window.addEventListener('eye:end-visit', () => void endVisit());

function Toast() {
  const toast = useStore((s) => s.toast);
  return toast ? <div className="toast" role="status" aria-live="polite"><span>{toast}</span></div> : null;
}
