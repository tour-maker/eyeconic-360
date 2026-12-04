// A small preview picture: loads the 256 px thumbnail (previews/_t/..., made by tools/make_thumbs.py) and lets the
// browser take the full 512 px image on sharp screens where the picture is shown large. If a thumbnail does not exist
// yet (an image saved from the admin since the last thumbnail run), it falls back to the full image. Lazy and async.
import { useState, type ImgHTMLAttributes } from 'react';

/** "/studio/catalogue/previews/a/b.webp?v=123" -> "/studio/catalogue/previews/_t/a/b.123.webp"; null for anything else. */
export function thumbOf(src: string | undefined): string | null {
  const m = src && /^(.*\/previews\/)(?!_t\/)(.+)\.webp(?:\?v=([\w-]+))?$/.exec(src);
  return m ? `${m[1]}_t/${m[2]}${m[3] ? `.${m[3]}` : ''}.webp` : null;
}

export function SmallImg({ src, size = 128, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src: string; size?: number }) {
  const t = thumbOf(src);
  const [failed, setFailed] = useState<string | null>(null);
  if (!t || failed === src) return <img src={src} loading="lazy" decoding="async" {...rest} />;
  // size 0: always the thumbnail (the admin canvas, which is usually zoomed out)
  return <img src={t} srcSet={size ? `${t} 256w, ${src} 512w` : undefined} sizes={size ? `${size}px` : undefined} loading="lazy" decoding="async" onError={() => setFailed(src)} {...rest} />;
}
