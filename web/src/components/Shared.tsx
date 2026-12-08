// The page a shared design link opens (…?s=1&n=Riya): logo, "Riya's design", the room(s), before/after (original vs the
// design), the chosen designs with pictures, and Open and edit / Talk to us on WhatsApp / Save image.
// The link carries the first name only: never a phone number or email.
// VIEW-ONLY for the client: no editing, picking, upload, draw, compare or generate here (the server refuses those without a
// staff session too). "Open and edit" shows only to signed-in staff (the studio behind it is staff-only).
import { useEffect, useState } from 'react';
import { fullLine, type StudioData } from '../data';
import type { RoomAssets } from '../loader';
import { useStore } from '../store';
import { useAuth } from '../auth';
import { Ic } from './Flow';
import { Logo } from './Logo';
import { ChoicePic, downloadDesign, shotOf } from './Studio';

/** Our WhatsApp number (country code, digits only), set at build time; empty opens WhatsApp to pick a contact. */
const OUR_WA = ((import.meta.env.VITE_WHATSAPP as string | undefined) ?? '').replace(/\D/g, '');

export function SharedPage({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const choices = useStore((s) => s.choices);
  const rooms = useStore((s) => s.rooms);
  const first = useStore((s) => s.sharedName);
  const staffUser = useAuth((s) => s.user);   // Google staff session (the studio's sign-in gate)
  const roomId = assets.room.id;
  const [after, setAfter] = useState<string>();
  const [x, setX] = useState(50);
  const [saving, setSaving] = useState(false);
  useEffect(() => { let live = true; shotOf(assets, data, choices[roomId] ?? {}, []).then((u) => live && setAfter(u)); return () => { live = false; }; }, [assets, data, choices, roomId]);
  const withDesign = Object.keys(choices).filter((r) => Object.keys(choices[r] ?? {}).length);
  const names = (withDesign.length ? withDesign : [roomId]).map((r) => rooms.find((x) => x.id === r)?.name ?? r);
  const title = first ? `${first}’s design` : 'Your design';
  const open = () => {
    const u = new URL(location.href); u.searchParams.delete('s'); u.searchParams.delete('n');
    history.replaceState(null, '', u.pathname + u.search);
    useStore.setState({ screen: 'room', sharedName: '' });
  };
  const wa = () => {
    const u = new URL(location.href); u.searchParams.delete('n');
    window.open(`https://wa.me/${OUR_WA}?text=${encodeURIComponent(`Hi 360Eye, I’d like to talk about my design: ${u.href}`)}`, '_blank', 'noopener');
  };
  const save = async () => { setSaving(true); await downloadDesign(assets, data, choices[roomId] ?? {}, [], first); setSaving(false); };
  return (
    <div className="scr pad shared" data-testid="shared-page" data-screen="shared">
      <Logo h={48} className="logo-top" />
      <h1 data-testid="shared-title">{title}</h1>
      <p className="sub" data-testid="shared-rooms">{names.join(' · ')}</p>
      <div className="cmpbox shcmp" style={{ ['--x' as string]: `${x}%`, aspectRatio: `${assets.room.size[0]} / ${assets.room.size[1]}` }} data-testid="shared-compare">
        <img src={assets.photo.src} alt="Before" />{after && <img className="aft" src={after} alt="After" />}
        <span className="ln" /><span className="hd"><Ic n="lr" s={16} /></span>
        <input type="range" min={0} max={100} value={x} onChange={(e) => setX(+e.target.value)} aria-label="Slide to compare before and after" />
        <span className="shtag b">Before</span><span className="shtag a">After</span>
      </div>
      <div className="stack shbtns">
        {/* DISABLED: Shared open-and-edit for clients — was shown to everyone; now staff only (view-only page) */}
        {staffUser && <button className="btn pri" onClick={open} data-testid="shared-open"><Ic n="pen" s={17} />Open and edit</button>}
        <button className="btn sec" onClick={wa} data-testid="shared-wa"><Ic n="wa" s={17} />Talk to us on WhatsApp</button>
        <button className="btn sec" onClick={save} disabled={saving} data-testid="shared-save"><Ic n="M12 4v11M7 10l5 5 5-5M5 20h14" s={17} />{saving ? 'Saving…' : 'Save image'}</button>
      </div>
      {withDesign.map((r) => (
        <section key={r} className="shlist">
          <p className="lbl">{rooms.find((x) => x.id === r)?.name ?? r}</p>
          <div className="list">
            {Object.entries(choices[r]).map(([oid, c]) => {
              const own = data.typeOf(r, oid)?.id;
              return (
                <div className="lr" key={oid} data-testid={`shared-item-${oid}`}>
                  <ChoicePic c={c} data={data} own={own} />
                  <div className="t"><b>{data.categoryOf(r, oid)?.name ?? oid}</b>{fullLine(c, data, own)}</div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p className="note" style={{ textAlign: 'center', margin: '18px 0 8px' }}>Made with 360Eye at the Surat expo</p>
    </div>
  );
}
