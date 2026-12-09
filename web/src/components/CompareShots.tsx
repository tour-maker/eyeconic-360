// Compare results: one AI picture per compared option of ONE category, side by side (phones: swipe with dots;
// tablets and desktops: 2-3 columns). Each is labelled with its product (type › variant › colour) and price; "Keep this"
// makes that picture the next version with that option as the category's choice, the others are dropped.
import { useEffect, useRef, useState } from 'react';
import type { StudioData } from '../data';
import type { Choice } from '../types';
import { useStore, type CmpShot } from '../store';
import { productFacts } from './Panel';
import { Ic } from './Flow';

/** "Laminate › Oak 8 mm › Honey" and its price ("₹2,400"), for a compared option. */
export function optionLabel(data: StudioData, c: Choice, ownType?: string): { line: string; price?: string; amount?: number | null } {
  const t = data.types.get(c.type ?? ownType ?? '');
  const v = t?.variants.find((x) => x.id === c.variant);
  const parts = [t?.name, v?.name, c.surface ? data.surfaces.get(c.surface)?.name : undefined, c.colour ? data.colours.get(c.colour)?.name : undefined].filter(Boolean) as string[];
  const n = Number(v?.fields?.price);
  return { line: parts.join(' › ') || 'Option', ...(t && v ? { price: productFacts(t, v).price, amount: Number.isFinite(n) && n > 0 ? n : null } : {}) };
}

interface Props { data: StudioData; ownType?: string; ar: number; out: boolean; onClose(): void; onKeep(i: number): void; onRetry(i: number): void }

export function CompareShots({ data, ownType, ar, out, onClose, onKeep, onRetry }: Props) {
  const run = useStore((s) => s.cmpRun);
  const row = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const shots: CmpShot[] = run?.shots ?? [];
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    const on = () => { const w = r.clientWidth || 1; setAt(Math.max(0, Math.min(shots.length - 1, Math.round(r.scrollLeft / (w * 0.88))))); };
    r.addEventListener('scroll', on, { passive: true });
    return () => r.removeEventListener('scroll', on);
  }, [shots.length]);
  if (!run) return null;
  const done = shots.filter((x) => x.status === 'done').length;
  const go = (i: number) => { const r = row.current, el = r?.children[i] as HTMLElement | undefined; if (r && el) r.scrollTo({ left: el.offsetLeft - r.offsetLeft - (r.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' }); };
  return (
    <div className={`cmpshots${out ? ' out' : ''}`} role="dialog" aria-label={`Compare ${run.cat}`} data-testid="compare-results" style={{ ['--ar' as string]: ar }}>
      <div className="top">
        <span style={{ width: 44 }} />
        <span className="title"><span>Compare {run.cat}</span></span>
        <button className="ib cx" onClick={onClose} aria-label="Close" data-testid="compare-results-close"><Ic n="x" /></button>
      </div>
      <p className="cs-sub" aria-live="polite">{done < shots.length ? `Making ${shots.length} pictures · ${done} ready` : `${shots.length} pictures ready · keep the one you like`}</p>
      <div className={`cs-row n${shots.length}`} ref={row} data-testid="compare-row">
        {shots.map((x, i) => {
          // DISABLED: customer-prices (the compared option's price is not shown)
          // const { line, price } = optionLabel(data, x.choice, ownType);
          const { line } = optionLabel(data, x.choice, ownType);
          return (
            <figure className={`cs-card ${x.status}`} key={i} data-testid={`compare-shot-${i + 1}`} data-status={x.status}>
              <div className="cs-pic">
                {x.status === 'done' && x.url ? <img src={x.url} alt={`Option ${i + 1}: ${line}`} data-testid="compare-img" />
                  : x.status === 'failed' ? <span className="cs-state" role="alert"><Ic n="x" s={22} /><span>{x.error || 'Could not make this picture.'}</span><button className="btn sec" onClick={() => onRetry(i)} data-testid={`compare-retry-${i + 1}`}>Try again</button></span>
                  : <span className="cs-state"><span className="spinner" aria-hidden="true" /><span>{x.status === 'running' ? (x.progress && x.progress.total > 1 ? `Making this picture… ${Math.min(x.progress.done, x.progress.total)}/${x.progress.total}` : 'Making this picture…') : 'Waiting its turn…'}</span></span>}
                <i className="cs-n">{i + 1}</i>
              </div>
              <figcaption>
                <span className="cs-line" data-testid="compare-label">{line}</span>
                {/* DISABLED: customer-prices  {price && <b className="cs-price" data-testid="compare-price">{price}</b>} */}
              </figcaption>
              <button className="btn pri cs-keep" disabled={x.status !== 'done'} onClick={() => onKeep(i)} data-testid={`compare-keep-${i + 1}`}>Keep this</button>
            </figure>
          );
        })}
      </div>
      <div className="cs-dots" role="tablist" aria-label="Pictures">
        {shots.map((_, i) => <button key={i} className={i === at ? 'on' : ''} role="tab" aria-selected={i === at} aria-label={`Picture ${i + 1}`} onClick={() => go(i)} data-testid={`compare-dot-${i + 1}`}><i /></button>)}
      </div>
    </div>
  );
}
