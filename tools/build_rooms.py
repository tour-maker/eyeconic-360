"""Build the expo room packs: photo, 8-bit masks, placeholder option patches and room.json.

Run with the SAM 2 environment:
    ~/.cache/agneya/sam2-venv/bin/python tools/build_rooms.py [room-id ...]

Placeholder patches are the original object recoloured to the product's finish. They are
replaced by AI-generated, team-approved patches later (same file names, same room.json).
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
REPO = ROOT.parent
STUDIO = ROOT / "studio"
sys.path.insert(0, str(HERE))
from flatview import H, W, flat_coords, sample_photo  # noqa: E402
from recolour import recolour, soft_alpha  # noqa: E402
from rooms_config import ROOMS  # noqa: E402

CHECKPOINT = Path.home() / ".cache" / "agneya" / "sam2.1_hiera_tiny.pt"
MIN_SPECK = 200


def load_predictor():
    import torch
    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model = build_sam2("configs/sam2.1/sam2.1_hiera_t.yaml", str(CHECKPOINT), device=device)
    return SAM2ImagePredictor(model)


def clean(mask):
    """Fill holes and drop specks smaller than MIN_SPECK pixels."""
    mask = ndimage.binary_fill_holes(mask)
    lab, n = ndimage.label(mask)
    if n:
        sizes = ndimage.sum(mask, lab, range(1, n + 1))
        keep = np.zeros(n + 1, bool)
        keep[1:] = sizes >= MIN_SPECK
        mask = keep[lab]
    # remove small holes left by thin gaps, without growing outside
    holes = ndimage.label(~mask)
    if holes[1]:
        sizes = ndimage.sum(~mask, holes[0], range(1, holes[1] + 1))
        small = np.zeros(holes[1] + 1, bool)
        small[1:] = sizes < MIN_SPECK
        mask = mask | small[holes[0]]
    return mask


def segment(predictor, obj):
    total = np.zeros((H, W), bool)
    for box in obj["boxes"]:
        x0, y0, x1, y1 = box
        inside = lambda p: x0 <= p[0] <= x1 and y0 <= p[1] <= y1
        pts = [(p, 1) for p in obj.get("pos", []) if inside(p)] + [(p, 0) for p in obj.get("neg", []) if inside(p)]
        kw = {"box": np.array(box, np.float32), "multimask_output": True}
        if pts:
            kw["point_coords"] = np.array([p for p, _ in pts], np.float32)
            kw["point_labels"] = np.array([l for _, l in pts], np.int32)
        masks, scores, _ = predictor.predict(**kw)
        best = masks[int(np.argmax(scores))] > 0
        limit = np.zeros((H, W), bool)
        limit[max(0, y0 - 4):y1 + 4, max(0, x0 - 4):x1 + 4] = True
        total |= best & limit
    return clean(total)


def hotspot(mask):
    dist = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 5)
    y, x = np.unravel_index(int(np.argmax(dist)), dist.shape)
    return [int(x), int(y)]


def build_room(room, predictor, catalogue):
    out = STUDIO / "rooms" / room["id"]
    (out / "masks").mkdir(parents=True, exist_ok=True)
    pano = np.asarray(Image.open(REPO / "source" / "dist" / "photos" / f"{room['source']}.jpg").convert("RGB"))
    sx, sy = flat_coords(pano.shape[1], pano.shape[0], room["yaw"], room["pitch"])
    photo = sample_photo(pano, sx, sy)
    Image.fromarray(photo).save(out / "photo.jpg", quality=93)
    photo = np.asarray(Image.open(out / "photo.jpg").convert("RGB"))  # use decoded JPEG for everything
    predictor.set_image(photo)

    objs = room["objects"]
    raw = [segment(predictor, o) for o in objs]
    owner = np.zeros((H, W), np.int16)
    for i in sorted(range(len(objs)), key=lambda k: (objs[k]["layer"], k)):
        owner[raw[i]] = i + 1
    products_by_type = {}
    for p in catalogue["products"]:
        products_by_type.setdefault(p["type"], []).append(p)
    finishes = {f["id"]: f for f in catalogue["finishes"]}

    room_objects = []
    preview = photo.astype(np.float32) * .45
    rng = np.random.default_rng(3)
    for i, o in enumerate(objs):
        mask = clean(owner == i + 1)
        owner[(owner == i + 1) & ~mask] = 0
        if mask.sum() < MIN_SPECK:
            print(f"  ! {o['id']} is empty, skipped")
            continue
        Image.fromarray(mask.astype(np.uint8) * 255, "L").save(out / "masks" / f"{o['id']}.png")
        ys, xs = np.where(mask)
        x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
        options = []
        (out / "patches" / o["id"]).mkdir(parents=True, exist_ok=True)
        crop_photo = photo[y0:y1, x0:x1]
        crop_mask = mask[y0:y1, x0:x1]
        alpha = soft_alpha(crop_mask)
        for prod in products_by_type.get(o["type"], [])[:3]:
            rgb = recolour(crop_photo, crop_mask, finishes[prod["finish"]]["hex"])
            patch = np.dstack([rgb, alpha])
            rel = f"patches/{o['id']}/{prod['id']}.png"
            Image.fromarray(patch, "RGBA").save(out / rel, optimize=True)
            options.append({"product": prod["id"], "patch": rel, "model": "Placeholder recolour", "costUsd": 0,
                            "status": "ready", "approved": True})
        room_objects.append({
            "id": o["id"], "type": o["type"], "label": o["label"], "mask": f"masks/{o['id']}.png",
            "bbox": [x0, y0, x1 - x0, y1 - y0], "hotspot": o.get("hotspot") or hotspot(mask), "layer": o["layer"],
            "options": options, "allowFinishes": True, "allowCustom": True,
        })
        colour = rng.integers(60, 255, 3)
        preview[mask] += colour * .55
        print(f"  {o['id']:12s} {int(mask.sum()):7d} px  bbox {room_objects[-1]['bbox']}")
    # overlap check: every pixel has at most one owner by construction (owner map)
    room_json = {"id": room["id"], "name": room["name"], "photo": "photo.jpg", "size": [W, H], "objects": room_objects}
    (out / "room.json").write_text(json.dumps(room_json, indent=2) + "\n")
    prev = Image.fromarray(np.clip(preview, 0, 255).astype(np.uint8))
    qa = ROOT / "qa"
    qa.mkdir(exist_ok=True)
    prev.save(qa / f"{room['id']}-masks.jpg", quality=80)


def main():
    wanted = set(sys.argv[1:])
    catalogue = json.loads((STUDIO / "catalogue" / "catalogue.json").read_text())
    predictor = load_predictor()
    for room in ROOMS:
        if wanted and room["id"] not in wanted:
            continue
        print(room["id"])
        build_room(room, predictor, catalogue)


if __name__ == "__main__":
    main()
