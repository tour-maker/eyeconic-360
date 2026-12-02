"""Render a flat 90-degree view of a 360 photo and its object labels, with names, for choosing hotspots."""
import json, sys
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from flatview import flat_coords, sample_photo, sample_labels

src, yaw, pitch, out = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
root = '../../'
photo = np.asarray(Image.open(f'{root}source/dist/photos/{src}.jpg').convert('RGB'))
labels = np.asarray(Image.open(f'{root}segmentation/{src}.labels.png'))
names = json.load(open(f'{root}segmentation/{src}.labels.json'))
sx, sy = flat_coords(photo.shape[1], photo.shape[0], yaw, pitch)
img = sample_photo(photo, sx, sy)
lab = sample_labels(labels, sx, sy)
rng = np.random.default_rng(1); pal = rng.integers(40, 255, (256, 3)); pal[0] = 0
mix = (img * .5 + pal[lab] * .5).astype(np.uint8)
im = Image.fromarray(mix); d = ImageDraw.Draw(im)
for i, n in enumerate(names, 1):
    ys, xs = np.where(lab == i)
    if len(xs) > 1500:
        d.text((int(np.median(xs)), int(np.median(ys))), f'{n} {len(xs)//1000}k', fill=(255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
im.save(out, quality=80)
