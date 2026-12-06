# Morning report: 2026-12-07 (overnight run)

Live now: **96ab2e9** on studio.360eye.tech and eyeconic360.vercel.app. Both remotes are on the same commit. The previous report was added to the end of `MORNING-REPORT-earlier.md`.

## Done
1. **Room list: no blank cards.**
   - The 2 blank cards were **Office** and **Hall**. Both were room kinds in the catalogue with no room photo.
   - **Office** is now a real demo room (`office-01`) from `office.jpg`. Marked areas: wall, floor, ceiling, blinds and ceiling light.
   - Office has 4 ready looks with office-safe materials (no sofa, curtains or limewash). They cost $0.04 of the $0.10 budget and are included in "Prepare for offline".
   - The desk, chair and shelves are not marked, because the catalogue has no types for them.
   - **Hall**, and any room kind without a photo, is now hidden.
   - Test: `tests/room-list.mjs`. It passes locally and on both live sites.
2. **Editor bugs (demo rooms and own photos).**
   - Cause: the editor's close went "back to the picker". It cleared the chosen object but left the category picker set, so "Choose what to change" opened again after every save, and the Undo toast stayed hidden.
   - Now the last step of any object saves, shows Undo and closes to the room. The picker opens only from the category bar. X in an object's editor also goes to the room. If you'd rather X goes back to the picker, it's a one-line change in `Editor.close` in `Panel.tsx`.
   - The editor and picker are **full screen** on phones and upright tablets, and fill the full right column on desktop.
   - The picker shows a **changed object's chosen swatch** instead of the photo crop.
   - Test: `tests/editor-close.mjs` (390x844, 768x1024, 1440x900; Furniture, Bedroom and Decor, plus an own photo). It failed before the fix and passes now, locally and on both live sites.
   - Several old tests expected the old behaviour, so their expectations were updated: categories-independent, category-sweep, smoke-ui, layout-rules, layouts and room-mobile.
3. **Earlier today**
   - The bathroom ready looks were remade with bathroom-safe materials, and their choice lists are now bathroom-specific (via `lookItems` in the room's room.json).
   - The start-screen cards no longer cut off their text.
4. **Tests on the merged build:** all passed. They were room-list, editor-close, categories-independent, category-sweep, demo-real, start-cards, bath-look-items, layout-rules, layouts and flow.
5. **Server data.** The deploy copied the Office room files to the server. The server keeps its own catalogue file, so I added only the 2 Office entries to it (objectMap and the Office room link). Its own `ai` setting was kept.
   - Backup made before the change: `/root/backups/20261207-023459/` on the server (dataset.json, rooms index.json and all room files).
6. **Cleanup.** No test leads were created (0 in the database). Local servers are stopped.

## Not done / known
- `tests/smoke-ui.mjs` (it waits for a details form) and `tests/room-mobile.mjs` (V1/V2 marks) fail the same way on the commit **before** these changes. They are older test problems, not caused by tonight's work, and were not fixed.
- Office walls use the paint/panelling types (an office isn't a wet room). The Royal office look has walnut fluted panelling.
- Tablets that ran "Prepare for offline" before tonight need to run it again to get Office and the new bathroom pictures.

## How to roll back
- **Code, to before tonight's merge:** `git revert -m 1 96ab2e9` (editor) and `git revert 7556c0a` (Office + room list). Then push both remotes and deploy as usual.
- **Safe tags:** `expo-safe-2` (bc71751) and `expo-safe-1` (6364a9c).
- **Server data:** restore `dataset.json` from `/root/backups/20261207-023459/` to `/opt/eyeconic/web/public/studio/catalogue/`. Rooms: `tar -C /opt/eyeconic/web/public -xzf /root/backups/20261207-023459/studio-rooms.tgz`.
- **Earlier bathroom images:** `/root/backups/20261206-234508/`, and `studio/rooms/bathroom-01/looks-archive-20261206/` in the repo.
