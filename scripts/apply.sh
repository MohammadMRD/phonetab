#!/bin/sh
# apply.sh <Tinydroid's source tree>: put the changes in runtime/ into it
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
cd "$1"
for p in "$here"/runtime/patches/*.patch "$here"/runtime/java/*.patch; do git apply "$p"; done
for f in "$here"/runtime/core/*.rs; do case $f in */mic.rs|*/sense.rs|*/camera.rs|*/film.rs) cp "$f" core/src/fw/;; *) cp "$f" core/src/;; esac; done
cp "$here"/runtime/core/jit/*.rs core/src/a64/jit/
cp "$here"/runtime/tools/*.mjs tools/
cp "$here"/runtime/java/*.java java/tinydroid/
cp "$here"/runtime/src/*.rs web/src/
cp "$here"/runtime/web/build.rs web/
cp "$here"/runtime/www/*.js web/www/
