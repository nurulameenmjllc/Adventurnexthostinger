#!/usr/bin/env bash
# Probes the live site from the outside: the backend health endpoint, the home
# page and the bundle it points at, and one public API query. It installs
# nothing, so a run costs at most one GitHub Actions minute.
#
# Usage: bash scripts/uptime-probe.sh [base-url]
# Default base: https://www.adventurnext.com
set -uo pipefail

site=${1:-https://www.adventurnext.com}
site=${site%/}
failures=0

fail() {
  printf 'FAIL: %s\n' "$*"
  failures=$((failures + 1))
}

pass() { printf 'ok: %s\n' "$*"; }

# Two retries: one dropped connection is not an outage, and a real outage still
# finishes inside the job's five-minute timeout.
curl_site() { curl -sS --max-time 15 --retry 2 --retry-delay 5 "$@"; }

headers=$(mktemp)
page=$(mktemp)
trails=$(mktemp)
trap 'rm -f "$headers" "$page" "$trails"' EXIT

echo "Probing $site"

# 1. The backend: a real query behind /api/health, not just a 200.
#    The deep check also reports the last backup. A healthy site with no backup
#    is a silent data-loss risk, so the record must be fresh and automatic:
#    a timer run ("cron") or the traffic catch-up ("catch-up") that stands in
#    when this host never fires the timer. A manual-only record, a missing
#    record, or a stale one fails the probe, because none of them proves the
#    daily backup runs by itself.
if health=$(curl_site -f "$site/api/health?deep=1" 2>&1); then
  echo "$health"
  if grep -q '"ok":true' <<<"$health" && grep -q '"db":"ok"' <<<"$health"; then
    pass "health endpoint reports ok and db ok"
  else
    fail "health endpoint did not report ok and db ok"
  fi
  if printf '%s' "$health" | python3 -c '
import json, sys
data = json.load(sys.stdin)
backup = data.get("backup") or {}
print("backup:", backup)
assert backup.get("at") is not None, "no backup has ever succeeded"
assert backup.get("stale") is False, "last backup is stale (48h or more)"
assert backup.get("source") in ("cron", "catch-up"), "last backup was not automatic (source=%r)" % backup.get("source")
'; then
    pass "daily backup ran automatically and is fresh"
  else
    fail "daily backup is missing, stale, or manual only — automatic backup not proved"
  fi
else
  fail "health endpoint did not answer"
fi

# 2. The page people load. A Worker that answers 200 with an empty or broken
#    shell is down for every visitor, so the head, the mount point and the first
#    bundle are checked, and the bundle has to come back as JavaScript.
code=$(curl_site -D "$headers" -o "$page" -w '%{http_code}' "$site/") || code=000
echo "home HTTP $code"
if [ "$code" = "200" ] && grep -qi '^content-type: text/html' "$headers" && grep -q 'id="root"' "$page"; then
  bundle=$(grep -oE '/assets/[^"]*\.js' "$page" | head -n 1)
  if [ -n "$bundle" ]; then
    echo "bundle $bundle"
    type=$(curl_site -o /dev/null -w '%{content_type}' "$site$bundle") || type=""
    echo "bundle content-type $type"
    if grep -qi 'javascript' <<<"$type"; then
      pass "home page and its bundle"
    else
      fail "bundle did not come back as JavaScript"
    fi
  else
    fail "no bundle in the home page"
  fi
else
  fail "home page did not return the app shell"
fi

# 3. One public query, so a 200 whose body is an error page or an SPA fallback
#    still fails the run. It reads the whole library and takes about 15s live, so
#    it gets its own longer limit instead of being called an outage.
if curl_site --max-time 60 -f "$site/api/public/trails" -o "$trails" 2>/dev/null; then
  head -c 300 "$trails"
  echo
  if python3 - "$trails" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf8"))
assert isinstance(data.get("items"), list), "items is not a list"
assert isinstance(data.get("regions"), list), "regions is not a list"
# A db.batch whose results slipped out of order can still return two lists, so
# each element must carry the fields the client reads.
assert all(isinstance(region, str) for region in data["regions"]), "regions entries are not strings"
assert all(
    isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("name"), str)
    for item in data["items"]
), "items entries are not trails"
# An empty library is legitimate only after an admin cleared it or the database
# has not been seeded yet; otherwise it is a regression.
assert data["items"], "no trails returned"
print(len(data["items"]), "trails in", len(data["regions"]), "regions")
PY
  then
    pass "public trails query"
  else
    fail "public trails query returned an unexpected body"
  fi
else
  fail "public trails query did not answer"
fi

if [ "$failures" -ne 0 ]; then
  printf '%s check(s) failed\n' "$failures"
  exit 1
fi
echo "All checks passed"
