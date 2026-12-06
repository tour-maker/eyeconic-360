"""Add the Bathroom demo room (bathroom-01) from a real phone-style photo, without touching the other rooms.

Same steps as build_rooms.py (SAM 2.1 masks from boxes + points, one owner per pixel by layer, placeholder recolour
patches for products of that type) and export_web.py (WebP photo, thumb, patches), for this one room only.
    ~/.cache/agneya/sam2-venv/bin/python tools/add_bathroom.py <photo.jpg>
Writes studio/rooms/bathroom-01 and web/public/studio/rooms/bathroom-01 and adds the room to both index.json files.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from build_rooms import MIN_SPECK, clean, hotspot, load_predictor, segment  # noqa: E402
from recolour import recolour, soft_alpha  # noqa: E402

W, H = 1600, 1200
ROOM = {
    "id": "bathroom-01", "name": "Bathroom",
    # boxes [x0, y0, x1, y1] and points in 1600x1200 photo pixels; higher layer owns overlapping pixels
    "objects": [
        {"id": "tiles-1", "type": "bathroom_tiles", "label": "Wall tiles", "layer": 1,
         "boxes": [[300, 0, 1600, 830]], "pos": [[800, 300], [1100, 450], [1400, 600], [480, 600], [1300, 330]],
         "neg": [[1250, 180], [450, 300], [1500, 820], [780, 30]]},
        {"id": "wall-1", "type": "wall", "label": "Painted wall", "layer": 1,
         "boxes": [[0, 0, 140, 1100]], "pos": [[60, 300], [70, 700]], "neg": [[175, 500]]},
        {"id": "floor-1", "type": "floor", "label": "Floor tiles", "layer": 1,
         "boxes": [[460, 770, 1420, 1200]], "pos": [[1150, 1080], [700, 1150], [1250, 880], [560, 1050]],
         "neg": [[930, 900], [520, 820], [1050, 720]]},
        {"id": "ceiling-1", "type": "ceiling", "label": "Ceiling", "layer": 1,
         "boxes": [[1110, 0, 1600, 95], [880, 0, 1110, 40]], "pos": [[1350, 40]]},
        {"id": "basin-1", "type": "wash_basin", "label": "Wash basin", "layer": 3,
         "boxes": [[385, 650, 745, 900]], "pos": [[560, 770]]},
        {"id": "wc-1", "type": "wc", "label": "Toilet (WC)", "layer": 3,
         "boxes": [[775, 615, 1100, 1040]], "pos": [[900, 680], [960, 860]]},
        {"id": "shower-1", "type": "shower", "label": "Shower", "layer": 4,
         "boxes": [[1045, 115, 1120, 180]]},
        {"id": "light-1", "type": "pendant", "label": "Ceiling light", "layer": 4,
         "boxes": [[740, 0, 830, 62]]},
    ],
}
# objectMap: room object -> catalogue type (dataset.json)
TYPES = {"tiles-1": "bathroom-tiles", "wall-1": "paint", "floor-1": "vitrified-tile", "ceiling-1": "plain-ceiling",
         "basin-1": "wash-basin", "wc-1": "wc", "shower-1": "shower", "light-1": "pendant"}


def main(src):
    out = ROOT / "studio" / "rooms" / ROOM["id"]
    web = ROOT / "web" / "public" / "studio" / "rooms" / ROOM["id"]
    for d in (out / "masks", out / "patches", web / "masks"):
        d.mkdir(parents=True, exist_ok=True)
    Image.open(src).convert("RGB").resize((W, H), Image.LANCZOS).save(out / "photo.jpg", quality=93)
    photo = np.asarray(Image.open(out / "photo.jpg").convert("RGB"))
    predictor = load_predictor()
    predictor.set_image(photo)
    objs = ROOM["objects"]
    raw = [segment(predictor, o) for o in objs]
    owner = np.zeros((H, W), np.int32)
    for i in sorted(range(len(objs)), key=lambda k: (objs[k]["layer"], k)):
        owner[raw[i]] = i + 1
    cat = json.loads((ROOT / "studio" / "catalogue" / "catalogue.json").read_text())
    by_type = {}
    for p in cat["products"]:
        by_type.setdefault(p["type"], []).append(p)
    finishes = {f["id"]: f for f in cat["finishes"]}
    objects = []
    for i, o in enumerate(objs):
        mask = clean(owner == i + 1)
        if mask.sum() < MIN_SPECK:
            print(f"  ! {o['id']} is empty, skipped")
            continue
        Image.fromarray(mask.astype(np.uint8) * 255, "L").save(out / "masks" / f"{o['id']}.png")
        ys, xs = np.where(mask)
        x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
        crop, cmask = photo[y0:y1, x0:x1], mask[y0:y1, x0:x1]
        alpha, options = soft_alpha(cmask), []
        for prod in by_type.get(o["type"], [])[:3]:
            (out / "patches" / o["id"]).mkdir(parents=True, exist_ok=True)
            rel = f"patches/{o['id']}/{prod['id']}.png"
            Image.fromarray(np.dstack([recolour(crop, cmask, finishes[prod["finish"]]["hex"]), alpha]), "RGBA").save(out / rel, optimize=True)
            options.append({"product": prod["id"], "patch": rel, "model": "Placeholder recolour", "costUsd": 0, "status": "ready", "approved": True})
        objects.append({"id": o["id"], "type": o["type"], "label": o["label"], "mask": f"masks/{o['id']}.png",
                        "bbox": [x0, y0, x1 - x0, y1 - y0], "hotspot": hotspot(mask), "layer": o["layer"],
                        "options": options, "allowFinishes": True, "allowCustom": True})
        print(f"  {o['id']:10s} {int(mask.sum()):7d} px  bbox {objects[-1]['bbox']}  options {len(options)}")
    room = {"id": ROOM["id"], "name": ROOM["name"], "photo": "photo.jpg", "size": [W, H], "objects": objects}
    (out / "room.json").write_text(json.dumps(room, indent=2) + "\n")
    # web copy (as export_web.py does)
    Image.open(out / "photo.jpg").save(web / "photo.webp", "WEBP", quality=82, method=6)
    t = Image.open(out / "photo.jpg").convert("RGB"); t.thumbnail((800, 800), Image.LANCZOS); t.save(web / "thumb.webp", "WEBP", quality=74, method=6)
    wroom = json.loads(json.dumps(room)); wroom["photo"] = "photo.webp"
    for ob in wroom["objects"]:
        Image.open(out / ob["mask"]).save(web / ob["mask"])
        for opt in ob["options"]:
            rel = str(Path(opt["patch"]).with_suffix(".webp"))
            (web / rel).parent.mkdir(parents=True, exist_ok=True)
            Image.open(out / opt["patch"]).save(web / rel, "WEBP", quality=80, method=6, alpha_quality=100, exact=True)
            opt["patch"] = rel
    (web / "room.json").write_text(json.dumps(wroom, separators=(",", ":")))
    # both index.json files and both dataset.json copies (objectMap + roomKinds)
    for idx in (ROOT / "studio" / "rooms" / "index.json", ROOT / "web" / "public" / "studio" / "rooms" / "index.json"):
        lst = json.loads(idx.read_text())
        if not any(r["id"] == ROOM["id"] for r in lst):
            lst.append({"id": ROOM["id"], "name": ROOM["name"]})
        idx.write_text(json.dumps(lst, separators=(",", ":")))
    for ds in (ROOT / "studio" / "catalogue" / "dataset.json", ROOT / "web" / "public" / "studio" / "catalogue" / "dataset.json"):
        d = json.loads(ds.read_text())
        d["objectMap"][ROOM["id"]] = {k: v for k, v in TYPES.items() if any(o["id"] == k for o in objects)}
        for k in d["roomKinds"]:
            if k["id"] == "bathroom":
                k["room"] = ROOM["id"]
        ds.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n")
    # QA picture: each object tinted
    prev = photo.astype(np.float32) * .5
    rng = np.random.default_rng(7)
    for ob in objects:
        m = np.asarray(Image.open(out / ob["mask"])) > 127
        prev[m] += rng.integers(60, 255, 3) * .5
    Image.fromarray(np.clip(prev, 0, 255).astype(np.uint8)).save(ROOT / "test-output" / "bathroom-01-masks.png")
    print("done:", len(objects), "objects")


if __name__ == "__main__":
    main(sys.argv[1])
