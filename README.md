# 360Eye Interior Studio (tap-and-change)

A fast static website with a calm, editorial look: a welcome screen with the rooms, then tap a pin on a real room photo, pick one of 3 ready options, then a type, a finish and a colour, compare before/after, and share the design on WhatsApp. Plus an admin panel at `/admin` for the dataset and option approvals.

## Run locally
```sh
cd web && npm install && npm run dev          # http://localhost:5173 (studio) and /admin
cd web && npm run build && npx vite preview   # production build, studio only
```
`web/.env` holds `ADMIN_PASSWORD` for the admin panel (git ignores this file).

## Database (Supabase Postgres, in progress)
The catalogue moves from `dataset.json` into Supabase tables; images move to an S3-compatible image server (Garage) on the VPS at img.360eye.tech (the database keeps one row per image with its storage key). The admin's tree is only a view of the tables. Visitors keep reading a published `dataset.json`.
- `web/db/schema.sql`: tables `categories > types > variants > colours` (+ `variant_options`, `images`, `brands`, `settings`, `leads`). Each row has a UUID `id` (system id) and a `slug` (the id used in design links). Variants: `size_l/size_b/size_h` in mm, `sub_name` built from them (`120 mm`, `600 x 600`, `2100 x 900 x 850`), `thickness_mm`, `price`, `brand_id`, `product_id`; anything else goes in `additional_info`. Row level security is on with no policies: only the server can reach the tables. Safe to run again.
- `DATABASE_URL` in `web/.env` (Supabase > Project settings > Database > Connection string, the pooler URI).
- `cd web && node db/import.mjs` dry run; `--apply` saves (refuses if tables hold data); `--apply --replace` empties them first. It refuses any conversion that would lose data.
- `node db/export.mjs [out.json]` builds `dataset.json` from the database and compares it with the file.
- Test without a database: `node tests/db-roundtrip.mjs`.
- Schema changes after the first setup: `node db/migrate.mjs <file>` runs a file from `web/db/migrations/` (001: `r2_key` -> `storage_key`).

## Image server (Hostinger VPS 200.234.45.140, KVM 1, Ubuntu; live since 2026-12-05)
Garage v2.6.0 (S3-compatible, one node, service `garage`, user `garage`, data in `/var/lib/garage`, config `/etc/garage.toml`) on 127.0.0.1:3900-3903, behind the VPS's existing nginx (it hosts other 360eye.tech sites: do not take over ports 80/443). `https://img.360eye.tech` serves images read only (CORS open, cached a year; URLs carry `?v=`); `https://s3.360eye.tech` is the S3 API for uploads. Certificate `img.360eye.tech` (both domains) from certbot, renews automatically.
How it was set up (to repeat on another VPS):
1. DNS (Hostinger): A records `img` and `s3` -> the VPS IP.
2. On the VPS as root: `bash setup-image-server.sh --garage-only` (from `tools/vps/`; safe to run again; the upload key is in `/root/garage-upload-key.txt`). Without `--garage-only` it also installs Caddy and ufw, for a VPS with nothing on ports 80/443.
3. nginx: `tools/vps/nginx-images.conf` -> `/etc/nginx/sites-available/img.360eye.tech` (+ link in sites-enabled), `nginx -t`, reload; then `certbot --nginx --redirect --cert-name img.360eye.tech -d img.360eye.tech -d s3.360eye.tech`.
4. `web/.env` (and Vercel later): `S3_ENDPOINT=https://s3.360eye.tech`, `S3_REGION=garage`, `S3_BUCKET=img.360eye.tech`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `IMAGES_PUBLIC_URL=https://img.360eye.tech`.
5. `cd web && node db/upload-images.mjs` (dry run), then `--apply`: uploads every file in the `images` table from `studio/catalogue/`, checks sizes, skips files already there, fills `images.bytes`.
Optional later: move the domain's DNS to Cloudflare and proxy `img` (orange cloud, SSL "Full (strict)") as a free CDN; keep `s3` DNS only.
Backups: none on the VPS (decided 2026-12-05, limited storage). Catalogue images can be re-uploaded from `studio/catalogue/` with `node db/upload-images.mjs --apply`; AI-generated images stored only on the VPS would be lost with it.
Undo: `rm /etc/nginx/sites-enabled/img.360eye.tech && systemctl reload nginx; systemctl disable --now garage`.

