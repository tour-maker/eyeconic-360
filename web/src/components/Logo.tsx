// The 360Eye logo, inline so it can turn mono (one colour, the text colour) in dark mode and on dark backgrounds.
import full from '../../public/brand/360eye-logo.svg?raw';
import mono from '../../public/brand/360eye-logo-mono.svg?raw';

/** h = height in px (the mark is 1723 x 2500). mono: always one colour (dark backgrounds). */
export function Logo({ h = 40, mono: m = false, className = '' }: { h?: number; mono?: boolean; className?: string }) {
  return (
    <span className={`logo${m ? ' mono' : ''} ${className}`} style={{ height: h, width: Math.round(h * 0.69) }} role="img" aria-label="360Eye"
      dangerouslySetInnerHTML={{ __html: (m ? mono : full).replace('role="img" aria-label="360Eye"', 'aria-hidden="true"') }} />
  );
}
