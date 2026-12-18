# Temple brand workspace: task list

Goal: one customer (a temple brand) gets its own logo, UI skin, admin and employee logins, and can only change its
own copy of the catalogue. Never the main (master) database.

Flowchart: https://claude.ai/artifact/Ka2hPYdcCSB7KzWCkumuNc

**Progress: 23 / 24 done, 1 in progress** (left: run the launch checklist)  (update this line when you tick a box)

Legend: [ ] to do · [~] in progress · [x] done

## 0. Prepare
- [x] 0.1 Read how roles and workspace checks work now (`web/api/_showrooms.ts`, `web/db/staffUsers.mjs`, `web/src/auth.ts`)
- [x] 0.2 Decide the names: role "editor" (Temple editor), skin key "neu" (neumorphism)
- [x] 0.3 Local test setup running (PGlite demo from docs/showrooms.md), never the live database

## 1. Employee login with a limited role ("Temple editor")
- [x] 1.1 Database migration: allow role `editor` (additive, safe to run twice)
- [x] 1.2 Add `editor` to the role type and sign-in code (editor signs in at /admin with email + password)
- [x] 1.3 Server: editor may only add/edit temples in their own workspace copy
- [x] 1.4 Server: editor refused for delete, members, settings, branding, master catalogue, AI actions
- [x] 1.5 Owner adds / removes editors (Users tab, role "Temple editor")
- [x] 1.6 Test: editor can add a temple
- [x] 1.7 Test: editor refused on every forbidden action

## 2. "Add temple" screen
- [x] 2.1 Design the simple form (name, photos, finishes)
- [x] 2.2 Build the screen for owner and editor
- [x] 2.3 It saves only to the workspace's own catalogue copy
- [x] 2.4 Test: saving never touches the master catalogue

## 3. Custom UI skin per workspace
- [x] 3.1 Add `skin` next to logo and colours in workspace branding (`web/db/showrooms.mjs`)
- [x] 3.2 Admin: skin choice on the workspace page
- [x] 3.3 App tags the page with the workspace's skin when it loads
- [x] 3.4 Neumorphism skin file (panels, buttons, tiles; photo area untouched)
- [x] 3.5 Custom logo and workspace name in the visitor app AND in the admin header (admin skin: neu-admin.css)
- [x] 3.6 Test: other workspaces look exactly as before

## 4. Safety and launch
- [x] 4.1 Test: temple owner cannot save over the master catalogue
- [x] 4.2 Test: temple user cannot see another workspace
- [x] 4.3 Update docs/showrooms.md (skin, editor role, Add temple, admin skin, Google sign-in rule)
- [~] 4.4 Launch checklist written (docs/temple-launch-checklist.md); not yet run on the live system

## Brand notes: Designo Temple Store (https://designotemplestore.com/)
- Logo: https://designotemplestore.com/wp-content/uploads/2026/09/2026-designo-temple-store-new-logo.png (square, white background)
- Colours from their site: saffron #D86B19 (main), deep orange #CF4E0E, cream #EADBD0 / #FFF7F0, dark brown #6A2B08. Font: Poppins.
- Categories on their site: Corian Temple, Wall Panel, Wall Mount, Name Plate, Pooja Room (also Backlit, 3D, Carving)
- Skin: "neu" with this palette (warm cream base, saffron buttons and selected state). Mockup approved. Skin built (tests/skin-neu.mjs).
