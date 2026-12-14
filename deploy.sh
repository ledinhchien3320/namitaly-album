#!/usr/bin/env bash
# Build and publish to the gh-pages branch (GitHub Pages serves it a minute later).
# Old asset files are kept: a browser still holding yesterday's index.html must find the scripts it names,
# otherwise the page loads its colours but never runs (a blank page).
set -euo pipefail
cd "$(dirname "$0")"
npx tsc -p tsconfig.json
npx vite build
touch dist/.nojekyll
tmp=$(mktemp -d)
git clone -q --depth 1 --branch gh-pages https://github.com/ledinhchien3320/namitaly-album "$tmp" 2>/dev/null || git -C "$tmp" init -q -b gh-pages
mkdir -p "$tmp/assets"
cp -r dist/. "$tmp"
cd "$tmp"
git add -A
git -c user.name="Namitaly Studio" -c user.email="ledinhchien3320@users.noreply.github.com" commit -qm "Deploy site" || true
git -c push.negotiate=true push -q https://github.com/ledinhchien3320/namitaly-album HEAD:gh-pages
rm -rf "$tmp"
