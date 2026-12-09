// Start screen "Showroom demo": the 8 showroom categories with their sample products and one sample photo each.
// "Try it on this photo" opens the photo exactly like an upload (CustomStart openPhotoFile), then that category's editor.
import { useState } from 'react';
import { DATA } from '../loader';
import { useStore } from '../store';
import { SAMPLE_PHOTOS, SAMPLE_ROOMS, SHOWROOM_ORDER, sampleRoomName, samplePhotoFile, samplePhotoUrl, type SamplePhoto } from '../showroomDemo';
import { sizeKindOf, type RoomSize } from '../roomSize';
import type { Tier } from '../tier';
import { BudgetPick, SizePick } from './Budget';
import { openPhotoFile } from './CustomStart';
import { productFacts } from './Panel';
import { Top } from './Flow';

/** The first showroom demo: every category with all its products (replaced by the step-by-step visit below; kept, unused). */
export function ShowroomDemoProducts({ onBack }: { onBack(): void }) {
  const data = useStore((s) => s.data);
  const [busy, setBusy] = useState('');
  const cats = SHOWROOM_ORDER.map((id) => data?.dataset.categories.find((c) => c.id === id)).filter((c) => !!c);
  const tryIt = async (catId: string, catName: string) => {
    if (busy) return;
    setBusy(catId);
    try {
      const photo = SAMPLE_PHOTOS[catId];
      await openPhotoFile(await samplePhotoFile(photo), sampleRoomName(photo));
      // the category's editor on the whole photo (as a category tap on an own photo with the AI on)
      useStore.getState().addDrawn({ id: 'area-1', label: `All ${catName}`, cat: catId, whole: true });
    } catch (e) {
      useStore.getState().notify((e as Error).message || 'Could not open the sample photo.');
      setBusy('');
    }
  };
  return (
    <>
      <Top back={onBack} title="Showroom demo" />
      <div className="scr pad demo-scr" data-testid="showroom-demo" data-screen="showroom-demo">
        <p className="sub" style={{ margin: '4px 0 12px' }}>Sample products from our showroom. Try any category on a sample photo.</p>
        {cats.map((c) => {
          const photo = SAMPLE_PHOTOS[c.id];
          const types = [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
          const items = types.flatMap((t) => t.variants.map((v) => ({ t, v, f: productFacts(t, v) })));
          return (
            <section className="demo-cat" key={c.id} data-testid={`demo-cat-${c.id}`}>
              <h2>{c.name}</h2>
              <div className="demo-photo">
                <img src={samplePhotoUrl(photo)} alt={`${sampleRoomName(photo)} (sample photo)`} loading="lazy" decoding="async" data-testid={`demo-photo-${c.id}`} />
                <span className="demo-tag">Sample photo · {photo.name}</span>
              </div>
              <button className="btn pri demo-try" disabled={!!busy} onClick={() => void tryIt(c.id, c.name)} data-testid={`try-${c.id}`}>
                {busy === c.id ? 'Opening…' : 'Try it on this photo'}
              </button>
              <div className="demo-prods">
                {items.map(({ t, v, f }) => (
                  <div className="demo-prod" key={`${t.id}/${v.id}`} data-testid={`demo-prod-${c.id}`}>
                    <img src={`${DATA}/catalogue/${v.preview}`} alt="" loading="lazy" decoding="async" />
                    <div className="dp-tx">
                      <b>{v.name}</b>
                      {f.details && <small>{f.details}</small>}
                      <span className="dp-row">{/* DISABLED: customer-prices  {f.price && <em className="dp-price" data-testid="demo-price">{f.price}</em>} */}{f.sample && <i className="dp-badge" data-testid="demo-sample">Sample</i>}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

/** Showroom demo as a visit: 1. a sample room -> 2. room size -> 3. budget -> 4. the room screen with that room's
 *  categories (Admin > Room categories); a category opens the editor with its products, as in the upload flow. */
export function ShowroomDemo({ onBack }: { onBack(): void }) {
  const data = useStore((s) => s.data);
  const [room, setRoom] = useState<SamplePhoto | null>(null);
  const [step, setStep] = useState<'rooms' | 'size' | 'budget'>('rooms');
  const [size, setSize] = useState<RoomSize>('Medium');
  const [budget, setBudget] = useState<Tier | null>(useStore.getState().budget ?? null);
  const [busy, setBusy] = useState(false);
  const catsOf = (p: SamplePhoto) => {
    const z = sizeKindOf('custom', p.name), id = z === 'master' ? 'bedroom' : z;
    const kind = data?.dataset.roomKinds.find((k) => k.id === id);
    const all = (data?.dataset.categories ?? []).filter((c) => (c.types ?? []).length || (c.groups ?? []).length);
    return all.filter((c) => !kind?.categories?.length || kind.categories.includes(c.id));
  };
  const open = async () => {
    if (!room || !budget || busy) return;
    setBusy(true);
    try {
      await openPhotoFile(await samplePhotoFile(room), sampleRoomName(room));
      const st = useStore.getState();
      st.setRoomSize('custom', size);
      st.setBudget(budget);
    } catch (e) {
      useStore.getState().notify((e as Error).message || 'Could not open the sample room.');
      setBusy(false);
    }
  };
  const back = () => (step === 'budget' ? setStep('size') : step === 'size' ? setStep('rooms') : onBack());

  if (step === 'rooms' || !room) return (
    <>
      <Top back={onBack} title="Showroom demo" />
      <div className="scr pad demo-scr" data-testid="showroom-demo" data-screen="showroom-demo">
        <p className="sub" style={{ margin: '4px 0 12px' }}>Pick a sample room to visit our showroom. You choose the size and budget next.</p>
        <div className="demo-rooms">
          {SAMPLE_ROOMS.map((p) => {
            const cats = catsOf(p);
            return (
              <button key={p.room} className="demo-room" onClick={() => { setRoom(p); setStep('size'); }} data-testid={`demo-room-${p.room}`}>
                <span className="demo-photo">
                  <img src={samplePhotoUrl(p)} alt={`${p.name} (sample photo)`} loading="lazy" decoding="async" />
                  <span className="demo-tag">Sample</span>
                </span>
                <b>{p.name}</b>
                <small>{cats.map((c) => c.name).join(' · ')}</small>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
  return (
    <>
      <Top back={back} title={room.name} img={samplePhotoUrl(room)} />
      <div className="scr pad demo-scr" data-testid={`showroom-demo-${step}`} data-screen={`showroom-demo-${step}`}>
        <p className="demo-steps">Step {step === 'size' ? 2 : 3} of 3 · Sample room</p>
        {step === 'size' ? (
          <>
            <h2 className="demo-q">How big is the room?</h2>
            <SizePick roomId="custom" name={room.name} value={size} onPick={setSize} />
            <button className="btn pri demo-next" onClick={() => setStep('budget')} data-testid="demo-size-next">Next</button>
          </>
        ) : (
          <>
            <h2 className="demo-q">Your budget</h2>
            <BudgetPick value={budget} label="" onPick={setBudget} />
            <button className="btn pri demo-next" disabled={!budget || busy} onClick={() => void open()} data-testid="demo-open">{busy ? 'Opening…' : budget ? `Open the ${room.name.toLowerCase()}` : 'Pick a budget'}</button>
          </>
        )}
      </div>
    </>
  );
}
