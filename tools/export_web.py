"""Copy studio/ into web/public/studio for the static website, compressed.

Photos -> WebP (max 2400 px wide), option patches -> WebP with lossless alpha, masks stay 8-bit PNG.
room.json paths are rewritten to the new file names. Run after build_rooms.py:
    ../.venv-ai/bin/python tools/export_web.py
"""
import json
import shutil
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "studio"
DST = ROOT / "web" / "public" / "studio"
MAX_W = 2400


def webp(src: Path, dst: Path, quality: int):
    im = Image.open(src)
    if im.width > MAX_W:
        raise SystemExit(f"{src} is wider than {MAX_W}px; masks and bboxes would no longer match. Resize at build_rooms time.")
    im.save(dst, "WEBP", quality=quality, method=6, alpha_quality=100, exact=True)


def main():
    if (DST / "rooms").exists():
        shutil.rmtree(DST / "rooms")  # only the rooms: catalogue/previews are written by the admin and must stay
    (DST / "catalogue").mkdir(parents=True, exist_ok=True)
    for name in ("catalogue.json", "dataset.json"):
        shutil.copy2(SRC / "catalogue" / name, DST / "catalogue" / name)
    (DST / "rooms").mkdir()
    shutil.copy2(SRC / "rooms" / "index.json", DST / "rooms" / "index.json")
    listed = {r["id"] for r in json.loads((SRC / "rooms" / "index.json").read_text())}
    before = after = 0
    for room_dir in sorted((SRC / "rooms").iterdir()):
        if not room_dir.is_dir() or room_dir.name not in listed:
            continue
        out = DST / "rooms" / room_dir.name
        (out / "masks").mkdir(parents=True)
        room = json.loads((room_dir / "room.json").read_text())
        webp(room_dir / room["photo"], out / "photo.webp", 82)
        before += (room_dir / room["photo"]).stat().st_size
        after += (out / "photo.webp").stat().st_size
        room["photo"] = "photo.webp"
        thumb = Image.open(room_dir / "photo.jpg").convert("RGB")
        thumb.thumbnail((800, 800), Image.LANCZOS)
        thumb.save(out / "thumb.webp", "WEBP", quality=74, method=6)  # welcome-screen card
        for obj in room["objects"]:
            shutil.copy2(room_dir / obj["mask"], out / obj["mask"])
            for opt in obj["options"]:
                src = room_dir / opt["patch"]
                rel = str(Path(opt["patch"]).with_suffix(".webp"))
                (out / rel).parent.mkdir(parents=True, exist_ok=True)
                webp(src, out / rel, 80)
                before += src.stat().st_size
                after += (out / rel).stat().st_size
                opt["patch"] = rel
        (out / "room.json").write_text(json.dumps(room, separators=(",", ":")))
    print(f"photos + patches: {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
