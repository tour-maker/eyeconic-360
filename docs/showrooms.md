# Showrooms (Phase 3)

Behind the switch `FEATURE_SHOWROOMS=1` (server environment). Off, the default, nothing changes: the
ADMIN_PASSWORD login, the admin API, `/api/lead` and the visitor site work as before. `/api/showroom/...` answers 404.
`GET /api/admin/config` answers `{showrooms: false}`.

## What it adds (switch on, needs DATABASE_URL)
- Roles: **super admin** = the ADMIN_PASSWORD login (still works) or a `super` user, sees every showroom.
  **Showroom admin** = an email login tied to one showroom. It sees only that showroom's catalogue configs,
  branding and leads. **Visitors** don't log in.
- Logins: `admin_users` (email, scrypt hash), `admin_sessions` (stores only the sha256 of the cookie token). Cookie `eye_user`:
  HttpOnly, SameSite=Lax, Secure only over https (plain http keeps working), 12 h. Logging out or resetting a
  password ends the session.
- Showrooms: `showrooms` (id = link slug, name, branding {logoUrl, colours {primary, accent}}, active_config_id).
  `catalogue_configs` (named dataset.json copies). A new showroom starts with a copy of the master as its active
  config. "agneya" is the master showroom. With no active config it serves the master catalogue.
- Visitor link `/s/<slug>/` (or `?showroom=<slug>`). The studio loads `/api/showroom/<slug>/dataset.json`, which is
  the active config. Leads from that link get `leads.showroom_id`. A null showroom_id means agneya, which covers every
  existing lead.
- Branding for the PDF (Phase 2): `getBranding(sql, showroomId)` in `web/db/showrooms.mjs` returns
  `{showroomId, name, logoUrl, colours: {primary, accent}}`. Admin: `GET /api/admin/branding?showroom=<id>`.
  Public: `GET /api/showroom/<slug>`.
- Admin UI: an email + password login (leave email empty for the Agneya password). A **Showrooms** tab for the super
  admin. A **My showroom** tab for a showroom admin. "Edit" opens a config in the Dataset tab. "Save as config" saves
  the open dataset under a new name.
- Server checks: every admin action checks the role and the showroom (`web/api/_showrooms.ts`). A showroom admin
  can't use the master catalogue, previews, room pipeline or AI actions, or anything that belongs to another showroom.

