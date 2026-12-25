#!/bin/bash
# Start a new version: scripts/version.sh 0.2.0
# Moves "Unreleased" in CHANGELOG.md under the new number, then commits and tags it here.
# Nothing is pushed.
set -eu
cd "$(dirname "$0")/.."
new="${1:-}"
[[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Usage: scripts/version.sh 0.2.0"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
if git rev-parse -q --verify "refs/tags/v$new" >/dev/null; then echo "v$new exists already."; exit 1; fi
python3 - "$new" <<'PY'
import datetime, re, sys
new = sys.argv[1]
def change(path, pattern, text):
    old = open(path).read()
    out, n = re.subn(pattern, lambda m: m.group(1) + text, old, count=1, flags=re.M)
    if n != 1:
        sys.exit("No version found in " + path)
    return path, out
files = [
    change("frontend/package.json", r'^(  "version": ")[^"]+', new),
    change("src-tauri/tauri.conf.json", r'^(  "version": ")[^"]+', new),
    change("src-tauri/Cargo.toml", r'^(version = ")[^"]+', new),
    change("Cargo.lock", r'^(name = "cutline"\nversion = ")[^"]+', new),
    change("CHANGELOG.md", r"^(## \[Unreleased\]\n)", f"\n## [{new}] - {datetime.date.today()}\n"),
]
for path, out in files:
    open(path, "w").write(out)
PY
git commit -qam "release: $new"
git tag -a "v$new" -m "Cutline $new"
echo "Cutline $new is committed and tagged."
