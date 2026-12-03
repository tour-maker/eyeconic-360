#!/bin/zsh
# Import one generated category from imports/<Category> as NOT approved (dry run first, stops if anything is unmatched).
#   tools/import_generated.sh Walls
set -e
ROOT=${0:A:h:h}; CAT=$1; PY=$ROOT/../.venv-ai/bin/python
S=$(mktemp -d -t eye-gen); trap 'rm -rf -- "$S"' EXIT
cp -R "$ROOT/imports/$CAT" "$S/"
cd "$ROOT"
$PY -I tools/import_colour_previews.py "$S" > "tests/dry-runs/generated-$CAT.txt"
tail -2 "tests/dry-runs/generated-$CAT.txt"
grep -q ' 0 unmatched' "tests/dry-runs/generated-$CAT.txt" || { echo "unmatched files: not applied"; exit 1; }
$PY -I tools/import_colour_previews.py "$S" --apply --not-approved | grep -E "Saved|images missing"
