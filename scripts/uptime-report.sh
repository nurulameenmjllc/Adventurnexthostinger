#!/usr/bin/env bash
# Keeps one open GitHub issue for one ongoing outage. The issue is the notice:
# creating it emails the people watching the repository, it is not created again
# while the failure continues, and it closes with a note when the site recovers.
# No paid service is used, and no workflow repeat is spent on a reminder.
#
# Usage: bash scripts/uptime-report.sh <success|failure>
# Needs: GH_TOKEN with issues write access, and gh on PATH (both on ubuntu-latest).
set -uo pipefail

result=${1:-failure}
title="Uptime failure: www.adventurnext.com"
server=${GITHUB_SERVER_URL:-https://github.com}
repo=${GITHUB_REPOSITORY:-}
run="${server}/${repo}/actions/runs/${GITHUB_RUN_ID:-}"

if ! command -v gh >/dev/null 2>&1; then
  echo "warning: gh is not installed, so no issue was opened or closed"
  exit 0
fi

# The newest open outage issue, if one exists.
open=$(gh issue list --state open --limit 100 --json number,title \
  --jq '.[] | select(.title | startswith("Uptime failure")) | .number' 2>/dev/null | head -n 1)

if [ "$result" = "success" ]; then
  if [ -n "$open" ]; then
    gh issue close "$open" \
      --comment "The site and its health endpoint answer again, so monitoring is back to normal. Last good run: $run" \
      || echo "warning: could not close issue #$open"
  else
    echo "healthy: no open outage issue"
  fi
  exit 0
fi

if [ -n "$open" ]; then
  # The same outage is already reported. Silence here is the point: no second
  # email for a failure the administrator has already seen.
  echo "ongoing failure already reported in #$open, so no new issue was opened"
  exit 0
fi

gh issue create --title "$title" --body "$(cat <<EOF
The uptime probe failed at $(date -u '+%Y-%m-%d %H:%M UTC').

What it checks: \`/api/health?deep=1\`, the member home page and its bundle,
and the member trails query. The probe signs in as a member with the
MEMBER_COOKIE secret (see scripts/uptime-probe.sh).

Run with the failing step and its output: $run

This issue closes by itself when the site answers again. While it stays
open, no further issues are opened for the same outage.
EOF
)" || echo "warning: could not open the outage issue"
