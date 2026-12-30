#!/bin/sh
# fetch.sh: download the bundle of the latest successful build on main into dist/
set -eu
cd "$(dirname "$0")/.."
run=$(gh run list -w build.yml -b main -s success -L 1 --json databaseId -q '.[0].databaseId')
[ -n "$run" ] || { echo "No successful build yet. Start one: gh workflow run build.yml" >&2; exit 1; }
if [ "$(cat dist/.run 2>/dev/null)" = "$run" ]; then echo "dist/ is up to date (run $run)"; exit 0; fi
echo "Downloading the bundle of run $run"
rm -rf dist.new
gh run download "$run" -n phonetab-web -D dist.new
[ -f dist.new/packs.json ] || { echo "The artifact has no packs.json" >&2; exit 1; }
echo "$run" > dist.new/.run
rm -rf dist
mv dist.new dist
