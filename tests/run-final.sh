#!/bin/bash
# Final test run with a PASS/FAIL table; exits non-zero on any failure.
#   tests/run-final.sh [baseUrl]        local suite (default http://localhost:4300; the visitor tests cover their sizes:
#                                       390x844, 844x390, 768x1024, 1024x768, 1440x900), then admin tests in throwaway
#                                       copies, then DB tests when TEST_DATABASE_URL is set (local test DB, reset each time)
#   tests/run-final.sh live <url>       the live tests in tests/live against <url> (real test leads, cleaned up at the end)
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd); mkdir -p test-output/final
NAMES=(); RESULTS=(); FAILED=0
run() {   # run <label> <command...>: output to test-output/final/<label>.log, last lines on screen
  local label=$1; shift
  local log="test-output/final/${label//[^A-Za-z0-9_.-]/_}.log"
  echo "== $label"
  "$@" > "$log" 2>&1; local rc=$?
  tail -6 "$log" | sed 's/^/   /'
  NAMES+=("$label"); if [ $rc -eq 0 ]; then RESULTS+=(PASS); else RESULTS+=(FAIL); FAILED=1; fi
}
skip() { echo "== $1 (skipped: $2)"; NAMES+=("$1"); RESULTS+=("SKIP"); }
summary() {
  echo; printf '%-34s %s\n' TEST RESULT; printf '%-34s %s\n' ---- ------
  for i in "${!NAMES[@]}"; do printf '%-34s %s\n' "${NAMES[$i]}" "${RESULTS[$i]}"; done
  echo; echo "logs: test-output/final/"
  exit $FAILED
}

if [ "$1" = "live" ]; then
  URL=${2:?usage: tests/run-final.sh live <url>}
  run "live/e2e" node tests/live/e2e.mjs "$URL"
  run "live/offline-sync" node tests/live/offline-sync.mjs "$URL"
  run "live/ai-switch" node tests/live/ai-switch.mjs "$URL" ${EXPECT_AI_ON:+--expect-on}
  run "live/admin-live (cleanup)" node tests/live/admin-live.mjs "$URL"
  summary
fi

BASE=${1:-http://localhost:4300}
curl -s -o /dev/null -m 10 "$BASE/" || { echo "Nothing answers at $BASE (start the built site first, e.g. npx vite preview --port 4300)"; exit 2; }
for t in smoke-ui room-mobile room-column compare-menu flow site custom rotate names-shared layouts generate-preview own-photo-ai earlier-ui retry layout-rules finish categories-independent history-view demo-real reload-keep; do
  if [ -f "tests/$t.mjs" ]; then run "$t" node "tests/$t.mjs" "$BASE"; else skip "$t" missing; fi
done
run "offline (built site)" node tests/offline.mjs
run "category-sweep (5 sizes)" node tests/category-sweep.mjs "$BASE" phone-390,phone-844x390,tablet-768,tablet-1024,desktop-1440
for t in versions multi-change sync; do
  if [ -f "tests/$t.mjs" ]; then run "$t" node "tests/$t.mjs" "$BASE"; else skip "$t" "not written yet"; fi
done
# admin tests write data: each group in its own throwaway copy (in-copy.sh always exits 0, so read its output)
admin() { local out; out=$("$@" 2>&1); echo "$out"; ! grep -qE 'Problems:|[0-9]+ problems|✗|Error:|Run this through' <<<"$out"; }
run "admin (admin v3 review layout floor colours bars ai-switch history)" admin zsh tests/in-copy.sh admin admin-v3 admin-review admin-layout admin-floor admin-colours admin-bars admin-ai-switch admin-history
run "admin-bulk (MOCK=1)" env MOCK=1 zsh -c 'out=$(zsh tests/in-copy.sh admin-bulk 2>&1); echo "$out"; ! grep -qE "Problems:|[0-9]+ problems|✗|Error:" <<<"$out"'
if [ -f tests/admin-leads-delete.mjs ]; then run "admin-leads-delete" admin zsh tests/in-copy.sh admin-leads-delete; else skip admin-leads-delete missing; fi
# database tests: only on a local test database, reset before each
DBT=(db-leads db-leads-delete db-sync db-roundtrip history rooms generate zones prompt db-designs catalogue-publish)
if [ -n "$TEST_DATABASE_URL" ]; then
  for t in "${DBT[@]}"; do
    [ -f "tests/$t.mjs" ] || { skip "$t" missing; continue; }
    node tests/live/testdb-reset.mjs > test-output/final/reset-$t.log 2>&1 || { NAMES+=("$t"); RESULTS+=("FAIL (db reset)"); FAILED=1; cat test-output/final/reset-$t.log; continue; }
    run "$t" env DATABASE_URL="$TEST_DATABASE_URL" node "tests/$t.mjs"
  done
else
  for t in "${DBT[@]}"; do [ -f "tests/$t.mjs" ] && skip "$t" "TEST_DATABASE_URL not set"; done
fi
summary
