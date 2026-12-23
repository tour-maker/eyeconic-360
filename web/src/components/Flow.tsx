// Steps before the room (markup and classes from eyeconic360-mobile-prototype.html): your details -> how to start ->
// choose a room -> room size and theme. Then the room screen (Studio.tsx).
import { savePhoto } from '../session';
// DISABLED: Demo Room / Interior Design Style — imports used only by the commented-out Rooms/Setup screens
// import { useEffect, useState, type FormEvent } from 'react';
import { useEffect, useState, type FormEvent } from 'react';
// import { DATA, setCustomAssets } from '../loader';   // DISABLED: Demo Room
import { setCustomAssets } from '../loader';
import { makeCustomAssets } from '../custom';
// DISABLED: Interior Design Style — theme list and theme pictures no longer used by the visitor flow
// import { THEMES } from '../../db/restyle.mjs';
// import { loadEarlier, rememberRoom, themePictures, type AiRoom, type ThemePictures } from '../aiClient';
import { loadEarlier, rememberRoom, type AiRoom, type EarlierDesign } from '../aiClient';
import { cleanPhone, emailOk, keepLead, nameOk, phoneOk } from '../lead';
// import { firstName, isCustom, useStore } from '../store';   // DISABLED: Demo Room
import { firstName, useStore, type DrawnArea, type Version } from '../store';
import type { Choice } from '../types';
import { historyNext } from '../historyFlag';
import { CustomCard, DemoRoomCard, openPhotoFile } from './CustomStart';
// DISABLED: Showroom demo — the Start card and its screen are off (ShowroomDemo.tsx and showroomDemo.ts are kept)
// import { ShowroomDemo } from './ShowroomDemo';
// import { SAMPLE_PHOTOS, samplePhotoUrl } from '../showroomDemo';
// DISABLED: Interior Design Style — setup screen only
// import { BudgetPick, SizePick } from './Budget';
// import { roomSizeLine } from '../roomSize';
import { StaffLogo } from './Staff';
import { checkStaff } from '../staff';
import { isClient, isGuest, useAuth } from '../auth';
import { ensureClientLead, loadClientHistory, ownLead, startGuestLead } from '../clientHome';
import { historyBusyFor, useHistoryStatus } from '../historyStatus';
import { SignIn, StaffHome } from './StaffHome';

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7', exit: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10', cmp: 'M12 3v18M5 6h4v12H5zM15 6h4v12h-4z',
  pen: 'M4 20l4-1 10-10-3-3L5 16l-1 4z', undo: 'M9 7L4 12l5 5M4 12h10a5 5 0 010 10h-2', x: 'M6 6l12 12M18 6L6 18',
  prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', up: 'M12 16V4M7 9l5-5 5 5M5 20h14', lr: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
  wa: 'M4 20l1.3-4A8 8 0 1112 20a8 8 0 01-4-1z', copy: 'M8 8h12v12H8zM16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3', plus: 'M12 5v14M5 12h14',
};
/** The prototype's 24 px line icons (stroke 1.7). */
export function Ic({ n, s = 18 }: { n: keyof typeof PATHS | string; s?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[n] ?? n} />
    </svg>
  );
}

export function BackButton({ onClick, label = 'Back' }: { onClick(): void; label?: string }) {
  return <button className="ib" onClick={onClick} aria-label={label} data-testid="back"><Ic n="back" /></button>;
}

/** Top bar: back, title (with a small round picture), and a spacer or a button on the right. */
export function Top({ back, title, img, right }: { back?: () => void; title: string; img?: string; right?: React.ReactNode }) {
  return (
    <div className="top">
      {back ? <BackButton onClick={back} /> : <span style={{ width: 38 }} />}
      <span className="title">{img && <img src={img} alt="" />}<span>{title}</span></span>
      {right ?? <span style={{ width: 38 }} />}
    </div>
  );
}

/** The room's name as set in the admin (the dataset's room kinds). */
export const roomLabel = (_id: string, name: string) => name;
const first = firstName;

export function Flow({ rooms }: { rooms: { id: string; name: string }[] }) {
  const screen = useStore((s) => s.screen);
  // showroom staff sign-in (auth.ts): nobody signed in -> the sign-in screen; signed in and no visitor -> the staff home
  const user = useAuth((s) => s.user);
  const home = useAuth((s) => s.home);
  // DISABLED: client-home — the staff home and details form for a Client (clientHome.ts): a Client never sees the staff home or the details form; they are their own visitor and land
  // on Start (Upload image + History). Staff, Admin and Super admin keep the staff home below.
  const client = isClient(user);
  const lead = useStore((s) => s.lead);
  useEffect(() => { if (client) ensureClientLead(); }, [client, lead]);
  if (!user) return <SignIn />;
  // GUEST ACCESS: a guest gives their name + mobile first (email = their Google email), then the 2-choice home
  if (isGuest(user) && !ownLead(lead, user)) return <GuestDetails />;
  if (client) return lead ? <How rooms={rooms} /> : <div className="scr app-loading" aria-busy="true" data-testid="client-starting" />;
  if (screen === 'details' && home) return <StaffHome />;
  if (screen === 'details') return <Details />;
  if (screen === 'how') return <How rooms={rooms} />;
  // DISABLED: Demo Room — the demo room list and the setup (size + theme) screen are off; any old route lands on Start (upload)
  // if (screen === 'setup') return <Setup rooms={rooms} />;
  // return <Rooms rooms={rooms} />;
  return <How rooms={rooms} />;
}

