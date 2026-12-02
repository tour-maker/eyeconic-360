"""Test files for the "Use your own" flow (written to tests/fixtures/, not committed).
    ../.venv-ai/bin/python tests/make_fixtures.py
- phone-photo.jpg: 4032 x 3024 like a phone camera (from the living-room sample photo)
- brochure.pdf: 5 A4 pages: cover, a page with two room pictures side by side, a full-page room,
  a text page and a plan page.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)
rooms = ROOT / "studio" / "rooms"
living = Image.open(rooms / "living-01" / "photo.jpg").convert("RGB")
bedroom = Image.open(rooms / "bedroom-01" / "photo.jpg").convert("RGB")
kitchen = Image.open(rooms / "kitchen-01" / "photo.jpg").convert("RGB")

living.resize((4032, 3024), Image.LANCZOS).save(OUT / "phone-photo.jpg", quality=90)

W, H = 1240, 1754  # A4 at 150 dpi
serif = "/System/Library/Fonts/Supplemental/Georgia.ttf"
big, mid, small = (ImageFont.truetype(serif, s) for s in (72, 40, 24))


def page(title):
    p = Image.new("RGB", (W, H), "#FAF8F4")
    d = ImageDraw.Draw(p)
    d.text((90, 90), title, font=mid, fill="#1C1C1E")
    return p, d


p1, d = page("Skyline Residences")
p1.paste(living.resize((1060, 795)), (90, 260))
d.text((90, 1120), "3 BHK homes, Surat", font=big, fill="#1C1C1E")
p2, d = page("Living and bedroom")
p2.paste(living.resize((520, 390)), (90, 260))
p2.paste(bedroom.resize((520, 390)), (630, 260))
d.text((90, 700), "Spacious living room and master bedroom with balcony.", font=small, fill="#444")
p3, d = page("Kitchen")
p3.paste(kitchen.resize((1060, 795)), (90, 260))
p4, d = page("Specifications")
for i, line in enumerate(["Vitrified tile flooring", "Modular kitchen", "Split AC points", "Premium sanitary fittings"]):
    d.text((90, 260 + i * 60), "• " + line, font=small, fill="#333")
p5, d = page("Floor plan")
d.rectangle((140, 300, 1100, 1300), outline="#1C1C1E", width=6)
d.line((600, 300, 600, 1300), fill="#1C1C1E", width=4)
d.line((140, 800, 600, 800), fill="#1C1C1E", width=4)
p1.save(OUT / "brochure.pdf", save_all=True, append_images=[p2, p3, p4, p5], resolution=150)
for f in OUT.iterdir():
    print(f.name, f.stat().st_size // 1024, "KB")