## Deploy (Vercel)
The Vercel project's root directory is `web/`. Live at https://eyeconic360.vercel.app (the old https://agneya-interior-studio.vercel.app redirects there). Deploy with `npx vercel --prod` from a clean export of the repo (see the commit-author note in the team's deploy notes); git auto-deploy needs the Vercel GitHub app to have access to the repo.
Vercel environment variables:
- `ADMIN_PASSWORD`: admin panel password.
- `GITHUB_TOKEN` (optional): a GitHub fine-grained token with Contents read/write on this repo only. With it, admin saves become commits to `main` and the site redeploys in about a minute. Without it the live admin is read only (it can still download `dataset.json`).
- `AI_IMAGE_KEY` (later): an OpenAI API key. Turns on AI preview images in the admin (model `gpt-image-1`, change with `AI_IMAGE_MODEL`) and, later, Redo for room options. The key stays on the server.

## Visitor UI
- Welcome screen at `/`; a design link opens straight into its room.
- Pins (style C): 12 px red pin; on hover (desktop) or tap, a 1 px red line rises 44 px and a label card shows the object and its current choice. One label at a time on touch screens; labels flip at photo edges and never overlap. Changed objects get a green tick; the category filter fades other pins to 20%. Tab/Enter work on pins.
- Fonts are bundled (no font service): Gambetta for headlines, Switzer for UI and body (Fontshare, ITF Free Font License; keep the repo private, see CREDITS.md).
- "Use your own" on the welcome screen: a photo (JPG/PNG/HEIC, up to 20 MB) or a PDF brochure (pick a page, crop the room). It opens as a room with no pins; draw with Outline or Brush, then Finish and Colour. Nothing is uploaded: the file stays in the visitor's browser and is not part of design links (the saved and shared image carries it). Test: `../.venv-ai/bin/python tests/make_fixtures.py && node tests/custom.mjs [url]`.
- Desktop: rail + photo + 400 px panel. Tablet landscape: right drawer. Tablet portrait and phone: bottom sheet (peek / half / full).

