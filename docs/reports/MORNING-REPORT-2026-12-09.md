# Morning report: Final big UI patch (9 Dec 2026)

**Status: done and live.** main = `f1ed48c`, pushed to both remotes (origin and eyeconic).
- Vercel: https://eyeconic360.vercel.app, deploy READY.
- Server: GitHub "Deploy to VPS" run succeeded; https://studio.360eye.tech is serving the new build.
- No new work from Meet on either remote when I checked before pushing, so there was nothing to merge.
- No data-only files changed, so nothing had to be copied to the server by hand.

## Items 1-14

| # | Item | | How it was proven |
|---|------|---|------------------|
| 1 | A different icon for each category | ✅ | `tests/studio-visuals.mjs` checks the icons are all distinct |
| 2 | Labels never cut off or covered by the badge | ✅ | studio-visuals checks label fit and badge overlap at several sizes |
| 3 | Whole room photo visible (contain) | ✅ | studio-visuals checks the photo keeps its own shape; also visible in the contact sheets |
| 4 | "Your designs" chips show full product names | ✅ | studio-visuals |
| 5 | Before/After pickers in a bar above the image | ✅ | `tests/compare-bar.mjs` at 390x844 and 1440x900 |
| 6 | Returning-visitor History | ✅ | `tests/history-returning.mjs`: a returning visitor sees 2 quick-preview versions plus 1 AI picture. Root cause: History never read the saved designs. Staff now also get 60 history lookups an hour instead of 8 |
| 7 | Downloaded image: product bar (name + code), logo (360Eye if none), no black space | ✅ | `tests/download-image.mjs` |
| 8 | Design kit (PDF) switched off | ✅ | Marked "DISABLED: Design kit PDF". The kit tests now skip on purpose |
| 9 | QR, Copy link and WhatsApp open the `?s=1` link; shared page view-only; server refuses generate/compare without a staff session | ✅ | `tests/shared-viewonly.mjs`. **Live:** POST /api/generate and /api/compare without a cookie both return 401 "Please sign in."; the live shared link opens with 0 edit controls |
| 10 | Compact mobile admin header, tabs in one scrollable row | ✅ | `tests/admin-cleanup.mjs` at 390, 768 and 1440 |
| 11 | "Saved ✓" removed | ✅ | admin-cleanup (the chip is hidden when everything is saved) |
| 12 | Room pipeline, no-AI-key warning, Download JSON, Patches, Generate missing, AI prompt and old demo tools switched off; Dataset, Leads, Staff, AI switch, Save, Prepare for offline and Log out kept | ✅ | admin-cleanup and admin-data. Every switched-off item is listed in DISABLED_FEATURES.md |
| 13 | Dataset list view is the default (search, filter, sort, pages, inline edit, stacked rows on phones; canvas still available) | ✅ | `tests/admin-data.mjs`. Live admin bundle contains the list view |
| 14 | Leads redesigned for phones | ✅ | admin-data (phone cards, Filters sheet, "⋯" menus) and the layout check at 390x844 |

**Layout (step 3):** `tests/layout-check.mjs` passes at all 6 sizes (150 screens), checking overlap, clipping, sideways scroll and 44px tap targets.

## Tests (final run on f1ed48c)

**Passed:**
- Studio: custom, own-photo-ai, multi-compare, upload-categories, earlier-ui, start-two
- Sign-in: staff-signin, signin-gate, admin-staff, admin-google, staff-auth
- This patch: studio-visuals, compare-bar, download-image, shared-viewonly, admin-cleanup, admin-data, history-returning, layout-check
- Backend: compare-backend, compare-copies
- Meet's prompt, zones, rooms

**Skipped on purpose (the feature is switched off):**
- editor-close, custom-design, smoke-ui: Demo Room is off.
- kit-accuracy, design-kit: Design kit PDF is off.

**Were already failing at final-safe-1, before this patch.** I ran them on a clean copy of final-safe-1 to confirm. They are not caused by tonight's work and were left alone:
- admin, admin-bars, admin-bulk, admin-colours, admin-floor, admin-layout, admin-v3, admin-history, admin-leads-delete, category-contact
- Meet's options, history, generate

## Choices I made on my own (safest option each time)

- **Built-in super admins are now stored as hashes.** The super-admin emails are kept as SHA-256 hashes instead of plain text. A privacy check was blocking the server from starting with plain emails in the code. Setting `SUPER_ADMINS` on the server still overrides the list. Behaviour is unchanged.
- **Kit tests skip instead of failing,** because the Design kit PDF is switched off on purpose.
- **Old tests updated for the new defaults:**
  - Old admin tests now open `/admin?view=canvas`, since the list view is now the default.
  - showrooms-off now expects the Room pipeline tab to be gone.
- **Live admin check done only partly.** The server's admin password is different from the one in my local web/.env. Because of the "use .env values only on the server" rule, I didn't pull it down. So I did not log into the live admin. Instead I checked that the live admin bundle contains the list view and the new Leads code. Please open /admin on a phone once to confirm by eye.
- **Old agent worktrees kept.** I did not delete the agent worktrees under `.claude/worktrees/`. Remove them whenever you like with `git worktree remove`.

## Known limits / what's left

- A shared link for a design on the client's own photo opens a catalogue room with the same choices; the client's own photo is not shown.
- The shared page shows the final choices only, not the earlier versions, because the link carries only the choices.
- Admin Leads checkboxes are 22px, smaller than the 44px tap target. They are allowed as an exception in the layout check.
- On Vercel, `/admin/` with a trailing slash returns 404; `/admin` works.
- The 13 older tests listed above, which were already failing at final-safe-1, need updating at some point.

## Backups (on the server)

- `/root/backups/20261208-235212/`: taken before this patch (database and studio folders)
- Earlier backups: `/root/backups/20261208-221557/` and `/root/backups/20261208-181248/`

## Screenshots

- Contact sheets: `~/Downloads/test-photos/ui-check/contact-<size>.png`, one for each of the 6 sizes, with the single shots in each size folder.
- Live screenshots: `~/Downloads/test-photos/ui-check/live-*.png`

## Rollback

Say **"go back to final-safe-1"**. That tag is commit `820622b`, the state from before this patch, and it is on both remotes. The database backup above goes with it.
