# Source this from the repository root:
#   source scripts/env.sh
# Heavy build caches default to .build/ inside the repository. Set BUILD=/some/path
# before sourcing to keep them on another disk.
BUILD="${BUILD:-$PWD/.build}"
mkdir -p "$BUILD/tmp" "$BUILD/cargo" "$BUILD/target" "$BUILD/yarn"
export BUILD
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$BUILD/target}"
export CARGO_HOME="${CARGO_HOME:-$BUILD/cargo}"
export YARN_CACHE_FOLDER="${YARN_CACHE_FOLDER:-$BUILD/yarn}"
export TMPDIR="$BUILD/tmp"
export NEXT_TELEMETRY_DISABLED=1
export PATH="$PWD/frontend/node_modules/.bin:$PATH"
