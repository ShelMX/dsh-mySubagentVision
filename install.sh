#!/usr/bin/env bash
# Install dsh-mySubagentVision into a DSH profile (symlink + bundle registration).
# Usage: bash install.sh [profile-dir]   (default: ~/.dsh/profiles/desktop)
set -euo pipefail

PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE="${1:-$HOME/.dsh/profiles/desktop}"
PKG_NAME="dsh-mySubagentVision"

[ -d "$PROFILE" ] || { echo "no profile: $PROFILE" >&2; exit 1; }
mkdir -p "$PROFILE/node_modules"
ln -sfn "$PLUGIN_DIR" "$PROFILE/node_modules/$PKG_NAME"

PROFILE="$PROFILE" PKG_NAME="$PKG_NAME" PLUGIN_DIR="$PLUGIN_DIR" node <<'NODE'
const fs = require('fs')
const path = require('path')
const profile = process.env.PROFILE
const pkgName = process.env.PKG_NAME
const file = path.join(profile, 'package.json')
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
pkg.dsh ??= {}
pkg.dsh.profile ??= {}
pkg.dsh.profile.bundles ??= []
if (!pkg.dsh.profile.bundles.includes(pkgName)) pkg.dsh.profile.bundles.push(pkgName)
pkg.dependencies ??= {}
pkg.dependencies[pkgName] = 'link:' + process.env.PLUGIN_DIR
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
NODE

PATCH="$PROFILE/cordis.patch.yml"
if ! grep -q "id: my-subagent-vision" "$PATCH" 2>/dev/null; then
  printf '\n- id: my-subagent-vision\n  name: %s\n  config: {}\n' "$PKG_NAME" >> "$PATCH"
  echo "added row my-subagent-vision to $PATCH"
fi

echo "installed $PKG_NAME -> $PROFILE"
echo "restart the app (client bundle is scanned at startup), then configure it in Plugins."
