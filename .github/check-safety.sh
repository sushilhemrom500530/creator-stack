#!/usr/bin/env bash
# Config files run on every developer's computer. In August 2026 one of them was used to
# download and run hidden code, so CI refuses that pattern and committed .env files.
set -u
cd "$(git rev-parse --show-toplevel)"
bad=0

envs=$(git ls-files | grep -E '(^|/)\.env(\.|$)' | grep -v '\.example$')
if [ -n "$envs" ]; then echo "Secrets files are committed: $envs"; bad=1; fi

configs=$(git ls-files | grep -E '(^|/)([^/]*\.config\.[cm]?[jt]s|\.[a-z]+rc\.[cm]?js|\.vscode/.*|\.husky/.*)$')
while IFS= read -r file; do
  [ -f "$file" ] || continue
  if grep -nE '\beval\b|\batob\b|new Function|Function\(|child_process|base64|\bfetch\(|axios|https?\.get' "$file"; then echo "^ Suspicious code in $file"; bad=1; fi
  if awk 'length > 1000 { found = 1 } END { exit !found }' "$file"; then echo "Very long line, possibly hidden code: $file"; bad=1; fi
done <<< "$configs"

for file in api/package.json ui/package.json; do
  if grep -nE '"(pre|post)?install"|"prepare"' "$file"; then echo "^ Install script in $file"; bad=1; fi
done

[ "$bad" = 0 ] && echo "No problems found."
exit "$bad"
