# Bug report: visitor app function check (5 Dec 2026)

Checked on a phone (390 px) and a computer (1440 px), plus tablet sizes, using the automated tests in `tests/`.

## Found and fixed

### 1. The AI sheet went black
- **What:** opening the AI picture sheet gave a black screen.
- **Where:** room screen, on servers without the AI service (local preview, static hosting).
- **Steps:** open a demo room → open the AI sheet on a server with no `/api/generate`.
- **Cause:** the server answered with a page instead of a list of models. The screen received "nothing" and crashed.
- **Fix:** `web/src/aiClient.ts` now checks each answer is a list. If it isn't, the app says "AI pictures are not available right now".
- **Test:** `tests/generate-preview.mjs` (the "AI down" case).

### 2. "Generate preview" covered the Draw button on phones
- **What:** on a phone, in a room made from the visitor's own photo, the floating Generate preview / Discard bar sat on top of Draw.
- **Where:** room screen, phone width, uploaded photo.
- **Steps:** use your own photo → make a change → the bar covers Draw.
- **Cause:** both were placed at the bottom of the photo.
- **Fix:** `web/src/styles.css` moves the bar up (bottom: 60px) on phones and in rooms with Draw.
- **Test:** `tests/custom.mjs`.

### 3. A failed request when offline
- **What:** with no internet (expo Wi-Fi down), the start screen still asked the server for "earlier work". The request failed and was logged as an error.
- **Where:** after the details screen.
- **Steps:** go offline → enter details.
- **Cause:** `loadEarlier` did not check the connection first.
- **Fix:** it now skips the request when offline and shows no earlier work.
- **Test:** `tests/offline.mjs`.

