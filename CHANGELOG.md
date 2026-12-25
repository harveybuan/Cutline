# Changelog

All notable changes to Cutline are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- `tauri dev` starts again. It failed before it could open the window.
- A cancelled export no longer shows an error.
- Cancel works while your footage is being checked, before an export or an import. No save window opens after it.
- A full drive during an export, a download or a save says so in plain words. An export never replaces an earlier file unless it could also be recorded.
- Cancel works while a download's server is sending nothing. A download also gives up after a minute of silence, and a slow one has no time limit.

## [0.2.0] - 2026-12-26

### Added

- The picture and sound of a video, imported or from YouTube, are now two linked clips. The sound has its own track, audio graph, volume and fades. Linked clips move, trim, split, copy and go together until you choose Unlink. Older projects are converted when they open, if a track is free.
- Cutline looks in Downloads, Movies and Desktop for your file of each YouTube video. A file named with that video's ID is used by itself. A file that only shares the title and length is shown next to the video, and used after one click.

### Changed

- Export goes straight to its options once the footage is known, and names the file it uses.

## [0.1.2] - 2026-12-26

### Changed

- Cutline has its own theme, icons and form fields in `frontend/src/ui`. They replace files from a commercial template, which should not have been part of this repository.
- About twenty unused packages are gone.

### Fixed

- The window no longer flashes white while the app starts.

## [0.1.1] - 2026-12-26

### Added

- Public open-source repository setup: README, MIT license, architecture/agent/development/demo documentation, contributing guide, security policy, code of conduct, and a 70-second demo video.

### Changed

- The Export dialog explains why it asks for your own footage and shows the export step that follows.
- Packaged apps no longer contain the folder names of the Mac they were built on.
- `scripts/env.sh` now defaults `BUILD` to a repo-local `.build/` directory (override with `BUILD=/path`) and creates the cache directories it exports.
- Documented test isolation fix for zsh tests launched from Terminal.app sessions.

## [0.1.0] - 2026-12-26

First public alpha of Cutline — a local-first, agentic YouTube video manager and multitrack editor for macOS.

### Added

- **Single-stage workspace**: YouTube mode and edit mode share one stage; the real YouTube site runs in an isolated incognito child webview with Start clip / End clip / Add whole video onto the timeline, no API key required.
- **Multitrack editor**: 16 tracks, up to 1,000 clips, 24-hour timeline at 30 fps, 16:9 / 9:16 / 1:1 / 4:5 canvases, trim/split/move/duplicate/delete, drag-and-drop, fades and cross-dissolves, volume/mute, real waveforms, stills, titles, per-clip `Enter`/`Exit`/`Drift` motion, In/Out range marks, 80-state undo/redo, keyboard shortcuts.
- **Originals-first footage policy**: no YouTube downloading or extraction; YouTube clips stay references until the user links an original file, with SHA-256 verification and shift confirmation when lengths differ; exports require linked originals.
- **SVG graphics**: `create_graphic` rasterizes agent-authored SVG into layered image assets without scripts or external loads.
- **FFmpeg export and in-app review**: MP4 and MP3 export from immutable snapshots (whole timeline, marked range, or single original), always to a new file, with progress/cancellation and review playback inside Cutline.
- **Local projects and `.cutline` packages**: autosaved SQLite projects with crash recovery; Save/Save As package with `project.json` and `Media/`, `clonefile` media clones, SHA-256 checks, and version-conflict chooser.
- **Built-in agent terminal**: real zsh in a resizable xterm.js panel with Claude Code, Codex and OpenCode shortcuts.
- **MCP server with 19 tools**: project/edit/YouTube/graphics/playback/export tools served over a private Unix socket relayed by an `Agent/cutline-helper` copy of the app; generated `mcp.json`, `opencode.json` and zsh wrappers; Claude Code launched with `--strict-mcp-config` and only `mcp__cutline` pre-approved; no upload/publish tool.
- **Optional YouTube publishing**: YouTube Data API v3 OAuth desktop flow with PKCE, credentials/grant stored in macOS Keychain, review sheet defaulting to Private, resumable uploads (mock-tested; live upload unverified).
- **Documentation and demo**: README, architecture and agent tool docs, development guide, demo script with CC-BY credits, and `docs/media/cutline-demo.mp4`.

### Verified during development

- 55 Rust tests and 31 frontend tests passing, plus TypeScript typecheck, ESLint, rustfmt and Clippy on the final sources.
- Packaged-app manual checks: picker import with waveform, trimmed MP4/MP3 timing, dissolve/title/portrait preview-export parity, crash recovery, wrong-file rejection and relink, undo/redo, live YouTube clipping in an isolated copy, all 19 MCP tools via the helper, Claude Code and OpenCode building edits from one prompt.

### Known limitations

- Live YouTube OAuth sign-in and uploads are only mock-tested.
- FFmpeg/FFprobe are not bundled (Homebrew GPL build used); no Developer ID signing or notarization.
- Several edge cases (Shorts/live/ads, Finder drag-in, real-picker relink, HTTPS import, offline launch, export cancel UI, full disk, long-clip drift, 4K) are unverified by hand; see README.
