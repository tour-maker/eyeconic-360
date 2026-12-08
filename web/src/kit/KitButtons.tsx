// Finish sheet: "Design kit (PDF)" -> made on the device (a few seconds), kept with the lead when the server can,
// then "Send kit on WhatsApp" and "Download kit". Two steps, because sharing a file needs a fresh tap.
import { useState } from 'react';
import type { StudioData } from '../data';
import { firstName, useStore } from '../store';
import type { Kit } from './kit';

type State = null | 'busy' | { kit: Kit; url: string | null };

export function KitButtons({ data, roomId, link }: { data: StudioData; roomId: string; link: string }) {
  const [st, setSt] = useState<State>(null);
  const lead = useStore((s) => s.lead);
  const make = async () => {
    setSt('busy');
    try {
      const m = await import('./share');
      const kit = await m.visitorKit(data, roomId, link);
      ((window as any).__agneya ??= {}).kit = kit;   // read by tests/kit-accuracy.mjs (every PDF line vs the catalogue)
      setSt({ kit, url: null });
      useStore.getState().flagVisit('kit');   // lead score signal (auth.ts suggestScore)
      const kept = lead ? await m.storeKit(lead.id, kit) : null;
      setSt({ kit, url: kept?.url ?? null });
    } catch (e) {
      console.error('design kit', e);
      setSt(null);
      useStore.getState().notify('Could not make the design kit. Please try again.');
    }
  };
  if (!st || st === 'busy') return (
    <button className="btn sec" onClick={make} disabled={st === 'busy'} data-testid="kit-make">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>
      {st === 'busy' ? 'Making the design kit…' : 'Design kit (PDF)'}
    </button>
  );
  const { kit, url } = st;
  const share = async () => {
    useStore.getState().flagVisit('wa');
    const m = await import('./share');
    await m.shareKit(kit, { phone: lead?.phone, first: firstName(lead?.name), url, designLink: link });
  };
  return (
    <div className="kitbtns" data-testid="kit-ready" data-pages={kit.pages} data-stored={url ? '1' : '0'} style={{ display: 'flex', gap: 8 }}>
      <button className="btn sec" onClick={share} data-testid="kit-share">Send kit on WhatsApp</button>
      <button className="btn sec" onClick={() => void import('./share').then((m) => m.downloadKit(kit))} data-testid="kit-download">Download kit</button>
    </div>
  );
}