### 4. Two buttons for one job (Generate preview vs AI picture)
- **What:** visitors saw both "Generate preview" and a separate "AI picture" button, plus a model choice.
- **Fix:** there is now one button only.
  - "Generate preview" uses the teammate's AI with the default model chosen in **/admin**. The visitor sees "Making your preview…" and a "Use the instant preview" button.
  - The result is saved as one version (marked ✦) and shows in the main photo (the teammate's newer design; tap V1 or V2 to switch).
  - If the AI is unavailable, offline, slow (over 2 minutes) or skipped, it saves the instant preview and says why.
  - The model choice is in the /admin header (save the dataset to apply it).
- **Test:** `tests/generate-preview.mjs`: AI ok on phone and desktop, AI down, skip, and offline. It passed.

### 5. Smaller fixes
- **Spinner:** the "Making" spinner is now centred.
- **Stale test:** `tests/smoke-ui.mjs` still expected the old AI button. It now checks that visitors see no AI or model button.
- **Layout test:** `tests/layouts.mjs` now expects the 40% right column.

# Production stabilisation pass (6 Dec 2026)

Each bug: what, where, cause, fix, and the automated test that now guards it.

### 6. Floor (and other category) menus did not open
- **What:** in the Master bedroom, Floor and Ceiling did nothing except a brief "No floor to change in this room yet" message. Kitchen: Ceiling and Electric did the same.
- **Where:** category bar, demo rooms bedroom-01 and kitchen-01, every screen size.
- **Cause:** the room data had no outline for the bedroom floor and ceiling or the kitchen ceiling (both photos clearly show them), and the bar showed every category of the room kind, even ones with nothing in the photo.
- **Fix:**
  - Added outlines for the bedroom floor (balcony behind the glass excluded), the bedroom ceiling and the kitchen ceiling. They were cut with the same on-device model the rooms were built with (SAM 2), with 3 quick looks each, and added to the dataset's object map.
  - A demo room's bar now shows only categories its photo has, so every button opens something. Own photos still show them all, because the visitor draws the part.
- **Test:** `category-sweep.mjs` (every button in every room opens an editor or picker) and `flow.mjs` (each room's bar = its kind's categories that the photo has; living and bedroom must have Floor and Ceiling).

### 7. Wrong pictures in the Finish and Colour steps
- **What:**
  - In the Colour step, the colours of a variant without its own colours showed photos of other variants, under its name. For example, "Grey · 800 x 800" showed a 600 x 600 tile, and "800 x 800" offered oak planks. This affected 35 types (about 90 variants).
  - After a ready-made look (e.g. "Ivory boucle 3-seater"), the Colour step offered every sofa's colours, including L-shape photos.
  - The Finish step showed plain colour boxes instead of pictures.
- **Where:** editor, Colour and Finish steps, every category.
- **Cause:**
  - A variant whose colours were archived falls back to the type's colours, and their pictures belong to the other variants.
  - A ready look has no variant set.
  - Finish options have no pictures, so the panel drew a flat box.
- **Fix:**
  - A borrowed colour now shows the chosen variant drawn in that colour.
  - A ready look's colour step offers only its own variant's colours, found from the look's colour.
  - Finish tiles show the chosen variant's picture with the finish's look (sheen for gloss/polished, flat for matt/honed, grain for textured, lines for brushed).
  - Fabric and material options (linen, velvet, leather, wood, metal, glass…) show a drawn sample of that material.
- **Test:** `category-sweep.mjs` fails if a Colour step mixes pictures of different variants or a Finish tile is a plain box.

### 8. The editor hid the photo
- **What:** on phones (upright and on their side) the editor covered the whole screen. On an upright tablet it covered almost all of the photo. Visitors could not see their pick land.
- **Where:** room screen, 390x844, 844x390 and 768x1024.
- **Cause:** a full-screen editor carried over from the first phone prototype.
- **Fix:**
  - Upright phones and tablets: the photo shrinks to the top part and the editor starts right under it (measured, so notches don't matter). Phones show 3 tiles per row.
  - Phones on their side: the editor takes over the right column.
  - Tablets on their side and desktops are unchanged (side drawer).
- **Test:** `layout-rules.mjs` (photo at least 90% free and 140 px high with the editor or picker open, at all 5 sizes), `layouts.mjs` and `room-mobile.mjs`.

### 9. Drawing on your own photo
- **What:**
  - The Draw and "Describe a change" buttons stayed on the photo while drawing, so a tap near the corner opened "Describe a change" over the drawing.
  - The drawing toolbar was too wide for a phone, so its close button was cut off.
  - The hint said "Tap around the edge" for every part.
  - The room screen gave two different first steps.
- **Where:** own-photo rooms, all sizes, mostly phones.
- **Fix:**
  - The photo buttons hide while drawing.
  - The toolbar is compact, with 44 px buttons.
  - The hint has its own line and names the part: "Draw around the floor: tap its corners" (brush: "Paint over the floor, then Done").
  - The room hint says "Tap a category below, then draw around it".
- **Test:** `layout-rules.mjs` (hint text, no photo buttons while drawing, toolbar fits) and `custom.mjs`.

### 10. Missing database settings: 500 errors
- **What:** without the teammate's server settings (`DATABASE_URL` etc.), the AI model list, history and room saving answered with 500 errors, and the app logged failed requests on every visit.
- **Where:** `web/api/generate.ts`, `history.ts` and `rooms.ts`, on any server without the database (this Mac, a static copy).
- **Fix:**
  - Without a database the server answers calmly: no AI models (`ready:false`), no earlier work, and "Saving rooms is not set up on this server" (503).
  - The app asks once whether the AI backend is there (`backendReady`). Without it, it skips photo uploads and history and Generate preview makes the instant preview with a message.
  - With the database present, nothing changes.
- **Test:** `generate-preview.mjs`, `offline.mjs`, `site.mjs` and `custom.mjs` (no unexpected failed requests). The teammate's backend tests `generate`, `history`, `rooms`, `zones` and `prompt` pass.

### 11. Touch targets under 44 px and a cut-off sheet
- **What:** many buttons were too small to tap reliably on touch screens: the Back, Close and Undo icons (38 px), the Finish close (32 px), design chips (30 px), "View all" (16 px high), the edit and remove icons in the designs list (34 px), and the breadcrumbs (42 px). On a phone on its side, "Copy link" ran off the bottom of the Finish sheet.
- **Fix:**
  - Each one got an invisible tap area of at least 44 x 44 px; the look is unchanged. Neighbours share gaps, and the Back button's area grows upward so it doesn't steal taps from the version buttons below.
  - Sheets scroll on phones held sideways.
- **Test:** `layout-rules.mjs` (every visible button ≥ 44 px to tap on touch screens, nothing cut off, no overlaps, no sideways scroll, at 5 sizes and on 7 screens) and `room-mobile.mjs`.

### 12. Rotating lost the tile scroll position
- **What:** on a tablet, turning it sideways and back put the tiles back at the top.
- **Cause:** sideways all tiles fit, so the browser reset the scroll, and nothing remembered the visitor's place.
- **Fix:** the editor remembers where the visitor scrolled and puts it back after any size change, when there's room.
- **Test:** `rotate.mjs`.

### 13. Visitor variant details lost (found by the admin tests)
- **What:** the admin's variant fields marked "show to visitors" (size, thickness…) no longer appeared on the visitor's variant tiles.
- **Cause:** lost when the visitor app was rebuilt from the prototype on 4 Dec.
- **Fix:** the variant tile's line shows those fields (e.g. "1200 × 600 mm · 18 mm"), and never the private ones (brand, price).
- **Test:** `admin-v3.mjs` (passes again).

### 14. Tests that no longer matched the app (not app bugs)
- `admin-review.mjs`: every picture is now approved, so Review mode had nothing to review. In its throwaway copy the test now sends 4 Floor pictures back to "waiting" first.
- `admin-colours.mjs`: it expected a colour photo borrowed from another variant (bug #7). It now opens the variant that owns the colour.
- `offline.mjs`: the one "is the AI here?" check is now an allowed, silent request when offline, like history.
- `finish.mjs` (new): Finish at 5 sizes, for demo rooms and own photos. It checks the QR code, the link opening the design, WhatsApp to the visitor's number with the link, Copy link (reads the clipboard), Save image (a real JPG of 200–400 KB) and New visitor (everything cleared).

## Status of this pass

All tests pass on the final build (6 Dec, 01:40), against a local copy of the real server running **without** the teammate's database settings:

- **Visitor (15):**
  - smoke-ui, room-mobile, room-column, compare-menu, flow, site, custom, rotate, names-shared, layouts, generate-preview, retry and offline.
  - New: layout-rules and finish.
- **Category sweep:** every category button in living-01, kitchen-01 and bedroom-01, at 390x844, 844x390, 768x1024, 1024x768 and 1440x900. Every object of every picker, all four steps, the pictures per step, breadcrumbs, back arrow, undo, Your designs, edit, remove and badges.
- **Layout rules and Finish:** checked at all 5 sizes, demo room and own photo.
- **Admin (7):** admin, admin-v3 (incl. leads list + CSV), admin-review, admin-layout, admin-floor, admin-colours and admin-bulk. All run in a throwaway copy.
- **Teammate's backend (5):** generate, history, rooms, zones and prompt.

**Needs the teammate (studio.360eye.tech):**
- The new bedroom floor and ceiling and the kitchen ceiling are room data (`web/public/studio/rooms/…`, plus 3 lines in the dataset's object map). The VPS deploy skips `web/public/studio` and reads the dataset from Supabase. So to get them live there, he needs to:
  - copy the room folders;
  - run `cd web && node db/import.mjs --apply --replace` and `node db/upload-images.mjs --apply`.
- Everything else in the app deploys automatically.

**Settings on this Mac:** only `ADMIN_PASSWORD`, `CF_ACCOUNT_ID`, `CF_API_TOKEN` and `META_API_KEY` are set. Missing are `DATABASE_URL`, `S3_*`, `ROOM_TOKEN_SECRET`, `GEMINI_KEY`, `AI_IMAGE_KEY`, `LEADS_*`, `ADMIN_SECRET` and `GITHUB_TOKEN`. The visitor app works without them: no 500s, no blank screens, and the instant preview instead of AI.


# Final production pass (6 Dec 2026, afternoon)

### 15. Leads could not be deleted (and the test lead stayed)
- **What:** the admin had no way to remove a lead (test leads, duplicates, a visitor asking to be forgotten).
- **Fix:**
  - **Leads tab:** tick boxes, a "Delete (n)" button, and a "Delete client" button in the client's panel, always behind a confirm.
  - **Soft delete:** the client and their rooms are hidden at once (list, CSV, the visitor's "welcome back" history, the admin's history), but kept for 30 days.
  - **Recently deleted:** lists them with Restore (one or ticked) and "Delete for good" (asks again). After 30 days they are removed for good, together with their rooms (existing cascades).
  - **No resurrection:** a late retry from the visitor's device never brings a deleted lead back. The admin device's own copy is marked deleted too, so it does not come back as "this device only".
  - **Admin-only API:** `POST /api/admin/leads-delete | leads-restore | leads-purge`. It answers 401 without login.
  - **Database and file:** database migration `006_leads_soft_delete.sql` (adds `deleted_at`). It also works with the local leads file.
- **Test:** `tests/db-leads-delete.mjs` (database) and `tests/admin-leads-delete.mjs` (admin UI at 1440x900 and 1024x768, API without login, CSV, late retry, restore, delete for good).

### 16. Designs and versions only on the device
- **What:** a visitor's designs (choices per room, Generate preview versions, drawn areas, room names) were kept only in the open tab. Only the lead's text summary reached the database, so the team could not see the design itself, and a closed tab lost it.
- **Where:** `web/src/store.ts` (choices, versions, drawn areas live only in memory); nothing sent them anywhere.
- **Cause:** only leads had a "save on the device, send when online" path (`web/src/lead.ts`). Designs had no table and no endpoint.
- **Fix:**
  - **On the device first:** `web/src/sync.ts` keeps the newest copy per visitor and room in this browser (`eye_designs`), made ~2 s after the last change (and at once when the tab closes or the next visitor starts). It is sent at once, on reconnect, on return to the tab and every minute. It is marked sent only when the server says it was stored. A new visitor never touches the previous visitor's unsent copies (they belong to that lead id). Without a server (`backendReady()`) nothing is sent, so no failing requests.
  - **Small:** choices, versions (choices + labels) and drawn outlines (only if small); never pictures (data:/blob: URLs are removed, on the device and on the server).
  - **Server:** `POST /api/designs` (`web/api/designs.ts`), same guards as `/api/lead` (JSON only, same site, rate limit, 200 KB limit, lead id format). The lead must exist and not be deleted (deleted visitor: refused, and the device drops its copy). Without `DATABASE_URL` it answers 202 `stored:false` and the copy stays on the device.
  - **Database:** migration `007_designs.sql`, table `designs` with one row per (lead, room). A resend updates that row, the newest `updated_at` wins, so a late retry never overwrites a newer design and never makes a duplicate. Designs of deleted leads are hidden; they go with the lead when it is removed for good.
  - **Admin:** the client's panel in Leads shows a "Designs" section (room, number of changes, versions, last change).
- **Test:** `tests/db-designs.mjs` (database: newest wins, no duplicates, older retry ignored, deleted lead refused and hidden) and `tests/sync.mjs` (offline visit with picks in two rooms and a Generate preview: nothing lost; back online exactly one POST per room with the newest copy; repeated syncs send nothing; the next visitor keeps the previous one's unsent copy).

### 17. Site and admin read different catalogues; room files not deployed
- **What:** on the live studio the admin showed one catalogue and the visitor site another. Admin saves seemed to go through but the site never changed, and a hand import (`db/import.mjs --apply`) never reached the site. Room changes pushed to git never reached the server.
- **Where:** VPS (studio.360eye.tech): `web/api/admin/[action].ts`, `web/server/server.ts`, `web/db/import.mjs`, `.github/workflows/deploy.yml` and `/usr/local/bin/eyeconic-deploy`.
- **Cause:**
  - The admin reads the catalogue from the database. The site reads the file `/studio/catalogue/dataset.json`. Only an admin save rewrote that file, and only after saving to the database.
  - On the VPS the admin was in **read-only mode**: there was no `GITHUB_TOKEN` and no `studio/rooms/index.json`. Every save wrote the database, then failed with a 503 when writing the files, so the site kept the old file.
  - `import.mjs` replaced the tables but never touched the served files, and did not change the revision.
  - The deploy sent only `dist` and `dist-server`, and the workflow skipped `web/public/studio/**`, so room files never left git.
- **Fix:**
  - The VPS server marks itself (`EYECONIC_SERVER=1`), so the admin always saves plain files there (`local`), whatever files exist.
  - A catalogue publisher (`web/db/publish.mjs`) runs in the server. At start and every 30 s it reads the revision (`settings._rev`). When the revision moves, it builds the catalogue from the database and writes both files (`/opt/eyeconic/studio/catalogue` and `web/public/studio/catalogue`) if they differ. Each write is a temp file plus a rename, so it is never half-written. It never writes an empty catalogue, and logs one line per publish.
  - `import.mjs --apply` raises the revision (also after `--replace`), so an import reaches the site within 30 s.
  - The deploy also sends `studio/rooms`, and the workflow runs on room changes. The new deploy script (`tools/eyeconic-deploy.sh`) merges room files into both live room folders. It copies a file only when it is missing on the server, unchanged since the last deploy (it keeps a list of each file's checksum, `/opt/eyeconic/.rooms-manifest`), or already the same. Files edited on the server are kept and reported as "kept …", and it never deletes anything. It backs up both room folders first (`/opt/eyeconic/backups/rooms-*.tgz`, last 5). Old archives without rooms still deploy as before.
- **Test:** `tests/catalogue-publish.mjs` (empty database writes nothing; a save reaches both files within one tick; identical content is not rewritten; an import raises the revision and is published; an emptied database leaves the files alone). `tests/deploy-merge.sh` (missing files copied, untouched files updated, admin-edited files kept, nothing deleted, list of checksums updated, dry run, archive without rooms; run with `sh` and `dash`). `db-sync.mjs` and `db-roundtrip.mjs` still pass.

### 18. Generate preview: AI pipeline (behind the admin switch, default off)
**The rule:** everything AI sits behind one admin switch, and it is **OFF by default**. With it off, "Generate preview" makes only the quick (instant, on-device) preview and sends **no AI request at all**. The server refuses too (403, code `off`), so an old copy of the app cannot start the AI either.

**The switch.** It sits in the `/admin` header, next to the AI model: **"AI previews: Off/On"**, plus **Per day** (AI edits per day for the whole site, default 300) and **Per visitor** (generations per visitor per day, default 10). It is saved with the dataset in settings key `ai` as `{default, enabled, pipeline, dailyCap, perVisitor}`. `GET /api/generate/providers` now also returns `on`.

**Before switching it on (live server):** run `cd web && node db/migrate.mjs 008_ai_pipeline.sql`. It adds `generations.progress`, `generations.notes` and the tables `ai_layers` and `ai_usage`. It is also appended to `schema.sql`. Safe to run twice.

**What works:**
- **Quick preview first, always.** It is ready at once (offline too) and saved as the new version: "Saved as Vn". With the switch on, the AI then works in the background. The versions row shows "AI 2 of 5", and when the picture is ready it is linked to that version (V2 ✦) and swapped in if that version is still on screen.
- **One AI edit per change, in order** (`db/generate.mjs` runLayers):
  - Each change gets its own model call, carrying only that change.
  - The result is pasted back **only inside that change's outline**, with a 10 px soft edge (`composite.mjs` composeLayers).
  - Pixels outside every outline are byte-identical to the original in the composite. Tested exactly on the living-01 photo: 0 difference outside the outlines widened by 12 px. The saved picture is a JPEG (q92), so the delivered file adds normal JPEG noise (mean about 0.1).
- **Check, retry, fallback.**
  - Each edit must really change its area (mean change at least 6/255, env `AI_MIN_CHANGE`). If not, it is retried once.
  - If it still fails (or the model errors, or the daily cap runs out mid-way), that part uses the visitor's **quick-preview pixels**. The studio sends its quick preview with the request: a JPEG of 1600 px or less, about 260 KB; the server accepts up to 3 MB.
  - A gentle note follows: "The floor kept the quick preview".
- **Catalogue reference.** The chosen variant/colour picture, already resolved by `selections.mjs`, is sent along. The prompt now says "match the reference exactly (material, colour, pattern, finish), in the room's perspective and lighting".
- **Versions as layers.**
  - A version = the original photo + its choices.
  - Generate starts from the version on show: new version = its choices + the pending changes. Editing an older version adds a new version built on it (`base`), and later versions stay as they are.
  - The server always composes original + one layer per change, and never re-edits an edited picture.
  - Layers are cached in `ai_layers` (key = photo + part + variant/colour/finish + prompt). An unchanged part costs no model call, and changing the floor again remakes only the floor layer. Demo rooms share layers across visitors.
- **Budget.** `ai_usage` counts model calls per day. When a cap is reached, the visitor keeps the quick preview and sees "AI previews are resting for now…".
- **Offline with the switch on.** The quick version is saved now. The AI request waits on the device (`localStorage`, at most 5) with an "AI when online" chip, is sent when the connection returns, and its picture is linked to that version.

**OFF / not done (invisible to visitors):**
- **"AI finds objects"** (a Gemini vision pass per photo), **"Add something" spots**, the soft placeholder for spots, and smart snap. Not built in this pass: nothing of it is in the app, so visitors see nothing. Demo rooms keep their outlines, and own photos keep drawing.
- **The free-text request** ("Describe a change") is not sent to the AI in per-change mode, because it has no area and could change anything. It is still saved on the generation row.
- **A "change all" pick (no outline) on an own photo** becomes a whole-picture layer. It replaces any layer before it in the same version.
- Versions live in the tab only (as before). After a reload, a queued AI picture still arrives, as an "AI n" button.

**Tests (fake models, no keys):**
- `generate.mjs`: switch off refused with no call; 3 changes give 3 calls in order, each with one change; progress 0/3, 1/3, 2/3; each area takes its own edit; catalogue reference text; cache hit (0 calls), and only the changed floor remade; retry once, then quick fallback + note; model error; site cap mid-job and at start; per-visitor cap; byte-identical outside on the real photo.
- `generate-preview.mjs`: off = no POST and "Saved as V2"; on = "AI 1 of 3" → "AI 2 of 3" → the AI picture swapped in, with the quick JPEG and picks sent; cap message; AI down; offline queue → sent when online.
- `versions.mjs`: V1 → floor → V2; wall → V3 keeps the V2 floor; open V2, ceiling → V4 = V2 floor + ceiling, no V3 wall. Checked on the quick path, and with the switch on (the AI requests carry exactly those parts).
- `multi-change.mjs`: Floor + Wall + Ceiling + sofa/stool/bed in living-01, kitchen-01 and bedroom-01. All four change in the quick preview; on the AI path, 4 calls in order on the real photos and outlines, each part 99–100% its edit, nothing else moved.
- Migration checked on a throwaway Postgres: applies twice; the cap counter stops at the cap.

## Status of the final pass (6 Dec 2026, 16:30)

- **All tests pass:**
  - Local suite at 390x844, 844x390, 768x1024, 1024x768 and 1440x900: 19 visitor tests including category-sweep, versions, multi-change and sync, plus the admin tests (all, bulk, leads delete) and 11 database tests on a throwaway Postgres.
  - Live on both sites: e2e at the 5 sizes (demo, upload, every category, Generate preview, Compare, Finish, New visitor), Wi-Fi off then sync (lead and 21 designs reached the database), AI switch OFF (no AI request) and ON once (5 changes, 5 AI edits, 79 s, no fallback), admin checks.
- **Cleanup:** every test lead (14, including "TEST server check") was deleted and then deleted for good through the admin API, with their rooms and designs. The throwaway test database is removed. Their photos stay as unused files on the image server.
- **AI switch:** OFF (settings `ai.pipeline = false`).
- **Not done:**
  - "AI finds objects", "Add something" spots and smart snap (4b) are not built and invisible (#18).
  - **The new deploy workflow is not pushed.** The eyeconic GitHub login lacks the `workflow` permission. The served room files still deploy (they are inside `dist`; the new server script merges them). Room-only commits do not trigger a deploy, and the admin's source copy (`/opt/eyeconic/studio/rooms`) is not updated yet. Fix: `gh auth refresh -h github.com -u tour-maker -s workflow`, then restore `.github/workflows/deploy.yml` from commit c322df6 and push.
- **Backups (server):**
  - `/root/backups/20261206-0845-final-pass/`: database, studio folders, leads, build, old deploy script.
  - `/root/backups/20261206-0933-before-migrations/`: database before migrations 007 and 008.
  - `/usr/local/bin/eyeconic-deploy.bak`: the old deploy script.

# Live test with new photos (6 Dec 2026, evening)

### 19. "Change all the floor" on an uploaded photo changed nothing
- **What:** on a visitor's own photo, Floor → "Change all floor" → a pick saved the choice, but the quick preview showed the photo unchanged, with no word why.
- **Where:** own-photo rooms, the category sheet (`web/src/components/Studio.tsx`), all sizes. Found with 6 new phone-style photos on studio.360eye.tech.
- **Cause:** without the AI the studio cannot know where "all the floor" is in an uploaded photo (only demo rooms have outlines), so a whole-room pick has no area to paint.
- **Fix:**
  - **AI off:** the sheet leads with "Draw around the floor". The second button is "Choose for the whole room", and the sheet says plainly that the choice is saved but the photo stays as it is.
  - **AI on:** "Change all floor" stays first (the AI finds the area, see #20).
- **Test:** `layout-rules.mjs` (own photo at 5 sizes: drawing is the main button and the note is there); `custom.mjs`, `finish.mjs` and `names-shared.mjs` pass.

### 20. AI previews on for the expo: safety nets
- **What:** the "AI previews" switch is to stay ON on the live site. Visitors must never see an AI failure, and the bill must stay small.
- **Why:** with the switch on, the AI can be offline, slow, refuse, or run out of budget. Until now the studio then showed notes such as "The AI preview could not be made this time", "AI previews are resting…" or "The floor kept the quick preview". A whole-room pick on an uploaded photo was also sent as a whole-picture edit, which could replace other changes.
- **How:**
  - **Progress:** the versions row shows "AI · 2 of 4 changes" while the AI works. The quick preview is still instant, and the AI picture still swaps in when ready.
  - **Quiet failures** (`web/src/aiClient.ts`): any AI error, timeout, refusal or limit keeps the quick preview with no message beyond "Saved as Vn". When the AI succeeds, the toast is just "AI preview ready for Vn". Per-part fallback notes are still saved on the generation row (database/admin history) but not shown. The offline queue is unchanged.
  - **Daily cost budget** (`web/db/generate.mjs`, `providers/index.mjs`): settings `ai.dailyBudgetUsd` (default 5) replaces the call count. Each model call is booked in `ai_usage` (calls + new `cost` column) before it is made. Cost per call: env `AI_COST_MUSE` (0.01), `AI_COST_NANO` (0.04, also Grok), `AI_COST_ZONES` (0.003 per detection pass). If today's cost plus the next call would go over the budget, that call is skipped (that part keeps the quick preview). If not even one call fits, the request is refused at start (429 `cap`). `generations.cost` holds what each picture cost.
  - **Per visitor:** `ai.perVisitorHour` (default 10) AI previews per visitor per hour replaces the per-day rule (429 `visitor`). Quiet in the studio.
  - **"Change all the floor" on an uploaded photo:** the area is the room's auto zones of that kind: floor/wall/ceiling, or the item's type (every sofa, merged). If the room has no auto zones, the AI finds them once (`zones.mjs` detect, booked against the budget) and `saveAutoZones` stores them, so the next time is free. If nothing of that kind is found, that part is skipped quietly. There is never a whole-picture edit on uploads. If no part is left at all, the job ends as failed (quiet) and the visitor keeps the quick preview. Demo rooms are unchanged. The studio already sends "Change all" picks as whole-room picks (`area.whole`). The detected-area outline is not shown (skipped).
  - **Admin header:** "Today: 12 AI edits · $0.18 of $5.00", from the new admin-only `GET /api/admin/ai-usage` (zeros without a database, refreshed every minute). Two inputs: **$/day** (budget) and **/visitor/h**. The switch still saves with the dataset. The code default stays `pipeline=false`.
- **Live database (before switching on):** `cd web && node db/migrate.mjs 009_ai_budget.sql`. It adds `ai_usage.cost`, is safe to run twice, and is appended to `schema.sql`. Then set the switch, budget and per-hour limit in `/admin` and save the dataset.
- **Tests (fake models, fake sql, no keys):**
  - `generate.mjs`: costs booked (3 × 0.01) and saved on the generation; budget runs out mid-job (the rest keep the quick preview); budget reached gives no model call (code `cap`); the admin budget is used; per-visitor per-hour limit (`interval '1 hour'`); whole pick on an upload: one detection, zone saved, only the floor area edited, wall not found so skipped (no whole-picture edit), saved zones reused (no second detection), nothing found means no call and no picture, detection error stays quiet.
  - `generate-preview.mjs`: "AI · 1 of 4 changes" → "AI · 2 of 4 changes" → swap-in, with no fallback note shown; budget, hourly limit, server error and failed job give no error text (at most "Saved as V2"); AI down; offline queue.
  - `admin-ai-switch.mjs`: usage line (count + cost of budget), the endpoint is admin-only, budget and per-hour inputs.
  - `versions.mjs`, `multi-change.mjs`, `flow.mjs`, `custom.mjs`, `finish.mjs`, `layout-rules.mjs` pass.

### 21. Demo rooms covered only 9 of the 10 categories (no Bathroom)
- **What:** the demo rooms had no bathroom, so the Bathroom category (WC, wash basin, shower, bathroom tiles) could only be tried on an own photo; the welcome screen showed "Bathroom: coming soon".
- **Fix:** new demo room **Bathroom** (`bathroom-01`) from the new phone-style test photo, with 8 marked areas: wall tiles, painted wall, floor tiles, ceiling, wash basin, toilet (WC), shower and ceiling light. They were cut with SAM 2.1 like the other rooms (`tools/add_bathroom.py`, which touches only this room) and added to both `index.json` files, the dataset's object map and the Bathroom room kind. The four demo rooms now cover all 10 categories.
- **Test:** `category-sweep.mjs` (bathroom-01 added: every category button, every step) and `flow.mjs` (Bathroom offered, no longer "coming soon"). The live `tests/live/e2e.mjs` includes bathroom-01.

### 22. Own photo + AI: Floor did not open its editor, outlines had no category, grey quick patches, slow per-change AI
- **What (live, 390x844 and 1440x900):** tapping Floor/Wall/Ceiling/Furniture on an uploaded photo opened a "Change all / Mark just one part"
  sheet, not the editor. Outlining first gave a colour-only "Drawn area 1" editor (no products, so no "add an AC here") and hid the category bar.
  The photo showed the on-device quick patches (grey, blurry on real photos) before and while the AI worked. Since the final pass the AI made one
  model call per change (about 25 s each), and "change all" on uploads used auto-detected boxes, which left rectangle edges.
- **Cause:** the per-change "layers" engine (#18/#20) replaced the teammate's working engine (c4c064d): ONE Muse call with every change
  (Nano Banana 2 as fallback), drawn parts red-marked and pasted back inside their outline only, "change all" keeping the model's own picture.
- **Fix:** `web/db/generate.mjs` uses his one-call engine again, with our daily budget (booked per call), per-visitor limit, progress and cost.
  `AI_ENGINE=layers` brings back the per-change engine. In the studio (AI on): a category tap opens its editor at once for the whole of it;
  an outline without a category asks "What do you want here?" in the panel, then that category's editor opens (Electric for an AC).
  The own photo stays the original with "Making your design…" until the AI picture is ready. The quick preview is now only the fallback (AI off,
  offline, or the AI failed). AI off keeps the old sheet and the colour editor.
- **Test:** `tests/own-photo-ai.mjs` (upload → tap Floor → editor → pick → Generate preview → original + "Making your design…" → AI picture;
  outline → What → Electric editor; every category tap opens), in the final suite. Live: 5 changes in one Muse call, 20 s, $0.01.

### 23. "Your earlier work" (returning visitor) no longer showed on the Vercel site
- **What:** a returning visitor (same phone + email) did not see "Your earlier work" under the upload card on eyeconic360.vercel.app.
  On studio.360eye.tech it still worked.
- **Cause:** the stabilisation checkpoint (49c001a) made the history lookup wait for `backendReady()`, which asks `/api/generate/providers`.
  Vercel does not serve that AI route (404), so the lookup was skipped, although `/api/history` only needs the database.
- **Fix:** `loadEarlier` is back to the teammate's version (3f378f3): only offline skips it. Offline, the list hides quietly; back online,
  it is asked again. Privacy is unchanged: the server matches phone AND email, and deleted leads are excluded.
- **Test:** `tests/earlier-ui.mjs` (AI routes 404 as on Vercel; shown under the upload card; hidden offline, back online; listed), in the final suite.

### 24. An AI preview sometimes skipped a change (e.g. the floor stayed as it was)
- **Fix:** after the picture, one Gemini vision call checks each requested change (yes/no, original vs result). If one was missed, the
  preview is made once more with the missed changes stressed at the top of the prompt. Max 1 retry; every call is booked against the
  daily budget (check $0.003, retry $0.01). `AI_VERIFY=off` turns it off. The result is noted on the generation row (admin history).
- **Live (phone, living room + bedroom):** both checked, wall + ceiling flagged as barely changed, redone once; the living-room floor changed
  to wood. 41–49 s, $0.023 per preview.
