# Temple workspace: launch checklist (not yet done)

**Pushing to `main` deploys to studio.360eye.tech automatically** (`.github/workflows/deploy.yml`, on changes under `web/`).
Do steps 1 to 3 before pushing.

## 1. Back up the live database
    D=~/backups/$(date +%Y%m%d-%H%M%S); mkdir -p $D
    pg_dump "$DATABASE_URL" -Fc -f $D/db.dump
Also copy the `studio` folders from the server (see docs/showrooms.md, "Production rollout").

## 2. Look before changing (read-only SQL on the live database)
    select to_regclass('public.showrooms');   -- empty = migrations 012/013 not run: see docs/showrooms.md first
    select email, showroom_id from admin_users
     where role = 'admin' and disabled_at is null and showroom_id is not null and showroom_id <> 'agneya';

The second query matters. Before this change, everyone in that list who signs in with **Google** gets full 360Eye admin
rights (master catalogue, whole team, all visitors). After the change their Google sign-in is plain staff, and they manage
their workspace with email + password at /admin. If anyone in the list is really 360Eye's own team, move them to 360Eye first.

## 3. Run the new migration (adds the role "editor"; safe to run twice)
    cd web && node --env-file=.env db/migrate.mjs 021_editor_role.sql

## 4. Commit and push
The deploy checks the site's health and rolls back if it fails.

## 5. Switch workspaces on
On the server, `FEATURE_SHOWROOMS=1` in the environment, then restart (skip if already on).

## 6. Create the temple workspace (super admin)
- Workspaces > New workspace: name and owner email.
- Branding: **upload** the logo (do not link to their website), primary #D86B19, accent #CF4E0E, Look: Soft neumorphism.
- Catalogue tab of their config: Tools > Add category for each (Mandir, Wall panel, Wall mount, Pooja room, Name plate), then **Save**.
  A category is hidden until it has at least one temple.
- After adding the temples: Tools > **Room categories**, tick the new categories for every room type, then **Save**. Without this,
  a photo named "Living room", "Hall", "Kitchen" etc. does not show them (tests/new-category.mjs).
- Give the owner the password; they add Temple editors on the Users tab.

## 7. Check on the live site
- [ ] Owner signs in at /admin with email + password and sees the skin
- [ ] Editor sees only "Add temple"; an added temple shows on /s/<their-link>/
- [ ] Your own admin and the main studio look as before

## Undo
Revert the commit and push (redeploys the old code), or unset `FEATURE_SHOWROOMS`. The migration can stay.
