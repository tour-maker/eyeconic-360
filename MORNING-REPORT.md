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
