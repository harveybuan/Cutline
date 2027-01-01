#!/bin/bash
# scripts/version.sh accepts and refuses what it should. Works on a copy in a temporary folder.
set -eu
cd "$(dirname "$0")/.."
repo="$PWD"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
mkdir -p "$work/scripts" "$work/frontend" "$work/src-tauri"
cp scripts/version.sh "$work/scripts/"
cd "$work"
reset() {
  printf '{\n  "version": "1.2.3"\n}\n' >frontend/package.json
  printf '{\n  "version": "1.2.3"\n}\n' >src-tauri/tauri.conf.json
  printf '[package]\nname = "cutline"\nversion = "1.2.3"\n' >src-tauri/Cargo.toml
  printf '[[package]]\nname = "cutline"\nversion = "1.2.3"\n' >Cargo.lock
  printf '# Changelog\n\n## [Unreleased]\n\n- New.\n\n## [1.2.3] - 2026-12-27\n\n- Old.\n' >CHANGELOG.md
}
git init -q .
git config user.email test@example.invalid
git config user.name Test
git config commit.gpgsign false
git config tag.gpgsign false
git config core.hooksPath /dev/null
reset
git add -A
git commit -qm start
fails=0
ok() { "$@" >/dev/null 2>&1 || { echo "Should pass: $*"; fails=1; }; }
no() { if "$@" >/dev/null 2>&1; then echo "Should refuse: $*"; fails=1; fi; }
v=scripts/version.sh
ok bash $v --check
ok bash $v --check v1.2.3
no bash $v --check v1.2.4
no bash $v --check 1.2.3
for file in frontend/package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml Cargo.lock; do
  sed -i '' 's/1\.2\.3/1.2.4/' "$file"
  no bash $v --check
  reset
done
sed -i '' 's/## \[1\.2\.3\]/## [1.2.2]/' CHANGELOG.md
ok bash $v --check
no bash $v --check v1.2.3
reset
# Not greater, or written with leading zeros.
for bad in 1.2.3 1.2.2 0.9.9 1.1.9 01.3.0 1.03.0 1.2.04 1.3 v1.3.0 1.3.0-beta \
  18446744073709551616.0.0 1.18446744073709551616.0 1.3.99999999999999999999; do
  no bash $v "$bad"
done
git diff --quiet || { echo "A refused version changed files."; fails=1; }
ok bash $v 1.10.0
ok bash $v --check v1.10.0
[ "$(git describe --exact-match)" = v1.10.0 ] || { echo "No tag."; fails=1; }
[ "$(git log -1 --format=%s)" = "release: 1.10.0" ] || { echo "No commit."; fails=1; }
no bash $v 1.9.0
cd "$repo"
[ "$fails" = 0 ] || exit 1
echo "version.sh: all checks passed"