## Brand
`brand/360eye-logo.png` (source), traced with potrace by `python tools/trace_logo.py` into `brand/360eye-logo.svg` (red #E84933, green #86BA3A) and `brand/360eye-logo-mono.svg` (currentColor). The script also copies them to `web/public/brand/` and the favicon.

## Visitor flow
1 Your details (name, Indian mobile, email, consent) -> 2 How to start (demo room, or own photo / brochure) -> 3 Choose a room -> 4 Design -> 5 Take home. A shared design link opens its room directly. Rooms, the categories that fit each, and "Coming soon" rooms are `roomKinds` in dataset.json. In the room: Type -> Variant -> Finish / Fabric / Material -> Colour, plus a Custom tab (saved as a request; a reference photo stays on the device).

## Client rooms (AI design, step 1)
A visitor either copies a demo room or uploads a photo; the original is saved untouched and tagged with the lead id. Tables `client_rooms`, `room_zones`, `generations` (`web/db/migrations/003_client_rooms.sql`, also in `schema.sql`; apply with `cd web && node db/migrate.mjs 003_client_rooms.sql`).
- `POST /api/rooms` (multipart `leadId`, `file`, optional `roomType`; JPG/PNG/WebP up to 20 MB), `POST /api/rooms/demo` (`{leadId, demoRoom}`), `GET` / `PATCH /api/rooms/<id>` (header `x-room-token`; PATCH `{roomType}` corrects the tag). The token is returned once at creation and only its hash is stored.
- Files: `clients/<leadId>/rooms/<roomId>/original.<ext>` (as uploaded), `work.jpg` (upright, max 2048 px, no EXIF: what the AI receives), `masks/*.png`. Note the image bucket is public read, so these URLs work for anyone who has them; the room id in the path is random.
- Auto room tag: Gemini vision call when `GEMINI_KEY` is set (`TAG_MODEL`, default `gemini-3.5-flash-lite`); otherwise the visitor picks the type.
- Needs the `sharp` package (native; the server bundle keeps it external, so run `npm install` on the VPS). HEIC is converted in the browser before upload.
- Test without a database: `node tests/rooms.mjs`.
- Prompt (step 2): `web/db/prompt.mjs` builds it from the visitor's picks (ported from the test environment's `build_prompt`); `web/db/selections.mjs` checks every id against the room and the catalogue. Surfaces (floor, wall, ceiling) are re-covered in place; other items replace an object using the catalogue picture as the reference; an item with no picture needs a colour. A catalogue size (mm) is used when set, else a typical-size hint. A type's own wording can be set in `types.additional_info.prompt` (placeholders `{label} {type} {variant} {colour} {hex} {size} {ref}`). Custom text is single-line, 300 characters, and always last. Dry run: `POST /api/rooms/<id>/prompt` (`x-room-token`, `{selections:[{zoneId, variantId, colourId?}], customText?}`) returns the prompt and reference URLs without calling any model; it works only with `PROMPT_DRY_RUN=1`. Test: `node tests/prompt.mjs`.
- Generate (step 3): `POST /api/generate` `{roomId, selections, customText?, provider?}` (header `x-room-token`) answers at once with a queued job; poll `GET /api/generate/<id>` until `done` (then `resultUrl`), `GET /api/generate?roomId=` lists the versions, `GET /api/generate/providers` fills the model dropdown (default first). The job runs inside the server process (`web/db/generate.mjs`): it calls the chosen model, on failure the next enabled one (`fellBack` tells the visitor), pastes the result back onto the original only inside the chosen zones (`web/db/composite.mjs`) and saves `gen/v<N>.jpg` plus the raw output `gen/v<N>-raw.png`. A room with no zone masks (uploads, until auto-zones exist) keeps the raw result and `pastedBack` is false. A restart marks running jobs failed (`recoverStuck`).
  - Models (`web/db/providers/`): Meta Muse (`META_MUSE`, default), Nano Banana 2 (`GEMINI_KEY`, `NANO_MODEL`), Grok via Higgsfield (not connected yet, hidden). Admin choice: `settings` row `ai` = `{"default":"muse","enabled":["muse","nano-banana-2"]}`. A model shows only if its adapter is ready, its key is set and it is enabled.
  - Limits: `GEN_PER_DAY` (default 20 per visitor per 24 h), `GEN_PARALLEL` (default 3 model calls at once), one running job per room.
  - Muse portrait/square sizes are untested guesses (only 1024x768 is proven): `MUSE_SIZE_PORTRAIT`, `MUSE_SIZE_SQUARE`, `MUSE_SIZE_LANDSCAPE` override them. Migration 004 adds `pasted_back` and `raw_image_id`. Test: `node tests/generate.mjs`.
