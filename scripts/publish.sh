#!/bin/sh
# publish.sh [remote]: build the page with the runtime in dist/ and put it on GitHub Pages, from this computer.
# The branch gh-pages holds nothing but the built page, and one commit: each time replaces the one before, so the repository does not grow.
set -eu
cd "$(dirname "$0")/.."
[ -f dist/packs.json ] || { echo "There is no runtime in dist/: make fetch, then make runtime" >&2; exit 1; }
to=$(git remote get-url "${1:-origin}")
npm --prefix web run build
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
cp -R web/dist/. "$t"
touch "$t/.nojekyll"
name=$(git config user.name) mail=$(git config user.email) of=$(git rev-parse --short HEAD)
cd "$t"
git init -q -b gh-pages
git add -A
git -c user.name="$name" -c user.email="$mail" commit -q -m "Publish the page as of $of"
git push -f "$to" gh-pages
