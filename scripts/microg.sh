#!/bin/sh
# microg.sh: fetch microG, the free stand-in for Google's services, and put what apps need of it into dist/microg/. The page offers it as a switch; nobody loads it before.
# Left out are its native libraries, maps and most of its models: that is three quarters of it.
set -eu
cd "$(dirname "$0")/.."
from=https://github.com/microg/GmsCore/releases/download/v0.3.19.252432
[ -f dist/packs.json ] || { echo "There is no runtime in dist/: make fetch" >&2; exit 1; }
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
get() { curl -fsSL --retry 3 -o "$t/$2" "$from/$1"; echo "$3  $t/$2" | shasum -a 256 -c - >/dev/null || { echo "$1 is not the file that was expected" >&2; exit 1; }; }
get com.google.android.gms-252432038.apk gms.apk 9538d04e2a9dec0d4bc6bf1fdc6f10fa1d538633b5c2bef828f4225ab3fe2390
get com.android.vending-85222538.apk store.apk 8d4cd000ea32321e6a26f5aa81781d38f9a245420a46061122564b7d284fc82e
zip -qd "$t/gms.apk" 'lib/*' 'assets/*/*' 'assets/style-*' 'assets/*.onnx' 'assets/sprites*'
mkdir -p dist/microg
mv "$t/gms.apk" "$t/store.apk" dist/microg/
ls -l dist/microg