/** GUEST ACCESS: the guest's first screen: name + 10-digit mobile; the email is their Google email (read-only). */
function GuestDetails() {
  const user = useAuth((s) => s.user)!;
  const [v, setV] = useState({ name: (user.name || '').trim(), phone: '', consent: false });
  const [err, setErr] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = !nameOk(v.name) ? ['name', 'Please enter your name.'] : !phoneOk(v.phone) ? ['phone', 'Please enter a 10-digit mobile number.']
      : !v.consent ? ['consent', 'Please tick the box to continue.'] : null;
    if (bad) { setErr(bad[1]); document.getElementById(`g-${bad[0]}`)?.focus(); return; }
    setErr('');
    startGuestLead(v.name, cleanPhone(v.phone));
  };
  return (
    <div className="scr" data-testid="guest-details" data-screen="details">
      <form className="pad" style={{ paddingTop: 28 }} onSubmit={submit} noValidate data-testid="details-form">
        <StaffLogo h={64} className="logo-top" />
        <h1>Your details</h1><p className="sub">So we can send you your designs</p>
        <div style={{ height: 16 }} />
        <label className="field"><input id="g-name" placeholder="Full name" aria-label="Full name" value={v.name} autoComplete="name" onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="lead-name" /></label>
        <label className="field"><input id="g-phone" placeholder="Mobile number (10 digits)" aria-label="Mobile number" inputMode="numeric" type="tel" value={v.phone} autoComplete="tel-national"
          onChange={(e) => setV({ ...v, phone: e.target.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(0, 10) })} data-testid="lead-phone" /></label>
        <label className="field"><input id="g-email" aria-label="Email (from Google)" type="email" value={user.email} readOnly aria-readonly="true" data-testid="lead-email" /></label>
        <label className="check"><input id="g-consent" type="checkbox" checked={v.consent} onChange={(e) => setV({ ...v, consent: e.target.checked })} data-testid="lead-consent" />360Eye may contact me about my design (<a href="/privacy" target="_blank" rel="noopener">privacy</a>)</label>
        <p className="err" role={err ? 'alert' : undefined} data-testid="lead-error">{err}</p>
        <button className="btn pri" type="submit" data-testid="lead-continue">Continue</button>
      </form>
    </div>
  );
}

