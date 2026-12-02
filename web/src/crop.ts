// Room-scene previews show a whole room; small swatches and thumbnails show only the part that matters for
// the category (floor at the bottom, ceiling at the top ...). Large panel previews keep the full image.
import type { CSSProperties } from 'react';

/** Visible band of the (square) image: height as a fraction, and its vertical centre. */
const REGION: Record<string, { h: number; cy: number }> = {
  floor: { h: 0.4, cy: 0.8 }, // bottom 40%
  wall: { h: 0.5, cy: 0.5 }, // middle
  ceiling: { h: 0.35, cy: 0.175 }, // top 35%
};
const CENTRE = { h: 0.6, cy: 0.5 }; // furniture, bedroom, kitchen, bathroom, decor, electric, curtains & rugs

function box(category: string | undefined, aspect: number) {
  const r = (category && REGION[category]) || CENTRE;
  let vh = r.h, vw = r.h * aspect;
  if (vw > 1) { vw = 1; vh = 1 / aspect; }
  const x0 = 0.5 - vw / 2;
  const y0 = Math.min(Math.max(r.cy - vh / 2, 0), 1 - vh);
  return { vw, vh, x0, y0, s: 1 / vw };
}

/** Style for an <img> inside a `position: relative; overflow: hidden` box of the given width/height ratio. */
export function cropImgStyle(category: string | undefined, aspect: number): CSSProperties {
  const { x0, y0, s } = box(category, aspect);
  return {
    position: 'absolute', maxWidth: 'none', objectFit: 'fill', aspectRatio: 'auto',
    width: `${s * 100}%`, height: `${s * aspect * 100}%`, left: `${-x0 * s * 100}%`, top: `${-y0 * s * aspect * 100}%`,
  };
}

/** Background for a small element (a round colour swatch) showing the cropped part of the image. */
export function cropBackground(src: string, category: string | undefined, aspect = 1, fallback = ''): CSSProperties {
  const { vw, vh, x0, y0, s } = box(category, aspect);
  const px = vw >= 1 ? 50 : (x0 / (1 - vw)) * 100;
  const py = vh >= 1 ? 50 : (y0 / (1 - vh)) * 100;
  return { background: `${fallback} url("${src}") ${px}% ${py}% / ${s * 100}% auto no-repeat` };
}
