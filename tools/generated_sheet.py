"""Contact sheet of the AI-made images of one category: test-output/generated-<category>.jpg (labels show path and review status).
    ../.venv-ai/bin/python -I tools/generated_sheet.py Walls
"""
import json, pathlib, sys
from PIL import Image, ImageDraw, ImageFont
ROOT = pathlib.Path(__file__).resolve().parents[1]
cat = sys.argv[1]
log = json.loads((ROOT / 'imports/review.json').read_text()) if (ROOT / 'imports/review.json').exists() else {}
files = sorted((ROOT / 'imports' / cat).rglob('*.jpg'), key=lambda f: (f.name != '_type.jpg', str(f)))
font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 14)
S, cols = 300, 5
rows = (len(files) + cols - 1) // cols
sheet = Image.new('RGB', (cols * S, rows * (S + 40)), 'white')
d = ImageDraw.Draw(sheet)
for i, f in enumerate(files):
    im = Image.open(f).convert('RGB'); im.thumbnail((S - 4, S - 4))
    x, y = (i % cols) * S, (i // cols) * (S + 40)
    sheet.paste(im, (x + 2, y + 2))
    rel = f.relative_to(ROOT / 'imports').as_posix()
    st = log.get(rel, {}).get('status', '')
    d.text((x + 4, y + S + 2), '/'.join(rel.split('/')[1:])[:40], fill='black', font=font)
    d.text((x + 4, y + S + 19), {'ok': 'checked: OK', 'weak': 'checked: weak'}.get(st, st), fill=(170, 60, 40) if st == 'weak' else (90, 90, 90), font=font)
out = ROOT / 'test-output' / f'generated-{cat.lower()}.jpg'
sheet.save(out, quality=85)
print(out, len(files))