- Returning visitors (history): `POST /api/history` `{phone, email}` (`web/db/history.mjs`) returns every earlier room of leads with this phone AND email (both must match, case-insensitive email; newest first, max 50), each with its `token` and all its generations, so a visitor can reopen a room and its pictures after logging out or on another device. Room tokens are now derived on the server (`roomToken`, HMAC of the room id with `ROOM_TOKEN_SECRET`, or a key derived from `DATABASE_URL` when that is not set), so they can be handed out again; only their hash is stored. Wrong email and unknown phone give the same answer; tries are limited (30 per 10 min per address, 8 per hour per phone). **Phone + email is not a password**: anyone who knows both can see those photos; add an SMS/email one-time code before public launch. Each visit still creates a new lead row (same person, new id); history joins them by phone + email. Test: `node tests/history.mjs`.
- AI Studio page (`/ai`, `web/ai.html`, `web/src/ai/`): the visitor screen for all of the above, separate from the studio so nothing there can break. Details (or the visitor already entered in the studio) -> "Welcome back" list when the same phone + email has earlier work -> pick a sample room or upload a photo -> tap a part (pin or list) -> pick type, variant and colour -> optional note -> **Model dropdown** (`GET /api/generate/providers`, Muse first) -> Generate (polls every 3 s) -> before/after slider with version tabs (Original, v1, v2 ...). A refresh reopens the room. Choices per part come from `GET /api/catalogue/options?zone=<zone>` (`web/db/options.mjs`; surfaces -> every type of that category, other zones -> the type with that slug, curtains also blinds, chandelier also pendant). Uploaded photos can be saved, tagged and reopened, but picking parts on them waits for zone detection. `/ai` is excluded from the offline worker (`sw.template.js`). Dev: `npm run dev` proxies the AI endpoints to the production server on port 4010 (`node dist-server/server.mjs`). Tested end to end in Edge with a real Muse call; test: `node tests/options.mjs`.
- Zones for uploaded photos (step 4): `POST /api/rooms/<id>/zones` (`x-room-token`, `{redo?}`) finds walls, floor, ceiling and furniture with Gemini segmentation (`web/db/zones.mjs`, key `GEMINI_KEY`, model `ZONE_MODEL`, default `gemini-3.5-flash-lite`) and saves each as a zone with a mask (source `auto`), so uploads get the same tap-to-change parts and paste-back as demo rooms. Takes 10-40 s; existing zones are returned unless `redo`. Pieces of a surface are merged into one zone; furniture stays separate ("Sofa", "Sofa 2"); only labels the catalogue knows are kept. **Status (2026-12-05, real test): does not work yet.** `gemini-3.5-flash-lite` (3 s) returns sensible boxes and labels, but its `mask` field is not a base64 PNG (a compact custom encoding that `parseDetections` cannot decode), so `/zones` answers "could not find any parts". `gemini-2.5-flash` is closed to new accounts (404) and `gemini-flash-latest` was slow (256 s) and blocked by the safety filter. Next: boxes + labels from Gemini, pixel masks from a segmentation model (e.g. SAM 2). Parsing is unit tested (`node tests/zones.mjs`); room tagging works (`TAG_MODEL`, default `gemini-3.5-flash-lite`: 3 of 3 correct).

