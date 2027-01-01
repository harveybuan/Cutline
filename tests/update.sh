#!/bin/bash
# An update from end to end without GitHub: a small signed app is packed by
# scripts/update-archive.sh with a key made for this run, then offered by a server on this Mac to
# the same updater the app uses, which checks, downloads, verifies and replaces a copy of an app.
# Needs frontend/node_modules. The keys are thrown away at the end.
set -eu
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
tauri=frontend/node_modules/.bin/tauri
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD

# A stand-in with the shape of the real one: program, engine and licences, signed for this Mac.
make_app() {
  mkdir -p "$1/Contents/MacOS" "$1/Contents/Resources/Licenses"
  cat >"$1/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>cutline</string>
<key>CFBundleIdentifier</key><string>studio.cutline.updatetest</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$2</string>
</dict></plist>
PLIST
  cp /usr/bin/true "$1/Contents/MacOS/cutline"
  # Echoes what it is told, so that the test can see it running while the app is replaced.
  cp /bin/cat "$1/Contents/MacOS/cutline-engine"
  cp LICENSE engine/THIRD-PARTY.md "$1/Contents/Resources/Licenses/"
  codesign --force --sign - "$1/Contents/MacOS/cutline-engine" 2>/dev/null
  codesign --force --deep --sign - "$1" 2>/dev/null
}
make_app "$work/new/Cutline.app" 99.0.0
printf '## [99.0.0] - 2027-01-01\n\n- Newer.\n\n## [1.0.0]\n\n- Older.\n' >"$work/CHANGELOG.md"

# Without a key nothing is made.
if CHANGELOG="$work/CHANGELOG.md" bash scripts/update-archive.sh "$work/new/Cutline.app" "$work/none" >/dev/null 2>&1; then
  echo "Packed without a key"
  exit 1
fi
[ ! -e "$work/none/latest.json" ]

"$tauri" signer generate --ci -w "$work/key" >/dev/null 2>&1
"$tauri" signer generate --ci -w "$work/other" >/dev/null 2>&1
# What an app with this key, or with the other one, would be built with.
for name in key other; do
  printf '{"plugins":{"updater":{"pubkey":"%s"}}}' "$(cat "$work/$name.pub")" >"$work/$name.json"
done
pack() {
  TAURI_SIGNING_PRIVATE_KEY_PATH="$work/key" CHANGELOG="$work/CHANGELOG.md" UPDATE_CONFIG="$1" \
    bash scripts/update-archive.sh "$work/new/Cutline.app" "$2" >/dev/null
}
# An update that the app could not check is not made.
if pack "$work/other.json" "$work/wrong" 2>/dev/null; then
  echo "Packed with a key that does not fit the app"
  exit 1
fi
[ ! -e "$work/wrong/latest.json" ]
pack "$work/key.json" "$work/out"
check() { node scripts/verify-update.mjs "$work/$1.json" "$work/out/Cutline_99.0.0_aarch64.app.tar.gz" "$2" 2>/dev/null; }
check key 99.0.0
if check other 99.0.0; then echo "Another key passed"; exit 1; fi
if check key 99.0.1; then echo "Another version passed"; exit 1; fi
cp "$work/out/Cutline_99.0.0_aarch64.app.tar.gz" "$work/kept"
printf x >>"$work/out/Cutline_99.0.0_aarch64.app.tar.gz"
if check key 99.0.0; then echo "A changed file passed"; exit 1; fi
cp "$work/kept" "$work/out/Cutline_99.0.0_aarch64.app.tar.gz"
echo "signature: fits the app's key and version, and nothing else"
tar -tzf "$work"/out/*.app.tar.gz >"$work/list"
grep -qx 'Cutline.app/Contents/MacOS/cutline-engine' "$work/list"
grep -qx 'Cutline.app/Contents/Resources/Licenses/THIRD-PARTY.md' "$work/list"
echo "archive: one Cutline.app with engine and licences, signature intact"

make_app "$work/old/Cutline.app" 1.0.0
UPDATE_TEST="$work" cargo test -p cutline -- --ignored --exact host::update::tests::from_end_to_end --nocapture
