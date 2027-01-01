#!/bin/bash
# Start a new version:  scripts/version.sh 0.4.0
# Moves "Unreleased" in CHANGELOG.md under the new number, then commits and tags it here.
# Nothing is pushed.
#
# Look without changing:  scripts/version.sh --check [tag]
# Fails unless every file says the version of src-tauri/Cargo.toml and, with a tag, unless the tag
# is v<version> and CHANGELOG.md has that section. The engine has a version of its own.
set -eu
cd "$(dirname "$0")/.."
number='(0|[1-9][0-9]*)'
current="$(sed -n 's/^version = "\([^"]*\)".*/\1/p' src-tauri/Cargo.toml | head -1)"
[[ "$current" =~ ^$number\.$number\.$number$ ]] || { echo "No version found in src-tauri/Cargo.toml"; exit 1; }

if [ "${1:-}" = --check ]; then
  python3 -I - "$current" "${2:-}" <<'PY'
import re, sys
version, tag = sys.argv[1:]
for path, pattern in [
    ("frontend/package.json", r'^  "version": "([^"]+)"'),
    ("src-tauri/tauri.conf.json", r'^  "version": "([^"]+)"'),
    ("Cargo.lock", r'^name = "cutline"\nversion = "([^"]+)"'),
]:
    found = re.search(pattern, open(path).read(), re.M)
    if not found or found.group(1) != version:
        says = found.group(1) if found else "nothing"
        sys.exit(f"{path} says {says}, but src-tauri/Cargo.toml says {version}.")
if tag:
    if tag != "v" + version:
        sys.exit(f"The tag {tag} does not name version {version}.")
    if not re.search(rf"^## \[{re.escape(version)}\]", open("CHANGELOG.md").read(), re.M):
        sys.exit(f"CHANGELOG.md has no section for {version}.")
print(f"Version {version}")
PY
  exit
fi

new="${1:-}"
[[ "$new" =~ ^$number\.$number\.$number$ ]] || { echo "Usage: scripts/version.sh 0.4.0 (no leading zeros)"; exit 1; }
# Each number has to fit what Rust's semver holds, or nothing builds any more.
python3 -I -c 'import sys
old, new = ([int(n) for n in v.split(".")] for v in sys.argv[1:])
sys.exit(2 if max(new) >= 2**64 else 0 if new > old else 1)' "$current" "$new" && fits=0 || fits=$?
[ "$fits" != 2 ] || { echo "$new has a number that is too large."; exit 1; }
[ "$fits" = 0 ] || { echo "$new is not newer than $current."; exit 1; }
bash scripts/version.sh --check >/dev/null
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
if git rev-parse -q --verify "refs/tags/v$new" >/dev/null; then echo "v$new exists already."; exit 1; fi
python3 -I - "$new" <<'PY'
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
