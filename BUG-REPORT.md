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

## Not finished

- **Tests not re-run on the final code:**
  - `offline.mjs` timed out on its last run (TimeoutError). This is not confirmed as a bug in the app. Offline Generate preview itself passed in `generate-preview.mjs`.
  - Stopped on request before re-checking: `category-sweep.mjs` and the admin tests.
- **Passed on the final code:** smoke-ui, room-mobile, room-column, compare-menu, flow, rotate, names-shared, layouts, generate-preview.
- **The 500 error in `site.mjs` and `custom.mjs`:** this is **local only, not live**.
  - The local test server has no AI service, so `/api/generate/providers` answers 500. The app then correctly uses the instant preview.
  - Live, studio.360eye.tech answers 200 (the AI works there).
  - eyeconic360.vercel.app answers 404 (no AI, so visitors get the instant preview with a message).
  - To do: make those two tests ignore that one expected 500.
- **Category sweep (`tests/category-sweep.mjs`):** it ran once, on a build that was replaced partway through. Its results are **not confirmed**:
  - **"Breadcrumb not marked current" (about 56 lines):** caused by a mistake in the test, since fixed. This is not an app bug.
  - **"3 tiles without a picture on the type step" (11 objects on desktop):** needs a look. These may be tiles with no catalogue picture yet, or the check ran before the pictures loaded.
  - **"Button did nothing and said nothing":** Electric and Ceiling in kitchen-01; Floor and Ceiling in bedroom-01. These rooms may have nothing of that kind. The "nothing to change here" message may have disappeared before the check read it. Needs a look.
  - **Phone results:** cut off from the saved output.
  - The sweep needs one clean re-run on the final build.
- **Not yet tested by hand:** Finish (QR, WhatsApp, copy, save image) and New visitor. Only the existing `flow.mjs` / `site.mjs` checks cover these.
