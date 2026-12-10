# Morning report: guest access, privacy pages, photo cut (10–11 Dec 2026)

**Status: done and live.** main = `cdea03d` for the code. Both remotes (origin and eyeconic) are on the same commit.
- Server: the "Deploy to VPS" run for `cdea03d` succeeded, and https://studio.360eye.tech serves the new build.
- Vercel: https://eyeconic360.vercel.app deploy is READY. It still redirects everything to studio.360eye.tech.
- The database backup and migration 020 were done **before** the push (see Backup).
- This report and two test tweaks were committed after `cdea03d`. They don't touch `web/`, so they don't trigger a server deploy.

**Rollback:** "go back to expo-safe-6". The tag is on `f115f37`, Meet's last commit, which was live before tonight. Migration 020 only adds things, so the old code runs fine with it in place.

## Meet's work pulled (fast-forward, no conflicts)

| Commit | What | Files |
|---|---|---|
| `5b172ff` | A History version opens straight away on tap (no preview step) | History.tsx, history.css |
| `427512a` | Ceiling AI prompt: keeps perspective and real-world scale on patterned finishes | db/prompt.mjs |
| `a7074da` | Notes on the catalogue data-loss incident | CATALOGUE-RECOVERY-NOTES.md |
| `dd78f3d` | A save that removes more than 100 products is refused; Bathroom may hold more than 4 types | admin API, db/sync.mjs, DatasetView |
| `d72ee94` | Floor may hold more than 4 types | admin API, DatasetView |
| `f115f37` | Sofa: its own dock icon and more than 4 types | admin API, DatasetView, CategoryBar, showroomDemo |

Meet's prompt, zones and rooms tests pass.

## 1. Privacy and terms pages (live since the evening)

- https://studio.360eye.tech/privacy and https://studio.360eye.tech/terms: plain HTML in the dark 360Eye style, no sign-in needed. The sign-in screen links to both.
- The service worker never serves the app shell in place of these pages.
- The privacy page names the company, address and contact@360eye.in for deletion requests. It says Google sign-in is used only for name and email, and that the profile picture is shown in the menu but not stored.

## 2. Guest access (live)

- **Who becomes a guest:** any Google account with no row becomes a guest on first sign-in. Staff, admin, super admin and client keep their roles. Disabled people stay out.
- **Sign-in screen:** "Sign in with Google to try 3 free AI designs".
- **Guest's first screen:**
  - Name, a 10-digit mobile, and the email from Google (read-only).
  - A consent tick: the lead form already required one. It links to the privacy page.
  - The lead is saved with source "Live demo QR". When the guest came through `?src=qr`, it also gets ref `qr`.
  - Admin Leads shows "Guest · QR" for those leads, or "Guest" without the QR ref.
- **Guest home:**
  - "Try the demo room": a 16:9 modern Indian living room, shown whole.
  - "Upload your room".
  - Then the normal studio. There is no staff home, no "Start a new visitor" and no staff menu items.
- **Demo room:**
  - None of the existing photos was wide (the rooms are 4:3, the masters square).
  - So I made one with Meet's Muse engine, as an edit of Floor master 1 so it matches the catalogue masters. One call, about $0.05.
  - File: `web/public/demo/living-wide.jpg`. The full-size original is at `imports/_masters/demo-living-wide-2048.png`.
- **Limit:**
  - 3 AI pictures per guest for life, counted on the server. Every picture counts, including each picture of a compare. Failed pictures don't count.
  - The limit is an admin setting (Staff page, "Free AI designs per guest", default 3).
  - The check runs one request at a time per person, and each picture keeps its place until it has started. Parallel compare pictures can't get past the limit, and the starts still run in parallel.
  - "2 free designs left" shows by Generate. A compare that asks for more pictures than are left is stopped, with a message.
- **Out of designs:**
  - Generate becomes the card "You've used your 3 free designs. Let 360Eye design your whole home." with Call and WhatsApp to +91 70963 60360.
  - The WhatsApp message is pre-filled with their name.
  - History, compare and share keep working.
  - The lead is marked Hot automatically.
- **Safety:**
  - Daily cap for all guests together: `GUEST_DAILY_USD`, default $3. Running pictures are estimated at `GUEST_PICTURE_USD`, default $0.05. Over the cap the message is "Free designs are busy right now, please call us on +91 70963 60360".
  - Per-IP limits: sign-ins (`SIGNIN_PER_IP_10MIN`, default 60) and new guests (`GUESTS_PER_IP_HOUR`, default 30). They are generous because an expo stand or a phone network can share one address.
  - Guests can't open the admin, the team list, the phone + email History lookup, the score sheet, or anyone else's work.
  - Three old role checks were deny-lists that a new role would have passed. They are now allow-lists.
  - A guest can save only their own lead, with their own email.
- **Admin:**
  - Staff page: the guest-limit setting, an All / Team / Guests filter, role change for a guest, and "Reset count" (super admin only).
  - Leads: a "From: All / Guests / Showroom" filter and a Guest tag.
- **Staff "Start a new visitor":** now always starts empty, with no staff email, and browser autofill is off on a staff device.
  - Root cause: the old button didn't clear the previous lead. If that lead had the staff member's own email, the form showed it.
- **Migration 020** (additive): adds the role `guest`, `admin_users.quota_reset_at`, `leads.source` and `leads.ref`.
- **Changed behaviour:** an unknown Google account used to be refused. That refusal is recorded as switched off in DISABLED_FEATURES.md section 19, with how to put it back.
- **Bug caught by the new tests before going live:** the daily-cap cost query sent the price as an integer. Every guest picture would have failed with a 500.

## 3. Photo cut: root cause and fix (live)

