#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Demo projects are fixtures, never part of a normal installation.
with_demos=false
if [[ "${1:-}" == "--with-demos" && "$#" -eq 1 ]]; then
  with_demos=true
elif [[ "$#" -ne 0 ]]; then
  printf 'Usage: %s [--with-demos]\n' "$0" >&2
  exit 2
fi

bun install --frozen-lockfile
mkdir -p packages/studio/data/projects
if [[ "$with_demos" == true ]]; then
  for name in mohen-demo mohen-v10-visual-reference; do
    dest="packages/studio/data/projects/$name"
    # A project at this path may contain user edits. Never repair or overwrite it.
    if [[ -e "$dest" || -L "$dest" ]]; then
      continue
    fi
    mkdir -p "$dest/vendor"
    cp -R "mohen-demos/$name/." "$dest/"
    cp packages/studio/node_modules/gsap/dist/gsap.min.js "$dest/vendor/gsap.min.js"
  done
fi
bun run build
printf '\nReady. Run bun run studio.\n'
