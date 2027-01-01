#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
: "${CARGO_TARGET_DIR:=$PWD/target}"
export CARGO_TARGET_DIR
# Keep the names of this Mac's folders out of the app that other people download.
# Folder names can contain spaces, so the flags are separated by a control character.
sep=$'\x1f'
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=/home${sep}--remap-path-prefix=$PWD=/cutline${sep}--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
engine="$(bash scripts/engine.sh)"
if [ "${SKIP_FRONTEND:-0}" != 1 ]; then (cd frontend && corepack yarn build); fi
bash tests/shell.sh
frontend/node_modules/.bin/tauri build --bundles app --config '{"build":{"beforeBuildCommand":""}}'
bundle="$CARGO_TARGET_DIR/release/bundle/macos/Cutline.app"
test -x "$bundle/Contents/MacOS/cutline"
mkdir -p dist
ditto "$bundle" dist/Cutline.app
# The editing engine sits beside the app's own program, which starts it from there.
cp "$engine" dist/Cutline.app/Contents/MacOS/cutline-engine
mkdir -p dist/Cutline.app/Contents/Resources/Licenses
cp LICENSE engine/LICENSE-FILMCRAFT engine/THIRD-PARTY.md dist/Cutline.app/Contents/Resources/Licenses/
cp src-tauri/src/modules/live/yamnet/NOTICE dist/Cutline.app/Contents/Resources/Licenses/YAMNET-NOTICE
cp engine/models/edgetam/LICENSE dist/Cutline.app/Contents/Resources/Licenses/EDGETAM-LICENSE
cp engine/models/yolox/LICENSE dist/Cutline.app/Contents/Resources/Licenses/YOLOX-LICENSE
cp engine/models/span/LICENSE dist/Cutline.app/Contents/Resources/Licenses/UPSCALING-LICENSE
cp engine/craft-trace/LICENSE-MIT dist/Cutline.app/Contents/Resources/Licenses/CRAFT-TRACE-LICENSE
codesign --force --sign - dist/Cutline.app/Contents/MacOS/cutline-engine
codesign --force --deep --sign - dist/Cutline.app
codesign --verify --deep --strict dist/Cutline.app
