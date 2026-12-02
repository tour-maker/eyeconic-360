"""Trace the 360Eye logo PNG into clean SVGs with potrace (brew install potrace).

    python tools/trace_logo.py
Writes brand/360eye-logo.svg (exact colours) and brand/360eye-logo-mono.svg (currentColor),
and copies them to web/public/brand (the colour one is also the favicon).
potrace is only a build tool here; the traced artwork is the logo owner's.
"""
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "brand" / "360eye-logo.png"
RED, GREEN = "#E84933", "#86BA3A"


def hex_rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)


def trace(mask, scale):
    """Return an SVG path (in source pixel units) for a boolean mask."""
    with tempfile.TemporaryDirectory() as d:
        pbm, svg = Path(d) / "m.pbm", Path(d) / "m.svg"
        Image.fromarray(~mask).convert("1").save(pbm)  # potrace traces black
        subprocess.run(["potrace", str(pbm), "-b", "svg", "--flat", "-t", "20", "-a", "1.0",
                        "-O", "0.2", "-u", "10", "-o", str(svg)], check=True)
        text = svg.read_text()
    d = " ".join(re.findall(r'<path d="([^"]+)"', text))
    # potrace writes integers in 1/10 px with a flipped y axis; bake that into the coordinates
    h = mask.shape[0]
    return bake(d, 0.1, h)


def bake(d, k, h):
    """Apply translate(0,h) scale(k,-k) to a potrace path (absolute M/C/L and relative c/l/m)."""
    out, cmd = [], None
    tokens = re.findall(r"[MmLlCcZz]|-?\d+(?:\.\d+)?", d)
    nums = []

    def flush():
        if cmd is None:
            return
        if cmd in "Zz":
            out.append("z")
            return
        absolute = cmd.isupper()
        pts = []
        for i in range(0, len(nums), 2):
            x, y = nums[i] * k, nums[i + 1] * k
            x, y = (x, h - y) if absolute else (x, -y)
            pts.append(f"{fmt(x)} {fmt(y)}")
        out.append(cmd + " ".join(pts))

    for t in tokens:
        if t.isalpha():
            flush()
            cmd, nums = t, []
            if t in "Zz":
                flush()
                cmd = None
        else:
            nums.append(float(t))
    flush()
    return "".join(out)


def fmt(v):
    s = f"{v:.1f}"
    return s[:-2] if s.endswith(".0") else s


def main():
    a = np.asarray(Image.open(SRC).convert("RGBA")).astype(float)
    opaque = a[..., 3] > 127
    rgb = a[..., :3]
    dr = ((rgb - hex_rgb(RED)) ** 2).sum(-1)
    dg = ((rgb - hex_rgb(GREEN)) ** 2).sum(-1)
    red, green = opaque & (dr <= dg), opaque & (dg < dr)
    ys, xs = np.where(opaque)
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    vb = f"{x0} {y0} {x1 - x0} {y1 - y0}"
    pr, pg = trace(red, 1), trace(green, 1)
    head = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="360Eye">'
    (ROOT / "brand" / "360eye-logo.svg").write_text(
        f'{head}<path fill="{RED}" d="{pr}"/><path fill="{GREEN}" d="{pg}"/></svg>\n')
    (ROOT / "brand" / "360eye-logo-mono.svg").write_text(
        f'{head}<path fill="currentColor" d="{pr}{pg}"/></svg>\n')
    web = ROOT / "web" / "public"
    (web / "brand").mkdir(parents=True, exist_ok=True)
    for name in ("360eye-logo.svg", "360eye-logo-mono.svg"):
        (web / "brand" / name).write_text((ROOT / "brand" / name).read_text())
    (web / "favicon.svg").write_text((ROOT / "brand" / "360eye-logo.svg").read_text())
    print("viewBox", vb, "red px", red.sum(), "green px", green.sum())


if __name__ == "__main__":
    main()
