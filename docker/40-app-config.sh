#!/bin/sh
# Generates /usr/share/nginx/html/config.js from environment variables at container start.
# Runs from /docker-entrypoint.d/ (nginx image). POSIX sh — works in BusyBox.
#
# Only the whitelisted keys below are exposed (they mirror CONFIG_KEYS in src/lib/config.ts).
# Values are JSON-string-escaped: backslashes, double quotes, "</" (so a value can never close
# the <script> tag) and control characters (newlines are dropped).
set -eu

OUT="${APP_CONFIG_PATH:-/usr/share/nginx/html/config.js}"

esc() {
  # shellcheck disable=SC2039
  printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's#</#<\\/#g'
}

kv() {
  key="$1"
  eval "val=\${$key:-}"
  printf '  %s: "%s",\n' "$key" "$(esc "$val")"
}

{
  echo '// Generated at container start from environment variables (docker/40-app-config.sh).'
  echo 'window.__APP_CONFIG__ = {'
  kv DATA_MODE
  kv ARCGIS_PORTAL_URL
  kv ARCGIS_CLIENT_ID
  kv ARCGIS_POI_LAYER_URL
  kv ARCGIS_PUBLIC_LAYER_URL
  kv ARCGIS_SUBMIT_LAYER_URL
  kv ARCGIS_API_KEY
  kv SURVEY123_URL
  kv MANAGER_DEMO_PASSCODE
  kv DEFAULT_BASEMAP
  kv REFRESH_INTERVAL_SEC
  echo '};'
} > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"

mode="${DATA_MODE:-}"
if [ -z "$mode" ]; then
  if [ -n "${ARCGIS_PUBLIC_LAYER_URL:-}" ]; then mode="arcgis (auto)"; else mode="demo (auto)"; fi
fi
echo "[salam-baghdad] config.js written — data mode: $mode; public layer: ${ARCGIS_PUBLIC_LAYER_URL:-<none>}; submit layer: ${ARCGIS_SUBMIT_LAYER_URL:-<none>}; manager layer: ${ARCGIS_POI_LAYER_URL:-<none>}; client id: ${ARCGIS_CLIENT_ID:+<set>}${ARCGIS_CLIENT_ID:-<none>}"
