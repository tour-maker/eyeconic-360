// Start screen "Showroom demo": the 8 showroom categories with their sample products and one sample photo each.
// "Try it on this photo" opens the photo exactly like an upload (CustomStart openPhotoFile), then that category's editor.
import { useState } from 'react';
import { DATA } from '../loader';
import { useStore } from '../store';
import { SAMPLE_PHOTOS, SHOWROOM_ORDER, sampleRoomName, samplePhotoFile, samplePhotoUrl } from '../showroomDemo';
import { openPhotoFile } from './CustomStart';
import { productFacts } from './Panel';
import { Top } from './Flow';

export function ShowroomDemo({ onBack }: { onBack(): void }) {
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
                      <span className="dp-row">{f.price && <em className="dp-price" data-testid="demo-price">{f.price}</em>}{f.sample && <i className="dp-badge" data-testid="demo-sample">Sample</i>}</span>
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
