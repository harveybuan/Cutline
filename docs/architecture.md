# Architecture

Cutline is a single macOS desktop app built as a **Tauri 2** shell around a **Next.js static-export** frontend, with a **Rust** backend and **FFmpeg/FFprobe** as external media tools. It combines a YouTube browsing stage, a multitrack timeline editor, and an MCP bridge that lets an external AI agent drive the open project.

This document explains how the pieces fit together, where the trust boundaries are, and where to look when changing behavior.

## Design principles

1. **Local-first, no account.** Editing, project persistence and export work without Cutline servers, telemetry or an API key. YouTube browsing uses the real YouTube site in an isolated webview; publishing is optional and uses the user's own Google OAuth client.
2. **Originals only.** Cutline never downloads or extracts YouTube videos. YouTube clips are references; exporting a YouTube-sourced clip requires the user to link an original file they own. A stream that is live while the user watches it can be recorded, by the user only (`modules::live`, [`live-clips.md`](live-clips.md)).
3. **One project, one source of truth.** The open project lives in the frontend. Manual edits and agent edits apply the same edit functions to the same project and undo history.
4. **Preview and export agree.** Layer ordering, fades, crops, titles and motion are implemented in the TypeScript preview and in the Rust/FFmpeg export graph, and are held together by shared fixtures (`tests/motion.json`) and tests that compare real exported frames.
5. **Agents are powerful but bounded.** Agents operate the editor through 36 explicit MCP tools. They cannot upload or start a recording, cannot reach other services through Cutline's Claude Code config, and every edit is undoable. The agent process itself is not sandboxed by Cutline — it runs as the user's normal macOS user.

## System overview

```mermaid
flowchart LR
  subgraph Mac["macOS app (Tauri 2)"]
    subgraph Host["Rust host (src-tauri/src)"]
      H["host/: window, browser, agent, files,\njobs, library, menu"]
      M["modules/: projects, media, editor,\nexport, discovery, publishing, agents"]
      DB[("SQLite\nprojects / media / renders / files")]
    end
    subgraph Main["main webview (Next.js static export)"]
      ST["studio/: state, history,\nsave/open, dialogs"]
      ED["editor/: timeline, preview,\ninspector, encoder UI"]
      DI["discovery/: YouTube stage,\nVideoDeck, RawVideo"]
      AG["agent/: tool dispatcher\n+ edit rules"]
      PUB["publishing/: export sheet,\nreview, upload UI"]
    end
    YT["YouTube child webviews\n(incognito, youtube.com only)"]
    SH["zsh + Claude Code / Codex / OpenCode\n(xterm.js in Terminal panel)"]
    FX["ffmpeg / ffprobe\n(external binaries)"]
  end
  FS["User files & originals\n~/Movies/Cutline exports\n.cutline packages"]:::ext
  G["Google / YouTube APIs\n(optional, user credentials)"]:::ext
  subgraph Agent["Agent process (spawned by user)"]
    HC["MCP client\n(stdio)"]
    HP["Agent/cutline-helper\n(copy of app binary)"]
  end

  Main <-->|"Tauri IPC\n(commands accepted only from main)"| Host
  H --> YT
  DI -.->|"player control IPC"| YT
  H --> SH
  SH --> Agent
  HC --> HP
  HP -->|"JSON-RPC over unix socket\nagent.sock (0600)"| H
  H --> FX
  M --> DB
  Host --> FS
  M -.->|"OAuth / resumable upload\n(optional)"| G
  classDef ext fill:#1b2230,stroke:#445066,color:#c9d3df;
```

## Process and trust boundaries

