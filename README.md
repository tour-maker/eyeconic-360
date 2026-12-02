# Agneya Interior Studio (tap-and-change)

Start: `./start.sh` and open http://127.0.0.1:7860 (builds the app the first time; works offline after that).

- Two demo rooms: living (8 objects) and master bedroom (8 objects). A kitchen pack is also built (`studio/rooms/kitchen-01`) but hidden; add it to `studio/rooms/index.json` to show it.
- Tap a gold dot → panel with 3 options (placeholders: the original object recoloured to each product's finish), Finish (Quick change colours), Custom (shows "needs internet" until the AI key is added).
- Compare = before/after slider. Undo, Save image, New visitor. Draw = polygon around anything, then Finish.
- Data layout follows the plan: `studio/catalogue/catalogue.json`, `studio/rooms/<id>/room.json`, `photo.jpg`, `masks/`, `patches/<object>/<product>.png`.

## Rebuild room packs
`~/.cache/agneya/sam2-venv/bin/python tools/build_rooms.py` (SAM 2.1 masks from boxes in `tools/rooms_config.py`; writes masks, placeholder patches, room.json, and `qa/<room>-masks.jpg`).

## Test
With the app running: `node tests/demo.mjs` — taps hotspots, options and finishes in both rooms, saves screenshots to `screenshots/`, and prints a pixel compare (pixels changed outside the chosen objects must be 0) and render time per tap.
