# 360Eye Interior Studio (tap-and-change)

A fast static website with a calm, editorial look: a welcome screen with the rooms, then tap a pin on a real room photo, pick one of 3 ready options, then a type, a finish and a colour, compare before/after, and share the design on WhatsApp. Plus an admin panel at `/admin` for the dataset and option approvals.

## Run locally
```sh
cd web && npm install && npm run dev          # http://localhost:5173 (studio) and /admin
cd web && npm run build && npx vite preview   # production build, studio only
```
`web/.env` holds `ADMIN_PASSWORD` for the admin panel (git ignores this file).

## Deploy (Vercel)
The Vercel project's root directory is `web/`. Live at https://eyeconic360.vercel.app (the old https://agneya-interior-studio.vercel.app redirects there). Deploy with `npx vercel --prod` from a clean export of the repo (see the commit-author note in the team's deploy notes); git auto-deploy needs the Vercel GitHub app to have access to the repo.
Vercel environment variables:
- `ADMIN_PASSWORD`: admin panel password.
- `GITHUB_TOKEN` (optional): a GitHub fine-grained token with Contents read/write on this repo only. With it, admin saves become commits to `main` and the site redeploys in about a minute. Without it the live admin is read only (it can still download `dataset.json`).
- `AI_IMAGE_KEY` (later): turns on Redo / AI generation.

## Visitor UI
- Welcome screen at `/`; a design link opens straight into its room.
- Pins (style C): 12 px red pin; on hover (desktop) or tap, a 1 px red line rises 44 px and a label card shows the object and its current choice. One label at a time on touch screens; labels flip at photo edges and never overlap. Changed objects get a green tick; the category filter fades other pins to 20%. Tab/Enter work on pins.
- Fonts are bundled (no font service): Gambetta for headlines, Switzer for UI and body (Fontshare, ITF Free Font License; keep the repo private, see CREDITS.md).
- "Use your own" on the welcome screen: a photo (JPG/PNG/HEIC, up to 20 MB) or a PDF brochure (pick a page, crop the room). It opens as a room with no pins; draw with Outline or Brush, then Finish and Colour. Nothing is uploaded: the file stays in the visitor's browser and is not part of design links (the saved and shared image carries it). Test: `../.venv-ai/bin/python tests/make_fixtures.py && node tests/custom.mjs [url]`.
- Desktop: rail + photo + 400 px panel. Tablet landscape: right drawer. Tablet portrait and phone: bottom sheet (peek / half / full).

## Brand
`brand/360eye-logo.png` (source), traced with potrace by `python tools/trace_logo.py` into `brand/360eye-logo.svg` (red #E84933, green #86BA3A) and `brand/360eye-logo-mono.svg` (currentColor). The script also copies them to `web/public/brand/` and the favicon.

## Dataset
`studio/catalogue/dataset.json`: category > type (> group for Electric) > variants, finishes, palette, AI prompt, thumbnail; global finishes (gloss, matt ...) and named-colour palettes (paint, wood, stone, fabric, metal, appliance); `objectMap` maps every room object to a type. Defaults come from `python3 tools/make_dataset.py` (which resets it); after that, edit it in `/admin`.

## Admin panel (/admin)
Password login (signed HttpOnly cookie; the password never reaches the browser and no admin code ships to visitors).
- Dataset view: Category -> Type -> Finish/Palette nodes. Click a node to edit; add or delete; Save writes `dataset.json` (both `studio/` and the website copy).
- Room pipeline view: one row per object: Photo + mask -> Product -> Generated option (model, cost, status) -> Approved. The star approves an option for visitors (`approved` in room.json); Redo asks for a new image (needs `AI_IMAGE_KEY`).
API: `web/api/admin/[action].ts` (a Vercel function; `npm run dev` runs the same code).

## Design links
Every choice lives in the URL, e.g. `/living?sofa=emerald-velvet~matt~l-shape&wall=sage~satin&bedroom.ac=matte-black`.
Path = room on screen; keys = objects (other rooms prefixed `bedroom.`); value = `option[.colour]` or `colour`, then `~finish`, then `~type`. Older links keep working. Drawn shapes are not included in links.

## Room data
- Source data: `studio/` (catalogue, dataset, room.json, photo.jpg, 8-bit PNG masks, PNG patches).
- Rebuild masks and placeholder patches: `~/.cache/agneya/sam2-venv/bin/python tools/build_rooms.py` (boxes in `tools/rooms_config.py`).
- Copy to the website, compressed (WebP photos and patches, PNG masks): `../.venv-ai/bin/python tools/export_web.py`.
- Link-preview image: `../.venv-ai/bin/python tools/make_og.py`.
- Rooms shown are listed in `studio/rooms/index.json` (a kitchen pack exists but is hidden).

## Tests
With the site running: `node tests/site.mjs [url]` (desktop 1440, tablet 1024 and 768, phone 390: category filter, options/type/finish/colour, pixel compare outside objects = 0, design link restore in a fresh browser, WhatsApp/Web Share, QR, 44 px targets; screenshots in `screenshots/`) and `node tests/speed4g.mjs [url]`.
