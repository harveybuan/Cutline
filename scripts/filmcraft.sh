#!/bin/bash
# Puts FilmCraft, with the changes in engine/patches, into engine/filmcraft. Does nothing when it
# is there already. Needs the network the first time.
set -eu
cd "$(dirname "$0")/.."
version=614a4c11d3874c6d9e957ac2e31541a337adaf23
to=engine/filmcraft
want="$version $(cat engine/patches/*.patch | shasum -a 256 | cut -d' ' -f1)"
if [ "$(cat "$to/.cutline" 2>/dev/null || true)" = "$want" ]; then exit 0; fi
# Made beside it and moved there when complete, so a stopped download is never built.
new="$to.new"
rm -rf "$new"
git init -q "$new"
git -C "$new" fetch -q --depth 1 "${FILMCRAFT:-https://github.com/storytold/filmcraft}" "$version" >&2
git -C "$new" checkout -q FETCH_HEAD
for patch in engine/patches/*.patch; do git -C "$new" apply "$PWD/$patch"; done
rm -rf "$new/.git" "$to"
echo "$want" > "$new/.cutline"
mv "$new" "$to"