- Configs (Showrooms / My showroom page, in-app confirm dialogs): **Save config** (saves what is open in the Dataset tab
  under a name; an existing name asks to overwrite; action `config-save`), **Copy config** (from the master or a config
  of the showroom), **Rename**, **Delete** (`config-delete`; the active config can't be deleted), **Set active**. Each
  row shows when it was last saved.
- **Export catalogue** (per showroom, any of its configs): a 16:9 PDF (cover with name + logo, contents, a board per
  category, then each type's variants with pictures, finishes, colours + hex; tier and prices only with "Include
  prices") and `<showroom>-catalogue-boards.zip` (one PNG per category board). Drawn in the browser
  (`web/src/kit/catalogue.ts`, `kit/pdf.ts`, `kit/zip.ts`). Archived types and hidden colours are left out.

## Demo for manual testing
```
cd web && npm run build && npm run build:server && cd ..
ADMIN_PASSWORD=some-throwaway-password tests/start-showroom-demo.sh    # PGlite 5440 + app on 0.0.0.0:4400, then seeds
```
Seeds Agneya Surat (surat.admin@test.local / surat-test-pass-1) and Demo Showroom (demo.admin@test.local /
demo-test-pass-1; one floor type hidden, one tier changed), each with an active copy of the master. Ctrl+C stops it.
Test: `node tests/showroom-configs.mjs http://localhost:4313` (configs UI + export; starts its own servers).

## Turn it on locally
```
cd web && npm run build && npm run build:server
node ../tests/pglite-server.mjs 5439 &          # throwaway in-memory Postgres with schema + migrations
FEATURE_SHOWROOMS=1 ADMIN_PASSWORD=some-local-password \
  DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5439/postgres PORT=4303 node dist-server/server.mjs
```
Open http://localhost:4303/admin, leave the email empty, enter the password, then open the Showrooms tab.
Tests: `node tests/showrooms.mjs http://localhost:4303` (it starts both servers itself, so port 4303 must be free).
For the switch off: `node tests/showrooms-off.mjs http://localhost:4303` against a server started without the switch.

## Production rollout (later, by hand)
1. **Backup first.** `D=/root/backups/$(date +%Y%m%d-%H%M%S); mkdir -p $D`
   `pg_dump "$DATABASE_URL" -Fc -f $D/db.dump`
   `cp -a <app>/studio <app>/web/public/studio $D/`
2. Migrate: `node db/migrate.mjs 012_showrooms.sql`. It is additive: 4 new tables, the nullable `leads.showroom_id`,
   and the row `showrooms('agneya')`. It is safe to run twice.
3. Set `FEATURE_SHOWROOMS=1` in the server environment and restart. Log in with ADMIN_PASSWORD and create showrooms
   and their admins.

## Rollback
- Remove `FEATURE_SHOWROOMS` (or set it to anything but 1) and restart. Everything behaves as before. The new tables
  and the column stay in place, unused. Nothing needs to be dropped.
- Full restore only if needed: `pg_restore --clean -d "$DATABASE_URL" $D/db.dump`, and copy the studio folders back
  from `$D`.

## Workspaces, users and staff mode (migration 013)
- The UI says **Workspace** (showrooms, builders, architects, designers, expos); code and tables keep `showrooms`.
- **New workspace** (super admin): name + owner name, phone, email. The owner becomes the workspace **Admin** (email login);
  a temporary password is made and shown once unless one is typed.
- **Users** tab: super admin adds Staff / Admin / Super admin to any workspace; a workspace admin adds, edits and removes
  **Staff** of their own workspace only (checked in `web/api/_showrooms.ts`: `user-create`, `user-update`, `user-delete`).
  Staff have no login.
- **Staff mode by details**: a staff/admin/super phone or email typed in the visitor details form turns on staff mode on that
  device (Staff menu top-right: New visitor, Leave staff mode) and is not saved as a lead (`POST /api/staff`; `/api/lead`
  also refuses it). Lookup by HMAC-sha256 (pepper `STAFF_PEPPER`, else a constant) of the last 10 phone digits / lowercased
  email. Offline: the device keeps `GET /api/staff?hashes=1&showroom=<slug>` = salted sha256 hashes only (salt derived from
  the pepper), never the plain values. The staff PIN (logo hold, `STAFF_PIN`) is gone; an admin login on the device still
  turns on staff mode. Switch off: nobody is staff (only the admin-session check).
- Test: `node tests/workspaces.mjs http://localhost:4341`. Demo seed: `tests/showroom-demo.mjs` (3 workspaces, owners, staff).

## Workspace skin (look of a workspace's link)
- `showrooms.branding.skin` = `neu` (soft neumorphism, `web/src/skins/neu.css`); empty = the standard look. Set it in admin >
  Workspaces > Branding ("Look"). Saving branding without a skin keeps the one already set. Only skins listed in `SKINS`
  (`web/db/showrooms.mjs`, `web/src/skin.ts`) are accepted.
- On `/s/<slug>/` the app reads `GET /api/showroom/<slug>` and tags `<html data-skin="neu">`, forces the light theme, sets
  `--skin-accent` / `--skin-accent2` from branding colours primary / accent, and replaces the 360Eye mark by the workspace
  logo (`--skin-logo`) and the sign-in title by its name. The last answer is kept per link on the device (`eye_skin:<slug>`) so
  it shows from the first paint, also offline. Every rule is scoped to `html[data-skin="neu"]`: other workspaces and the master
  link are unchanged. Test: `node tests/skin-neu.mjs http://localhost:4361` (`SHOTDIR=<folder>` also saves studio screenshots).
- A new skin = one CSS file scoped to its own `data-skin` value + its name in the two `SKINS` lists.

## Temple editor role (migration 021)
- Role `editor`: an employee of one workspace with an email + password login (the workspace admin adds them with
  `user-create` role `editor`). Allowed: read their own workspace, read and ADD to its active catalogue copy. A save that removes
  any id is refused (403). Refused: everything else (members, branding, configs, leads, other workspaces, master, AI).
  Test: `node tests/editor-role.mjs http://localhost:4351`.

## Add temple screen (admin > "Add temple")
- For a workspace **owner (admin)** and its **Temple editors**: a name, photo, category, size, material, code, price, description
  and colours. `POST /api/admin/temple-add` adds ONE new type (with one variant) to the workspace's active catalogue copy: it reads
  the copy, adds, validates (`checkDataset`) and saves, so nothing existing changes and the master catalogue is never touched.
  The photo (square WebP made in the browser) is stored as `previews/temples/<workspace>/<temple-id>.webp`. The same name again
  gets its own id (`-2`). An editor can't aim at another workspace (the workspace always comes from their login).
- An editor sees only this tab (no Catalogue / Leads / Staff / Users / Workspaces, no AI or "Save config"); the server also
  refuses those actions. The owner lands on this tab and also keeps the others; on the Users tab the owner adds Staff or
  **Temple editors** (email + password; a password is made when none is typed).
- Test: `node tests/add-temple.mjs http://localhost:4371` (`SHOTDIR=<folder>` saves screenshots).

## Admin in the workspace skin
- A workspace owner or editor sees `/admin` in their workspace's skin too (`web/src/skins/neu-admin.css`, written against the
  admin's `--a-*` variables): neumorphic buttons, tabs, fields and cards, the workspace logo and name in the header. After the
  login `adminSkinFor(user.showroomId)` (`web/src/skin.ts`) reads `GET /api/showroom/<id>` and tags `<html data-skin>`; the last
  look is kept on the device (`eye_skin:admin`) so the sign-in screen shows it too. The 360Eye super admin and the password
  login keep the dark admin. Covered by `tests/add-temple.mjs`.

## Who a Google sign-in makes you
- A workspace `admin` (workspace other than the master, `agneya`) is plain **staff** when signing in with Google
  (`googleRole` in `web/db/staffUsers.mjs`): no 360Eye admin rights. On `/admin`, Google or email + password both open their own workspace only (`googleMember` in `web/db/showrooms.mjs`).
- Test: `node tests/workspace-safety.mjs` (owner can't write the master or reach another workspace, by either sign-in).
- Launch steps for the temple customer: `docs/temple-launch-checklist.md`.
