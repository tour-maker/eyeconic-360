# Morning report: production stabilisation pass (night of 5–6 Dec 2026)

The full details are in `BUG-REPORT.md` (bugs #6–#14: what, where, cause, fix, test).

## Done
- **Teammate's work:** both remotes are pulled and merged. Nothing of his was deleted. Nothing new came in overnight.
- **Floor and other menus not opening:** fixed.
  - Added outlines for the bedroom floor and ceiling and the kitchen ceiling.
  - Demo rooms only show categories that are in their photo.
- **Finish and Colour pictures:** each step now shows its own pictures:
  - Finish shows the variant with that finish's look.
  - Colour shows the chosen variant in that colour, never another variant's photo.
  - Ready-made looks only offer their own colours.
- **Layout on phone, tablet and desktop:**
  - The photo stays visible while the editor is open.
  - 44 px touch targets.
  - Nothing cut off, no sideways scroll, no overlapping buttons.
  - Rotating keeps your place.
- **Own-photo flow, end to end:** upload, name, category, draw (the hint says "Draw around the floor: tap its corners"), type, variant, finish, colour, Your designs, Generate preview, Compare, Finish (QR, WhatsApp, Copy link, Save image), New visitor.
- **Demo-room flow, end to end:** every category in every room, at all 5 sizes.
- **Admin:** login, every category column, edit, Review mode and the leads list all work.
- **Without the teammate's database settings:** the app works calmly. No 500 errors, no blank screens, and Generate preview falls back to the instant preview.

## Tests (all passed at 390x844, 844x390, 768x1024, 1024x768, 1440x900)
- **Visitor tests (15):** they include two new ones:
  - `layout-rules`;
  - `finish`.
- **Category sweep:** every button, every object and every step.
- **Admin tests (7).**
- **Teammate's backend tests (5).**

## Not done / needs the teammate
- **studio.360eye.tech:** the new room outlines are room data, and his deploy skips them. He needs to:
  - copy `web/public/studio/rooms/bedroom-01` and `kitchen-01`;
  - run `node db/import.mjs --apply --replace` and `node db/upload-images.mjs --apply`.
- **Missing on this Mac (only he has them):** `DATABASE_URL`, `S3_*`, `ROOM_TOKEN_SECRET`, `GEMINI_KEY`, `AI_IMAGE_KEY`, `LEADS_*`, `ADMIN_SECRET`, `GITHUB_TOKEN`. Because they are missing, real AI pictures and saved rooms could only be tested with stand-ins here.

## Bugs still open
- None known.
# Morning report: 2026-12-06 (overnight run)

Safe point: git tag **`expo-safe-1`** (commit 6364a9c), on both remotes. Live now: **9de6770** on studio.360eye.tech and eyeconic360.vercel.app.

## Done
1. **Categories are independent (visitor app).** Finishing a category closes back to the room. A multi-object category goes back to its own picker. Back, X, Undo and Escape never jump to another category.
   - Cause: a "which one?" picker left over from another category (for example Decor) stayed set, and finishing Floor reopened it.
   - Test: `tests/categories-independent.mjs` (390x844, 768x1024, 1440x900). It also passes on the live site.
2. **Admin cleanup.**
   - Top bar on one row: logo, tabs, an "AI: On · $x today" pill (switch, usage, limits and model in its panel), one Saved/Unsaved/Saving chip, and a "⋯ More" menu (offline, Download JSON, Log out).
   - Dataset toolbar: "Tools ▾" plus Save.
   - Tested at 1024, 1280, 1440 and 1920 in `tests/admin-bars.mjs`. All admin tests pass.
3. **Own photo + AI (the teammate's engine is back).**
   - Generate preview makes ONE Meta Muse call with every change (Nano Banana 2 as backup), as in his commit c4c064d, using `META_MUSE` + `GEMINI_KEY`.
   - Our safety nets stay: $5 a day, 10 previews per visitor per hour, quiet fallback, progress, versions.
   - Tapping Floor (or any category) on an own photo opens its editor at once and changes the whole floor. No outline is needed.
   - Outlining is optional. The panel then asks "What do you want here?" (for example Electric → AC).
   - The photo stays the original with "Making your design…" until the AI picture is ready. The grey quick preview is now only the fallback.
   - Test: `tests/own-photo-ai.mjs`, added to the final suite.
4. **Live test with the 6 photos** (phone + desktop): floor + wall + ceiling in one preview, plus "add a split AC here". No problems. See `~/Downloads/test-photos/final-sheet.png`.
   - Editors open in 30–60 ms.
   - An AI preview takes 19–47 s. Before, it was about 25 s per change, so 4 changes took about 100 s.
5. **Cleanup.** All test leads are deleted (0 left). AI spend today: $0.25 for the whole site.

## Not done / known
- **Admin "Generate missing"** still needs an OpenAI key (`AI_IMAGE_KEY`), so it shows placeholders. We'll switch it to Meta Muse after the expo, as you said. The admin now shows "No image AI key: placeholders only", which is accurate.
- **Muse sometimes keeps a floor almost as it was.** It happened twice, on the phone runs (living room, bedroom). Generating again usually fixes it.
- **The AI places an item exactly where it is outlined.** For example, an outline over the exhaust window replaced the window.
- **Pushing `.github/workflows/deploy.yml`** still needs the workflow scope: `gh auth refresh -h github.com -u tour-maker -s workflow`.

## How to roll back
- **Only the AI engine (fastest, no deploy):** on the server, add `AI_ENGINE=layers` to `/etc/eyeconic.env` and run `systemctl restart eyeconic-studio`. That brings back the one-call-per-change engine.
- **Everything to the safe point:**
  ```
  git checkout -b rollback expo-safe-1
  git push -f eyeconic rollback:main
  git push -f origin rollback:main
  ```
  Then deploy Vercel from that commit (the archive method).
  - This needs force-push approval.
  - It doesn't change data. The database backup is in `/root/backups/20261206-124353-ai-on-bathroom`.


---
