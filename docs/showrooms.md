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
