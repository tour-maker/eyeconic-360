"""Link-preview image (1200x630) for WhatsApp and other apps: a designed living room with the 360Eye logo and name."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
room = ROOT / "studio" / "rooms" / "living-01"
photo = Image.open(room / "photo.jpg").convert("RGB")
import sys
sys.path.insert(0, str(Path(__file__).parent))
from recolour import recolour  # noqa: E402

# a few designed changes so the preview shows what the studio does
arr = np.asarray(photo).copy()
mask = np.asarray(Image.open(room / "masks" / "wall-1.png")) > 127
arr = recolour(arr, mask, "#A3AD95")
design = Image.fromarray(arr)
for obj, prod in [("sofa-1", "sofa-emerald-velvet"), ("curtains-1", "curtain-green-velvet")]:
    patch = Image.open(room / "patches" / obj / f"{prod}.png")
    m = np.asarray(Image.open(room / "masks" / f"{obj}.png")) > 127
    ys, xs = np.where(m)
    design.paste(patch, (int(xs.min()), int(ys.min())), patch)

W, H, BAND = 1200, 630, 132
crop_h = int(1600 * (H - BAND) / W)
top = 330
img = Image.new("RGB", (W, H), "#F7F5F1")
img.paste(design.crop((0, top, 1600, top + crop_h)).resize((W, H - BAND), Image.LANCZOS), (0, 0))
d = ImageDraw.Draw(img)
logo = Image.open(ROOT / "brand" / "360eye-logo.png").convert("RGBA")
logo = logo.crop(logo.getbbox())
lh = 84
logo = logo.resize((round(logo.width * lh / logo.height), lh), Image.LANCZOS)
img.paste(logo, (56, H - BAND + (BAND - lh) // 2), logo)
serif = "/System/Library/Fonts/Supplemental/Georgia.ttf"
x = 56 + logo.width + 20
d.text((x, H - BAND + 30), "360Eye", font=ImageFont.truetype(serif, 52), fill="#1C1C1E")
d.text((x + 196, H - BAND + 52), "Interior Studio", font=ImageFont.truetype(serif, 28), fill="#66666B")
d.text((W - 56, H - BAND + 58), "Tap any object to change it", font=ImageFont.truetype(serif, 26), fill="#E84933", anchor="ra")
out = ROOT / "web" / "public" / "og.jpg"
img.save(out, quality=86, optimize=True, progressive=True)
print(out, out.stat().st_size // 1024, "KB")
