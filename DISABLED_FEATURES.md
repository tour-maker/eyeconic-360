# Disabled features

Two visitor features are turned off. **Nothing was deleted.** Code is commented out or behind a small guard, and every block carries a marker you can grep for:

```
grep -rn "DISABLED: Interior Design Style" web
grep -rn "DISABLED: Demo Room" web
grep -rn "DISABLED: Showroom demo" web tests
grep -rn "DISABLED: Budget step" web tests
```

Last known good with both features on: tag `expo-safe-5` (also commit `2cbf7d8`).

## 1. Interior Design Style (themes / ready looks, Meet's theme engine)

| File:line | What is off |
|---|---|
| `web/src/components/Flow.tsx:10-12` | `THEMES` and `themePictures` imports |
| `web/src/components/Flow.tsx:19-21` | `BudgetPick`/`SizePick`/`roomSizeLine` imports (used only by Setup) |
| `web/src/components/Flow.tsx:211-293` | the `Setup` screen (room size + budget + **theme picker**, theme thumbnails and `SWATCH`), inside one `/* ... */` block shared with the Demo Room `Rooms` screen |
| `web/src/components/CustomStart.tsx:12-13` | `THEMES` import |
| `web/src/components/CustomStart.tsx:127-129` | theme state: was `useState('modern')`, now fixed to `''` (No theme) |
| `web/src/components/CustomStart.tsx:173-178` | theme chips on the "Name your rooms" sheet (`names-theme`, `upload-theme-*`) |
| `web/src/components/Studio.tsx:255-258` | `applyTheme` (restyle V2) no longer runs when a room opens: guard `themesOn = false`; the original effect line is kept commented above it. `applyTheme` itself is untouched |
| `web/src/aiClient.ts:24-25` | `themePictures()` returns `{}` at once (no call to the themes route) |
| `web/api/generate.ts:14-15` | `listThemes` import |
| `web/api/generate.ts:42-43` | `GET /api/generate/themes` now returns 404 (the old `off()` line is kept in the comment) |
| `web/api/generate.ts:50-55` | the themes route handler, commented out |
| `web/api/generate.ts:70-71` | `POST /api/generate` refuses `selections[0].restyle` (400 "That theme is not available.") |

Left in place, no longer reached from the visitor flow: `web/db/restyle.mjs`, `web/db/themeCache.mjs`, the restyle code in `web/db/generate.mjs`, `web/src/themeItems.ts`, `web/src/looks.ts`, store fields `look`/`pendingLook`/`themeFor`. The kit's look text reads an empty look safely.

Admin "Ready looks" drawer (also off):

| File:line | What is off |
|---|---|
| `web/src/admin/DatasetView.tsx:6` | `LooksForm` import |
| `web/src/admin/DatasetView.tsx:463-464` | the "Ready looks" menu item (`looks-open`) |
| `web/src/admin/DatasetView.tsx:497-498` | the panel that renders `LooksForm` |

`web/src/admin/Looks.tsx` is untouched. The Room pipeline admin tab is unchanged (read-only).

**Restore:**
1. Uncomment every block marked `DISABLED: Interior Design Style` and delete the guard line next to it:
   - Flow.tsx: put back the original imports, remove the `/* DISABLED ...` opener and the closing `*/` around Rooms/Setup, and change the three `*\/` inside that block back to `*/`.
   - CustomStart.tsx: put back `const [theme, setTheme] = useState('modern');` and the chips.
   - Studio.tsx: put back the original `useEffect` line and remove `themesOn`.
   - aiClient.ts: remove the `if (room || size || !room) return {};` line.
   - generate.ts: put back the import, the `off()` themes line and the route, and remove the 404 and restyle-refusal lines.
2. Restore Setup only together with Demo Room, because Setup is reached from the demo room list.

Admin drawer: uncomment the three DatasetView.tsx lines above.

Or, in one step (careful: Studio.tsx and DatasetView.tsx also carry the showroom catalogue changes made after expo-safe-5, so uncommenting is safer for those two): `git checkout expo-safe-5 -- web/src/components/Flow.tsx web/src/components/CustomStart.tsx web/src/components/Studio.tsx web/src/aiClient.ts web/api/generate.ts` (this also restores Demo Room in Flow.tsx and aiClient.ts).

## 2. Demo Room (demo areas)

