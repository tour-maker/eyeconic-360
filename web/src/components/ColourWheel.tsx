// The colour wheel on the Colour step: hue round the wheel, strength from the centre out, and a brightness slider.
// "Use this colour" hands back a hex; the editor saves it as a colour-wheel colour (id "custom-rrggbb", see data.ts).
import { useEffect, useRef, useState, type PointerEvent } from 'react';

const SIZE = 240;

export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${[f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
export function hexToHsv(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 1];
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return [(h + 360) % 360, max ? d / max : 0, max];
}

export function ColourWheel({ start, onUse, onCancel }: { start?: string; onUse(hex: string): void; onCancel(): void }) {
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(start ?? '#C8A27A'));
  const [typed, setTyped] = useState<string | null>(null);   // the hex box while the visitor types in it
  const cv = useRef<HTMLCanvasElement>(null);
  const [h, s, v] = hsv;
  const hex = hsvToHex(h, s, v);

  // the wheel at full brightness, drawn once
  useEffect(() => {
    const c = cv.current, x = c?.getContext('2d');
    if (!c || !x) return;
    const img = x.createImageData(SIZE, SIZE), R = SIZE / 2;
    for (let py = 0; py < SIZE; py++) for (let px = 0; px < SIZE; px++) {
      const dx = px - R + 0.5, dy = py - R + 0.5, d = Math.hypot(dx, dy) / R, i = (py * SIZE + px) * 4;
      if (d > 1) continue;
      const n = parseInt(hsvToHex((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d, 1).slice(1), 16);
      img.data[i] = n >> 16; img.data[i + 1] = (n >> 8) & 255; img.data[i + 2] = n & 255; img.data[i + 3] = d > 0.985 ? Math.round((1 - d) / 0.015 * 255) : 255;
    }
    x.putImageData(img, 0, 0);
  }, []);

  const pickAt = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const d = Math.min(1, Math.hypot(dx, dy) / (r.width / 2));
    setHsv([(Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d, v || 1]);
    setTyped(null);
  };
  const ang = h * Math.PI / 180;

  return (
    <div className="cwheel" data-testid="colour-wheel-panel">
      <div className="cw-disc">
        <canvas ref={cv} width={SIZE} height={SIZE} aria-label="Colour wheel" data-testid="colour-wheel-canvas" style={{ filter: `brightness(${0.15 + v * 0.85})` }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pickAt(e); }}
          onPointerMove={(e) => { if (e.buttons) pickAt(e); }} />
        <i className="cw-dot" style={{ left: `${50 + Math.cos(ang) * s * 50}%`, top: `${50 + Math.sin(ang) * s * 50}%`, background: hex }} />
      </div>
      <label className="cw-row">
        <span>Brightness</span>
        <input type="range" min={0} max={100} value={Math.round(v * 100)} onChange={(e) => { setHsv([h, s, Number(e.target.value) / 100]); setTyped(null); }}
          style={{ background: `linear-gradient(90deg,#000,${hsvToHex(h, s, 1)})` }} data-testid="colour-wheel-brightness" />
      </label>
      <div className="cw-row">
        <span className="cw-sw" style={{ background: hex }} />
        <input className="cw-hex" value={typed ?? hex} maxLength={7} spellCheck={false} aria-label="Colour code" data-testid="colour-wheel-hex"
          onChange={(e) => { const t = e.target.value; setTyped(t); if (/^#?[0-9a-f]{6}$/i.test(t.trim())) setHsv(hexToHsv(t)); }}
          onBlur={() => setTyped(null)} />
      </div>
      <div className="cw-acts">
        <button className="btn sec" onClick={onCancel} data-testid="colour-wheel-cancel">Back</button>
        <button className="btn pri" onClick={() => onUse(hex)} data-testid="colour-wheel-use">Use this colour</button>
      </div>
    </div>
  );
}
