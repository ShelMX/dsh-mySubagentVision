#!/usr/bin/env bash
# Проверка после установки: то, что обещает README.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

fail() { echo "FAIL: $*" >&2; exit 1; }

command -v node >/dev/null || fail "node not found (need >= 22.15)"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a<22 || (a===22 && b<15)) process.exit(1)' \
  || fail "node >= 22.15 required, got $(node --version)"
command -v python3 >/dev/null || fail "python3 not found"

node --check index.js
node --check client.js
npm test

python3 scripts/repo_secret_scan.py . >/dev/null
python3 scripts/repo_secret_scan.py . | tail -1

R1="Р"; R2="Т"; R3="Х"
bad=$(grep -rInE "(${R1}${R2}${R3}|RT${X:-X}|стан${C:-ц}|/home/${U:-user}|/Us${E:-ers/}|rent${S:-server}|vps${A:-admin})" \
  --exclude-dir=.git --exclude-dir=node_modules . || true)
if [ -n "$bad" ]; then
  echo "$bad"
  fail "internal platform names found"
fi

grep -q '^## \[Unreleased\]' CHANGELOG.md || fail "CHANGELOG has no [Unreleased]"
version=$(node -p "require('./package.json').version")
grep -q "^## \[$version\]" CHANGELOG.md || fail "CHANGELOG has no [$version]"

echo "OK: verify passed"
