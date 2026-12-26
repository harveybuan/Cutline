#!/bin/bash
set -eu
test -f frontend/out/index.html
test -f src-tauri/icons/icon.png
grep -q 'Cutline' frontend/out/index.html
test -s src-tauri/src/host/mod.rs
test -s src-tauri/src/modules/projects/infrastructure.rs
# MUI inserts styles at runtime. A Tauri nonce in style-src would block them all
# and leave the packaged app unstyled. script-src must keep Tauri's protection.
node -e '
const s = require("./src-tauri/tauri.conf.json").app.security;
const off = s.dangerousDisableAssetCspModification;
if (JSON.stringify(off) !== JSON.stringify(["style-src"])) throw Error("Only style-src may skip CSP nonces");
if (!/style-src [^;]*\x27unsafe-inline\x27/.test(s.csp)) throw Error("style-src needs unsafe-inline");
if (/script-src [^;]*unsafe/.test(s.csp)) throw Error("script-src must stay strict");
'
