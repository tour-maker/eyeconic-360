#!/bin/zsh
# Run the data-writing admin tests in a throwaway copy, so real data, images and leads are never touched.
#   tests/in-copy.sh admin-v3 admin admin-bulk ...
set -e
ROOT=${0:A:h:h}; C=$(mktemp -d -t eye-copy)
rsync -a --exclude node_modules --exclude .git --exclude dist --exclude leads "$ROOT/" "$C/"
ln -s "$ROOT/web/node_modules" "$C/web/node_modules"
cd "$C/web"; AI_IMAGE_MOCK=${MOCK:-} LEADS_DIR="$C/leads" npx vite --port 5181 --strictPort > "$C/dev.log" 2>&1 & 
PID=$!
for i in {1..40}; do curl -s -o /dev/null localhost:5181/admin && break; sleep 0.5; done
cd "$C"; set +e
for t in "$@"; do echo "== $t"; node "tests/$t.mjs" http://localhost:5181 2>&1 | tail -14; done
pkill -P $PID; kill $PID 2>/dev/null
cp "$C"/screenshots/admin-3[0-9]*.png "$ROOT/screenshots/" 2>/dev/null
[[ -n "$C" && "$C" == *eye-copy* ]] && rm -rf -- "$C"