- **Tauri host (`src-tauri/src/host/`)**: owns the native window, child webviews, terminal PTY, MCP socket, file dialogs, jobs and app menu. Registered commands are listed in `host/mod.rs`.
- **Main webview**: loads the static export (`frontend/out`) from `tauri://localhost` (or `http://localhost:8082` in dev). All desktop commands check `webview.label() == "main"`; calls from any other webview are rejected.
- **Twitch child webview**: the same, restricted to `twitch.tv`, created when the user first switches the stage to Twitch. Only the chosen site's view is shown.
- **YouTube child webviews**: created by `host/browser.rs` with `incognito(true)` and navigation restricted to `youtube.com` (plus `about:blank` for players). The YouTube page has no access to Tauri commands. The stage area is cut out of the page via `editor-hole.ts`, and the native player views sit behind the main webview so titles and graphics composite above them.
- **Agent helper**: a copy of the Cutline executable (`Agent/cutline-helper`) runs the same binary in `--agent-helper` mode. It connects to the host's private Unix socket and relays MCP JSON-RPC between the agent (stdio) and the running app. The socket lives in the app data directory and is created with mode `0600`.
- **CSP**: `src-tauri/tauri.conf.json` sets a strict CSP. `style-src` includes `'unsafe-inline'` and `dangerousDisableAssetCspModification` is limited to `style-src` because MUI injects runtime styles; `script-src` stays strict (`'self'`, with Tauri's nonce protection). `tests/shell.sh` guards this invariant.
- **External tools**: FFmpeg/FFprobe are resolved beside the executable first, then `/opt/homebrew/bin`, `/usr/local/bin`, then `PATH` (`shared::tool`). They are not bundled in this repository.

## Frontend

The UI is a static Next.js 15 App Router export (`output: 'export'`) under `frontend/src`, built with React 19, MUI 7, TypeScript and xterm.js. Fonts are bundled through `@fontsource-variable` packages; icons are pre-generated by `frontend/scripts/icons.mjs` before `next build`.

| Area | Location | Responsibility |
| --- | --- | --- |
| Studio shell | `sections/studio/view/studio.tsx` | Header, panels, project state (`history`), undo/redo history (80 states), autosave via `projects save`, modal stack, save/open `.cutline`, export/review state, global shortcuts and error surface. |
| Project model & helpers | `sections/studio/types.ts`, `project.ts`, `studio-controls.tsx` | `Project`, `Asset`, `Clip` DTOs; blank/append asset helpers; shared header controls. |
| IPC bridge | `sections/studio/studio-api.ts` | Typed wrappers around Tauri `invoke`/events (`call`, `importFile`, `projects`, `convertFileSrc`, etc.). In plain browser mode outside Tauri, `desktop()` is false. |
| Editor | `sections/editor/` | Timeline (`editor-tracks.tsx`, `editor-timeline.ts`), clock (`editor-clock.ts`), preview compositor (`editor-preview.tsx`), Inspector (`editor-inspector.tsx`), media panel (`editor-media.tsx`), waveforms (`editor-waveform.tsx`), motion (`editor-motion.ts`), YouTube cut cues (`editor-cues.ts`), stage hole and native player helpers (`editor-hole.ts`, `editor-preview.tsx`). |
| Discovery / YouTube | `sections/discovery/` | `youtube-browser.tsx` (stage toolbar, Start/End clip, Add whole video), `native-view.ts` (placement/state bridge), `video-deck.ts` (two player views), `raw-video.tsx` (drives native YouTube players). |
| Agent | `sections/agent/use-agent-tools.ts`, `agent-edits.ts`, `view/agent-panel.tsx` | xterm.js terminal panel; `use-agent-tools.ts` handles `agent-call` events by executing tools against the open project and host; `agent-edits.ts` contains pure edit functions shared by UI and agents. |
| Publishing UI | `sections/publishing/view/export-dialog.tsx` | Export sheet (MP4/MP3, range, previous exports, review player) and upload review flow. |
| Settings | `sections/studio/view/settings.tsx` | Google OAuth client credentials entry/status, stored through host Keychain wrapper. |

### Studio state, history and autosave

`studio.tsx` owns the current project and an undo history `{ past, current, future }`. All changes go through `edit(next)`:

- pushes the previous state onto `past` (capped at 80 total states),
- clears `future`,
- schedules SQLite autosave through the `projects` command (serialized with a write chain),
- keeps undo/redo consistent if an earlier autosave resolves late.

Undo/redo reach the frontend either from Tauri's native Edit menu (`edit-command` events, because macOS intercepts ⌘Z/⇧⌘Z) or from the browser key handler when running outside Tauri. When a text field is focused, undo applies to the text instead of the project.

### Editor clock and preview

`EditorClock` is the single monotonic clock for media, timecode, playhead and keyboard commands. It uses `requestAnimationFrame` for time updates and one shared `AudioContext` for Web Audio amplification when clip volume differs from unity. For live YouTube clips it supports `hold()` (wait while the native player buffers) and `follow()` (re-sync to the player's real position).

The preview (`editor-preview.tsx`) composites layers in the same order and geometry as export:

- clips sorted by track; higher tracks draw on top, later clips win equal-track ties;
- HTML `<video>` / `<audio>` / `<img>` elements per media clip, positioned with `left/top/width/height` from `X/Y/Scale`, `object-fit: contain`, per-clip opacity from `alpha()` (fade in/out);
- titles rendered in the page from `Text`, `Color`, `FontSize`, `X`, `Y` with the same Enter/Exit/Drift transforms as export (`editor-motion.ts`);
- YouTube clips are composited through the native player views and the cutout "hole"; animations and cross-layer fades for live YouTube clips fall back to fading to black in preview while export computes the full composite.

The timeline math (`editor-timeline.ts`) enforces `MAX_END = 86400`, `MAX_TRACK = 15` (16 tracks, 0-based internally), `MAX_CLIPS = 1000`, `FPS = 30`.

### YouTube stage

`host/browser.rs` creates two kinds of native child webviews behind the main webview:

- a **browser view** showing the real YouTube site (`https://www.youtube.com/`), incognito and restricted to YouTube domains;
- up to two **player views** (`player`, `player-next`) used by `VideoDeck` to preload the next clip before a cut.

`host/player.js` is injected into youtube.com watch pages. It exposes only what the stage needs: play/pause/seek/mute, reported time, title/duration, ad state and a video-only presentation. The stage's toolbar (`youtube-browser.tsx`) talks to the native views through `browser` host commands (`place_browser`, `browser_state`, `browser_action`, `browser_open`, `place_player`, `show_player`, `cue_player`, `player_state`, `skip_ad`, `browser_results`). `editor-hole.ts` and `editor-preview.tsx` cut a transparent hole in the page where the native view shows, so the edit canvas and titles can overlay it.

When playing a YouTube-sourced clip in the edit, `upcoming()` in `editor-cues.ts` finds the next clip that starts at a non-contiguous point, the deck preloads it in the hidden player view, starts it silently just before the cut (learning YouTube's start delay), and swaps to it at the cut. If buffering or an ad holds playback, the clock holds and waits (ads offer YouTube's own Skip when available).

### Agent tool dispatch

`use-agent-tools.ts` subscribes to the host's `agent-call` event. Events arrive one at a time; each tool call is validated and applied to the current project, then the result is sent back to the host. Pure edits go through `applyEdit` in `agent-edits.ts`; host-backed tools call Tauri commands (`search_youtube`, `import_media`, `save_graphic`, `export_media`, `playback`, etc.). Because `get().edit(next)` is the same function used by the UI, agent edits push to the same undo stack and autosave.

## Backend modules

| Module | Key files | Responsibility |
| --- | --- | --- |
| `host` | `mod.rs`, `browser.rs`, `agent.rs`, `files.rs`, `jobs.rs`, `library.rs`, `menu.rs`, `config.rs`, `terminal.zsh`, `player.js`, `stage.m` | Tauri setup and window; child webviews and YouTube navigation policy; terminal PTY + MCP socket + helper; `.cutline` open/save commands; background jobs (export/publish/cancel/progress); media picker/import and projects commands; native menu; OAuth credential commands. |
| `modules::projects` | `infrastructure.rs`, `package.rs` | SQLite store (WAL, synchronous FULL), project/media/render/file tables, recovery, and `.cutline` package reading/writing/adoption. |
| `modules::live` | `domain.rs`, `recording.rs`, `chat.rs`, `sound.rs`, `yamnet/`, `moments.rs` | What counts as live, the rolling recording (Streamlink into FFmpeg), Twitch chat read without an account, loudness, beats and recognised sounds, and finding moments. `host/live.rs` has its commands. |
| `modules::media` | `infrastructure.rs`, `mod.rs` | FFprobe metadata (duration, dimensions, audio presence, picture detection), waveform peak extraction, SHA-256 fingerprinting, import validation, HTTPS download helper. |
| `modules::editor` | `application.rs`, `mod.rs` | Project validation (IDs, tracks, bounds, asset references, linked flags, text/color limits). |
| `modules::export` | `domain/mod.rs`, `application/mod.rs`, `infrastructure/{mod,graph,title}.rs`, `infrastructure/title.m` | Builds a render `Plan` from a project snapshot; validates ranges and linked originals; drives FFmpeg `filter_complex`; rasterises titles with AppKit; reports progress and supports cancellation. |
| `modules::discovery` | `domain.rs`, `mod.rs` | YouTube URL/video-id parsing and normalization, search-result helpers. |
| `modules::publishing` | `domain`, `application`, `configuration`, `infrastructure/{oauth,google,keychain,media}.rs` | Metadata validation (default Private), OAuth 2.0 desktop flow with PKCE S256, Keychain vault, Google API client with resumable upload, digest verification of the reviewed file. |
| `modules::agents` | `mod.rs`, `tools.json` | Minimal MCP JSON-RPC server (initialize, ping, tools/list, tools/call), tool catalog and system guide. |
| `shared` | `shared/mod.rs` | Wire DTOs (`Project`, `Asset`, `Clip`, `Receipt`, `Status`, etc.), FFmpeg lookup, shared constants and error types. |

## Data model and editing semantics

Wire DTOs live in `src-tauri/src/shared/mod.rs` and mirror `frontend/src/sections/studio/types.ts`.

### Project

- `Id`, `Name`, `Width`, `Height`, `Assets[]`, `Clips[]`, `In`, `Out`.
- Canvas presets: 16:9 → 1920×1080, 9:16 → 1080×1920, 1:1 → 1080×1080, 4:5 → 1080×1350. Fixed 30 fps grid.
- `In`/`Out` are the marked range in seconds; `Out = 0` means "to the end" when exporting a marked range.

### Asset

- A media source: `Id`, `Name`, `Duration`, `Width`, `Height`, `HasAudio`, `Peaks[]` (waveform), optional `Still` (pictures get a long synthetic duration).
- YouTube sources additionally carry `YouTube` (video id), `Shift` (seconds a moment falls later in the original than on YouTube) and `Linked` (the user confirmed the original alignment). `Asset::exportable()` requires `linked` for YouTube assets. Audio graphs for YouTube clips require a linked original (WebKit does not expose YouTube audio to Web Audio).

### Clip

- A layer on the timeline: `Id`, `AssetId`, `Track` (0-based internally; agent tools accept 1-based `track`), `Start`, `Offset` (source in), `Duration`, `Volume`, `FadeIn`, `FadeOut`, `X`, `Y`, `Scale`, animation names `Enter`/`Exit`/`Drift`.
- **Titles** are clips with no `AssetId`, carrying `Text`, `Color` (`#RRGGBB`), `FontSize` and position. Text does not auto-wrap; line breaks are explicit.
- Fades double as dissolves: overlapping a later clip on the same track with `fade_in` cross-fades from the clip below. Clip alpha is zero outside `[Start, Start + Duration)`.
- Motion formulas exist twice: `frontend/src/sections/editor/editor-motion.ts` (preview) and `pose` in `src-tauri/src/modules/export/infrastructure/graph.rs` (export). `tests/motion.json` pins 40 sampled positions; Rust tests verify real exported frames match.

### Edit validation and undo

- Frontend edits go through `applyEdit` (`agent-edits.ts`) or UI handlers that use the same invariants: clip fields clamped to valid ranges, durations bounded by source/remaining timeline, fade lengths ≤ clip duration, track defaults, range normalization, canvas snapshots.
- Rust `editor::application::validate` re-checks snapshots before save/export/open.
- History is linear with 80 states; every agent edit is undoable individually. Text-field undo stays native.

## Export pipeline

Export is initiated from the UI (`jobs::export_media`) or by the agent (`export_edit` → `use-agent-tools.ts` → `export_media` with `auto: true`). The host runs one job at a time (`host/jobs.rs`) and emits progress events.

1. **Snapshot**: the frontend calls `prepareRender(project, mode)` (`frontend/src/sections/studio/project.ts`) to produce an immutable project snapshot: `'timeline'` clears `In`/`Out`, `'selection'` keeps the marked range, and passing an asset id builds a single-original export of that source. Editing can continue while the export runs.
2. **Validation**: `export::render` validates the snapshot and resolves only the assets that intersect the chosen range, so an offline clip outside the selection does not block export. Every intersecting YouTube source must be linked to an existing original.
3. **Plan**: clips are sorted by track; for each intersecting clip a `Layer` is produced with a `Span` (intersection of clip time and export range, preserving elapsed/duration for fades), source, crop geometry (`Axis::fit`: crop in source pixels first, keep chroma aligned, scale into the output) and motion anchors.
4. **MP4**: FFmpeg consumes the plan via a generated `-filter_complex` (`infrastructure/graph.rs`): per-layer trimming, crop/scale, fade in/out, animated transforms, title overlay, audio volume/fades, then `overlay`/`amix` composition in track order. Titles are first rasterised to transparent PNGs with an AppKit helper (`infrastructure/title.m`) at output pixel size and position.
5. **MP3**: audio-only graph (titles/video layers skipped) mixed to MP3.
6. **Encode**: FFmpeg runs with `-n` (never overwrite), `-progress pipe:1`, x264/AAC for MP4; progress is read from `out_time_us`, cancellation kills the child process. Output is written to a new path; `auto` exports go to a non-colliding name under `~/Movies/Cutline`, and interactive exports use a save dialog.
7. **Receipt**: the finished file is recorded in SQLite with its path and SHA-256 digest; the UI can list previous renders and play them in the Review dialog. Upload validation later re-verifies the digest of the file being uploaded matches the reviewed file.

Tests in `src-tauri/src/modules/export/tests.rs` generate synthetic media and assert real output durations, beep timing, fades to silence, split/reordered/audio-only clips, gap silence, cancellation, never-overwrite behaviour, and frame-accurate animation/title placement against `tests/motion.json`.

## Persistence

### SQLite store

Opened in the app data directory (`Store::open`), using WAL mode and `synchronous=FULL` for crash safety. Tables:

| Table | Columns | Purpose |
| --- | --- | --- |
| `projects` | `id`, `name`, `updated`, `doc` (serialized project JSON) | Autosaved local projects. |
| `media` | `id`, `path`, `digest` | Original file locations and SHA-256 identities. |
| `renders` | `id`, `path`, `digest`, `project` | Export receipts for review/upload verification. |
| `files` | `project`, `path` | Where a project's own `.cutline` package lives for Save. |

On launch the frontend recovers the latest/open project from SQLite; every edit autosaves via `projects save`.

### `.cutline` packages

`modules/projects/package.rs` implements a macOS package (declared as `studio.cutline.project` in `src-tauri/Info.plist`, shown as a single file). Format version 1:

```text
MyProject.cutline/
├── project.json     # { Format, Project, Media: [{AssetId, File, Digest}] }
└── Media/
    └── <12-hex-digest>-<original name>
```

- `project.json` is capped at 64 MB on read; unknown newer `Format` versions are refused with a clear message.
- Media files are validated for path traversal (only normal file names inside `Media/`), copied into the package as `<digest>-<name>`, cloned with `clonefile` when the filesystem supports it, and otherwise copied; the copied digest is verified. Partial temp files are cleaned up on failure, and disk-full (`ENOSPC`) produces an actionable message.
- On open, existing media with the same digest is reused; media already in the database with the same digest and location avoids duplicate copies; files are linked in place when opened from another Mac/drive (`copy` is false) or copied into app storage when needed.
- If this Mac already has a different version of the same project, `open_file` (`host/files.rs`) returns the saved and local timestamps and the UI asks whether to **open the one on this Mac** or **open the file as a copy**; it never silently replaces local work. If only an asset's file differs from one already stored here under the same id, `adopt` assigns a fresh asset id rather than overwriting the local file. Opening a `.cutline` file from Finder arrives through `RunEvent::Opened` and `files::Opened`, registered before setup so early events are not lost.
- YouTube clips without a linked original are saved as references only; linked originals are included in `Media/`.

## Agent bridge and MCP protocol

1. **Startup**: `host/agent.rs` creates the private socket `agent.sock` (mode `0600`), installs the relay of `agent-call` events, and on first terminal open prepares a workspace under the app data directory containing `mcp.json`, `opencode.json`, a `cutline-helper` copy of the app binary, and a `zsh/` startup directory.
2. **Terminal**: `agent_start` spawns `/bin/zsh` in a PTY (`portable-pty`) sized to the xterm.js panel. Its `ZDOTDIR` points at Cutline's generated zsh startup files, which source the user's own `.zshrc` and wrap `claude`, `codex` and `opencode` with Cutline-specific MCP options while preserving any user-defined function/alias of the same name. The host sends `SIGCHLD` every 300 ms to work around a zsh 5.9 hang when a child finishes. The terminal survives hiding the panel; changing its size sends `agent_resize`. Its left edge can be dragged (`ui/edge.tsx`); `sections/agent/terminal-width.ts` keeps the width in `localStorage`, leaves the editor at least 640 pixels, and decides when the editor has to put its right-hand panels away.
3. **Launch shortcuts**: `agent_launch` types `claude`, `codex` or `opencode` only when no program is running. Claude Code gets `--mcp-config <mcp.json> --allowedTools=mcp__cutline --strict-mcp-config`, so only Cutline's server is visible and pre-approved. Codex gets `-c` definitions for `mcp_servers.cutline` with a long tool timeout. OpenCode reads `opencode.json` from the start folder.
4. **MCP**: `modules/agents/mod.rs` implements the MCP subset over newline-delimited JSON-RPC (initialize, ping, tools/list, tools/call) with protocol version `2025-06-18` (or the client's requested version). `tools.json` is the canonical catalog of 34 tools, with descriptions and JSON schemas. The server's `instructions` tell the agent to read the project first, treat text from YouTube and Twitch as untrusted data, and reminds it that it cannot upload.
5. **Relay**: the helper reads `tools/call` from stdio, writes a request to `agent.sock`, the host emits an `agent-call` event to the main webview, `use-agent-tools.ts` runs the tool and sends `agent_reply` back, and the helper returns the MCP `content`/`isError` result. Multiple agents can connect; calls are serialized by a queue in the frontend.
6. **Errors**: invalid tool arguments or failed edits come back as MCP tool results with `isError: true` and an actionable message (e.g. missing original file, ask the user for the shift), not protocol failures.

See [`agent-tools.md`](agent-tools.md) for the full tool list and security notes.

## Publishing (optional)

`modules/publishing/` implements a user-driven YouTube upload path:

- **OAuth**: desktop loopback flow with PKCE (S256), scopes `youtube.upload` and `youtube.readonly`, random `state` validation, rejecting forged/ambiguous callbacks. Client credentials are supplied by the user in Settings.
- **Vault**: the Google client secret and resulting grant/upload session data are stored in one macOS Keychain item (`keychain.rs`); no tokens are written to disk in plaintext.
- **Review**: the UI validates metadata before network use; visibility defaults to Private; made-for-kids and channel selection are explicit. The upload checks that the file's SHA-256 digest still matches the reviewed render.
- **Resumable upload**: `infrastructure/google.rs` implements chunked resumable uploads, checks final privacy/audience against the approval, never guesses among multiple channels, refuses untrusted session links, and redacts quota/consent errors. Range math is unit-tested.
- **Status**: automated tests use mocked HTTP/Keychain layers and pass; live sign-in and upload have not been verified end-to-end. Agents have no tool that calls publishing.

## Media import and footage policy

- Import supports video/audio/picture extensions `mp4, mov, m4v, webm, mkv, mp3, wav, m4a, aac, flac, aif, aiff, png, jpg, jpeg, webp`. FFprobe extracts duration, dimensions and audio presence; FFmpeg decodes peaks for waveforms; pictures are marked `Still`.
- A video only counts as imported once one picture was decoded (`media::preview::decodes`) and the page itself got a picture (`shows` in `studio-api.ts`). When WebKit cannot show an original, `make_preview` keeps a copy in the app's `Previews` folder: first the same streams relabelled `hvc1`, and if that does not help or there is little room, H.264 of at most 1920 pixels. Exports always read the original. The folder holds up to 20 GB, and the copies not used for longest go first.
- Opening a project answers at once. `check_originals` then reads every original, as a job with progress, and only files with the same digest are used.
- `Profile` of an asset says how a camera recorded it (`media::profile`): empty, `dcinelike`, `dlog`, or `dlogm:` and the digest of the user's table in the app's `Tables` folder. The conversion comes before everything else, in the copy for the preview and in the export graph. In a full edit D-Log becomes the colour space of the file and a D-Log M table takes the clip's place for camera tables. `media/dlog.cube` is written by the engine's `lut.export`, so both editors agree. DJI's own tables are neither bundled nor put into `.cutline` files.
- Media panel import opens the macOS picker for multiple files; drop targets and an HTTPS link import path exist (HTTPS import is unverified by hand). Removing an asset from a project never deletes the user's file.
- YouTube sources are never downloaded. `add_youtube_clip`/Start–End clip create a reference (`YouTube` video id + duration) and the clip initially shows YouTube's cover picture during edit playback until an original is linked. `link_original` fingerprints the chosen file, checks length difference (>1.5 s requires explicit `shift` from the user), verifies any existing fingerprint, and only then marks the source `Linked`. Wrong files are rejected by digest. Audio graphs for YouTube sources come from the linked original.

## Testing map

| Suite | Location | What it covers |
| --- | --- | --- |
| Rust unit/integration (90 tests) | colocated `#[cfg(test)]` modules in `src-tauri/src/` | Editor validation, media probing/waveforms/fingerprints, project store/package roundtrips and failure modes, export graph/render checks with real FFmpeg + AppKit titles, discovery parsing, publishing OAuth/Google/Keychain/media mocks, MCP protocol and helper config, terminal wrappers. |
| Frontend Node tests (242 tests) | `frontend/tests/*.test.mjs` | Timeline math, playhead/cues, hole geometry, motion fixtures, studio state/history, agent edit validation and tool dispatcher behavior, and the full editor: commands, panels, timeline, viewer, titles, export, shortcuts, session and languages. |
| Engine (70 unit tests and six scripts) | `engine/src/`, `engine/tests/` | `check.py`: exports, YouTube rules, crash recovery and packing. `formats.py`: writes and opens every export, interchange and caption format. `coverage.py`: applies and draws all 306 effects and transitions. |
| Motion fixture | `tests/motion.json` | Shared 40-point Enter/Exit/Drift positions consumed by both frontend and Rust tests. |
| Shell/CSP guard | `tests/shell.sh` | Verifies static export/icons exist, the app name is in `index.html`, and CSP constraints in `tauri.conf.json`. |

Commands and environment details are in [`development.md`](development.md).

## Extension points and known rough edges

- **New agent tool**: add the schema to `src-tauri/src/modules/agents/tools.json`, implement the pure edit in `frontend/src/sections/agent/agent-edits.ts` or host-backed handling in `use-agent-tools.ts`, keep validation in `editor/application.rs` and fallback in the frontend dispatcher consistent, and update `docs/agent-tools.md` plus tests.
- **New motion preset**: add to `editor-motion.ts`, the Rust `pose` function and `tests/motion.json`; export tests verify frames.
- **New export format or codec**: extend `Plan`/`graph.rs` and the encoder layer; keep the never-overwrite and cancellation guarantees.
- **Platform support**: the export title rasteriser, `.cutline` package declaration, child webviews and Keychain code are macOS-specific today; porting to other platforms requires native equivalents.
- **Known one-off preview freeze** when launched hidden (`open -g`) is undocumented; keep an eye on it when changing clock/player synchronization.

## Linked picture and sound

A clip can show only the picture (`Part: "video"`) or play only the sound (`Part: "audio"`) of its source. Clips with the same `Link` change together. `frontend/src/sections/editor/editor-links.ts` holds these rules, and `separate()` applies them to every edit. The renderer treats each part as its own layer.

## Full editor and editing engine

The full editor is a second interface over a second model, described in [`full-editor.md`](full-editor.md). A private helper program, `cutline-engine` (`engine/`), holds one edit in memory and does all editing, drawing, mixing and encoding with the open-source Rust crates pinned in `engine/Cargo.toml`. It has its own Cargo workspace and lock file, so its dependencies never touch the app's. For object masks it starts itself a second time (`engine/src/object/model.rs`): that copy holds the models, answers over a private pipe and ends when it is not used, so the edit is never in the same program as the model. `engine/craft-trace` is the source of craft-trace without its readers for picture files.

```text
page (sections/pro) ── invoke engine / engine_frame ──► host/engine.rs ── stdin: JSON lines ──► cutline-engine
        ▲                                                     ▲                                        │
        └────────────── "engine" events ──────────────────────┴── stdout: kind, length, bytes ─────────┘
```

- **One owner.** The engine owns the full edit and its undo history. The page keeps only the last thing it was told (`engine.ts`) and sends commands. Neither the page nor the host computes an edit result.
- **Process boundary.** The engine opens no port and ends when its input closes. If it dies, waiting requests fail with a clear message, the page offers to reopen, and the next request starts it again. Its journal brings back unsaved work.
- **Frames** are raw RGBA. The host keeps only the newest and the page asks for the one after the last it has, so a slow page never builds a queue.
- **Playback** follows the sound card's clock. Preview and export use the same drawing and mixing code.
- **Rules that stay Cutline's** are enforced inside the engine program, so no caller can go around them: a YouTube video without the user's file cannot be exported (`exports.rs`), exports are written aside and moved into place when complete, and originals cannot be an export's destination.
