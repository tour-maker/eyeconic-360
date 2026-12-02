#!/bin/sh
# Start Agneya Interior Studio: builds the app if needed, then opens it at http://127.0.0.1:7860
cd "$(dirname "$0")"
if [ ! -f web/dist/index.html ]; then (cd web && npm install && npm run build) || exit 1; fi
( sleep 1; open "http://127.0.0.1:7860/" 2>/dev/null ) &
exec python3 -m http.server 7860 --bind 127.0.0.1 --directory web/dist
