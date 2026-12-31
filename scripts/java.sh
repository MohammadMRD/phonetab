#!/bin/sh
# java.sh <Tinydroid's source tree>: build Tinydroid's Java part and home screen with the changes in runtime/java/ and put it into the packs in dist/ (DIST names another folder).
# The build workflow makes the packs with Google's SDK for Android 11. This does without: the classes to compile against are taken out of the packs themselves.
# Needs javac, python3 and Android's build tools (BT) with a platform's android.jar (LIB), which only the public classes are looked up in.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
dist=${DIST:-$here/dist}
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
export BT=${BT:-$sdk/build-tools/35.0.0} LIB=${LIB:-$sdk/platforms/android-34/android.jar} TOOLS=/nonexistent
[ -f "$dist/packs.json" ] || { echo "No packs in $dist: run scripts/fetch.sh first" >&2; exit 1; }
cd "$1"
for p in "$here"/runtime/java/*.patch; do git apply -R --check "$p" 2>/dev/null || git apply "$p"; done
cp "$here"/runtime/java/*.java java/tinydroid/
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
# the files of the packs (their format: tools/mkpack.py)
python3 -I - "$dist" "$t/img" <<'P'
import os, sys, struct, zlib, json
src, out = sys.argv[1:3]
packs = [open(os.path.join(src, p['file']), 'rb').read() for p in json.load(open(os.path.join(src, 'packs.json')))['packs']]
s = packs[0]; assert s[:4] == b'MPK1'
files, blocks, n = struct.unpack_from('<III', s, 4)
ix = zlib.decompress(s[16:16 + n], -15); tab = struct.unpack_from('<%dI' % (2 * blocks), s, 16 + n); base = 16 + n + 8 * blocks
def block(i, want):
    at, x = tab[2 * i], tab[2 * i + 1]; k = x >> 20; b = packs[k][(base if k == 0 else 0) + at:][:x & 0xfffff]
    return b if len(b) == want else zlib.decompress(b, -15)
o = 0
for _ in range(files):
    l, = struct.unpack_from('<H', ix, o); p = out + ix[o + 2:o + 2 + l].decode(); o += 2 + l
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if ix[o] == 1:
        l, = struct.unpack_from('<H', ix, o + 1)
        if not os.path.lexists(p): os.symlink(ix[o + 3:o + 3 + l].decode(), p)
        o += 3 + l; continue
    size, first = struct.unpack_from('<II', ix, o + 1); o += 9
    with open(p, 'wb') as f:
        for j in range((size + 32767) >> 15): f.write(block(first + j, min(32768, size - (j << 15))))
P
python3 -I tools/dev/dexstub.py "$t/fwstubs.jar" "$t"/img/system/framework/classes*.dex
STUBS=$t/fwstubs.jar bash java/build.sh "$t/tinydroid.dex"
python3 -I tools/arrange.py "$t/tinydroid.dex"
# the home screen is an app of its own (its script asks for GNU's realpath, which a Mac does not have)
mkdir "$t/bin"; printf '#!/bin/sh\necho "$2"\n' > "$t/bin/realpath"; chmod +x "$t/bin/realpath"
PATH=$t/bin:$PATH RELEASE=1 PF=$LIB KEY=$t/key bash tests/apk.sh apps/home "$t/img/system/app/home.apk" "$t/tinydroid-api.jar"
# mkpack adds these itself
rm "$t/img/system/framework/tinydroid.dex"; mv "$t"/img/system/framework/classes-*.idx "$t/"; mkdir "$t/apps" "$t/out"
apps=$(python3 -I -c "import json, sys; print(' '.join(a.split('/')[-1][:-4] for a in json.load(open(sys.argv[1]))['apps']))" "$dist/packs.json")
set --; for a in $apps; do mv "$t/img/system/app/$a.apk" "$t/apps/"; set -- "$@" "$a=$t/apps/$a.apk"; done
# microG's own file of defaults for a system: with it the device registers with Google when an app asks for push messages, without a visit to microG's settings.
# It says nothing as long as microG is not installed.
printf '%s\n' "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>" '<map><boolean name="checkin_enable_service" value="true" /><boolean name="gcm_enable_mcs_service" value="true" /></map>' > "$t/img/system/etc/microg.xml"
python3 -I tools/mkpack.py "$t/img" "$t/tinydroid.dex" "$t"/classes-*.idx "$t/out" "$@"
cp "$t"/out/*.pack "$t/out/packs.json" "$dist/"
echo "$dist has the new packs"