## Leads
Kept on the visitor's device and sent to `/api/lead` (`web/api/lead.ts`), again later if offline. Store, first that is set: the Supabase `leads` table (`DATABASE_URL`; `web/db/leads.mjs`: a lead is saved again when the visitor changes the design and the newest `updatedAt` wins, so a late retry never overwrites a newer version); else a Google Sheet (`tools/leads_google_sheet.gs`, `LEADS_WEBHOOK_URL` + `LEADS_SECRET`); else `leads/leads.json` on a computer. Read them in /admin > Leads (login needed, CSV export). No visitor page or public API returns leads. Move old leads into the database: `cd web && node db/import-leads.mjs leads.json` or, with the sheet's two settings in `web/.env`, `node db/import-leads.mjs` (add `--dry` to only count; safe to repeat). Test: `DATABASE_URL=<empty test database> node tests/db-leads.mjs`.
## Offline (expo stand)
`web/sw.template.js` becomes `dist/sw.js` at build (`offlineWorker` in vite.config.ts lists the visitor app's files). `web/src/offline.ts` stores dataset, rooms and approved previews after the first load, or at once with /admin > Prepare for offline (per browser and device). Pages open from the store; a new version downloads in the background and starts with the next visitor. /admin and /api are never cached. Leads wait on the device and retry every minute. Test: `node tests/offline.mjs` (switches its server off) or with the live URL (through a proxy it switches off).

Slow or stuck downloads (`web/src/net.ts`): dropped after 10 s without data and retried up to 3 times; test `node tests/retry.mjs`.

## Dataset version 3
`tools/migrate_dataset_v3.py` upgraded v2 (every value checked). Where this differs from the v2 notes below: `type.optionGroup` (finish / fabric / material / none) and `variant.options.{finish,fabric,material}` = [{id, name, hex, preview}] replace `variant.finishes`; `type.fields[]` are templates, `variant.fields{}` values, `variant.extraFields[]` belong to one variant; `dataset.prompt` -> `type.prompt` -> `variant.prompt` -> `colour.prompt` inherit; the old room-image prompt is `type.roomPrompt`.
Hidden colours: `variant.archivedColours` (restore in the Material & colour panel; `tools/hide_colours.py` made them; importing an image for one shows it again). A variant without colours of its own offers the type's other colours.
Tests that write data run in a throwaway copy: `tests/in-copy.sh admin-v3 admin` (`MOCK=1 tests/in-copy.sh admin-bulk`). Visitor flow: `node tests/flow.mjs`.

## Dataset
`studio/catalogue/dataset.json` (version 2): category > type > variant. At most 4 types per category; extra types sit in `category.archived` (hidden from visitors, kept, restorable in the admin).
- Type: `{id, name, preview, prompt, variants}`.
- Variant: `{id, name, spec, preview, finishes: [...], palette: [{id, name, hex, preview}], libraries}`. `spec` is the short line under the name ("Italian · Statuario look"); `finishes` are ids from the global finish list; `palette` is this variant's own colour list, in visitor order.
- `preview`: a square 512 px WebP in `studio/catalogue/previews/<type>.webp`, `<type>/<variant>.webp` or `<type>/<variant>/<colour>.webp` (path relative to `studio/catalogue/`). Empty means the browser draws a material swatch (marble, wood, fabric, paint ...) marked "placeholder"; `previewPlaceholder: true` marks a saved drawn swatch.
- Global: `finishes` (gloss, matt ...), the colour library `palettes` (paint, wood, stone, fabric, metal, appliance), and `objectMap` (room object -> type).
Images still missing: `python3 tools/missing_images.py` writes `missing/` (one ChatGPT-ready file per category, and PROGRESS.md); it also runs after every import. The import also takes `<Category>/<Type>/_type.jpg` and `<Category>/<Type>/<Variant>/_variant.jpg`.
Colour previews from a zip or folder laid out `<Category>/<Type>/<Variant>/<colour>.jpg`: `../.venv-ai/bin/python -I tools/import_colour_previews.py <zip>` prints a table of matches and everything unmatched and saves nothing; add `--apply` to save the matched images (512 px WebP in `previews/<type>/<variant>/<colour>.webp`, Approved). Names are matched by `tools/names.py`: case, hyphens/underscores, spaces, "&"/"and", "×"/"x" and plurals are ignored, `aliases` in dataset.json count (Walls, Plain, Fluted wood, Moulding, Glossy 800x1600, Matt 600x600), finish words before a size are dropped ("Glossy-600x1200" = 600 × 1200), and a file name may be the start of a colour name ("calacatta" = "Calacatta gold"). `tests/chatgpt-zip-dryrun.txt` is the dry run of a fake zip with every folder of the 2026-12-03 list: 123 matched, 0 unmatched. It never creates categories, types, variants or colours. A variant without its own image shows its first colour image. Small thumbnails and swatches show the part of a room-scene image that matters for the category (`web/src/crop.ts`: Floor bottom 40%, Wall middle, Ceiling top 35%, other categories the centre); the large preview in the admin side panel shows the full image.
Ready-made images: `../.venv-ai/bin/python tools/import_previews.py <folder> <category>` (folder = type, file = variant; marked Approved; new types go to the category's archive when it already has 4). The Floor set from floor-previews.zip is imported; its AI prompts are in `studio/catalogue/previews/floor-PROMPTS.txt`.
v1 files are upgraded once with `python3 tools/migrate_dataset_v2.py` (nothing is deleted). `tools/make_dataset.py` refuses to overwrite a v2 file.

## Admin panel (/admin)
Password login (signed HttpOnly cookie; the password never reaches the browser and no admin code ships to visitors).
- Dataset view: a moodboard of columns, one per category side by side (120 px apart, faint tint, the name pinned at the top). Inside a column the tree flows top to bottom: Category -> Types -> each type's Variants in a row -> each variant's Colours box under it. Category chips at the top jump to a column; the mouse wheel scrolls the board (pinch or Ctrl + wheel zooms); arrows on Category (column gets narrow) and Type boxes collapse/expand. Each Variant box shows its preview, name, spec line and finish chips; the Colours box ("Colours · 4", small stacked swatch) opens the colour list.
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
- Rooms shown are listed in `studio/rooms/index.json`.

## Tests
With the site running: `node tests/site.mjs [url]` (desktop 1440, tablet 1024 and 768, phone 390: category filter, options/type/finish/colour, pixel compare outside objects = 0, design link restore in a fresh browser, WhatsApp/Web Share, QR, 44 px targets; screenshots go to `test-output/`, never committed) and `node tests/archive/speed4g.mjs [url]`. Admin: `node tests/admin.mjs`, `tests/admin-layout.mjs`, `tests/admin-floor.mjs` and `tests/admin-bulk.mjs` with `AI_IMAGE_MOCK=1 npm run dev` running (mock AI: free flat images, this computer only) (1440 px: Floor > Marble > Italian, Colours panel, generate and upload a preview, Save, 4-type limit, visitor previews; it writes real files, so reset `dataset.json` and `studio/catalogue/previews/` afterwards).

## Studio on the VPS (replaces Vercel; live at https://studio.360eye.tech since 2026-12-05)
`web/server/server.ts` serves the built site and runs the same `api/` handlers as the Vercel functions (bundled to `web/dist-server/server.mjs`). Service `eyeconic-studio` (user `eyeconic`, 127.0.0.1:4010) behind the VPS's nginx; secrets in `/etc/eyeconic.env`; live data in `/opt/eyeconic/studio` and `web/public/studio` (admin saves write files there, so changes show at once); leads in `/opt/eyeconic/leads`.
- First time: `bash setup-studio.sh` on the VPS (from `tools/vps/`), then on the PC `bash tools/vps/deploy.sh --seed --env`.
- Every update: `bash tools/vps/deploy.sh` (builds here, copies `dist` and `dist-server`, restarts; live data and secrets untouched).
- Logs: `journalctl -u eyeconic-studio -f`. Undo: `systemctl disable --now eyeconic-studio; rm /etc/nginx/sites-enabled/studio.360eye.tech; systemctl reload nginx`.
- Admin saves go to Supabase (since 2026-12-05): the admin screen is unchanged; `PUT /api/admin/dataset` compares with the tables and writes only the records that changed (`web/db/sync.mjs`), then rewrites `dataset.json` for visitors at once. Every save carries the revision the page opened; if someone saved meanwhile it is refused with "Reload the page" (409). Previews are saved on the VPS and copied to `img.360eye.tech`; visitors still load them from the studio address (the offline mode caches same-origin files). Test: `DATABASE_URL=<empty test database> node tests/db-sync.mjs`.
- If `dataset.json` is changed by hand or by the Python tools, copy it into the database first: `cd web && node db/import.mjs --apply --replace` (then `node db/upload-images.mjs --apply`), or the next admin save brings the old data back.
- Still to do: Vercel redirect to this domain, images served from `img.360eye.tech` to visitors.

### Auto deploy (GitHub Actions)
`.github/workflows/deploy.yml`: a push to `main` that changes `web/**` (not `web/public/studio`) builds the site and server on GitHub and deploys them to the VPS; also runnable by hand (Actions > Deploy to VPS > Run workflow). It deploys code only: catalogue data stays in Supabase and on the VPS, and git changes to `studio/` are not applied to the live site (use `db/import.mjs --apply --replace`, see above).
- GitHub key: dedicated ed25519 key; on the VPS `/root/.ssh/authorized_keys` limits it to `command="/usr/local/bin/eyeconic-deploy",restrict` (`tools/vps/eyeconic-deploy`: swaps `dist` and `dist-server`, restarts, health check, rolls back on failure; the previous build stays in `dist.prev`). Repo secrets: `VPS_HOST`, `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`.
- Manual deploy from the PC still works: `bash tools/vps/deploy.sh`. Roll back by hand: `cd /opt/eyeconic/web && rm -rf dist dist-server && mv dist.prev dist && mv dist-server.prev dist-server && systemctl restart eyeconic-studio`.

