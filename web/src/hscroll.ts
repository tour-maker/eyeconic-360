// Side-scrolling rows with a mouse: drag to scroll (no chip click after a drag) and the wheel scrolls sideways.
// Touch keeps the browser's own swipe (only pointerType "mouse" is handled here). One listener set for the page.
import { useEffect, useState, type RefObject } from 'react';

export const HSCROLL = '.crumbs, .vers, .catbar, .edits .row, .goes .row';
const scrolls = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1;

let installed = false;
export function installHScroll() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  let drag: { el: HTMLElement; x: number; left: number; moved: boolean } | null = null;
  const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = (e.target as Element).closest?.(HSCROLL) ?? null;
    if (!scrolls(el) || (e.target as Element).closest('input, select, textarea')) return;
    drag = { el, x: e.clientX, left: el.scrollLeft, moved: false };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 5) return;
    if (!drag.moved) { drag.moved = true; document.documentElement.classList.add('hs-dragging'); drag.el.style.scrollBehavior = 'auto'; drag.el.style.scrollSnapType = 'none'; }
    drag.el.scrollLeft = drag.left - dx;
    e.preventDefault();
  }, true);
  const end = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.moved) return;
    document.documentElement.classList.remove('hs-dragging');
    d.el.style.scrollBehavior = ''; d.el.style.scrollSnapType = '';
    // the click that follows this pointerup must not pick a chip
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  };
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('dragstart', (e) => { if ((e.target as Element).closest?.(HSCROLL)) e.preventDefault(); }, true);
  // a plain (vertical) wheel turn over a side-scrolling row scrolls it sideways
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const el = (e.target as Element).closest?.(HSCROLL) ?? null;
    if (!scrolls(el)) return;
    const max = el.scrollWidth - el.clientWidth;
    if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return;   // at the end: let the page scroll
    el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    e.preventDefault();
  }, { capture: true, passive: false });
}

/** Which sides of a side-scrolling row have more to show (for the arrow buttons). */
export function useOverflowSides(ref: RefObject<HTMLElement | null>) {
  const [sides, setSides] = useState({ l: false, r: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const upd = () => {
      const l = el.scrollLeft > 2, r = el.scrollLeft < el.scrollWidth - el.clientWidth - 2;
      setSides((s) => (s.l === l && s.r === r ? s : { l, r }));
    };
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = new ResizeObserver(upd); ro.observe(el);
    const mo = new MutationObserver(upd); mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); mo.disconnect(); };
  }, [ref]);
  return sides;
}

/** Scroll a row by most of its width. */
export const nudge = (el: HTMLElement | null, dir: -1 | 1) => el?.scrollBy({ left: dir * Math.max(80, el.clientWidth * 0.7), behavior: 'smooth' });
