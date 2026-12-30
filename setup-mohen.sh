#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
bun install --frozen-lockfile
for name in mohen-demo mohen-v10-visual-reference; do
  dest="packages/studio/data/projects/$name"
  if [[ ! -d "$dest" ]]; then
    mkdir -p "$dest/vendor"
    cp -R "mohen-demos/$name/." "$dest/"
  fi
  if [[ ! -f "$dest/vendor/gsap.min.js" ]]; then
    mkdir -p "$dest/vendor"
    cp packages/studio/node_modules/gsap/dist/gsap.min.js "$dest/vendor/gsap.min.js"
  fi
done
bun run build
printf '\nReady. Run bun run studio.\n'
