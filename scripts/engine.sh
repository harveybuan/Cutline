#!/bin/bash
# Builds the editing engine and prints where it is. It has its own dependencies and build folder,
# so it never slows down or changes a build of the app.
set -eu
cd "$(dirname "$0")/.."
bash scripts/filmcraft.sh
target="${ENGINE_TARGET_DIR:-${BUILD:-$PWD/.build}/target-engine}"
CARGO_TARGET_DIR="$target" cargo build --release --locked --manifest-path engine/Cargo.toml >&2
echo "$target/release/cutline-engine"