function Details() {
  const lead = useStore((s) => s.lead);
  // was: const [v, setV] = useState({ name: lead?.name ?? '', phone: lead?.phone ?? '', email: lead?.email ?? '', consent: !!lead });
  // GUEST ACCESS (item 7): a signed-in staff member's new visitor starts EMPTY: never the staff member's own email
  const me = useAuth((s) => s.user);
  const mine = !!me && !!lead && lead.email === me.email.trim().toLowerCase();
  const [v, setV] = useState(mine ? { name: '', phone: '', email: '', consent: false } : { name: lead?.name ?? '', phone: lead?.phone ?? '', email: lead?.email ?? '', consent: !!lead });
  const af = (k: string) => (me ? 'off' : k);   // staff device: the browser must not fill in the staff member's own details
  const [err, setErr] = useState('');
  const [staffNote, setStaffNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // a staff member's phone/email turns on staff mode on this device; it is not saved as a lead (src/staff.ts)
    if (phoneOk(v.phone) || emailOk(v.email)) {
      setBusy(true);
      const isStaffMember = await checkStaff(phoneOk(v.phone) ? cleanPhone(v.phone) : '', emailOk(v.email) ? v.email : '').finally(() => setBusy(false));
      if (isStaffMember) { setV({ name: '', phone: '', email: '', consent: false }); setErr(''); setStaffNote('Staff mode is on. Hand the device to a visitor to enter their details.'); return; }
    }
    setStaffNote('');
    const bad = !nameOk(v.name) ? ['name', 'Please enter your name.'] : !phoneOk(v.phone) ? ['phone', 'Please enter a 10-digit mobile number.']
      : v.email.trim() && !emailOk(v.email) ? ['email', 'Please check the email, or leave it empty.'] : !v.consent ? ['consent', 'Please tick the box to continue.'] : null;
    if (bad) { setErr(bad[1]); document.getElementById(`f-${bad[0]}`)?.focus(); return; }
    setErr('');
    const s = useStore.getState();
    const now = new Date().toISOString();
    const l = { id: s.lead?.id ?? s.visitorId, name: v.name.trim(), phone: cleanPhone(v.phone), email: v.email.trim().toLowerCase(), consent: true as const, createdAt: s.lead?.createdAt ?? now, updatedAt: now, room: s.lead?.room ?? '', choices: s.lead?.choices ?? [], ...(s.lead?.budget ? { budget: s.lead.budget } : {}), ...(s.lead?.sizes ? { sizes: s.lead.sizes } : {}) };
    keepLead(l);
    s.setLead(l);
    // DISABLED: history-after-refresh (was; the Start screen now asks on every load, also after a reload: How below)
    // void loadEarlier(l); // a returning visitor (same phone + email) sees their earlier work on the next screen
  };
  return (
    <div className="scr" data-testid="welcome" data-screen="details">
      {useAuth.getState().user && <Top back={() => useAuth.setState({ home: true })} title="New visitor" />}
      <form className="pad" style={{ paddingTop: 28 }} onSubmit={(e) => void submit(e)} noValidate data-testid="details-form">
        <StaffLogo h={64} className="logo-top" />
        <h1>Your details</h1><p className="sub">So we can send you your design</p>
        <div style={{ height: 16 }} />
        <label className="field"><input id="f-name" placeholder="Full name" aria-label="Full name" value={v.name} autoComplete={af('name')} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="lead-name" /></label>
        <label className="field"><input id="f-phone" placeholder="Mobile number" aria-label="Mobile number" inputMode="numeric" type="tel" value={v.phone} autoComplete={af('tel')}
          onChange={(e) => setV({ ...v, phone: e.target.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(0, 10) })} data-testid="lead-phone" /></label>
        <label className="field"><input id="f-email" placeholder="Email (optional)" aria-label="Email (optional)" type="email" value={v.email} autoComplete={af('email')} onChange={(e) => setV({ ...v, email: e.target.value })} data-testid="lead-email" /></label>
        <label className="check"><input id="f-consent" type="checkbox" checked={v.consent} onChange={(e) => setV({ ...v, consent: e.target.checked })} data-testid="lead-consent" />360Eye may contact me about my design</label>
        <p className="err" role={err ? 'alert' : undefined} data-testid="lead-error">{err}</p>
        {staffNote && <p className="sub" role="status" data-testid="staff-note">{staffNote}</p>}
        <button className="btn pri" type="submit" disabled={busy} data-testid="lead-continue">Continue</button>
      </form>
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** One compared option: a picture labelled "kept" or "compared". */
type CmpOpt = { label: string; price?: number | null; imageUrl?: string | null; kept: boolean };
type CmpSet = { key: string; title: string; category: string; options: CmpOpt[] };
/** The kept version's `compared` field on this device (store.ts Version, added by the compare UI), read defensively. */
function deviceCompared(versions: Record<string, unknown[]>, names: Map<string, string>): (CmpSet & { setId: string | null })[] {
  const out: (CmpSet & { setId: string | null })[] = [];
  for (const [roomId, list] of Object.entries(versions ?? {})) {
    for (const [i, v] of (Array.isArray(list) ? list : []).entries()) {
      const c = (v as { compared?: { setId?: unknown; category?: unknown; options?: unknown } } | null)?.compared;
      if (!c || !Array.isArray(c.options) || !c.options.length) continue;
      const options = c.options.filter((o): o is Record<string, unknown> => !!o && typeof o === 'object').slice(0, 3).map((o) => ({
        label: String(o.label ?? 'Option'), price: typeof o.price === 'number' ? o.price : null,
        imageUrl: typeof o.imageUrl === 'string' ? o.imageUrl : null, kept: o.kept === true }));
      out.push({ key: `dev:${roomId}:${i}`, setId: typeof c.setId === 'string' ? c.setId : null, title: `${names.get(roomId) ?? (roomId.startsWith('custom') ? 'Your own photo' : roomId)} · V${i + 1}`,
        category: typeof c.category === 'string' ? c.category : '', options });
    }
  }
  return out;
}
// DISABLED: customer-prices (the compared options' price is not shown in the earlier designs)
// const rupee = (n?: number | null) => (n == null ? '' : ` · ₹${n.toLocaleString('en-IN')}`);
/** The kept picture first, then the other options labelled "compared". */
function Compared({ set }: { set: CmpSet }) {
  const opts = [...set.options].sort((a, b) => Number(b.kept) - Number(a.kept));
  return (
    <div data-testid="earlier-compared" style={{ padding: '4px 8px 10px 8px' }}>
      <div className="sub" style={{ fontSize: 11, marginBottom: 4 }}>{set.title}{set.category ? ` · ${set.category}` : ''} · compared {set.options.length}</div>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
        {opts.map((o, k) => (
          <figure key={k} style={{ margin: 0, width: 84, flex: '0 0 auto' }} data-testid={o.kept ? 'compared-kept' : 'compared-option'}>
            {o.imageUrl ? <img src={o.imageUrl} alt={o.label} style={{ width: 84, height: 60, borderRadius: 8, objectFit: 'cover', outline: o.kept ? '2px solid currentColor' : undefined, opacity: o.kept ? 1 : 0.85 }} />
              : <div style={{ width: 84, height: 60, borderRadius: 8, background: 'rgba(127,127,127,.15)' }} />}
            <figcaption style={{ fontSize: 10, lineHeight: 1.25 }}><b>{o.kept ? 'kept' : 'compared'}</b><br />{o.label}{/* DISABLED: customer-prices  {rupee(o.price)} */}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
/** Server compare sets of an earlier room -> what <Compared> shows. */
const serverCompared = (r: AiRoom, title: string): CmpSet[] => (Array.isArray(r.compares) ? r.compares : []).filter((c) => Array.isArray(c?.items) && c.items.length).map((c) => ({
  key: c.id, title: c.keptAiVersion != null ? `${title} · kept AI ${c.keptAiVersion}` : title, category: c.category ?? '',
  options: c.items.map((i) => ({ label: i.label, price: i.price, imageUrl: i.imageUrl, kept: !!i.kept })) }));
const doneOf = (r: AiRoom) => r.generations.filter((g) => g.status === 'done' && g.resultUrl).sort((a, b) => a.version - b.version);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Quick-preview versions of an earlier design (every version but the Original). */
const designVersions = (d?: EarlierDesign) => Math.max(0, (Array.isArray(d?.data?.versions) ? d!.data.versions!.length : 0) - 1);
/** Each earlier design with the uploaded photo it was made on: the same visit (lead id); 'custom' = that visit's 1st photo,
 *  'custom-2' its 2nd... A design with no photo on our server (the upload never got there) is `loose`. */
function pairDesigns(rooms: AiRoom[], designs: EarlierDesign[]) {
  const byRoom = new Map<string, EarlierDesign>(), loose: EarlierDesign[] = [];
  for (const d of Array.isArray(designs) ? designs : []) {
    const own = rooms.filter((r) => r.source === 'upload' && r.clientId === d.clientId).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const m = /^custom(?:-(\d+))?$/.exec(d.roomKey);
    const r = m ? own[m[1] ? Number(m[1]) - 1 : 0] : undefined;
    if (r && !byRoom.has(r.id)) byRoom.set(r.id, d); else loose.push(d);
  }
  return { byRoom, loose };
}
/** What the History card says: "2 rooms · 3 versions · 1 AI picture". */
function earlierSummary(rooms: AiRoom[], designs: EarlierDesign[]) {
  const { loose } = pairDesigns(rooms, designs);
  const n = rooms.length + loose.length, vers = (designs ?? []).reduce((k, d) => k + designVersions(d), 0), ai = rooms.reduce((k, r) => k + doneOf(r).length, 0);
  return { rooms: n, text: [plural(n, 'room'), ...(vers ? [plural(vers, 'version')] : []), ...(ai ? [plural(ai, 'AI picture')] : [])].join(' · ') };
}
/** An earlier design's versions, choices and drawn outlines into a room that was just opened (its photo). */
function applyDesign(id: string, d?: EarlierDesign) {
  if (!d?.data) return;
  const vs = (Array.isArray(d.data.versions) ? d.data.versions : []).filter((v) => v && typeof v === 'object')
    .map((v) => ({ ...v, label: String(v.label ?? 'Version'), choices: (v.choices && typeof v.choices === 'object' ? v.choices : {}) as Record<string, Choice> })) as Version[];
  if (!vs.length) return;
  const cur = Math.min(Math.max(0, Math.round(Number(d.data.current) || 0)), vs.length - 1);
  const choices = (d.data.choices && typeof d.data.choices === 'object' ? d.data.choices : vs[cur].choices) as Record<string, Choice>;
  const drawn = (Array.isArray(d.data.drawn) ? d.data.drawn : []).filter((a): a is DrawnArea => !!a && typeof a === 'object' && typeof (a as DrawnArea).id === 'string');
  useStore.setState((st) => ({ versions: { ...st.versions, [id]: vs }, verCur: { ...st.verCur, [id]: cur }, choices: { ...st.choices, [id]: { ...choices } },
    ...(drawn.length ? { drawn: { ...st.drawn, [id]: drawn } } : {}) }));
}

/** The visitor's earlier rooms and AI pictures (same phone + email). A sample room reopens in the studio with its pictures. */
function Earlier({ rooms, onClose }: { rooms: { id: string; name: string }[]; onClose(): void }) {
  const earlier = useStore((s) => s.earlier);
  const lead = useStore((s) => s.lead);
  const names = new Map(rooms.map((r) => [r.id, r.name]));
  const earlierDesigns = useStore((s) => s.earlierDesigns);
  const { byRoom, loose } = pairDesigns(earlier, earlierDesigns);
  // compared options kept on this device (also offline); those the server already lists are shown with their room
  const versions = useStore((s) => s.versions) as unknown as Record<string, unknown[]>;
  const serverSetIds = new Set(earlier.flatMap((r) => (Array.isArray(r.compares) ? r.compares : []).map((c) => c.id)));
  const onDevice = deviceCompared(versions, names).filter((d) => !d.setId || !serverSetIds.has(d.setId));
  const open = (r: AiRoom) => {
    const id = r.demoRoom!;
    if (lead) rememberRoom(lead.id, id, { id: r.id, token: r.token });
    useStore.setState((st) => ({
      roomId: id, look: null, pendingLook: false, ai: { ...st.ai, [id]: doneOf(r) },
      choices: { ...st.choices, [id]: {} }, versions: { ...st.versions, [id]: [{ label: 'Original', choices: {} }] }, verCur: { ...st.verCur, [id]: 0 },
      undo: st.undo.filter((u) => u.roomId !== id), redo: [],
    }));
    historyNext();   // the room opens straight into its History (versions and AI pictures)
    useStore.getState().start(id);
  };
  /** An uploaded photo reopens in the studio as "your photo", with its AI pictures; the server copy is the one the AI works on. */
  const [opening, setOpening] = useState('');
  // was: const openOwn = async (r: AiRoom) => {
  const openOwn = async (r: AiRoom, design?: EarlierDesign) => {
    if (!lead || opening) return;
    setOpening(r.id);
    try {
      const res = await fetch(r.workUrl);
      if (!res.ok) throw new Error('x');
      const bmp = await createImageBitmap(await res.blob());
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      cv.getContext('2d')!.drawImage(bmp, 0, 0);
      const t = document.createElement('canvas'), k = 120 / Math.max(cv.width, cv.height);
      t.width = Math.round(cv.width * k); t.height = Math.round(cv.height * k);
      t.getContext('2d')!.drawImage(cv, 0, 0, t.width, t.height);
      // the room name the visitor gave it on that visit ("Bedroom"), else "Your photo"
      const nm = design?.roomName && !/^(your photo|custom(-\d+)?)$/i.test(design.roomName) ? design.roomName : 'Your photo';
      // DISABLED: design-image-v2 (generic name) — setCustomAssets(await makeCustomAssets(cv, 'Your photo', 'custom'), 'custom');
      setCustomAssets(await makeCustomAssets(cv, nm, 'custom'), 'custom');
      void savePhoto(lead.id, 'custom', cv);   // kept for a page reload
      rememberRoom(lead.id, 'custom', { id: r.id, token: r.token });
      historyNext();
      // DISABLED: design-image-v2 (generic name) — useStore.getState().openCustoms([{ id: 'custom', name: 'Your photo', thumb: t.toDataURL('image/jpeg', 0.8) }]);
      useStore.getState().openCustoms([{ id: 'custom', name: nm, thumb: t.toDataURL('image/jpeg', 0.8) }]);
      useStore.setState((st) => ({ ai: { ...st.ai, custom: doneOf(r) } }));
      applyDesign('custom', design);   // its quick-preview versions from that visit
    } catch { useStore.getState().notify('Could not open this photo. Please check your connection.'); } finally { setOpening(''); }
  };
  /** A design with no photo on our server: the photo picked again opens as "your photo" with that design's versions. */
  const designTitle = (d: EarlierDesign) => (d.roomName && !/^custom/.test(d.roomName) ? d.roomName : 'Your own photo');
  const openDesign = async (d: EarlierDesign, f: File) => {
    if (opening) return;
    setOpening(d.roomKey);
    try { historyNext(); await openPhotoFile(f, designTitle(d)); applyDesign('custom', d); }
    catch { useStore.getState().notify('Could not open this photo. Please try another one.'); } finally { setOpening(''); }
  };
  return (
    <div className="layer" data-testid="earlier-sheet">
      <div className="dim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="History">
        <div className="sh"><b>History</b><button className="x" onClick={onClose} aria-label="Close"><Ic n="x" s={16} /></button></div>
        <div className="list" style={{ maxHeight: 360 }}>
          {earlier.map((r) => {
            // DISABLED: Demo Room — an earlier demo room no longer reopens in the studio (its picture opens in a new tab)
            // const pics = doneOf(r), sample = !!r.demoRoom && names.has(r.demoRoom);
            const pics = doneOf(r), sample = false && !!r.demoRoom && names.has(r.demoRoom ?? '');
            const title = r.source === 'demo' ? names.get(r.demoRoom ?? '') ?? 'Sample room' : 'Your own photo';
            return (
              <div key={r.id}>
              <button className="lr" style={{ width: '100%', textAlign: 'left' }} onClick={() => (sample ? open(r) : r.source === 'upload' ? void openOwn(r, byRoom.get(r.id)) : window.open(pics.at(-1)?.resultUrl ?? r.workUrl, '_blank', 'noopener'))} data-testid={`earlier-${r.id}`}>
                <img src={pics.at(-1)?.resultUrl ?? r.workUrl} alt="" style={{ width: 64, height: 46, borderRadius: 10, objectFit: 'cover' }} />
                {/* was: <div className="t"><b>{title}</b>{when(r.createdAt)} · {pics.length} {pics.length === 1 ? 'AI picture' : 'AI pictures'}... */}
                <div className="t"><b>{title}</b>{when(r.createdAt)}{designVersions(byRoom.get(r.id)) ? ` · ${plural(designVersions(byRoom.get(r.id)), 'version')}` : ''} · {pics.length} {pics.length === 1 ? 'AI picture' : 'AI pictures'}{sample || r.source === 'upload' ? (opening === r.id ? ' · opening…' : ' · tap to open') : ''}</div>
              </button>
              {serverCompared(r, title).map((c) => <Compared key={c.key} set={c} />)}
              </div>
            );
          })}
          {/* designs whose photo is not on our server (only quick previews): the visitor picks the photo again, the versions come back on it */}
          {loose.map((d) => (
            <label key={`${d.clientId}|${d.roomKey}`} className="lr" style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }} data-testid={`earlier-design-${d.roomKey}`}>
              <div className="upl" style={{ width: 64, height: 46, borderRadius: 10, display: 'grid', placeItems: 'center', flex: '0 0 auto' }}><Ic n="M12 7v5l3 2M4.5 12a7.5 7.5 0 107.5-7.5A7.6 7.6 0 006 7.5M6 3.5v4h4" s={22} /></div>
              <div className="t"><b>{designTitle(d)}</b>{when(d.updatedAt)} · {plural(designVersions(d), 'version')}{opening === d.roomKey ? ' · opening…' : ' · pick the photo to open'}</div>
              <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openDesign(d, f); }} data-testid={`earlier-design-file-${d.roomKey}`} />
            </label>
          ))}
          {onDevice.length > 0 && <div className="sub" style={{ fontSize: 12, padding: '8px 8px 0' }} data-testid="earlier-device">On this device</div>}
          {onDevice.map((c) => <Compared key={c.key} set={c} />)}
        </div>
      </div>
    </div>
  );
}

function How({ rooms }: { rooms: { id: string; name: string }[] }) {
  const go = useStore((s) => s.go);
  const lead = useStore((s) => s.lead);
  const earlier = useStore((s) => s.earlier);
  const client = isClient(useAuth((s) => s.user));
  const guest = isGuest(useAuth((s) => s.user));
  // a Client's History is their own earlier work (GET /api/auth/history, scoped by their user id on the server)
  useEffect(() => { if (client && lead) void loadClientHistory(); }, [client, lead?.id]);
  // HISTORY AFTER REFRESH: a visitor's earlier work (phone + email) is asked for on every load of Start, also after a page
  // reload (it was asked only when the details form was sent, so a reload showed "No earlier work yet")
  useEffect(() => { if (!client && lead?.phone && lead.email) void loadEarlier(lead); }, [client, lead?.id, lead?.phone, lead?.email]);
  const historyBusy = useHistoryStatus((s) => historyBusyFor(s, lead?.id));
  // a visitor reopened from the staff's My history opens straight into their earlier work
  const [showEarlier, setShowEarlier] = useState(() => useAuth.getState().reopenEarlier);
  useEffect(() => { if (useAuth.getState().reopenEarlier) useAuth.setState({ reopenEarlier: false }); }, []);
  // compared options kept on this device count as History too (they open offline)
  const versionsAll = useStore((s) => s.versions) as unknown as Record<string, unknown[]>;
  const deviceSets = deviceCompared(versionsAll, new Map()).length;
  // earlier quick-preview versions (designs synced from the device) count too, also when their photo never reached our server
  const earlierDesigns = useStore((s) => s.earlierDesigns);
  const sum = earlierSummary(earlier, earlierDesigns);
  // DISABLED: Showroom demo — the demo screen route; restore these two lines (and the card below) to bring it back
  // const [demo, setDemo] = useState(false);
  // if (demo) return <ShowroomDemo onBack={() => setDemo(false)} />;
  return (
    <>
      {/* DISABLED: client-home — Back for a Client (no screen before Start). Was: <Top back={() => go('details')} title="Start" /> */}
      <Top back={client ? undefined : () => go('details')} title="Start" />
      <div className="scr pad" data-testid="welcome" data-screen="how">
        <StaffLogo h={40} className="logo-top" />
        <h1 style={{ fontSize: 16 }}>{first(lead?.name) ? `Hey ${first(lead?.name)} 👋 ` : ''}How do you want to start?</h1>
        <p className="sub" style={{ marginBottom: 12 }}>Pick one of two</p>
        {/* DISABLED: Demo Room — "Try a demo area" card; the visitor starts with Upload your photo
        <button className="choice" onClick={() => go('rooms')} data-testid="how-demo">
          <img src={`${DATA}/rooms/${rooms[0]?.id ?? 'living-01'}/thumb.webp`} alt="" />
          <div className="tx"><b>Try a demo area</b><p className="sub">Pick a room, size and theme</p></div>
        </button>
        */}
        {/* GUEST ACCESS: the guest home: 2 big choices (the demo room, their own room); History below once they have some */}
        {guest ? <div className="start-two guest-home" data-testid="guest-home">
          <DemoRoomCard />
          <CustomCard title="Upload your room" sub="A photo of your own room. A copy is saved to your history." />
        </div> : null}
        {/* was: <div className="start-two"> (always) */}
        <div className="start-two" hidden={guest && !sum.rooms && !deviceSets}>
          {!guest && <CustomCard />}
          {/* DISABLED: Showroom demo — the 2nd Start card is now History (below)
          <button className="choice" onClick={() => setDemo(true)} data-testid="showroom-demo-card">
            <img src={samplePhotoUrl(SAMPLE_PHOTOS.veneer)} alt="" />
            <div className="tx"><b>Showroom demo</b><p className="sub">See our sample products and try them on a sample photo</p></div>
          </button>
          */}
          {/* History = the returning visitor's earlier work; always the 2nd option (disabled until there is some) */}
          {/* was: disabled={!earlier.length} data-empty={earlier.length ? undefined : ''} (now also open with compared options on this device) */}
          {/* was (server rooms only; quick-preview designs were ignored, so a visitor with only those saw "No earlier work yet"):
          <button className="choice" onClick={() => setShowEarlier(true)} disabled={!earlier.length && !deviceSets} data-empty={earlier.length || deviceSets ? undefined : ''} data-testid="how-earlier">
            ... {earlier.length ? `${earlier.length} ${earlier.length === 1 ? 'room' : 'rooms'} and their AI pictures` : deviceSets ? ... : 'No earlier work yet'}
          </button> */}
          {/* DISABLED: history-after-refresh (was; "No earlier work yet" showed while the answer was still on its way)
          <button className="choice" onClick={() => setShowEarlier(true)} disabled={!sum.rooms && !deviceSets} data-empty={sum.rooms || deviceSets ? undefined : ''} data-testid="how-earlier">
            <div className="upl"><Ic n="M12 7v5l3 2M4.5 12a7.5 7.5 0 107.5-7.5A7.6 7.6 0 006 7.5M6 3.5v4h4" s={30} /></div>
            <div className="tx"><b>History</b><p className="sub">{sum.rooms ? sum.text : deviceSets ? `${deviceSets} compared ${deviceSets === 1 ? 'set' : 'sets'} on this device` : 'No earlier work yet'}</p></div>
          </button> */}
          <button className="choice" onClick={() => setShowEarlier(true)} disabled={!sum.rooms && !deviceSets} data-empty={sum.rooms || deviceSets ? undefined : ''} aria-busy={!sum.rooms && !deviceSets && historyBusy ? true : undefined} data-loading={!sum.rooms && !deviceSets && historyBusy ? '' : undefined} data-testid="how-earlier">
            <div className="upl"><Ic n="M12 7v5l3 2M4.5 12a7.5 7.5 0 107.5-7.5A7.6 7.6 0 006 7.5M6 3.5v4h4" s={30} /></div>
            <div className="tx"><b>History</b><p className="sub">{sum.rooms ? sum.text : deviceSets ? `${deviceSets} compared ${deviceSets === 1 ? 'set' : 'sets'} on this device` : historyBusy ? 'Looking for earlier work…' : 'No earlier work yet'}</p></div>
          </button>
        </div>
        {/* was (before History became the 2nd option): "Your earlier work", shown only when there was some
        {earlier.length > 0 && (
          <button className="choice" onClick={() => setShowEarlier(true)} data-testid="how-earlier">
            <div className="tx"><b>Your earlier work</b><p className="sub">{earlier.length} {earlier.length === 1 ? 'room' : 'rooms'} and their AI pictures</p></div>
          </button>
        )}
        */}
      </div>
      {showEarlier && <Earlier rooms={rooms} onClose={() => setShowEarlier(false)} />}
    </>
  );
}

/* DISABLED: Demo Room — demo room list (Rooms) and DISABLED: Interior Design Style — setup screen with the theme picker (Setup).
   Restore: remove this comment wrapper and the two DISABLED lines in Flow() and the imports above.
function Rooms({ rooms }: { rooms: { id: string; name: string }[] }) {
  const go = useStore((s) => s.go);
  const roomId = useStore((s) => s.roomId);
  const data = useStore((s) => s.data);
  const kinds = data?.dataset.roomKinds ?? rooms.filter((r) => !isCustom(r.id)).map((r) => ({ id: r.id, name: r.name, room: r.id as string | null, categories: [] }));
  const pick = (id: string) => useStore.setState({ roomId: id, screen: 'setup', selectedId: null, chooser: null, category: null });
  return (
    <>
      <Top back={() => go('how')} title={first(useStore.getState().lead?.name) ? `${first(useStore.getState().lead?.name)}, pick a room` : 'Choose a room'} />
      <div className="scr pad" style={{ overflowY: 'auto' }} data-testid="welcome" data-screen="rooms">
        <div className="rooms" aria-label="Rooms">
          {/* only kinds with a real demo photo: a kind without one (e.g. Hall) is hidden, never a blank card *\/}
          {kinds.filter((k) => k.room && rooms.some((r) => r.id === k.room)).map((k) => (
            <button key={k.id} className={`rc${roomId === k.room ? ' on' : ''}`} onClick={() => pick(k.room!)} data-testid={`welcome-room-${k.room}`}>
              <img src={`${DATA}/rooms/${k.room}/thumb.webp`} alt="" loading="lazy" decoding="async" /><span>{roomLabel(k.id, k.name)}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** A theme with no picture yet shows its colours. *\/
const SWATCH: Record<string, [string, string, string]> = {
  modern: ['#d8d4cd', '#8a7f72', '#2f2f31'], royal: ['#f1e6cc', '#b08d3c', '#3b2352'], minimal: ['#f4f4f2', '#c9c9c6', '#55575a'],
  warm: ['#ead9c3', '#c0704a', '#8a6239'], contemporary: ['#e9e1d4', '#a89781', '#1f1d1c'], scandinavian: ['#f3efe7', '#d9c2a0', '#9db0ae'],
  industrial: ['#9b9792', '#9a5033', '#26272a'], transitional: ['#ded5c8', '#9c8673', '#5a4636'], traditional: ['#e6d3b0', '#7a3b2a', '#3a2418'],
  'art-deco': ['#efe6d0', '#c6a14a', '#141414'], 'mid-century': ['#d9a03f', '#6f7f3f', '#1f6a6e'], bohemian: ['#e2a15b', '#b5485d', '#2f7d6d'],
};
const swatch = (id: string) => { const [a, b, c] = SWATCH[id] ?? SWATCH.modern; return `linear-gradient(135deg, ${a} 0 40%, ${b} 40% 72%, ${c} 72%)`; };

function Setup({ rooms }: { rooms: { id: string; name: string }[] }) {
  const s = useStore();
  const data = s.data;
  const look = THEMES.find((t) => t.id === s.look) ?? THEMES[0];
  const name = roomLabel(data?.dataset.roomKinds.find((k) => k.room === s.roomId)?.id ?? '', rooms.find((r) => r.id === s.roomId)?.name ?? 'Room');
  const img = `${DATA}/rooms/${s.roomId}/thumb.webp`;
  const size = s.roomSizes[s.roomId] ?? 'Medium';
  // theme pictures other visitors already made for this room and size: opening one costs nothing
  const [pictures, setPictures] = useState<ThemePictures>({});
  useEffect(() => { let live = true; setPictures({}); void themePictures(s.roomId, size).then((p) => live && setPictures(p)); return () => { live = false; }; }, [s.roomId, size]);
  const pictureOf = (theme: string) => pictures[`${theme}|${s.budget ?? 'luxury'}`];
  const shown = pictureOf(look.id);
  const open = () => {
    s.setRoomSize(s.roomId, size);   // kept for this room (default Medium), shown on the room screen and saved with the lead
    // a fresh start in this room: V1 = the original photo, V2 = the theme (made once the room has loaded)
    useStore.setState((st) => ({
      look: look.id, pendingLook: true,
      choices: { ...st.choices, [st.roomId]: {} },
      versions: { ...st.versions, [st.roomId]: [{ label: 'Original', choices: {} }] }, verCur: { ...st.verCur, [st.roomId]: 0 },
      undo: st.undo.filter((u) => u.roomId !== st.roomId), redo: [],
    }));
    s.start(s.roomId);
  };
  return (
    <>
      <Top back={() => s.go('rooms')} title={first(s.lead?.name) ? `${first(s.lead?.name)}’s ${name.toLowerCase()}` : name} img={img} />
      <div className="scr pad" style={{ overflowY: 'auto' }} data-testid="welcome" data-screen="setup">
        <div className="hero-box">
          <img className="hero" src={shown?.url ?? img} alt="" data-testid="setup-hero" />
          <span className="hero-tag" data-testid="setup-hero-tag">{shown ? `${look.name} design · ready` : `Your photo now · ${look.name} is made when you open`}</span>
        </div>
        <p className="lbl">Room size</p>
        <SizePick roomId={s.roomId} name={name} value={size} onPick={(z) => s.setRoomSize(s.roomId, z)} />
        {/* before the themes: their pictures and items follow the budget; changeable later from the room screen *\/}
        <BudgetPick value={s.budget} onPick={s.setBudget} />
        <p className="lbl">Theme</p>
        <div className="theme-grid" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => {
            const pic = pictureOf(t.id);
            return (
              <button key={t.id} type="button" role="radio" aria-checked={look.id === t.id} className={look.id === t.id ? 'on' : ''} onClick={() => useStore.setState({ look: t.id })} data-testid={`theme-${t.id}`}>
                {pic ? <img src={pic.thumb} alt="" loading="lazy" decoding="async" /> : <i style={{ background: swatch(t.id) }}><em>✦ Not made yet</em></i>}
                <span>{t.name}</span>
              </button>
            );
          })}
        </div>
        <button className="btn pri" onClick={open} data-testid="open-room">Open {name.toLowerCase()}</button>
        <p className="note" style={{ textAlign: 'center' }} data-testid="setup-summary">{roomSizeLine(s.roomId, name, size)}{` · ${look.name} theme`}</p>
      </div>
    </>
  );
}
*/
