#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/node-v24/bin:/usr/bin:/bin"
base="${PROBE_BASE:-$HOME/tailwind4-ubuntu-probe}"
fixture=docs/audits/2026-11-01/tailwind4-ubuntu/reproduce
repo="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ ! -f "$repo/vendor/glib/PATCH.md" ]]; then
  repo="$(cd "$(dirname "$0")/../../../../.." && pwd)"
fi
# Preserve the Cargo patch's relative path when staging on native Linux.
stage="$(mktemp -d "$base/tauri-source.XXXXXXXX")"
mkdir -p "$stage/$fixture" "$stage/vendor"
cp -R "$repo/vendor/glib" "$stage/vendor/"
cp -R "$repo/$fixture/tauri" "$stage/$fixture/"
cd "$stage/$fixture/tauri"
# Embed only static test assets, never the npm tree.
mkdir -p public icons
cp "$repo/src-tauri/icons/icon.png" icons/
cp "$base/fixture/index.html" "$base/fixture/probe.js" "$base/fixture/output.css" public/
export CARGO_TARGET_DIR="$base/tauri-target"
cargo fetch --locked --target "$(rustc -vV | sed -n 's/^host: //p')"
cargo build --frozen -j 4
