// AI Studio: pick a demo room (or upload a photo), tap a part, pick an item, choose a model, Generate.
// The visitor types nothing but their details (and an optional note). Server side: api/rooms.ts, api/generate.ts, api/history.ts.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as api from './api';
import { loadLead, saveLead, cleanPhone, phoneOk, emailOk, nameOk, type Lead } from '../lead';
import { photoToCanvas } from '../custom';

type Screen = 'details' | 'start' | 'history' | 'room';
const SAVED = 'ai_room';
const newId = () => `s_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}_${Math.random().toString(36).slice(2, 7)}`;
const typeName = (t: string | null) => api.ROOM_TYPES.find((x) => x[0] === t)?.[1] ?? 'Room';
const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const n = (r: api.Room) => (r.generations ?? []).filter((g) => g.status === 'done').length;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Send the visitor's details to the server (rooms belong to a saved visitor). */
async function saveToServer(l: Lead) {
  const res = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(l) }).catch(() => null);
  const out = await res?.json().catch(() => ({}));
  if (!res?.ok || !out?.stored) throw new Error(out?.error || 'We could not save your details right now. Please try again.');
}

export function AiStudio() {
  const [lead, setLead] = useState<Lead | null>(() => loadLead());
  const [screen, setScreen] = useState<Screen>(() => (loadLead() ? 'start' : 'details'));
  const [room, setRoom] = useState<api.Room | null>(null);
  const [token, setToken] = useState('');
  const [gens, setGens] = useState<api.Gen[]>([]);
  const [past, setPast] = useState<api.Room[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const open = (r: api.Room, t: string, g: api.Gen[] = []) => {
    setRoom(r); setToken(t); setGens(g); setScreen('room'); setErr('');
    try { sessionStorage.setItem(SAVED, JSON.stringify({ id: r.id, token: t })); } catch { /* blocked */ }
  };
  const leave = (to: Screen) => { setScreen(to); setRoom(null); setErr(''); try { sessionStorage.removeItem(SAVED); } catch { /* blocked */ } };

  useEffect(() => { api.demoRooms().then(setRooms).catch(() => setErr('Could not load the demo rooms.')); }, []);
  // after a refresh, go back to the room that was open
  useEffect(() => {
    let saved: { id: string; token: string } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(SAVED) ?? 'null'); } catch { /* none */ }
    if (!saved || !loadLead()) return;
    Promise.all([api.getRoom(saved.id, saved.token), api.generations(saved.id, saved.token)])
      .then(([r, g]) => open(r.room, saved!.token, g.generations))
      .catch(() => { try { sessionStorage.removeItem(SAVED); } catch { /* blocked */ } });
  }, []);

  /** run an action that needs a saved visitor; save the visitor again once if the server does not know them */
  async function withLead<T>(fn: (l: Lead) => Promise<T>): Promise<T | undefined> {
    if (!lead) return;
    setBusy(true); setErr('');
    try {
      try { return await fn(lead); }
      catch (e) { if (!/Unknown visitor/.test((e as Error).message)) throw e; await saveToServer(lead); return await fn(lead); }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function lookupHistory(l: Lead) {
    try { const h = await api.history(l.phone, l.email); setPast(h.rooms); return h.rooms.length; } catch { setPast([]); return 0; }
  }

  async function submitDetails(f: { name: string; phone: string; email: string; consent: boolean }) {
    const phone = cleanPhone(f.phone);
    const l: Lead = { id: newId(), name: f.name.trim(), phone, email: f.email.trim().toLowerCase(), consent: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), room: '', choices: [] };
    setBusy(true); setErr('');
    try {
      await saveToServer(l);
      saveLead(l); setLead(l);
      setScreen((await lookupHistory(l)) ? 'history' : 'start');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function pickPhoto(file: File) {
    await withLead(async (l) => {
      let blob: Blob = file;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {            // e.g. HEIC: let the browser convert it
        const c = await photoToCanvas(file);
        blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This photo could not be opened.'))), 'image/jpeg', 0.92));
      }
      const r = await api.upload(l.id, blob, file.name);
      open(r.room, r.token);
    });
  }

  if (screen === 'details') return <Details busy={busy} err={err} onSubmit={submitDetails} />;
  if (screen === 'room' && room) return <RoomView key={room.id} room={room} token={token} gens={gens} setGens={setGens} setRoom={setRoom} onBack={() => leave(past.length ? 'history' : 'start')} />;

  const mine = past.length > 0;
  return (
    <div className="scr">
      <div className="top"><div className="title"><span>AI Studio</span></div>{screen === 'history' && <button className="all" onClick={() => leave('start')}>New room</button>}</div>
      <div className="ai-scroll">
        {screen === 'history' ? (
          <>
            <div className="ai-h"><h1>Welcome back{lead ? `, ${lead.name.split(' ')[0]}` : ''}</h1><p className="sub">Your earlier rooms and pictures</p></div>
            {past.map((r) => (
              <button key={r.id} className="ai-row" onClick={() => open(r, r.token!, r.generations)}>
                <img src={r.workUrl} alt="" />
                <span className="t"><b>{typeName(r.roomType)}{r.source === 'upload' ? ' · your photo' : ''}</b>{when(r.createdAt)} · {n(r)} {n(r) === 1 ? 'picture' : 'pictures'}</span>
              </button>
            ))}
            <div className="pad" style={{ marginTop: 14 }}><button className="btn sec" onClick={() => leave('start')}>Start a new room</button></div>
          </>
        ) : (
          <>
            <div className="ai-h"><h1>Redesign your room</h1><p className="sub">Choose a sample room, or use a photo of your own.</p></div>
            <div className="pad">
              {rooms.map((r) => (
                <button key={r.id} className="ai-card" disabled={busy} onClick={() => withLead(async (l) => { const d = await api.startDemo(l.id, r.id); open(d.room, d.token); })}>
                  <img src={`/studio/rooms/${r.id}/thumb.webp`} alt="" /><span className="tx"><b>{r.name}</b><small>Sample room</small></span>
                </button>
              ))}
              <UploadButton busy={busy} onFile={pickPhoto} />
              {mine && <button className="btn sec" style={{ marginTop: 10 }} onClick={() => setScreen('history')}>My earlier work</button>}
              {!mine && lead && <button className="btn sec" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { setBusy(true); const n = await lookupHistory(lead); setBusy(false); if (n) setScreen('history'); else setErr('No earlier work found yet.'); }}>My earlier work</button>}
            </div>
          </>
        )}
        {busy && <p className="ai-note">Please wait…</p>}
        {err && <p className="ai-note err">{err}</p>}
      </div>
    </div>
  );
}

function UploadButton({ busy, onFile }: { busy: boolean; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      <button className="ai-card" disabled={busy} onClick={() => ref.current?.click()}>
        <div className="upl" style={{ height: 80 }}>Upload a photo of your room</div>
        <span className="tx"><b>Use my own photo</b><small>JPG, PNG or WebP, up to 20 MB</small></span>
      </button>
    </>
  );
}

function Details({ busy, err, onSubmit }: { busy: boolean; err: string; onSubmit: (f: { name: string; phone: string; email: string; consent: boolean }) => void }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', consent: false });
  const [shown, setShown] = useState(false);
  const bad = !nameOk(f.name) ? 'Enter your name.' : !phoneOk(cleanPhone(f.phone)) ? 'Enter a 10-digit Indian mobile number.' : !emailOk(f.email) ? 'Enter a valid email.' : !f.consent ? 'Please agree to continue.' : '';
  return (
    <div className="scr pad">
      <div className="ai-h" style={{ padding: '28px 0 10px' }}><h1>AI Studio</h1><p className="sub">Enter your details. If you have been here before, we will show your earlier work.</p></div>
      <label className="field"><span className="lbl">Name</span><input value={f.name} autoComplete="name" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span className="lbl">Mobile</span><input value={f.phone} inputMode="tel" autoComplete="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label className="field"><span className="lbl">Email</span><input value={f.email} inputMode="email" autoComplete="email" onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /><span>I agree to be contacted about my design, and to my room photos being stored to make my pictures.</span></label>
      <p className="err">{shown ? bad || err : err}</p>
      <button className="btn pri" disabled={busy} onClick={() => { setShown(true); if (!bad) onSubmit(f); }}>{busy ? 'Please wait…' : 'Continue'}</button>
    </div>
  );
}

function RoomView({ room, token, gens, setGens, setRoom, onBack }: { room: api.Room; token: string; gens: api.Gen[]; setGens: (g: api.Gen[]) => void; setRoom: (r: api.Room) => void; onBack: () => void }) {
  const [active, setActive] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, api.Pick>>({});
  const cache = useRef(new Map<string, api.TypeOpt[]>());
  const [opts, setOpts] = useState<api.TypeOpt[] | null>(null);
  const [tab, setTab] = useState('');
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [models, setModels] = useState<api.Provider[]>([]);
  const [model, setModel] = useState('');
  const [viewing, setViewing] = useState<number | null>(null);
  const [x, setX] = useState(50);
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => { api.providers().then((p) => { setModels(p.providers); setModel(p.providers.find((m) => m.default)?.id ?? p.providers[0]?.id ?? ''); }).catch(() => setErr('Could not load the model list.')); }, []);
  const zone = room.zones.find((z) => z.id === active) ?? null;
  useEffect(() => {
    if (!zone) { setOpts(null); return; }
    setOpts(cache.current.get(zone.zone) ?? null); setTab('');
    if (cache.current.has(zone.zone)) return;
    api.options(zone.zone).then((o) => { cache.current.set(zone.zone, o.types); if (alive.current) setOpts(o.types); }).catch((e) => setErr(e.message));
  }, [zone?.zone]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (z: api.Zone) => z.label || z.zone.replace(/[-_]/g, ' ');
  const ordered = [...gens].sort((a, b) => a.version - b.version);
  const shown = ordered.find((g) => g.version === viewing && g.status === 'done') ?? null;
  const modelName = (id: string | null) => models.find((m) => m.id === id)?.name ?? id ?? '';
  const list = Object.values(picks);
  const aspect: CSSProperties = { aspectRatio: `${room.width} / ${room.height}` };

  function choose(z: api.Zone, v: api.Variant, c?: api.Colour) {
    const col = c ?? v.colours[0];
    setPicks((p) => ({ ...p, [z.id]: { zoneId: z.id, variantId: v.id, colourId: col?.id, summary: `${label(z)}: ${v.name}${col ? ` · ${col.name}` : ''}` } }));
  }

  async function run() {
    setErr(''); setMaking(true);
    try {
      const { generation } = await api.generate(room.id, token, list, note, model);
      let g = generation;
      for (let i = 0; i < 120 && alive.current && (g.status === 'queued' || g.status === 'running'); i++) { await wait(3000); g = (await api.generation(g.id, token)).generation; }
      if (!alive.current) return;
      if (g.status !== 'done') throw new Error(g.error || 'This is taking too long. Please check “My earlier work” in a minute.');
      const all = (await api.generations(room.id, token)).generations;
      setGens(all); setViewing(g.version); setX(50);
    } catch (e) { setErr((e as Error).message); } finally { if (alive.current) setMaking(false); }
  }

  const hasZones = room.zones.length > 0;
  const tabOpts = opts?.find((t) => t.slug === tab) ?? opts?.[0];
  const cur = zone ? picks[zone.id] : undefined;
  const curVariant = tabOpts?.variants.find((v) => v.id === cur?.variantId);

  return (
    <div className="scr">
      <div className="top"><button className="ib" onClick={onBack} aria-label="Back">←</button><div className="title"><span>{typeName(room.roomType)}</span></div><span style={{ width: 38 }} /></div>
      <div className="ai-scroll">
        {ordered.some((g) => g.status === 'done') && (
          <div className="vers">
            <button className={viewing === null ? 'on' : ''} onClick={() => setViewing(null)}>Original</button>
            {ordered.filter((g) => g.status === 'done').map((g) => <button key={g.id} className={viewing === g.version ? 'on' : ''} onClick={() => { setViewing(g.version); setX(50); }}>v{g.version}</button>)}
          </div>
        )}
        <div className="ai-photo" style={aspect}>
          {shown?.resultUrl ? (
            <div className="cmpbox" style={{ ...aspect, '--x': `${x}%`, borderRadius: 0 } as CSSProperties}>
              <img src={room.workUrl} alt="Before" /><img className="aft" src={shown.resultUrl} alt="After" />
              <div className="ln" /><div className="hd">⇆</div>
              <input type="range" min={0} max={100} value={x} onChange={(e) => setX(+e.target.value)} aria-label="Compare before and after" />
            </div>
          ) : (
            <>
              <img src={room.workUrl} alt="Your room" />
              {room.zones.map((z, i) => z.bbox && (
                <button key={z.id} className={`pin${active === z.id ? ' on' : ''}${picks[z.id] ? ' done' : ''}`} style={{ left: `${((z.bbox[0] + z.bbox[2] / 2) / room.width) * 100}%`, top: `${((z.bbox[1] + z.bbox[3] / 2) / room.height) * 100}%` }}
                  onClick={() => setActive(active === z.id ? null : z.id)} aria-label={label(z)}>{picks[z.id] ? '✓' : i + 1}</button>
              ))}
            </>
          )}
          {making && <div className="making"><div><div className="spin" />Making your picture…<br />This usually takes under a minute.</div></div>}
        </div>
        {shown && <p className="ai-note" style={{ marginTop: 6 }}>Drag to compare. {shown.fellBack ? `Made with ${modelName(shown.providerUsed)} because ${modelName(shown.provider)} was busy. ` : `Made with ${modelName(shown.providerUsed)}. `}{shown.pastedBack === false ? 'Parts outside your choices may differ slightly.' : ''}</p>}
        {shown && <div className="pad" style={{ marginTop: 8 }}><button className="btn sec" onClick={() => setViewing(null)}>Change more</button></div>}

        {!shown && (hasZones ? (
          <>
            <div className="zones">{room.zones.map((z) => <button key={z.id} className={`${active === z.id ? 'on' : ''}${picks[z.id] ? ' done' : ''}`} onClick={() => setActive(active === z.id ? null : z.id)}>{label(z)}</button>)}</div>
            {!zone && <p className="ai-note">Tap a part of the room — on the photo or in the list.</p>}
            {zone && (
              <div className="ai-panel">
                {!opts && <p className="sub">Loading choices…</p>}
                {opts && !opts.length && <p className="sub">No items for this part yet.</p>}
                {opts && opts.length > 0 && (
                  <>
                    {opts.length > 1 && <div className="tabs">{opts.map((t) => <button key={t.slug} className={t.slug === tabOpts?.slug ? 'on' : ''} onClick={() => setTab(t.slug)}>{t.name}</button>)}</div>}
                    <div className="vgrid">
                      {tabOpts?.variants.map((v) => (
                        <button key={v.id} className={cur?.variantId === v.id ? 'on' : ''} onClick={() => choose(zone, v)}>
                          {(v.image || v.colours[0]?.image) ? <img src={(v.image || v.colours[0]?.image)!} alt="" loading="lazy" /> : <div className="ph" style={{ background: v.colours[0]?.hex }} />}
                          {v.name}{v.subName && v.subName !== v.name ? <span>{v.subName}</span> : null}
                        </button>
                      ))}
                    </div>
                    {curVariant && curVariant.colours.length > 0 && (
                      <>
                        <div className="sw">{curVariant.colours.map((c) => <button key={c.id} className={cur?.colourId === c.id ? 'on' : ''} title={c.name} aria-label={c.name} style={{ backgroundColor: c.hex, backgroundImage: c.image ? `url(${c.image})` : undefined }} onClick={() => choose(zone, curVariant, c)} />)}</div>
                        <div className="sw-name">{curVariant.colours.find((c) => c.id === cur?.colourId)?.name}</div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            {list.length > 0 && (
              <div className="picks">
                <p className="lbl">Your changes</p>
                {list.map((p) => <div key={p.zoneId} className="p"><span>{p.summary}</span><button onClick={() => setPicks((o) => { const n = { ...o }; delete n[p.zoneId]; return n; })}>Remove</button></div>)}
              </div>
            )}
            <div className="ai-box">
              {!noteOpen ? <button className="all" style={{ padding: 0 }} onClick={() => setNoteOpen(true)}>+ Add a note (optional)</button>
                : <textarea value={note} maxLength={300} placeholder="Anything else? e.g. add a plant in the corner" onChange={(e) => setNote(e.target.value)} />}
            </div>
            <div className="ai-box">
              <p className="lbl">Model</p>
              <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
                {models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.default ? ' (recommended)' : ''}</option>)}
              </select>
            </div>
            <div className="pad" style={{ marginTop: 12 }}>
              <button className="btn pri" disabled={!list.length || !model || making} onClick={run}>{making ? 'Making your picture…' : list.length ? `Generate (${list.length} change${list.length > 1 ? 's' : ''})` : 'Pick something to change'}</button>
            </div>
          </>
        ) : (
          <div className="ai-box">
            <p className="ai-note" style={{ margin: '0 0 8px' }}>Your photo is saved{room.roomType ? ' as ' : '. Which room is it?'}<b>{room.roomType ? typeName(room.roomType) : ''}</b>. Choosing parts to change on your own photo is coming soon.</p>
            <select value={room.roomType ?? ''} onChange={(e) => api.setTag(room.id, token, e.target.value).then((r) => setRoom({ ...room, roomType: r.room.roomType })).catch((er) => setErr(er.message))}>
              <option value="" disabled>Choose the room type</option>
              {api.ROOM_TYPES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </div>
        ))}
        {err && <p className="ai-note err">{err}</p>}
      </div>
    </div>
  );
}