| File:line | What is off |
|---|---|
| `web/src/components/Flow.tsx:4-6, 7-8, 15-16` | imports used only by the demo screens (`useEffect`, `DATA`, `isCustom`) |
| `web/src/components/Flow.tsx:63-66` | `Flow()` no longer routes to `setup`/`rooms`. Any old `go('rooms')`/`'setup'` now shows Start |
| `web/src/components/Flow.tsx:164-166` | Earlier work: a demo room no longer reopens in the studio (`sample = false && ...`); its picture opens in a new tab |
| `web/src/components/Flow.tsx:193-198` | "Try a demo area" card (`how-demo`) on Start |
| `web/src/components/Flow.tsx:211-293` | `Rooms`, the demo room list (`welcome-room-*`), in the block shared with Setup |
| `web/src/aiClient.ts:91-98` | `serverRoom()` for a non-custom room throws "Demo areas are turned off" instead of calling `POST /api/rooms/demo` (the old call is commented) |
| `web/api/rooms.ts:49-51` | `POST /api/rooms/demo` returns 404. The `demo()` function and `DEMO_TYPE` remain, because the admin room pipeline uses them |

Visitor flow now: Details, then Start (Upload your photo + History, see section 4), then Name your rooms (no budget, see section 5), then the studio. Own-photo upload, the editor, marking, AI preview, leads, Finish & share, the PDF kit and offline use are unchanged. Demo room data in `web/public/studio/rooms/**` is untouched. The room index still loads, and shared design links to a demo room still open.

**Restore:** uncomment every block marked `DISABLED: Demo Room` and remove the guard line beside it: Flow.tsx (imports, `Flow()` routing, the Earlier `sample` line, the how-demo card, the Rooms block), aiClient.ts (remove the `throw` and the `/* ... */` around the old call) and rooms.ts (put back `return await demo(req)`). Or: `git checkout expo-safe-5 -- web/src/components/Flow.tsx web/src/aiClient.ts web/api/rooms.ts`.

## Tests that expect these features

`tests/flow-util.mjs` `details()` waits for `[data-testid=how-demo]`, and `toRooms()` clicks it. Every test that uses these helpers needs `custom-card` instead, or must be retired. Tests that reference demo or theme UI (how-demo, welcome-room-*, open-room, theme-*, upload-theme-*, names-theme, setup-hero, /api/rooms/demo, /api/generate/themes):
bath-look-items, categories-independent, category-picker, category-sweep, category-sweep-v2, compare-menu, custom-design, dark-green, demo-real, design-kit, editor-close, finish, floor-swatch, flow, generate-preview, history-view, kit-accuracy, layout-rules, layouts, logo, make-sample-kits, multi-change, names-shared, offline, phase1-size-budget, reload-keep, restore-colours, retry, room-column, room-list, room-mobile, sample-kit-v2, smoke-ui, sync, theme-designs, ui-fixes, versions, visitor-v2, workspaces. own-photo-ai and the other tests built on `details()` also break, but only because of that helper.

## 3. Internal-only prices (server rule)

| File:line | What is off |
|---|---|
| `web/api/admin/[action].ts` (checkFields, marked `DISABLED: internal-only prices`) | the save no longer forces a price field's `show` to false, so showroom prices reach visitors when the admin's show switch is on |

**Restore:** uncomment that line. `tests/admin-review.mjs` then needs its price check back to `f.show === false`.

## 4. Showroom demo (Start card + screen)

