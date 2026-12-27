# Contributing to Cutline

Thanks for considering a contribution! Cutline is an early public alpha and there is plenty of useful work to do: closing verification gaps, hardening the macOS host, expanding tests, improving docs and design, and helping with packaging.

## Ground rules

- **Be kind and constructive.** Read [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
- **Originals only.** Cutline does not download or extract YouTube videos, Shorts or past broadcasts, nor Twitch VODs and clips. Pull requests adding that will not be accepted. The one exception is a stream that is live while the user watches it: the user, never an agent, can record it after confirming that they may (see [`docs/live-clips.md`](docs/live-clips.md)).
- **Agents cannot upload.** Do not add MCP tools or agent pathways that publish or upload. Uploading is a deliberate, user-driven action in the UI.
- **No secrets or personal state.** Never commit credentials, tokens, `.env` files, personal project files, `.claude/`, `.harness-mem/`, `.build/`, build outputs or logs.
- **Keep it local-first.** Editing, project saving and export should keep working without an account or network.

## Good places to help

The README lists what has and has not been verified by hand. Useful contributions include:

- Verifying and fixing the gaps: live OAuth sign-in and upload (with your own credentials and a private test), HTTPS import, export cancellation UI, full-disk handling, long-clip sync, 4K, Finder drag-and-drop, real picker relink flow, YouTube Shorts/live/ads edge cases.
- Packaging: bundling licensed FFmpeg binaries, Developer ID signing/notarization, clean-Mac testing.
- Tests: Rust integration coverage around media/export/projects, frontend tests for timeline/inspector interactions, deterministic motion/preview parity.
- Documentation, accessibility, keyboard flows and UI polish.
- A CI workflow that runs formatting, lint, typecheck and both test suites on macOS.

Open an issue first for large features or refactors so we can agree on the approach.

## Development setup

```sh
git clone https://github.com/harveybuan/Cutline.git
cd Cutline
brew install ffmpeg
(cd frontend && corepack yarn install)
source scripts/env.sh
```

Requirements: macOS 13+ on Apple silicon, Xcode Command Line Tools, stable Rust, Node.js 20+, Corepack (Yarn 1.22.22 pinned), and FFmpeg/FFprobe.

Common commands:

```sh
# Rust tests (55 tests)
cargo test --workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets

# Frontend checks (31 tests + typecheck + lint)
(cd frontend && node --test tests/*.test.mjs && corepack yarn typecheck && corepack yarn lint)

# Build static frontend and the macOS app bundle
(cd frontend && corepack yarn build)
bash scripts/package-macos.sh
```

`source scripts/env.sh` keeps Cargo/Yarn caches and temporary files in `.build/` (or under `BUILD=/path`). If you prefer your own Cargo setup, you can skip it, but `scripts/package-macos.sh` expects `CARGO_TARGET_DIR` to be set or defaults to `./target`.

## Coding guidelines

- **Rust**: keep native capabilities in `src-tauri/src/host/` and domain logic in `src-tauri/src/modules/`. Return actionable, user-facing error strings (no secrets). Format with `cargo fmt`, keep Clippy clean.
- **Frontend**: TypeScript + React 19 + MUI 7 under `frontend/src`. Keep `frontend/src/sections/agent/use-agent-tools.ts` and `agent-edits.ts` as the single source of truth for what agent tools do; UI and agents must apply the same edit rules.
- **Preview/export parity**: motion, cues, fades and titles are implemented in both TypeScript (preview) and Rust/FFmpeg (export). If you change formulas, update `frontend/src/sections/editor/editor-motion.ts`, `editor-cues.ts`/`export graph`, and the shared fixtures in `tests/motion.json`.
- **Security boundaries**: desktop commands are accepted only from the `main` webview; YouTube webviews stay incognito and restricted to `youtube.com`; agent SVG is rasterized as an image without scripts or external loads; CSP stays strict for scripts. Run `bash tests/shell.sh` after touching CSP or static export config.
- **Tool schemas**: `src-tauri/src/modules/agents/tools.json` is canonical. Keep the Rust MCP catalog, `frontend/src/sections/agent/use-agent-tools.ts`, `agent-edits.ts`, and `docs/agent-tools.md` in sync when adding or changing a tool. Note the agent `track` argument is 1-based while internal tracks are 0-based.
- **Tests with exported snapshots or fixtures** should be deterministic and must not depend on personal media, network access or credentials. Tests that launch `/bin/zsh` must sanitize Terminal.app session variables so they pass from any shell.
- **Docs**: update README or relevant `docs/` files when behavior, setup, or status changes. Be explicit about what was actually verified.

## Pull request process

1. Fork the repo and create a branch from `main`.
2. Make focused commits with clear messages (e.g. `export: handle cancelled renders cleanly`).
3. Add or update tests and docs.
4. Run the checks above and paste the results in the PR description. If a manual check was performed in the packaged app, say what you tested and on which macOS version/hardware.
5. Keep pull requests small; split unrelated refactors.
6. By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## Reporting bugs and requesting features

Open a GitHub issue with:

- What you expected and what happened.
- Exact steps to reproduce, with synthetic or sample media where possible.
- macOS version, Mac model/chip, and whether you ran `dist/Cutline.app` or a dev build.
- Console/terminal output or a screenshot if useful (never include credentials, tokens, or private media).

For security issues, do **not** open a public issue; follow [`SECURITY.md`](SECURITY.md).

## Licensing of contributions and third-party assets

Only contribute code and assets you have the right to submit under the MIT License. Do not add copyrighted media, fonts, or binaries without a compatible license and attribution. FFmpeg is not distributed in this repository; if you work on bundling it, document the codec choices and license obligations (see [`docs/development.md`](docs/development.md#licensing-and-distribution-notes)).
