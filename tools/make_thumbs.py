"""Make the 256 px thumbnails the website and admin load first (web/public/studio/catalogue/previews/_t/...).

    python3 -I tools/make_thumbs.py

For every stored preview in dataset.json: previews/a/b.webp?v=123 -> previews/_t/a/b.123.webp (an unversioned
preview: previews/_t/a/b.webp, remade when the original is newer). Uses cwebp (brew install webp). Only the website
copy gets thumbnails. Never touches the originals. Run after importing images (the importer calls it).
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / 'web/public/studio/catalogue'
SIZE = 256


def previews(node, out):
    if isinstance(node, dict):
        p = node.get('preview')
        if isinstance(p, str) and not node.get('previewPlaceholder'):
            out.add(p)
        if isinstance(node.get('swatch'), str):  # close-up swatch used in small places
            out.add(node['swatch'])
        for v in node.values():
            previews(v, out)
    elif isinstance(node, list):
        for v in node:
            previews(v, out)


def thumb_of(p):
    m = re.match(r'^previews/(?!_t/)(.+)\.webp(?:\?v=([\w-]+))?$', p)
    if not m:
        return None
    return f'previews/_t/{m.group(1)}{"." + m.group(2) if m.group(2) else ""}.webp'


def main():
    cwebp = shutil.which('cwebp')
    if not cwebp:
        sys.exit('cwebp not found: brew install webp')
    data = json.loads((WEB / 'dataset.json').read_text())
    found = set()
    previews(data, found)
    made = kept = missing = 0
    for p in sorted(found):
        t = thumb_of(p)
        if not t:
            continue
        src = WEB / p.split('?')[0]
        dst = WEB / t
        if not src.exists():
            missing += 1
            continue
        if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
            kept += 1
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        r = subprocess.run([cwebp, '-quiet', '-q', '72', '-m', '6', '-resize', str(SIZE), '0', str(src), '-o', str(dst)], capture_output=True, text=True)
        if r.returncode:
            print(f'failed: {p}: {r.stderr.strip()}')
            continue
        made += 1
    print(f'Thumbnails: {made} made, {kept} already there, {missing} originals missing.')


if __name__ == '__main__':
    main()
