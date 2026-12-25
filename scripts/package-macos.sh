#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
: "${CARGO_TARGET_DIR:=$PWD/target}"
export CARGO_TARGET_DIR
# Keep the names of this Mac's folders out of the app that other people download.
# Folder names can contain spaces, so the flags are separated by a control character.
sep=$'\x1f'
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=/home${sep}--remap-path-prefix=$PWD=/cutline${sep}--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
if [ "${SKIP_FRONTEND:-0}" != 1 ]; then (cd frontend && corepack yarn build); fi
bash tests/shell.sh
frontend/node_modules/.bin/tauri build --bundles app --config '{"build":{"beforeBuildCommand":""}}'
bundle="$CARGO_TARGET_DIR/release/bundle/macos/Cutline.app"
test -x "$bundle/Contents/MacOS/cutline"
mkdir -p dist
ditto "$bundle" dist/Cutline.app
codesign --force --deep --sign - dist/Cutline.app
codesign --verify --deep --strict dist/Cutline.app
