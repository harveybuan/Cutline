# Development guide

Everything needed to build, test, package and hack on Cutline. For the architecture, start with [`architecture.md`](architecture.md).

## Requirements

| Tool | Notes |
| --- | --- |
| macOS 13+ on Apple silicon | Primary and only tested platform. `Info.plist`, the package type, child webviews, AppKit title rasteriser and Keychain code are macOS-specific. |
| Xcode Command Line Tools | `xcode-select --install`; provides clang, macOS SDK and codesign. |
| Rust (stable) | Install via [rustup](https://rustup.rs/). Workspace root `Cargo.toml` builds the `cutline` crate in `src-tauri/`. |
| Node.js 20+ and Corepack | Yarn 1.22.22 is pinned in `frontend/package.json` (`packageManager`). Corepack ships with Node. |
| FFmpeg + FFprobe | `brew install ffmpeg`. Cutline resolves them beside the executable, then `/opt/homebrew/bin`, `/usr/local/bin`, then `PATH`. |
| Optional agents | Claude Code, Codex and/or OpenCode installed and authenticated on your Mac for the Terminal buttons. |
| Optional Google OAuth client | Only needed to try the implemented-but-unverified publishing flow. Never committed. |

No Cutline account, API key, or network service is required for editing, projects, or export.

## First-time setup

```sh
git clone https://github.com/harveybuan/Cutline.git
cd Cutline
brew install ffmpeg
(cd frontend && corepack yarn install)
source scripts/env.sh
```

`corepack yarn install` installs frontend dependencies into `frontend/node_modules` (sandboxed installs may need `corepack enable` first). Rust dependencies are fetched by Cargo on the first build.

### What `scripts/env.sh` does

Source it from the repository root:

```sh
source scripts/env.sh
```

- Sets `BUILD` to `$PWD/.build` unless you set `BUILD=/some/path` beforehand (useful for an external drive).
- Creates `$BUILD/{tmp,cargo,target,yarn}` and exports `CARGO_TARGET_DIR`, `CARGO_HOME`, `YARN_CACHE_FOLDER`, `TMPDIR`, `NEXT_TELEMETRY_DISABLED=1`, and adds `frontend/node_modules/.bin` to `PATH` (so `tauri`, `next`, `tsc`, `eslint` resolve).
- Keeps all heavy build/test artifacts under `.build/`, which is git-ignored.

If you prefer your own Cargo/Yarn caches, skip sourcing it and set `CARGO_TARGET_DIR` yourself; use `frontend/node_modules/.bin/tauri` or `cargo` directly.

## Running in development

```sh
source scripts/env.sh
tauri dev
```

Tauri starts the frontend dev server via `beforeDevCommand` (`corepack yarn dev` in `frontend/`, port `8082`) and opens the desktop window. `src-tauri/tauri.conf.json` points `devUrl` at `http://localhost:8082`.

Start it with `tauri dev`, not `cargo run`: a development build loads its interface from the server on port 8082, so without that server the window stays blank.

For UI-only work with hot reload:

```sh
cd frontend
corepack yarn dev
# open http://localhost:8082
```

Without the Tauri host, native commands fail and desktop features are unavailable; the app is meant for layout/interaction checks only in a plain browser.

## Tests and checks

Run from the repository root (after `source scripts/env.sh`):

```sh
# Rust (76 tests): modules + MCP + terminal wrappers + real FFmpeg/AppKit export tests
cargo test --workspace

# Rust formatting and lints
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# Frontend (37 tests), then types and lint
(cd frontend && node --test tests/*.test.mjs)
(cd frontend && corepack yarn typecheck && corepack yarn lint)

# Shell/CSP guard (expects frontend/out from a build and icon files present)
bash tests/shell.sh
```

Notes:

- `cargo test --workspace` builds and runs the Tauri binary's unit tests. Export tests generate synthetic media with FFmpeg/FFprobe and rasterise titles through AppKit, so they need macOS + FFmpeg. They clean up their temp directories.
- The full-drive tests make 8 MB disk images with `hdiutil`, mount them under `/tmp` (macOS refuses to mount onto a folder of a removable drive) and detach them afterwards. If a test run is killed, look for leftovers with `hdiutil info`.
- The download tests serve plain HTTP on the loopback address to the transfer step only. No test uses the network.
- Frontend tests use Node's built-in test runner and a tiny custom loader (`frontend/tests/extensionless.mjs`) so TypeScript modules with extensionless imports can be imported directly. No browser or test framework dependency is required.
- If you write tests that spawn `/bin/zsh -l -i`, clear inherited Terminal.app session variables (`TERM_SESSION_ID`, `SHELL_SESSION_HISTORY`, `TERM_PROGRAM`, `TERM_PROGRAM_VERSION`) so `/etc/zshrc` does not print a "Restored session" banner into the captured output. `host/agent.rs` tests do this.
- The test at `host/agent::tests::the_users_own_shell_setup_still_applies` exercises the generated Claude Code/Codex wrappers against fake `claude`/`codex` programs in a temporary home folder; no real agents or network are used.
- Publishing tests replace the network/Keychain behind traits with mocks; they do not touch your Google account or Keychain.

### What the tests cover

See the [testing map](architecture.md#testing-map) for details. In short:

- **Rust**: project validation, media fingerprint/probe/waveform, SQLite store + `.cutline` package save/open/failure paths, export `Plan`/FFmpeg graph and real rendered checks (trim, MP4/MP3 beeps, dissolve/crop/timed title, animation positions from `tests/motion.json`, sync over a 10-minute source, 4K sources, cancellation, never-overwrite, full drive), downloads (whole, broken, stalled, cancelled, full drive), discovery parsing, publishing OAuth/Google/Keychain/media mocks, MCP protocol and generated helper config/terminal wrappers.
- **Frontend**: timeline math, EditorClock (including 3 simulated hours)/cues, hole geometry, motion fixtures, studio state and history, agent edit validation and tool dispatcher behavior (using fake hosts).
- **Shared fixture**: `tests/motion.json` holds 40 Enter/Exit/Drift samples consumed by both sides.

## Building and packaging the macOS app

```sh
source scripts/env.sh
bash scripts/package-macos.sh
open dist/Cutline.app
```

What `scripts/package-macos.sh` does:

1. `(cd frontend && corepack yarn build)` — runs `node scripts/icons.mjs` and `next build` with static export to `frontend/out`.
2. `bash tests/shell.sh` — verifies the static export, icons, app name, and CSP constraints.
3. `frontend/node_modules/.bin/tauri build --bundles app --config '{"build":{"beforeBuildCommand":""}}'` — builds the Rust release binary and the `.app` bundle using the already-built frontend.
4. Copies `release/bundle/macos/Cutline.app` (under `$CARGO_TARGET_DIR`) to `dist/Cutline.app`, then ad-hoc signs and verifies it (`codesign --force --deep --sign -`).

Useful variations:

- `SKIP_FRONTEND=1 bash scripts/package-macos.sh` reuses an existing up-to-date `frontend/out` and skips the Next build.
- If you want a debug app, `source scripts/env.sh && tauri build --debug --bundles app` (still requires `frontend/out` or Tauri's `beforeBuildCommand` running the frontend build).
- `frontend/scripts/icons.mjs` generates `frontend/src/ui/icons.ts` from `@iconify-json/material-symbols` before Next compiles; `yarn build` does this for you, but run it manually if you invoke `next build` directly.

**Signing status**: builds are ad-hoc signed (`codesign --sign -`) and not notarized. Rebuilding changes the signature, so macOS may prompt again for access to protected folders/external drives. Expect Gatekeeper confirmation on other Macs.

## Licensing and distribution notes

- **FFmpeg is not bundled.** Cutline invokes `ffmpeg` and `ffprobe` from beside the executable or Homebrew paths. A Mac without FFmpeg cannot import/probe media or export.
- **Codec licensing matters when bundling.** The Homebrew FFmpeg build used in development is configured with `--enable-gpl` and libx264 (GPL). If you copy FFmpeg into a distributed Cutline bundle, you must comply with the GPL (including source/notice obligations for the FFmpeg build) or ship a differently licensed build (for example LGPL-compatible codecs/build) and adjust the export encoder settings accordingly. `shared::tool("ffmpeg")` already looks next to the executable first, so bundling only requires placing binaries there (plus updating packaging/signing to include and sign them).
- **Tauri/Rust dependencies** may have their own licenses (MIT/Apache-2.0 etc.); run `cargo metadata`/`cargo deny` if you need a full audit. Frontend dependencies are primarily MIT/BSD; fonts are SIL OFL 1.1. Open-movie demo media is CC BY 3.0 (see [`demo-script.md`](demo-script.md)).
- Cutline's own source is MIT-licensed. See [`LICENSE`](../LICENSE).
- Before public binary releases: bundle a licensed FFmpeg, add Developer ID signing + hardened runtime + notarization, test on a clean Mac, and finalize live OAuth/publishing verification with a private test video.

## Verification status and manual testing

Cutline was built and hand-tested on macOS (Apple silicon) before publication. This section mirrors the README so contributors can see exactly what is and is not proven.

### Verified by hand in the packaged app during development

- Import of a local 200 s file through the macOS picker from a path with spaces, with its real waveform.
- Trim to 02:15–03:00 and export as MP4 and MP3: both 45.000 s, 45 one-second beeps within 0.04 ms of their expected times, picture starting at source second 135.
- Dissolve, a title on its own track, and a 1080×1920 portrait canvas: preview and exported frame match at 5.5 s; title appears/disappears on the exact frame.
- Project reopened intact after a hard kill.
- A moved original replaced by a same-named different file: detected, wrong file refused, true original reconnected.
- Undo/redo from keyboard and toolbar; Settings with no credentials.
- Live YouTube in the packaged app (visible window): search, open, clip. In an isolated copy: paused seeks, playback across a cut between two YouTube clips, linking an original that starts 10 s later, both audio graphs, and an export whose frames matched.
- All 19 MCP tools through the helper on live YouTube; Claude Code built a two-clip portrait edit with dissolve and title from one prompt; OpenCode built a 62-clip edit from one brief (rendered with a stand-in video); Codex connected but the workspace had no credits.
- Automated, at the first public release (0.1.1, 2026-12-26): 55 Rust tests, 31 frontend tests, TypeScript, ESLint, rustfmt and Clippy passed.

### Proven by automated tests only

These run on synthetic media and have not been repeated by hand in the packaged app.

- Export cancel: the renderer answers exactly `Cancelled` (which the app shows as no error) before and during an encode; nothing is left beside the destination and an existing file there is untouched; checking a large source can be cancelled.
- Full destination drive: MP4 export (FFmpeg exit status 228) gives the "not enough free space there" message and leaves nothing behind, on a real 8 MB disk image. `.cutline` saving shares the message but has no full-drive test.
- Full Mac drive: downloads, title images, project autosave and the export receipt give the "your Mac is out of free space" message (each on a disk image standing in for it). The receipt is stored before the export is renamed into place, so a full database leaves an existing file alone. The encoder's temporary folder, filter graph and log use the same message; only that mapping is tested, not a full temporary folder.
- Long clips: over a 10-minute 23.976 fps / 44.1 kHz source, exported beeps are within 5 ms and flashes within 3 output frames of each minute (counting each stream's start time), without accumulating; the `EditorClock` shows no drift over 3 simulated hours of 60 Hz frames.
- 4K: a 3840×2160 source probes at its real size and exports to 1080p and 2160p canvases with a timed title.
- HTTPS import's transfer step, over loopback plain HTTP: whole file, truncated, partial (206), redirect, wrong type, cancel while stalled, silence limit, full drive.

### Not verified by hand / known gaps

- Live Google/YouTube OAuth sign-in and upload (mock tests cover metadata validation, PKCE, Keychain wrapper, digest verification and resumable ranges; no real credentials were used).
- YouTube Shorts, live streams, marking during ads, and two live YouTube clips dissolving into each other (only the upper one plays live; export handles the transition).
- Dragging files from Finder into the window (drop targets exist; picker import was verified by hand).
- Choosing an original for a YouTube clip through the real macOS picker (the isolated test used a fixed path), HTTPS import from a live public server, launch with the network off, clicking Cancel in the packaged app, and long-clip drift and 4K in the live preview.
- One unexplained preview freeze: in the first session the app was launched hidden behind other windows (`open -g`) and the preview stayed on the source's first frame while the playhead moved. It did not recur in a normal launch or a second hidden launch. Watch for it when touching playback synchronization.
- Intel Macs, Windows, Linux.

When launching the app for manual tests from a terminal that belongs to another agent session, start it with a clean environment, e.g. `env -i HOME="$HOME" open dist/Cutline.app`, so it does not inherit session variables from the outer tool.

### Suggested manual smoke checklist

1. Launch the built app; create/open a project; import a local video with audio; confirm waveform and no console errors.
2. Trim, split, overlap with fade-in, add a title, change canvas to 9:16; preview versus exported MP4 frames around the title/dissolve.
3. Export MP4 and MP3 over a marked range; verify duration with `ffprobe`; confirm the original is untouched and no overwrite occurs.
4. Save a `.cutline` package, move it, reopen it (and test the version-conflict chooser with two copies), then remove/rename a linked original and confirm export/link errors are actionable.
5. Open Terminal, launch an agent, call `get_project`, make a small edit, undo it from the toolbar, export via `export_edit` and confirm the file appears under `~/Movies/Cutline`.
6. In the YouTube stage, search, open a video, add a clip, and (if you have the rights) link your own original file.

## Code map and conventions

- `src-tauri/src/main.rs` — thin entry; `host::run()` builds the app. `--agent-helper <socket>` switches into the stdio↔socket relay.
- `src-tauri/src/host/mod.rs` — the single list of Tauri commands and the `main`-webview check.
- `src-tauri/src/modules/*` — domain logic with colocated tests; avoid putting user-facing app wiring in modules.
- `frontend/src/sections/studio/studio-api.ts` — all Tauri invoke/event wrappers; keep commands typed.
- `frontend/src/sections/studio/view/studio.tsx` — project/history/autosave owner (`edit()` is the single mutation gateway).
- `frontend/src/sections/editor/editor-timeline.ts` — limits and pure timeline math; `editor-motion.ts`/`editor-cues.ts` mirror Rust/FFmpeg behavior.
- `frontend/src/sections/agent/agent-edits.ts` — pure agent/UI edit rules; `use-agent-tools.ts` — tool execution and event queue.
- `src-tauri/src/modules/agents/tools.json` — canonical MCP tool catalog; update docs and tests alongside it.
- Formatting: `cargo fmt` (Rust), Prettier config in `frontend/prettier.config.mjs` (not enforced in scripts; match surrounding style), ESLint + TypeScript strictness via `corepack yarn lint` / `typecheck`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Next build cannot find modules / `tsc` missing | Run `(cd frontend && corepack yarn install)`; ensure `source scripts/env.sh` added `frontend/node_modules/.bin` to `PATH`. |
| `ffmpeg`/`ffprobe` not found at runtime | `brew install ffmpeg`, or place both binaries next to the `cutline` executable. |
| Static export missing / `tests/shell.sh` fails | Run `(cd frontend && corepack yarn build)` first. |
| Tauri build complains about missing `frontend/out` | Build frontend first or use `bash scripts/package-macos.sh`. |
| App opens unstyled or blank | Keep `script-src` strict and only `style-src` in `dangerousDisableAssetCspModification` (see `tests/shell.sh`); rebuild. |
| Agent terminal prints nothing / hangs on startup | If the workspace is on an external or protected drive, macOS may be showing a permission prompt; answer it. Reopen Terminal to get a fresh shell after exiting an agent. |
| Tests fail with "Restored session: …" before expected output | You are running a zsh-spawning test from Terminal.app with session variables; the current test helper removes them — apply the same to any new test. |
| Claude Code inside Cutline hangs without printing | Make sure the workspace it starts in is accessible (external-drive access prompt answered), and start from the Claude Code shortcut so the generated `--mcp-config` is used. |
| Export fails with missing original | Link/reconnect every YouTube-sourced asset needed for the range; linked files must exist at the recorded path (or be re-linked). |
| macOS Gatekeeper blocks `dist/Cutline.app` | The build is ad-hoc signed; allow it in System Settings → Privacy & Security or right-click → Open. |

## Demo video

The demo video and its production details live in [`demo-script.md`](demo-script.md), with the final file at [`docs/media/cutline-demo.mp4`](media/cutline-demo.mp4). The capture harness used a scripted browser-side host bridge for the Tauri IPC surface; it is not part of the app build and no live LLM/YouTube credentials are used. README screenshots are clean captures from the same scripted session.

## Versions and releases

- One change per commit, named by what it does (`feat:`, `fix:`, `docs:`), with a line under "Unreleased" in `CHANGELOG.md`.
- `scripts/version.sh 0.2.0` sets the number everywhere, moves the changelog lines under it, commits and adds the tag `v0.2.0`. It does not push.
- Package with `scripts/package-macos.sh` after that, so the app carries the new number.
