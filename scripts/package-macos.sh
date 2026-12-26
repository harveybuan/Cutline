#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
: "${CARGO_TARGET_DIR:=$PWD/target}"
export CARGO_TARGET_DIR
if [ "${SKIP_FRONTEND:-0}" != 1 ]; then (cd frontend && corepack yarn build); fi
bash tests/shell.sh
frontend/node_modules/.bin/tauri build --bundles app --config '{"build":{"beforeBuildCommand":""}}'
bundle="$CARGO_TARGET_DIR/release/bundle/macos/Cutline.app"
test -x "$bundle/Contents/MacOS/cutline"
mkdir -p dist
ditto "$bundle" dist/Cutline.app
codesign --force --deep --sign - dist/Cutline.app
codesign --verify --deep --strict dist/Cutline.app
