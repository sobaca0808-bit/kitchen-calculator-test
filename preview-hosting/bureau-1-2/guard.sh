#!/usr/bin/env bash
set -euo pipefail
list="$(mktemp)"
trap 'rm -f "$list"' EXIT
repo="repos/$GITHUB_REPOSITORY"
gh api "$repo/deployments?environment=github-pages&per_page=50" --jq '.[] | [.id,.sha] | @tsv' > "$list"
while read -r id sha; do
  states="$(gh api "$repo/deployments/$id/statuses?per_page=100" --jq '.[].state')"
  if grep -Fxq success <<<"$states"; then
    test "$sha" = 78caca783bee5bc525c7e58ac820c4a0b4d3b417
    exit 0
  fi
done < "$list"
exit 1
