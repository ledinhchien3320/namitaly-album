#!/usr/bin/env bash
# Build and publish to the gh-pages branch (GitHub Pages serves it a minute later).
set -euo pipefail
cd "$(dirname "$0")"
npx tsc -p tsconfig.json
npx vite build
touch dist/.nojekyll
tmp=$(mktemp -d)
cp -r dist/. "$tmp"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="Namitaly Studio" -c user.email="ledinhchien3320@users.noreply.github.com" commit -qm "Deploy site"
git push -qf https://github.com/ledinhchien3320/namitaly-album gh-pages
rm -rf "$tmp"
