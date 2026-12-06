#!/bin/sh
# The room merge of tools/eyeconic-deploy.sh, run in temp folders (never on the server):
#   sh tests/deploy-merge.sh
set -eu
D=$(cd "$(dirname "$0")/.." && pwd)/tools/eyeconic-deploy.sh
R=$(mktemp -d)
trap 'rm -rf "$R"' EXIT
fail() { echo "FAIL: $*"; exit 1; }
ok() { echo "ok  $*"; }
put() { mkdir -p "$(dirname "$1")"; printf '%s' "$2" > "$1"; }
merge() { APP_ROOT="$R/app" sh "$D" merge "$R/in"; }
L=$R/app/studio/rooms; W=$R/app/web/public/studio/rooms; I=$R/in

# live server state before the first run (no manifest yet)
put "$L/kitchen-01/room.json" 'old room'          # same as incoming below
put "$L/living-01/room.json" 'edited by admin'     # differs: first run must keep it
put "$L/only-live/note.txt" 'live only'            # not in git: must never be deleted
mkdir -p "$W"
# incoming build
put "$I/studio/rooms/kitchen-01/room.json" 'old room'
put "$I/studio/rooms/living-01/room.json" 'git version'
put "$I/studio/rooms/bedroom-01/photo.jpg" 'new photo'
put "$I/dist/studio/rooms/kitchen-01/room.json" 'web room'

out=$(merge)
[ "$(cat "$L/bedroom-01/photo.jpg")" = 'new photo' ] || fail 'missing file not copied'
[ "$(cat "$W/kitchen-01/room.json")" = 'web room' ] || fail 'missing web file not copied'
[ "$(cat "$L/living-01/room.json")" = 'edited by admin' ] || fail 'first run overwrote a differing file'
echo "$out" | grep -q 'kept studio/rooms/living-01/room.json' || fail 'kept not reported'
grep -q ' studio/rooms/kitchen-01/room.json$' "$R/app/.rooms-manifest" || fail 'identical file not in manifest'
grep -q 'living-01' "$R/app/.rooms-manifest" && fail 'kept file must not be in the first manifest'
ls "$R/app/backups"/rooms-*.tgz >/dev/null || fail 'no backup'
ok 'first run: missing copied, differing kept, manifest written, backup made'

# second deploy: git changed kitchen (untouched live -> updated) and bedroom (admin edited it on the server -> kept)
put "$L/bedroom-01/photo.jpg" 'admin photo'
put "$I/studio/rooms/kitchen-01/room.json" 'new room'
put "$I/studio/rooms/bedroom-01/photo.jpg" 'newer photo'
put "$I/dist/studio/rooms/kitchen-01/room.json" 'new web room'
rm -rf "$I/studio/rooms/living-01"                  # removed from git: live copy stays
sleep 1
out=$(merge)
[ "$(cat "$L/kitchen-01/room.json")" = 'new room' ] || fail 'untouched file not updated'
[ "$(cat "$W/kitchen-01/room.json")" = 'new web room' ] || fail 'untouched web file not updated'
[ "$(cat "$L/bedroom-01/photo.jpg")" = 'admin photo' ] || fail 'admin-edited file overwritten'
echo "$out" | grep -q 'kept studio/rooms/bedroom-01/photo.jpg' || fail 'kept not reported'
[ -f "$L/living-01/room.json" ] && [ -f "$L/only-live/note.txt" ] || fail 'a live file was deleted'
new=$(printf 'new room' | (md5sum 2>/dev/null || md5 -r) | cut -c1-32)
grep -q "^$new studio/rooms/kitchen-01/room.json$" "$R/app/.rooms-manifest" || fail 'manifest not updated'
ok 'second run: untouched updated, admin-edited kept, nothing deleted, manifest updated'

# dry run changes nothing
put "$I/studio/rooms/new-room/a.txt" 'x'
APP_ROOT="$R/app" DRY_RUN=1 sh "$D" merge "$I" >/dev/null
[ -e "$L/new-room/a.txt" ] && fail 'dry run copied'
ok 'dry run: nothing written'

# an old-style archive (no rooms) does nothing
mkdir -p "$R/empty/dist"
APP_ROOT="$R/app" sh "$D" merge "$R/empty"
ok 'archive without rooms: no-op'
echo 'deploy-merge: all passed'
