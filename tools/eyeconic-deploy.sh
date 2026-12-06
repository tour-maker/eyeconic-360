#!/bin/sh
# Installed as /usr/local/bin/eyeconic-deploy on the VPS and the ONLY command the GitHub deploy key may run
# (authorized_keys: command="/usr/local/bin/eyeconic-deploy",restrict ...). Reads a tar on stdin holding dist/ and
# dist-server/ (and, from step 3 on, studio/rooms/), swaps the build in, merges the room files, restarts the
# studio, and rolls back the build if the health check fails.
#
# Room files (three-way merge, never deletes):
#   dist/studio/rooms  -> $APP_ROOT/web/public/studio/rooms   (what the site serves)
#   studio/rooms       -> $APP_ROOT/studio/rooms              (the admin's source copy)
# $APP_ROOT/.rooms-manifest remembers the md5 of every room file as last deployed. A file is copied when it is
# missing live, when the live file still equals the last-deployed md5 (nobody edited it on the server), or when it
# already equals the new one. Otherwise the live file was edited on the server (e.g. by the admin): it is KEPT and
# "kept <path>" is printed. Without a manifest (first run) only missing files are copied and differing files kept.
# The live room folders are backed up to $APP_ROOT/backups/rooms-<date>.tgz first (last 5 kept).
# Never touches the catalogue, leads or secrets.
#
# Testing: APP_ROOT=<dir> sh eyeconic-deploy.sh merge <incoming dir>   runs only the room merge (DRY_RUN=1: print only).
set -eu
APP_ROOT=${APP_ROOT:-/opt/eyeconic}
APP=$APP_ROOT/web
MANIFEST=$APP_ROOT/.rooms-manifest
DRY_RUN=${DRY_RUN:-}

# "md5 key" lines for every file under $1, keys prefixed with $2
md5list() {
  [ -d "$1" ] || return 0
  if command -v md5sum >/dev/null 2>&1; then (cd "$1" && find . -type f ! -name '*.deploy-tmp' -exec md5sum {} +)
  else (cd "$1" && find . -type f ! -name '*.deploy-tmp' -exec md5 -r {} +); fi |
    awk -v p="$2" '{ h = $1; sub(/^[0-9a-f]+ +/, ""); sub(/^\.\//, ""); print h " " p "/" $0 }'
}

own() { if [ -z "$DRY_RUN" ] && id eyeconic >/dev/null 2>&1; then chown -R eyeconic:eyeconic "$@"; fi; }

# merge_tree <incoming dir> <live dir> <manifest key prefix>
merge_tree() {
  src=$1 dst=$2 key=$3
  [ -d "$src" ] || return 0
  w=$(mktemp -d)
  md5list "$src" "$key" > "$w/new"
  md5list "$dst" "$key" > "$w/live"
  touch "$MANIFEST"
  # decide per incoming file; print the actions, then the updated manifest after a "--" line
  awk -v M="$MANIFEST" -v L="$w/live" '
    BEGIN {
      while ((getline line < M) > 0) { h = line; sub(/ .*/, "", h); k = line; sub(/^[^ ]+ /, "", k); man[k] = h; order[++n] = k }
      while ((getline line < L) > 0) { h = line; sub(/ .*/, "", h); k = line; sub(/^[^ ]+ /, "", k); live[k] = h }
    }
    {
      h = $1; k = $0; sub(/^[^ ]+ /, "", k)
      if (!(k in live))        { act = "copy" }
      else if (live[k] == h)   { act = "same" }
      else if ((k in man) && live[k] == man[k]) { act = "copy" }
      else                     { act = "keep" }
      print act " " k
      if (act != "keep") { if (!(k in man)) order[++n] = k; man[k] = h }
    }
    END { print "--"; for (i = 1; i <= n; i++) if (order[i] in man && !(order[i] in seen)) { seen[order[i]] = 1; print man[order[i]] " " order[i] } }
  ' "$w/new" > "$w/plan"
  sed '/^--$/,$d' "$w/plan" | while IFS= read -r line; do
    act=${line%% *}; rel=${line#* }; rel=${rel#"$key"/}
    case $act in
      copy)
        echo "room file: $key/$rel"
        if [ -z "$DRY_RUN" ]; then
          mkdir -p "$(dirname "$dst/$rel")"
          cp "$src/$rel" "$dst/$rel.deploy-tmp" && mv "$dst/$rel.deploy-tmp" "$dst/$rel"
        fi ;;
      keep) echo "kept $key/$rel" ;;
    esac
  done
  if [ -z "$DRY_RUN" ]; then
    sed '1,/^--$/d' "$w/plan" > "$MANIFEST.tmp" && mv "$MANIFEST.tmp" "$MANIFEST"
    own "$dst"
  fi
  rm -rf "$w"
}

# merge_rooms <incoming dir holding dist/studio/rooms and/or studio/rooms>
merge_rooms() {
  in=$1
  [ -d "$in/dist/studio/rooms" ] || [ -d "$in/studio/rooms" ] || return 0
  if [ -z "$DRY_RUN" ]; then
    mkdir -p "$APP_ROOT/backups"
    set --
    [ -d "$APP/public/studio/rooms" ] && set -- "$@" web/public/studio/rooms
    [ -d "$APP_ROOT/studio/rooms" ] && set -- "$@" studio/rooms
    if [ $# -gt 0 ]; then
      tar -czf "$APP_ROOT/backups/rooms-$(date +%Y%m%d-%H%M%S).tgz" -C "$APP_ROOT" "$@"
      ls -1t "$APP_ROOT/backups"/rooms-*.tgz | tail -n +6 | while IFS= read -r old; do rm -f "$old"; done
    fi
  fi
  merge_tree "$in/dist/studio/rooms" "$APP/public/studio/rooms" web/public/studio/rooms
  merge_tree "$in/studio/rooms" "$APP_ROOT/studio/rooms" studio/rooms
  if [ -z "$DRY_RUN" ] && [ -f "$MANIFEST" ]; then own "$MANIFEST"; fi
}

if [ "${1:-}" = merge ]; then merge_rooms "$2"; exit 0; fi

T=$APP/.incoming
rm -rf "$T"; mkdir -p "$T"
tar -xf - -C "$T" --no-same-owner
if [ ! -f "$T/dist/index.html" ] || [ ! -f "$T/dist-server/server.mjs" ]; then echo "bad archive"; rm -rf "$T"; exit 1; fi
merge_rooms "$T"
cd "$APP"
rm -rf dist.prev dist-server.prev
mv dist dist.prev; mv dist-server dist-server.prev
mv "$T/dist" dist; mv "$T/dist-server" dist-server; rm -rf "$T"
chown -R eyeconic:eyeconic dist dist-server
systemctl restart eyeconic-studio
sleep 3
if curl -fs -o /dev/null http://127.0.0.1:4010/healthz; then
  echo "deployed $(date -Is)"
else
  echo "health check failed: rolling back"
  rm -rf dist dist-server; mv dist.prev dist; mv dist-server.prev dist-server
  systemctl restart eyeconic-studio
  exit 1
fi