Start now offers exactly two options: **Upload your photo** and **History** (the returning visitor's earlier work, `how-earlier`; shown always, disabled with "No earlier work yet" when there is none).

| File:line | What is off |
|---|---|
| `web/src/components/Flow.tsx:19-21` | `ShowroomDemo` and `SAMPLE_PHOTOS`/`samplePhotoUrl` imports |
| `web/src/components/Flow.tsx:189-191` | the `demo` state and the `if (demo) return <ShowroomDemo …/>` screen route |
| `web/src/components/Flow.tsx:207-212` | the "Showroom demo" card (`showroom-demo-card`) |
| `tests/showroom-demo-start.mjs:10-11` | test prints `SKIP … DISABLED: Showroom demo` (helper `showroomDemoDisabled()` in `tests/flow-util.mjs`) |

Also changed with it (not a disabled block): "Your earlier work" on Start is renamed **History** and moved into the `start-two` grid as the 2nd option; the old card is kept commented at `Flow.tsx:219-225`. `tests/earlier-ui.mjs` now expects History disabled offline (old checks kept commented). `web/src/components/ShowroomDemo.tsx` and `web/src/showroomDemo.ts` are untouched.

**Restore:** uncomment the imports, the two `demo` lines and the card in Flow.tsx (put the card back before History, or drop History back to the commented "Your earlier work" block below the grid), and delete the `showroomDemoDisabled();` line in `tests/showroom-demo-start.mjs` (its Start check expects only Upload + Showroom demo).

## 5. Budget step (Name your rooms sheet)

The budget is no longer asked after upload: upload -> name the room -> the room. Continue clears the budget (`null`), which in `web/src/tier.ts` (`budgetCount`/`budgetVisible`) means no limit: every option shows, and leads / the design kit say "To be discussed" (not a made-up "High").

| File:line | What is off |
|---|---|
| `web/src/components/CustomStart.tsx:11-12` | `BudgetPick` import |
| `web/src/components/CustomStart.tsx:139-140` | the `budget` read from the store (`setBudget` stays, used by Continue) |
| `web/src/components/CustomStart.tsx:187` | `<BudgetPick …/>` on the sheet (the empty `names-budget` wrapper stays) |
| `web/src/components/CustomStart.tsx:142` | `setBudget` hook line |
| `web/src/components/CustomStart.tsx:197-198` | Continue now clears the budget (`budget: null`) before opening the rooms |
| `web/src/components/Studio.tsx` (search `DISABLED: Budget step`) | the room screen's budget chip (`budget-chip`) that opened the budget sheet |
| `tests/upload-categories.mjs:44-46, 51-58` | the budget click and highlight checks (now checks no budget shows and budget is `null`) |
| `tests/start-two.mjs:66` | checks the budget is `null` after naming |

**Restore:** uncomment the import, the `budget` line and `<BudgetPick value={budget} onPick={setBudget} />`, set Continue back to `onClick={() => onUse(final, theme)}`, uncomment the `budget-chip` button in Studio.tsx, and in `tests/upload-categories.mjs` uncomment the budget click/highlight lines and remove the "no budget" and `luxury` checks.

## 6. Compare: replaced code paths (multi-select compare, Dec 2026)

Compare up to 3 options of one category; Generate makes one AI picture per option AT THE SAME TIME. Meet's engine
(`web/db/generate.mjs`, unchanged) makes one picture per room at a time, so each option runs on a **hidden copy of the
room** (`client_rooms.compare_of` = the real room, migration `016_compare_copies.sql`; route `POST /api/compare?action=run`).
Copies are never listed (History, admin Leads timeline, room lists, version lists); only the kept picture becomes the next
version of the real room (`generations.kept_from` = the copy picture), the others stay as "compared" in `compare_sets`.

| File (search the marker) | What is off |
|---|---|
| `web/src/components/Studio.tsx` `DISABLED: generate-button (single)` | the plain Generate button (now the same button with "· 3 pictures") |
| `web/src/components/Studio.tsx` `DISABLED: compare-sequential` | one compare picture after another (now `Promise.all`) |
| `web/src/components/Studio.tsx` `DISABLED: compare-on-room` (2) | compare pictures through the room's own `/api/generate` (refused 409 when 3 run at once) |
| `web/src/store.ts` `DISABLED: discardPending (plain)` | discard without dropping the compare options |
| `web/db/compare.mjs` `DISABLED: keepCompare (set only)` | Keep that only marked the set (now also makes the version) |
| `web/db/rooms.mjs` `roomsForVisitor` (`was:` line) | the room list without the `compare_of is null` filter |

History offline: the start screen's History reads the server for a returning visitor and falls back to the device copy
(`web/src/earlierCache.ts`) when offline or the server is down.

**Restore:** uncomment the `was:` lines; the copies and `kept_from` are additive and can stay.

## 7. Design kit (PDF) on the Finish sheet, and editing from a shared design link

```
grep -rn "DISABLED: Design kit PDF" web
grep -rn "DISABLED: Shared open-and-edit" web
```

| File (search the marker) | What is off |
|---|---|
| `web/src/components/Studio.tsx` `DISABLED: Design kit PDF` (2) | the `KitButtons` import and the "Design kit (PDF)" button on the Finish sheet. `web/src/kit/*` (and the admin's Leads kit) are untouched |
| `web/src/components/Shared.tsx` `DISABLED: Shared open-and-edit for clients` | "Open and edit" on the shared design page (`?s=1`) now shows only to a signed-in staff member: the client's page is view-only |

Server side (not commented-out code, a new rule): `POST /api/generate`, `POST /api/compare` (also `/keep`, `?action=run|keep`),
`POST /api/rooms` (upload, zones, prompt) and `PATCH /api/rooms/<id>` answer 401 `{error:'Please sign in.'}` without a valid
staff session cookie (`eye_staff`, `web/db/staffSession.mjs` `readStaff`). GET reads stay open. Marker: `staff session required (showroom)`.
Test: `tests/shared-viewonly.mjs`.

**Restore:** uncomment the `KitButtons` lines; drop `staffUser &&` in Shared.tsx; remove the `readStaff` lines at the top of those handlers.

## 8. Studio visuals: replaced code paths (Dec 2026)

Dock icons per category id, labels that never hide under the badge, the whole room photo, product names in the chips.

| File (search the marker) | What is off |
|---|---|
| `web/src/components/Studio.tsx` `DISABLED: dock-icon-by-name` (2) | the dock icon by the dataset's icon name (several categories shared "furniture"); now `CategoryIcon` by category id (`CategoryBar.tsx`) |
| `web/src/components/Studio.tsx` `DISABLED: chip-zone-label` | chips "All Laminate · G-006" (zone label); now the product / type · variant name, 2 lines max |
| `web/src/components/Studio.tsx` `DISABLED: list-zone-label` | the design list's "All Laminate" heading; now the category name |
| `web/src/components/Stage.tsx` `DISABLED: photo-cover-on-phones` | phones filled the stage (photo cropped); now always the whole photo (letterbox) |

**Restore:** uncomment the `Was:` lines.

## 9. Admin clean-up (showroom flow only, Dec 2026)

The admin panel keeps only what the showroom flow uses: **Dataset, Leads, Staff** tabs, the AI on/off pill (today's cost), **Save**, **Prepare for offline** and **Log out** (the last two in the person menu with name + role). Showrooms / Users tabs are untouched (they only show with `FEATURE_SHOWROOMS=1`). Grep: `grep -rn "DISABLED: Admin clean-up" web`

| File:line | What is off |
|---|---|
| `web/src/admin/main.tsx:18-20` | `PipelineView` / `RoomPipelineView` imports |
| `web/src/admin/main.tsx:32-39` | `download()` (dataset.json download) |
| `web/src/admin/main.tsx:217-218` | **Patches** tab (`tab-pipeline`, older demo-room patches) |
| `web/src/admin/main.tsx:219-220` | **Room pipeline** tab (`tab-room-pipeline`, AI engine view) |
| `web/src/admin/main.tsx:276-279` | **"Saved ✓"** chip (duplicated "Offline ready ✓"); the chip still shows Unsaved changes / Saving… / Read only |
| `web/src/admin/main.tsx:291-292` | **Download JSON** menu item |
| `web/src/admin/main.tsx:305-306` | Room pipeline / Patches view rendering (any other view falls back to Leads) |
| `web/src/admin/admin.css:492-495` | the wrapping header rules for 901-1024 px (header now stays one row) |
| `web/src/admin/admin.css:548-549` | hidden by CSS, code in `DatasetView.tsx` (being redesigned in parallel): **No image AI key** warning (`no-ai-key`), Tools > **Generate missing…** (`generate-all`), Tools > **AI prompt** (`studio-prompt-open`) |

Changed, not disabled: the old "⋯ More" menu is now the person menu (avatar + first name; same `data-testid=admin-more`); the Google `who-chip` moved into it as `admin-who`. On <= 900 px the header is one 56 px row (logo, AI pill, person menu) and the tabs are their own horizontally scrolling row (`main.tsx` `useNarrow`).

Tests that expect the old controls: `tests/admin-bars.mjs` ("Saved ✓", Download JSON), `tests/admin-pipeline.mjs` (Room pipeline), `tests/showrooms-off.mjs:60` (`tab-pipeline`). New check: `tests/admin-cleanup.mjs`.

**Restore:** uncomment the marked lines and drop the CSS hide rule.

## Admin clean-up: Dataset toolbar (`grep -rn "DISABLED: Admin clean-up" web/src/admin/DatasetView.tsx`)

Old AI-preview tools not used in the showroom flow are hidden from the Dataset bar (both the new List view bar and the
Canvas bar). The code is commented out, nothing deleted; Save and the rest of Tools (Add category, Room categories,
Review images) are unchanged.

| Marker in `web/src/admin/DatasetView.tsx` | What is off |
|---|---|
| `DISABLED: Admin clean-up (No image AI key warning)` (2) | the "No image AI key" bar warning (`data-testid=no-ai-key`) |
| `DISABLED: Admin clean-up (Generate missing…, AI prompt …)` (2) | Tools > Generate missing… (`generate-all`, opens the bulk AI dialog) and Tools > AI prompt (`studio-prompt-open`) |

Tests that used them (`tests/admin-bars.mjs`, `tests/admin-bulk.mjs`) need these restored to pass.
**Restore:** uncomment the lines under each marker.

## 10. Saved design image: the old thin logo band (Dec 2026)

"Save image" (Finish) now saves the picture at its own shape plus a product bar (name + code per line, the showroom
owner's logo, else 360Eye, in the lower-right corner): `web/src/designImage.ts`.

| File (search the marker) | What is off |
|---|---|
| `web/src/components/Studio.tsx` `DISABLED: download-band` | the old image: AI picture stretched into the room photo's W x H box + a band with the 360Eye logo and caption only |

**Restore:** uncomment the block in `downloadDesign` and remove the `makeDesignImage` lines under it.
Tests: `tests/download-image.mjs` (the new image).

## 11. Category tile hover tooltip (room screen, Dec 2026)

- **Marker:** `grep -rn "DISABLED: category-tile-tooltip" web/src`
- **Where:** `web/src/components/Studio.tsx`, the category tiles in the room screen's right column.
- **What:** the `title` attribute on each category tile ("Wall: 3 in this room" / "Wall: draw the part, then pick"). On desktop its hover tooltip covered the next tile, and the tile already shows its name.
- **To restore:** move the commented `title={…}` back onto the `<button className="cat…">`.

## 12. Staff-only screens for a Client (client home, Dec 2026)

- **Marker:** `grep -rn "DISABLED: client-home" web/src`
- **Who:** only people signed in with the role `client` (`isClient` in `web/src/auth.ts`). Staff, Admin and Super admin see everything as before.
- **What is off for a Client:**

| File | What is off |
|---|---|
| `web/src/components/Flow.tsx` | the staff home ("Start a new visitor", My history) and the visitor details form: a Client lands on Start (Upload image + History); Start has no Back |
| `web/src/components/Staff.tsx` | the menu's "Finish visit" and "Staff home" (name, email, role "Client" and Sign out stay) |
| `web/src/components/Studio.tsx` | the room screen's top-right "Finish visit" button and the Finish sheet's "Start a new visitor" (Finish & share stays, titled "Share your design") |
| `web/src/App.tsx` | the new-visitor / score-sheet path (`newVisitor()` returns for a Client) |

- **How a Client's visit works (`web/src/clientHome.ts`):** the lead is the Client themself (their Google name + email, no
  phone, consent true), made silently and kept for the tab. `web/api/lead.ts` accepts a lead without a phone only when the
  request carries a signed-in Client session and the lead's email is that Client's own email. History on Start = their
  own earlier work from `GET /api/auth/history` (leads, rooms and designs tagged with their own user id, `staff_user_id`,
  the same scope as a staff member's My history). `POST /api/auth/score` answers 403 for a Client.
- **To restore:** remove the `client` conditions next to each marker (the old line is quoted in the comment).
- **Test:** `node tests/client-home.mjs <baseUrl>`.

## 13. Saved design image v1: one-line product list, one logo, only the version's own AI picture (Dec 2026)

- **Marker:** `grep -rn "DISABLED: design-image-v1" web/src`
- **Where:** `web/src/designImage.ts` (old `designLines`, old `makeDesignImage`, `MAX_LINES`), `web/src/components/Studio.tsx` (old Finish `saveImage`), `web/src/showroom.ts` (no owner logo without a showroom link).
- **What:** the first product bar: max 10 products cut to one line with an ellipsis, the showroom logo OR 360Eye in the corner, and only the version's own AI picture (not a kept Compare picture, a picture opened from the list or the version being edited). Now: every product as "Category: Product · Code" in max 2 rows, 360Eye small on the left + the owner's logo (master workspace 'agneya' without a showroom link) in the lower-right, and the picture on show (`shownPicture`).
- **To restore:** uncomment the old blocks and remove the new `designLines` / `makeDesignImage` / `shownPicture` and the new `saveImage` line. Tests: `tests/download-check.mjs`, `tests/download-image.mjs`.

## DISABLED: history-after-refresh

History (Start screen) was empty / "No earlier work yet" after a page reload: a visitor's earlier work was asked for only
when the details form was sent, never again when the page was reloaded (the lead is restored from the device, Start opens
straight away, nothing called `loadEarlier`). A Client's card also said "No earlier work yet" until the server answered.
The old lines are kept as comments with this marker:

| File | What is replaced |
|---|---|
| `web/src/components/Flow.tsx` | `void loadEarlier(l)` after the details form (Start now asks on every load) and the History card without a loading line |
| `web/src/aiClient.ts` | the old `loadEarlier` body (no request ids, a failure could empty the list) and the `offline` listener (an empty kept copy emptied a list on screen) |
| `web/src/auth.ts` | `void refreshMe()` at start (now kept as `authReady`, which History waits for, at most 4 s) |
| `web/src/clientHome.ts` | the old `loadClientHistory` (no kept copy first, no loading state) |

- **Now:** the copy kept on this device for the same person (visitor: phone + email, `earlierCache.ts`; Client: their
  email, `eye_staff_history`) shows at once; the card says "Looking for earlier work…" until the first answer
  (`web/src/historyStatus.ts`); only the newest request may change the list and only for the person still on screen;
  429 / 5xx / offline / an empty answer never replace a non-empty kept copy.
- **To restore:** put the commented lines back and remove the `HISTORY AFTER REFRESH` blocks.
- **Test:** `node tests/history-refresh.mjs <port>`.

## 14. Saved design image v2: showroom-only owner logo, caption title, generic name on a reopened photo (Dec 2026)

- **Marker:** `grep -rn "DISABLED: design-image-v2" web/src`
- **Where:** `web/src/designImage.ts` (owner logo only from `/api/showroom/<id>`, 404 on the live site with workspaces off), `web/src/components/Studio.tsx` (`caption()` title "Riya’s bedroom · 360Eye"), `web/src/components/Flow.tsx` (a photo reopened from History was always named "Your photo").
- **Now:** the owner logo comes from the workspace branding when workspaces are on, else from the admin Staff tab > Showroom logo (`dataset.branding`, settings row `branding` / dataset.json, admin action `branding`; a catalogue save keeps it). Title = first name + the room name the visitor picked ("Riya’s Bedroom"); a reopened photo keeps that name.
- **To restore:** uncomment the lines under each marker and remove the new lines under them. Tests: `tests/download-check.mjs`, `tests/admin-branding.mjs`.

## 15. Prices on customer screens (Dec 2026)

- **Marker:** `grep -rn "DISABLED: customer-prices" web/src tests`
- **What:** no price (₹ amount) anywhere the customer sees. The price field, its value and the price display stay in the
  admin (`web/src/admin/*`) for the team. Shared data and the server APIs are unchanged (the compare API still stores an
  option's price; it is just not rendered). Section 3 (`internal-only prices`) still lets the admin's show switch through;
  these call sites now ignore it for customers.

| File | What is off |
|---|---|
| `web/src/components/Panel.tsx` (3) | the `₹` price tag on each product tile in the category editor (`data-testid=price`), the price in the chosen product's facts line (`chosen-price`), and the facts line no longer appears for a price alone |
| `web/src/components/CompareShots.tsx` (2) | the price under each compare result (`compare-price`) and its read from `optionLabel` |
| `web/src/components/Flow.tsx` (2) | the ` · ₹…` after each compared option in the start screen's earlier work (staff/client home) and its `rupee` helper |
| `web/src/components/ShowroomDemo.tsx` (1) | the product price in the Showroom demo product list (that screen is itself off) |
| `web/src/kit/kit.ts` (2) | the product price in the design kit PDF (items list / cards) and on the kit's "also compared" options (the kit is itself off) |

Checked, no price there already: Your designs (Studio.tsx), the Finish sheet text, Copy link, the WhatsApp messages
(Studio.tsx, Shared.tsx, kit/share.ts), the shared view-only page (Shared.tsx). The saved design image
(`web/src/designImage.ts`) is owned separately. The budget words (Low / Mid / High) are tiers, not prices, and stay.

Tests: `tests/no-prices.mjs` (new; gives every variant a shown ₹47,321 price and checks every customer screen).
Updated under the marker: `tests/showroom-fields.mjs`, `tests/showroom-demo-start.mjs`, `tests/showroom-catalogue.mjs`
(they asserted the price was shown; now they assert it is not).

**Restore:** uncomment the lines under each marker (and the old test lines), and remove the replacement line next to each.

## 16. Room photo fit: stretched AI picture and transformed measuring (Dec 2026)

The room photo (Stage) now always shows whole at the shape of the picture that is on screen. The AI picture of the version
being edited (`look-shot`) used to be stretched into the room photo's W x H box whenever a popup or the editor hid the
full AI view (AI pictures are often 3:2 or square, the photo 4:3), so it looked cut / the wrong size until a reload.

| Marker in `web/src/components/Stage.tsx` | What is off |
|---|---|
| `DISABLED: look-shot-stretched` | the look-shot `<img>` stretched to the room photo's W x H (now the frame and world take the picture's own shape) |
| `DISABLED: stage-fit-room-shape` (3) | the fit, rounding and pointer mapping that assumed the room photo's shape (now W x Hd, ky = Hd / H) |
| `DISABLED: stage-measure-rect` | measuring the stage with getBoundingClientRect (includes CSS transforms of slide animations); now clientWidth/Height, plus orientationchange / resize / visualViewport listeners next to the ResizeObserver |

**Restore:** uncomment the lines under each marker and remove the new lines below them.
Tests: `tests/photo-fit.mjs`, `tests/editor-fullsize.mjs` (CSS: `/* ===== Photo fit + full-size category popup ===== */`
at the end of `web/src/styles.css`, overrides only).


## 17. Finish & share at the top; compare keeps all (room screen, Dec 2026)

Finish & share is now ONE button (`data-testid=finish-share`, class `fs-top`) in the room screen's top bar: phones next
to the room name, tablet on its side / computers at the top of the right column. Compare no longer asks "Keep this":
every compared picture becomes a normal version (V2, V3, V4…, in order, labelled with its product; the last one is
selected), through the same save path the old Keep used (`/api/compare?action=keep` -> `db/compare.mjs` promote ->
`generations.kept_from`). Existing compare data is unchanged; no migration.

| Marker (`grep -rn "DISABLED: <name>" web/src tests`) | Where | What is off |
|---|---|---|
| `DISABLED: finish-share-bar` | `web/src/components/Studio.tsx` (category bar) | the phone "Finish & share" tile at the right end of the bottom bar (`finish-share-bar`) |
| `DISABLED: finish-share-desk` | `web/src/components/Studio.tsx` ("Your designs" header) | the Finish & share pill next to View all (`finish-share`, class `fs fs-desk`) |
| `DISABLED: top-share-icon` / `DISABLED: client-home (main) + top-share-icon` | `web/src/components/Studio.tsx` (top bar) | the staff "Finish visit" exit icon (`top-share`) and the visitor's 38 px spacer; staff now get the new button wrapped in `data-testid=top-share` so older tests still reach it (Clients: no wrapper, as main) |
| `DISABLED: compare-keep-one` | `Studio.tsx` (`keepShot`, `onKeep`, `keepCandidate` import), `CompareShots.tsx` (Keep this button, `onKeep`, the kept state) | "Keep this" per picture: one picture became the next version, the others were dropped |
| `DISABLED: compare-dot-by-width` | `web/src/components/CompareShots.tsx` | the dot guessed from scrollLeft / 88 % (now: the card nearest the centre) |
| `DISABLED: compare-keep-one` (tests) | `tests/multi-compare.mjs`, `tests/compare-copies.mjs`, `tests/layout-check.mjs`, `tests/no-prices.mjs` | the Keep #2 assertions / click; replaced by keep-all ones (V2-V4 / V1-V3 in order) |

**Restore:** uncomment the lines under each marker (and remove `keepAll` / the `fs-top` block). Tests:
`tests/finish-top.mjs`, `tests/compare-results.mjs`, `tests/multi-compare.mjs`, `tests/compare-copies.mjs`.

## 18. Budget labels and a Client's phone-less lead (Dec 2026)

- **Markers:** `grep -rn "DISABLED: budget-labels\|DISABLED: client-phone" web/src`
- **budget-labels** (`web/src/components/Studio.tsx`): the "· Low / Mid / High budget" part of the Your designs size line, and the budget sheet (Low / Mid / High), are no longer shown to customers. The budget chip that opened the sheet was already off (Budget step, section above). The budget value itself is still stored and still filters options. ShowroomDemo and the design kit PDF, both switched off, keep their budget text.
- **client-phone** (`web/src/clientHome.ts`): a Client's own lead used to have no phone. It now takes the phone set in admin > Staff (migration 019 `admin_users.phone`), so the lead has a phone and the WhatsApp share opens on it.
- **To restore:** put the commented lines back.

## 19. Guest access replaces "unknown Google account refused" (10 Dec 2026)

- **Markers:** `grep -rn "GUEST ACCESS" web/src web/api web/db tests` (each changed line keeps the old code as a `was:` comment)
- **Switched off:** a Google account with no row in `admin_users` used to be refused ("Not allowed, ask your admin.", 403). It now becomes role `guest` on first sign-in (3 free AI designs, live-demo QR). A **disabled** person is still refused. In `/admin` a guest still sees "Not allowed, ask your admin."
- **Deny-lists made allow-lists** (a guest would have passed them): `api/auth.ts` team list, `api/admin/[action].ts` staffAdmin, `db/showrooms.mjs` password login (`'guest'` added).
- **Staff "Start a new visitor"** now always clears the previous visitor (it used to pre-fill the details form with the last lead, which could be the staff member's own email), and the form has browser autofill off on a staff device.
- **Per-person lane:** `checkImageQuota` is now called through `withPicture` (api/generate.ts, api/compare.ts): the check + a reservation run one at a time per person; the picture start still runs in parallel.
- **To restore the old refusal:** in `web/db/staffUsers.mjs` `signInPerson`, put back the two `was:` lines (select + `if (!u || !ROLES.includes(u.role)) return null;`). Last known good before guest access: tag `expo-safe-6`.
## 20. Room photo fit on version switch / overlays, and the app update on phones (Dec 2026)

The room photo (Stage) is measured again whenever what is on it changes (version V1..V4, the picture on top shown /
hidden / loaded, the AI picture, "Making your design…"), not only when the stage's box changes size, and once more 350 ms
after a rotation. A zoom (double tap / pinch) no longer stays on through a version switch: the next version opens on its
whole picture (the zoom used to carry over, so every later version showed a cut-off part of itself). The service worker
deletes every older app cache when a new version takes over, and the open page is told: "Updated, tap to reload"
mid-design, an automatic reload on the sign-in, staff home and Start screens (`web/src/components/UpdateBar.tsx`). A page
that comes back from the background asks for a newer app at once.

| Marker (`grep -rn "DISABLED: <name>" web`) | Where | What is off |
|---|---|---|
| `DISABLED: stage-fit-deps` | `web/src/components/Stage.tsx` | the fit effect ran only when W / Hd changed (now also on curVid, showLook, lookShot, aiShot, making) |
| `DISABLED: stage-fit-once-later` (2) | `web/src/components/Stage.tsx` | one measurement on the next frame after rotate / resize (now also once more after 350 ms; the timer is cleared on cleanup) |
| `DISABLED: sw-keep-older-app` (2) | `web/sw.template.js` | app caches named `eye-app-<version>` and one older app kept (now `eye-app-2-<version>`, every other `eye-app-*` deleted; the one-time `eye-gate-v1` reload is unchanged) |
| `DISABLED: sw-gate-only-reload` | `web/sw.template.js` | only the one-time `eye-gate-v1` step reloaded open pages (now also once when a worker replaces an app of the earlier `eye-app-<version>` scheme: that old page has no update bar and would stay on the old build) |
| `DISABLED: sw-update-flag-only` | `web/src/offline.ts` | a new worker only set `__eyeUpdate`, read at the next New visitor / end of visit (now: only a worker with ANOTHER version counts, asked over a MessageChannel; it also shows the bar / reloads) |

New, not replacing anything: the zoom reset on a version switch (`Stage.tsx`, effect on `curVid`), the `eye-version`
message handler in `sw.template.js`, the `visibilitychange` update check in `offline.ts`, `UpdateBar` in `main.tsx`, the
`.update-bar` CSS block at the end of `web/src/styles.css`.

**Restore:** uncomment the lines under each marker and remove the new lines below them; remove `<UpdateBar />` from
`main.tsx`. Tests: `tests/photo-fit-stage.mjs` (new), `tests/photo-fit.mjs`, `tests/signin-gate.mjs` (part E).