**What I could reproduce, with proof.** A zoom (double tap or pinch on the photo) stayed on through every version switch, every sheet open and close (including Veneer (Wood) open then close), "Making your design…", and rotation.
- Code line: `web/src/components/Stage.tsx:126` at `expo-safe-6`:
  `useEffect(() => { if (fit.scale) setView((v) => (v.zoom > 1 ? { ...v, ...clampPan(v.px, v.py, v.zoom) } : home())); }, [fit]);`
- It kept `zoom` (2.5x after a double tap, `zoomAt(2.5, …)`) and only re-clamped the pan, so every later version showed a cut-off part of its picture.
- On the live build at 390x844, DPR 3: a 975x975 picture was drawn at -144,-245 in a 390x514 stage. Left and right edges were off screen ("cut off on the right").
- After the fix: 390x390 at 0,62, whole and centred.

**Fix:**
- Switching version resets the zoom to the whole picture.
- The stage is measured again on version, overlay, AI picture and "Making your design…" changes. Before, it was measured only when its own box changed size.
- It is measured once more 350 ms after a rotate or resize.

**Phones stuck on an old build (cache).** This was also real, and it explains "it was fixed before but still happens".
- The old service worker served the cached app first and kept the open page on the old code until a manual reload.
- Proof: with an old build open, a new build was deployed. The new worker took over, but the page kept running the old `main-*.js`.
- **Fix:**
  - Caches are now `eye-app-2-<version>`, and every older app cache is deleted on activate.
  - Pages on the old code are reloaded once into the new version.
  - From now on, the app shows "Updated, tap to reload" mid-design. On sign-in, staff home or Start it reloads by itself.
- **Live:** `/sw.js` on studio.360eye.tech now has `eye-app-2-`.

**Not reproduced exactly.** The CTO's precise picture (photo at about half the stage width, cut on the right) did not appear on the current code. I tried:
- Chromium and WebKit, 390x844 and 412x915, DPR 2 and 3, portrait and landscape uploads.
- AI pictures that are 3:2, 2:3 and square.
- Veneer opened and closed on a new photo, on V1–V4, during "Making your design…" and after a reload.
- Switching versions while a picture was being made, category sheets, rotation.

Old cached builds (before `3f4183f`) stretched the AI picture after the Veneer editor closed, rather than cutting it. With the zoom fix and the cache fix, both known paths are closed. If it happens again, a screenshot plus the stored V-picture would show whether the AI picture itself has the room at half width; that would be a model output problem, not layout.

**Tests:**
- New `tests/photo-fit-stage.mjs` runs this exact flow (Veneer open and close, version switch, "Making…", reload, zoom then switch, rotate), 100 checks.
  - On the `expo-safe-6` build: 16 failures at DPR 2 and the same 16 at DPR 3, all the zoom path.
  - On the new build: 0 failures, locally and on the live site.
- Screenshots: `~/Downloads/test-photos/photo-cut/`.
  - `before-*`: old build.
  - `after-*`: new build. Example: `after-390x844-portrait-V4-making-veneer-opened-and-closed.png`.
  - `live-*`: live site.
  - Also `before-old-cache-stays-old-390x844.png`, `after-old-cache-updated-390x844.png` and `after-update-bar-390x844.png`.

## Tests (final run on main)

**Passed:**
- New: `guest-backend` (PGlite, real server).
  - Unknown account becomes a guest. Lead source "Live demo QR".
  - Guests get no team, admin, phone lookup or score sheet, and see only their own History.
  - The 4th picture is refused by generate AND compare, and the lead becomes Hot.
  - With 1 left, exactly 1 of 3 parallel pictures goes through. Staff pictures still run in parallel.
  - Daily cap, Reset count, limit setting, per-IP limit.
- New: `guest-flow` (screens at 390x844 and 1440x900, also on the live site).
- New: `photo-fit-stage` (DPR 2 and 3, also on the live site).
- Meet's: prompt, zones, rooms.
- Studio: own-photo-ai, upload-categories, studio-visuals, compare-bar, multi-compare, photo-fit, shared-viewonly.
- Sign-in and roles: staff-signin, signin-gate (including the real service-worker reload), staff-auth, admin-staff, admin-google, client-home, client-phone.
- Backend: compare-backend, compare-copies, history-returning.
- **layout-check: all passed, 8 sizes and 208 screens**, including 390x844, 412x915, 768x1024 and 1440x900. It caught one 41 px "All" chip in the new Leads filter, which I fixed.

**Tests I changed:**
- `staff-auth`: an unknown account now becomes a guest. The old assert is kept as a comment.
- `layout-check`: 412x915 added.
- `photo-fit-stage` and `guest-flow`: `DPR` and `LIVE=1` options. With `LIVE=1`, no request reaches the real API.

**Note:** compare-copies is a timing test. It failed twice while 10 tests ran in parallel and passed every time on its own (0.6 s), including on the final code.

## Backup

`root@200.234.45.140:/root/backups/20261210-235701/`, taken before migration 020:
- `db/`: every table as JSON, plus schema columns, constraints and counts. 97 leads, 5 admin users, 150 generations, 5520 images.
- `studio.tgz`: `public/studio` and `dist/studio`, 158 MB.
- `job/`: the DB job script and `020_guest.sql`.

## Left as it was / to look at

- **Local edits not committed:** `.github/workflows/deploy.yml` and `.gitignore` had uncommitted changes from an earlier session (room files deploy). I did not commit them, so the live deploy pipeline is unchanged. Review before committing.
- **Previous report:** kept at `docs/reports/MORNING-REPORT-2026-12-09.md`.
- **Admin AI switch:** guests only get AI pictures when the admin "AI previews" switch is on. Otherwise they get quick previews, which don't count.
- **Google app:** the OAuth consent screen can now be published with the privacy and terms links.
