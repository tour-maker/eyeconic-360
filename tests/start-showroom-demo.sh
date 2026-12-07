#!/usr/bin/env bash
# Showroom demo for manual testing (LOCAL ONLY): an in-memory Postgres (PGlite) on 5440 + the app on 0.0.0.0:4400 with
# FEATURE_SHOWROOMS=1, then the demo data (tests/showroom-demo.mjs). Nothing is kept: stop with Ctrl+C and it is gone.
#   cd web && npm run build && npm run build:server && cd ..
#   ADMIN_PASSWORD=some-throwaway-password tests/start-showroom-demo.sh
# Optional: SURAT_PASSWORD, DEMO_PASSWORD (showroom admin logins), APP_PORT (4400), PG_PORT (5440).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ADMIN_PASSWORD:?Set ADMIN_PASSWORD to a throwaway password for this demo}"
APP_PORT="${APP_PORT:-4400}"; PG_PORT="${PG_PORT:-5440}"
[ -f web/dist-server/server.mjs ] || { echo "Build first: cd web && npm run build && npm run build:server"; exit 1; }
for p in "$APP_PORT" "$PG_PORT"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $p is in use."; exit 1; fi
done

pids=()
cleanup() { for p in "${pids[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

wait_for() { # url-or-port, label
  for _ in $(seq 1 60); do
    if lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  echo "$2 did not start."; exit 1
}

node tests/pglite-server.mjs "$PG_PORT" & pids+=($!)
wait_for "$PG_PORT" "PGlite"
(cd web && PUBLISH_CATALOGUE=0 FEATURE_SHOWROOMS=1 HOST=0.0.0.0 PORT="$APP_PORT" ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  DATABASE_URL="postgres://postgres:postgres@127.0.0.1:$PG_PORT/postgres" exec node dist-server/server.mjs) & pids+=($!)
wait_for "$APP_PORT" "The app"
sleep 1
node tests/showroom-demo.mjs "http://localhost:$APP_PORT"
LAN=$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)
[ -n "$LAN" ] && echo "  On your network: http://$LAN:$APP_PORT/admin"
echo "Running. Ctrl+C stops both (the demo data is in memory only)."
wait
