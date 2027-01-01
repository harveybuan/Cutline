#!/bin/bash
# Pack the finished app as an update:  scripts/update-archive.sh [app] [folder]
# Takes dist/Cutline.app as scripts/package-macos.sh leaves it, with its engine and licences, and
# writes the archive, its signature and latest.json into dist/update. The private key comes from
# TAURI_SIGNING_PRIVATE_KEY (or TAURI_SIGNING_PRIVATE_KEY_PATH) and
# TAURI_SIGNING_PRIVATE_KEY_PASSWORD, never from an argument.
set -eu
set +x
cd "$(dirname "$0")/.."
app="${1:-dist/Cutline.app}"
out="${2:-dist/update}"
changelog="${CHANGELOG:-CHANGELOG.md}"
# Where the public key of the app is configured.
config="${UPDATE_CONFIG:-src-tauri/tauri.conf.json}"
releases=https://github.com/harveybuan/Cutline/releases/download
fail() { echo "$1" >&2; exit 1; }

[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ] ||
  fail "No signing key. Set TAURI_SIGNING_PRIVATE_KEY (see docs/development.md). No update was made."
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
[ -d "$app" ] && [ "$(basename "$app")" = Cutline.app ] || fail "$app is not a finished Cutline.app."
for part in Contents/MacOS/cutline Contents/MacOS/cutline-engine Contents/Resources/Licenses/LICENSE \
  Contents/Resources/Licenses/THIRD-PARTY.md; do
  [ -f "$app/$part" ] || fail "$app lacks $part. Build it with scripts/package-macos.sh."
done
codesign --verify --deep --strict "$app" || fail "The signature of $app is broken."
version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "Unusual version: $version"

notes="$(awk -v head="## [$version]" 'index($0, head) == 1 { on = 1; next } on && /^## \[/ { exit } on' "$changelog")"
[ -n "$notes" ] || fail "$changelog has nothing under $version."

mkdir -p "$out"
name="Cutline_${version}_aarch64.app.tar.gz"
# Nothing from an earlier run may pass for the result of this one.
rm -f "${out:?}/${name:?}" "${out:?}/${name:?}.sig" "${out:?}/latest.json"
# One Cutline.app at the top, with permissions and links as they are, and no macOS side files.
COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs -czf "$out/$name" -C "$(dirname "$app")" Cutline.app
look="$(mktemp -d)"
trap 'rm -rf "${look:?}"' EXIT
tar -tzf "$out/$name" >"$look/list"
if grep -qE '(^|/)\._' "$look/list" || grep -qvE '^Cutline\.app(/|$)' "$look/list"; then
  fail "The archive holds more than Cutline.app."
fi
tar -xzf "$out/$name" -C "$look"
codesign --verify --deep --strict "$look/Cutline.app" || fail "The app in the archive does not verify."

# The version is signed with the file, so an old release cannot be offered as a new one.
"${TAURI:-frontend/node_modules/.bin/tauri}" signer sign --app-version "$version" "$out/$name" >/dev/null
[ -s "$out/$name.sig" ] || fail "Signing failed. No update was made."
# A key that does not fit the app would make an update that every installed copy refuses.
node scripts/verify-update.mjs "$config" "$out/$name" "$version" || {
  rm -f "${out:?}/${name:?}" "${out:?}/${name:?}.sig"
  fail "No update was made."
}

NOTES="$notes" python3 -I - "$version" "$releases/v$version/$name" "$out" "$name" <<'PY'
import datetime, json, os, sys
version, url, out, name = sys.argv[1:]
with open(f"{out}/{name}.sig") as file:
    signature = file.read().strip()
latest = {
    "version": version,
    "notes": os.environ["NOTES"].strip(),
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": {"darwin-aarch64": {"url": url, "signature": signature}},
}
with open(f"{out}/latest.json", "w") as file:
    json.dump(latest, file, indent=2)
    file.write("\n")
PY
echo "$out/$name"
