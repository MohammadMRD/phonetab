#!/bin/sh
# build.sh: build the program of the runtime in Docker and put it into dist/: Tinydroid from the commit that build.yml names, with the changes in runtime/.
# The packs with Android and the apps stay as they are. They need a Linux on x86-64 and Google's packages, and come from the build workflow (scripts/fetch.sh).
# Sources and what was compiled stay in the volume phonetab-build, so only the first run is long.
set -eu
cd "$(dirname "$0")/.."
[ -f dist/packs.json ] || scripts/fetch.sh
ref=$(sed -n 's/^ *TINYDROID_REF: \([0-9a-f]*\).*/\1/p' .github/workflows/build.yml)
flags=$(sed -n 's/^ *CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS: *//p' .github/workflows/build.yml)
docker build -t phonetab-build - <<'D'
FROM rust:1-slim-trixie
RUN apt-get update -q && apt-get install -yq --no-install-recommends ca-certificates git clang lld llvm && rustup target add wasm32-unknown-unknown
D
rm -rf dist.new && mkdir dist.new
docker run --rm -e REF="$ref" -e CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$flags" -v phonetab-build:/work -v "$PWD:/repo:ro" -v "$PWD/dist.new:/out" phonetab-build sh -euc '
  export CARGO_HOME=/work/cargo AR_wasm32_unknown_unknown=llvm-ar
  mkdir -p /work/tinydroid; cd /work/tinydroid
  [ -d .git ] || { git init -q; git remote add origin https://github.com/zhinea/tinydroid.git; }
  git cat-file -e "$REF" 2>/dev/null || git fetch -q --depth 1 origin "$REF"
  git checkout -qf "$REF"
  sh /repo/scripts/apply.sh "$PWD"
  cargo build --release -p tinydroid-web --target wasm32-unknown-unknown
  cp target/wasm32-unknown-unknown/release/tinydroid_web.wasm /out/tinydroid.wasm
  cp web/www/*.js /out/
'
mv dist.new/* dist/ && rmdir dist.new
echo "dist/ has the new program"
