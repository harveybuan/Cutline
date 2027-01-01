<p align="center">
  <img src="docs/media/cutline-logo.png" width="112" alt="Cutline logo" />
</p>

<h1 align="center">Cutline</h1>

<p align="center">
  <strong>The open-source, local-first, agentic video manager and multitrack editor for YouTube.</strong><br />
  Built for macOS with Tauri 2, Rust, Next.js and FFmpeg. Your originals stay yours, and your AI agent edits the real timeline.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c997.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/status-alpha-f5a623.svg" alt="Status: alpha" />
  <img src="https://img.shields.io/badge/platform-macOS%2013%2B%20(Apple%20silicon)-111.svg" alt="macOS 13+ (Apple silicon)" />
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%C2%B7%20Rust%20%C2%B7%20Next.js%2015-111.svg" alt="Tauri 2, Rust, Next.js 15" />
</p>

---

## Watch the demo

[![Watch the Cutline demo](docs/media/cutline-demo-poster.jpg)](docs/media/cutline-demo.mp4)

▶ **[Open the 70-second demo video](docs/media/cutline-demo.mp4)** (MP4, 1920×1080, 30 fps, ~16 MB)

The demo follows one edit from rough cut to finished teaser: previewing in the canvas, launching an agent in the built-in terminal, watching it call Cutline's MCP tools to trim clips, add dissolves, place a music bed, add animated titles and an SVG graphic, export an MP4 with FFmpeg, and review the result inside Cutline.

> **Demo disclosure.** The walkthrough was recorded from the real built Cutline frontend in headless Chrome, with a scripted host bridge standing in for Tauri and a scripted agent session. The tool calls go through Cutline's real frontend tool dispatcher and change the real timeline, but **no live LLM, Tauri host, or YouTube session is involved**. The exported teaser in the demo uses CC-BY open-movie clips and original music, not YouTube footage. Script, timeline, and credits: [`docs/demo-script.md`](docs/demo-script.md).

## Contents

- [Purpose](#purpose)
- [Features and capabilities](#features-and-capabilities)
- [Screenshots](#screenshots)
- [How the agent workflow works](#how-the-agent-workflow-works)
- [Install and build from source](#install-and-build-from-source)
- [Usage overview](#usage-overview)
- [Project layout](#project-layout)
- [Status, verification and known limitations](#status-verification-and-known-limitations)
- [Updates](#updates)
- [Footage, privacy and safety](#footage-privacy-and-safety)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)
- [Credits](#credits)

## Purpose

Cutline brings three jobs into one local Mac app:

1. **Collect references from YouTube** — search and watch YouTube in a single stage, and mark clips straight onto a timeline.
2. **Edit, from quick cut to finished film** — start on a simple multitrack timeline, and open the same edit in the full editor when it needs effects, colour, keyframes, a sound mixer or captions.
3. **Hand the busywork to an AI agent** — open a real terminal inside the app and let Claude Code, Codex or OpenCode edit the open project through Cutline's own MCP tools, while every change remains visible and undoable by hand.

Cutline is **not a YouTube downloader**. YouTube clips are stored as references (video id + time range). To export, you link the original file you already own; Cutline verifies it, keeps the YouTube reference aligned, and never downloads or extracts videos from YouTube. This is a deliberate product and legal choice, not a missing feature. The one exception is a stream that is live while you watch it: you can [record it](docs/live-clips.md) after confirming that you may.

The app is local-first: projects live in a local SQLite database and autosave as you work; media stays in place on your disk; `.cutline` project packages carry `project.json` plus a `Media/` folder; and nothing is uploaded unless you explicitly start a YouTube upload yourself.

## Features and capabilities

### One stage: YouTube and your edit together

- The stage has two modes: **YouTube** and **Your edit**. A real YouTube session runs in an isolated native child webview, with no API key required — search, browse and watch the actual YouTube site.
- **Start clip / End clip** or **Add whole video** turn the moment you are watching into a clip on the timeline, with no dialog. Touching the timeline, ruler or play switches to the edit view.
- YouTube clips look and behave like imported media: move, scale, animate, lay titles over them, and hear their sound through the edit. Cuts use two player views so playback can move across clips.

### Live clips from Twitch and YouTube

- Switch the stage to **Twitch**, or open a YouTube live stream, and press **Record**. Clips can be cut while the stream goes on.
- Cutline listens along. A small model on your Mac recognises laughter, cheering, shouting and more, and moments are marked where people react, the sound jumps or chat gets busier. Save one with a click, or let strong ones be saved by themselves, over the whole stream.
- **Agent** starts Claude Code, Codex or OpenCode in the terminal with the task of watching the recording and keeping the best moments.
- Needs [Streamlink](https://streamlink.github.io/): `brew install streamlink`. Details and limits: [`docs/live-clips.md`](docs/live-clips.md).

### Built-in agent terminal + MCP tools

- The **Terminal** button opens your own macOS `zsh` inside Cutline, with one-click shortcuts for **Claude Code**, **Codex** and **OpenCode**. Hiding the panel leaves the agent running.
- Cutline runs a local MCP server over a private Unix socket (`agent.sock`, mode `0600`) relayed by `Agent/cutline-helper`, plus generated `mcp.json`, `opencode.json` and shell wrappers. Claude Code is launched with `--strict-mcp-config` and only `mcp__cutline` pre-approved; Codex gets command-line MCP flags; OpenCode reads the generated `opencode.json`.
- **24 MCP tools** let an agent read the project, search/open/play YouTube, add YouTube clips, start projects, import files, link originals, reuse sources, draw SVG graphics, add/edit/split/delete clips, add titles, change canvas/export range, animate, undo/redo, seek playback, and export MP4/MP3. Five of them work in the full editor: open it, read the edit, find commands, run up to 200 commands as one undo step, and look at a picture of the result.
- Agent edits are the same edits you make by hand: they land on the open timeline, can be undone step by step, and are validated by the same frontend edit rules.
- **There is no publish or upload tool.** Agents can prepare and export an edit; uploading is always a user action.

### Two editors in one app

| | Simple editor | Full editor |
| --- | --- | --- |
| For | Quick cuts, clips from YouTube, a teaser | Finishing: effects, colour, sound, captions |
| Opens with | Every new project | **Full editor** in the top bar |
| Your edit | Stays as it was | Rebuilt from the simple one the first time |

### The full editor

![The full editor with its monitors, tracks, effects and media](docs/media/screenshot-full-editor.jpg)

*The page of the app with the real editing engine, run in a browser for the picture. Footage: Sintel and Big Buck Bunny © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).*

- **Precise editing**: ripple, roll, slip, slide, rate stretch and razor tools, insert and overwrite, nested sequences, subclips, markers, several sequences in tabs, 200 undo steps with a history list.
- **306 effects and transitions** with keyframes and easing, adjustment layers, blend modes, tracked masks, optical-flow speed changes and a stabiliser.
- **Colour** with curves, wheels, LUTs, a secondary correction, shot matching, waveform, parade, vectorscope and histogram.
- **Sound** with a track mixer, sends, submixes, automation, loudness matching, repair, ducking under speech and voice recording.
- **Captions and speech**: caption tracks, SRT, VTT, SCC, MCC, STL, TTML and DFXP, speech to text on your Mac, editing by transcript, removal of pauses and filler words.
- **Several cameras**, synchronised and switched while the edit plays.
- **Exchange**: FCP XML, FCPXML, OTIO, EDL and AAF in and out, OMF out, Premiere Pro project files in.
- **Export**: H.264, HEVC, ProRes, DNxHR, image sequences, GIF and audio formats, YouTube presets, a loudness target, your own presets and a queue.
- **Your workspace**: panels that move, or open in windows of their own, light and dark looks, an interface from 70 to 160 %, 19 languages, and nearly every command in the search (`⇧⌘P`) with a key of your choice.

Everything it does, and what it does not, is in [`docs/full-editor.md`](docs/full-editor.md).

### The simple editor

- **16 tracks** (higher tracks draw on top), up to **1,000 clips**, a **24-hour** timeline, fixed **30 fps** editing grid.
- Canvas presets: **16:9** (1920×1080), **9:16** (1080×1920), **1:1** (1080×1080) and **4:5** (1080×1350).
- Trim, split, move, duplicate, delete, drag and drop across tracks; per-clip volume and mute; fade in/out; cross-dissolves by overlapping clips with a fade; real waveforms for audio and video; still images.
- **Linked picture and sound**: every video lies on the timeline as two clips with their own track, volume and fades. They change together until you unlink them.
- **Titles** on their own tracks with font size, colour, position, fades and animation.
- **Motion** for clips, titles and graphics: `Enter` / `Exit` (`slide_up`, `slide_down`, `slide_left`, `slide_right`, `pop`) and `Drift` (`zoom_in`, `zoom_out`, `pan_left`, `pan_right`), shared between preview and export.
- **SVG graphics**: `create_graphic` rasterises an agent-authored SVG into a layered image asset. Scripts and external files are not loaded; transparent areas stay transparent.
- **Marked range**: set In/Out points (whole timeline or marked range) for preview loops and export.
- **Undo/redo** (80-history states) via toolbar or ⌘Z / ⇧⌘Z, including undoing agent edits; text fields keep normal text undo.
- **Shortcuts**: `Space` play/pause, `←`/`→` step one frame (`Shift` = 1 s), `Home`/`End`, `I`/`O` mark in/out, `S` split, `T` add title, `D` duplicate.

### Originals-first footage policy

- Imported media is whatever you give Cutline: `mp4, mov, m4v, webm, mkv, mp3, wav, m4a, aac, flac, aif, aiff, png, jpg, jpeg, webp`.
- Cutline looks in Downloads, Movies and Desktop for your file of a YouTube video. One named with the video's ID is linked by itself; one with the same title and length needs your confirmation.
- A YouTube clip stays a reference until you link an original file for that source. Exporting requires every YouTube source to be linked.
- If the original's duration differs from the YouTube reference by more than 1.5 s, Cutline asks for the offset (`Shift`) so the right moment stays aligned. Linking is confirmed, not guessed.
- Linked originals are checked by SHA-256; a changed or wrong file with the same name is refused. Audio graphs for YouTube clips are built from the linked original, never faked.
- **No downloading of YouTube videos, past broadcasts or Twitch VODs.** Only a stream that is live while you watch it can be recorded, by you and after you confirm that you may. See [live clips](docs/live-clips.md).

### Export and review

- **MP4** (H.264/AAC via FFmpeg) and **MP3** audio export from an immutable project snapshot, so editing can continue while a render runs.
- Export the **entire timeline**, the **marked range**, or a single original. Files are always written to a **new path** and never overwrite an original.
- Interactive exports ask where to save; agent exports auto-save to `~/Movies/Cutline`. Progress and cancellation are supported by the job runner.
- After export, Cutline can **review the exported file in-app** before you upload it yourself.
- The full editor has more formats and a queue, see [`docs/full-editor.md`](docs/full-editor.md).
- Preview and export share motion/cue formulas, checked by Rust and frontend tests.

### Projects and persistence

- Projects autosave to local SQLite, with crash recovery on next launch.
- Save/Save As to a **`.cutline` package** (a macOS package containing `project.json` and `Media/`). Media is cloned with `clonefile` where the filesystem allows, verified by SHA-256, and referenced in place when opened on another Mac.
- If a `.cutline` file differs from the same project already on this Mac, Cutline asks whether to open the local version or the file as a copy; it never silently overwrites local work.
- YouTube-only clips save as references until an original is linked.

### Optional YouTube publishing (user-driven)

- YouTube Data API v3 OAuth desktop flow with your own Google client ID/secret; credentials and grant are stored in the macOS Keychain.
- A review sheet shows the selected file, channel, title, description, visibility (default **Private**) and made-for-kids setting before anything is sent, and uploads use resumable sessions.
- Publishing is mocked in automated tests and the live sign-in/upload path is **not yet verified end-to-end** (see [Status](#status-verification-and-known-limitations)). No credentials ship with the app.

### Updates

Cutline looks for a newer version about once a day, in the background, some seconds after it starts or while it runs, and once more after a start when it could not keep a note of the last time. When there is one, a small notice offers **What's new**, **Update** and **Later**. Nothing is downloaded until you press **Update**. The download is checked against the key the app was built with, the app is replaced, and it starts again.

- It waits while there is something to lose: a recording or clip being saved, an import, export or upload, a voice-over, an agent at work, or a change that is not saved yet. While it installs, nothing new starts. Restarting closes the terminal and any agent in it.
- **Cancel** works until the app is being replaced. If replacing fails, Cutline goes on as it was. If the new app does not start again by itself, Cutline stays closed, updated and with everything saved: open it yourself.
- The app is not signed by Apple, so after an update macOS may ask again for folders and the microphone.
- A copy opened straight from the download may be run by macOS from a temporary place, and cannot update itself. Move it to Applications first.
- Copies built without the key, and development builds, only say that a newer version exists.
- Switch the automatic look off in **Settings**. **Help → Look for a newer version** in the full editor, and **Look now** in Settings, still work. Agents have no tool for updating.

Versions up to 0.3.0 cannot update themselves: download the next one from [Releases](https://github.com/harveybuan/Cutline/releases) once.

## Screenshots

These screenshots of the simple editor come from the same scripted demo session recorded from the real built frontend (with the demo's CC-BY open-movie footage).

| Workspace | Agent editing live |
| --- | --- |
| ![Cutline workspace with media, canvas, inspector and timeline](docs/media/screenshot-workspace.jpg) | ![Agent terminal editing the timeline with an SVG graphic](docs/media/screenshot-agent.jpg) |
| **Titles, graphic and inspector on the timeline** | **Reviewing the exported MP4 inside Cutline** |
| ![Titles, graphic and inspector on the timeline](docs/media/screenshot-timeline.jpg) | ![Review export dialog playing the rendered MP4](docs/media/screenshot-export.jpg) |

![Agent session finished: 13 tool calls, export saved, timeline and titles on screen](docs/media/screenshot-agent-done.jpg)

*The scripted agent session at its end in the demo: 13 tool calls, the export toast, and the finished timeline.*

## How the agent workflow works

```text
Claude Code / Codex / OpenCode  (inside Cutline's built-in Terminal)
        │  MCP over stdio
        ▼
Agent/cutline-helper  ──private Unix socket (0600)──►  Cutline Tauri host
                                                            │  agent-call event
                                                            ▼
                                              Frontend tool dispatcher
                                         (use-agent-tools.ts + agent-edits.ts)
                                                            │
                                                            ▼
                                      Real open project: timeline, preview, undo history
```

1. Open a project in Cutline and click **Terminal**. Cutline starts your login shell in the app's data folder, where it has written MCP configuration for the supported agents.
2. Click **Claude Code**, **Codex** or **OpenCode** (or type the command yourself). The agent starts alongside the editor, with Cutline exposed as the `cutline` MCP server.
3. Ask for an edit in plain language. The agent calls Cutline tools such as `get_project`, `update_clip`, `add_title` or `export_edit`.
4. Each call arrives at the host, is forwarded to the frontend, and is applied with the same edit functions used by the UI. The timeline, canvas, Inspector and undo history update live.
5. Exports from `export_edit` go to a new file under `~/Movies/Cutline`; the agent is told where it was written and can continue working. Uploading remains unavailable to agents.

In manual testing so far, Claude Code built a two-clip portrait edit with a dissolve and title from one prompt, and OpenCode built a 62-clip edit from one brief (rendered with a stand-in video). See [`docs/agent-tools.md`](docs/agent-tools.md) for the full tool reference, setup details, supported prompts, and security model, and [`docs/architecture.md`](docs/architecture.md) for how the pieces fit together.

## Install and build from source

Download the app from [Releases](https://github.com/harveybuan/Cutline/releases), or build it from source as below. The download is not notarized by Apple, so macOS warns you the first time you open it.

### Requirements

- macOS 13 or newer on Apple silicon (the primary target; Intel is not tested)
- Xcode Command Line Tools and a Rust toolchain (`rustup`, stable)
- Node.js 20+ with Corepack (Yarn 1.22.22 is pinned in `frontend/package.json`)
- `ffmpeg` and `ffprobe` — `brew install ffmpeg`. The simple editor needs them. The full editor reads and writes video by itself.
  - Cutline looks for them next to the executable first, then in `/opt/homebrew/bin` and `/usr/local/bin`.
  - Homebrew's FFmpeg build includes GPL components (x264). See [Licensing and distribution notes](docs/development.md#licensing-and-distribution-notes) before distributing a bundled app.

### Build the macOS app

```sh
git clone https://github.com/harveybuan/Cutline.git
cd Cutline
brew install ffmpeg
(cd frontend && corepack yarn install)
source scripts/env.sh
bash scripts/package-macos.sh
open dist/Cutline.app
```

`scripts/env.sh` keeps Cargo, Yarn and temporary build files under `.build/` inside the repo (or wherever `BUILD=/path` points). `scripts/package-macos.sh` builds the static frontend, runs shell/CSP guards, builds the editing engine and the Tauri app, copies them to `dist/Cutline.app`, and ad-hoc signs it. Because the build is not Developer ID signed or notarized, macOS Gatekeeper may ask you to confirm opening it.

### Development

```sh
source scripts/env.sh
tauri dev            # desktop app with Next.js dev server (http://localhost:8082)
```

Start it with `tauri dev`, not `cargo run`: a development build loads its interface from the server on port 8082, so without that server the window stays blank.

For UI-only work, `cd frontend && corepack yarn dev` serves the frontend in a browser; native commands are unavailable without the Tauri host.

### Tests and checks

```sh
source scripts/env.sh
cargo test --workspace
(cd frontend && node --test tests/*.test.mjs && corepack yarn typecheck && corepack yarn lint)
(cd engine && cargo test --release)
```

The tests cover the Rust core (media probing, waveform peaks, SQLite projects and `.cutline` packaging, relink checks, export graph and renderer checks, mocked publishing, MCP protocol, terminal wrappers) and the frontend (timeline math, history, motion/cue fixtures, agent edit validation and tool calls). More details, troubleshooting and packaging notes are in [`docs/development.md`](docs/development.md).

## Usage overview

### Projects and media

- Launch Cutline; the current project is restored or recovered automatically.
- **Import media** (or drag files in) adds video, audio and pictures to the project and the end of the timeline. The link icon imports from an HTTPS address (implemented, not yet verified by hand).
- **Projects** lists local projects. **Save** writes a `.cutline` package; Save As chooses a new location.
- Removing an item from the project does not delete the file from disk.

### YouTube clips and originals

- Switch the stage to **YouTube**, search or browse, and play a video.
- Use **Start clip** / **End clip** around a moment, or **Add whole video**, to place a reference clip on the timeline.
- When you are ready to export a clip sourced from YouTube, attach the original file you own for that source. If the lengths differ, confirm the offset. Cutline stores the link and verifies the file's SHA-256 before rendering.

### Editing

- Select a clip to edit it in the **Inspector**: timing, source in, track, crop/scale/position, volume, animation, fades, title styling.
- Click **Full editor** for everything the simple one lacks. **Learn** there has short lessons.
- Use the timeline to drag clips, trim edges, split (`S`), duplicate (`D`), mark ranges (`I`/`O`) and jump around (`Space`, arrows, Home/End).
- Add titles with `T` or the Title button. Titles never auto-wrap; use explicit line breaks and keep lines short.
- For dissolves, overlap two clips on the same track and give the later clip a fade-in (the agent uses the same rule via `update_clip`).

### Export and review

- **Export** opens the export sheet: choose MP4 video or MP3 audio and the range (entire timeline or marked range), then choose where to save.
- Agent exports run with `export_edit` and save to `~/Movies/Cutline` without overwriting anything.
- Use **Review** in the export sheet to play a previous export in-app, reveal it in Finder, or start a new export.
- Uploading to YouTube is a separate, explicit step from the Review sheet; it requires your own Google OAuth client credentials in Settings.

### Quick agent prompt examples

```text
Turn this rough cut into a 15-second teaser: cross-dissolves, a music bed,
two animated titles, an SVG end card — then export it to MP4.

Make a 1080×1920 vertical cut of the clips, add a bold title in the first
three seconds, and put a gentle zoom on every clip.

Read the project, trim the first clip to 6 seconds with a 0.4s fade out,
add a title at 1s, and show me the result without exporting.
```

## Project layout

```text
.
├── frontend/                       Next.js 15 + React 19 + MUI 7 static-export UI
│   ├── src/sections/
│   │   ├── studio/                 studio shell, project state, history, API bridge, export dialog
│   │   ├── editor/                 timeline, preview compositor, cue/motion math, inspector
│   │   ├── discovery/              YouTube stage, native view bridge, video deck
│   │   ├── pro/                    the full editor: panels, timeline, monitors, commands, export
│   │   ├── agent/                  tool dispatcher (use-agent-tools.ts) and edit rules (agent-edits.ts)
│   │   └── publishing/             export/review dialog
│   ├── tests/                      Node test runner suites (242 tests)
│   └── scripts/icons.mjs           generates icon bundle before Next build
├── engine/                         editing engine of the full editor (`cutline-engine`, own workspace)
├── src-tauri/                      Tauri 2 app + Rust workspace member `cutline`
│   ├── src/main.rs                 entry point
│   ├── src/host/                   app window, child webviews, terminal/MCP socket, files, jobs, menu
│   └── src/modules/
│       ├── projects/               SQLite store, `.cutline` packages, crash-safe save/open
│       ├── media/                  FFprobe metadata, waveform peaks, import validation
│       ├── editor/                 project validation and edit rules
│       ├── export/                 FFmpeg filter graph, AppKit title rasteriser, render/capture
│       ├── discovery/              YouTube URL/ID handling and browser helpers
│       ├── publishing/             YouTube OAuth, Keychain vault, resumable upload
│       └── agents/                 MCP protocol + canonical tools.json (33 tools)
├── docs/                           architecture, full editor, agent tools, demo script, development notes, media
├── scripts/                        build environment, engine, licences, versions and macOS packaging
└── tests/                          shared motion fixtures and shell/CSP guards
```

See [`docs/architecture.md`](docs/architecture.md) for the full picture.

## Status, verification and known limitations

Cutline is an **early public alpha** (`0.3.0`). It is a real, working local editor, and it has also only been exercised on the development machines and test media described below. Treat it as an ambitious project you can run, inspect and improve — not a finished commercial NLE.

**Verified by hand in the packaged app during development**

- Importing a local 200-second file through the macOS picker (including a path with spaces) and generating its real waveform.
- Trimming to 02:15–03:00 and exporting MP4 and MP3: both 45.000 s, with 45 one-second beeps within 0.04 ms of expected times and picture starting at source second 135.
- A dissolve, title track and 1080×1920 portrait canvas: preview and exported frame match at 5.5 s, and the title appears/disappears on the exact frame.
- Project reopened intact after a hard kill.
- A moved original replaced by a same-named different file was detected; the wrong file was refused and the true original reconnected.
- Undo/redo from keyboard and toolbar; Settings with no credentials.
- Live YouTube in the packaged app: search, open, clip; in an isolated copy, paused seeks, playback across a cut between two YouTube clips, linking an original that starts 10 s later, both audio graphs, and an export whose frames matched.
- The 19 MCP tools of the simple editor exercised through the helper; Claude Code built a portrait edit from one prompt; OpenCode built a 62-clip edit from one brief (with a stand-in video). Codex connects but the test workspace was out of credits.

**The full editor, checked in the packaged app and by its test scripts**

- A scripted edit and its export, panels in windows of their own, a live YouTube clip under a title, a refused export while a YouTube clip has no file, and unsaved work offered again after the engine was stopped.
- All 306 effects and transitions applied and drawn, and every export, interchange and caption format written and opened again.

**Not yet verified / known limitations**

- In the full editor: recording with a real microphone, the speech models that are downloaded on request, sound cards other than the built-in one. Changes in one editor do not reach the other after the first time. Its other limits are listed in [`docs/full-editor.md`](docs/full-editor.md#known-limits).

- Live YouTube sign-in and uploads have only been tested against mocks; no real credentials were supplied. The OAuth flow, review sheet and resumable upload code are implemented but unverified end-to-end.
- YouTube Shorts, live streams, marking clips during ads, and dissolving between two live YouTube clips (only the upper one plays live; export handles it).
- Dragging files from Finder into the window (picker and drop-target code exist; only picker import was verified by hand).
- Choosing an original for a YouTube clip through the real macOS picker (an isolated copy used a fixed path), HTTPS import, launching offline, cancelling an export from the UI, full-disk handling, long-clip drift, and 4K.
- FFmpeg/FFprobe are not bundled. On a Mac without them, import and export in the simple editor are unavailable. The Homebrew build is GPL (x264); bundling requires a codec/licence decision.
- The app is ad-hoc signed, not Developer ID signed or notarized; building locally changes the signature, so macOS may re-ask for file access.
- One unexplained preview freeze was seen once when launched hidden (`open -g`) behind other windows; it did not recur in normal or later hidden launches. Watch for it.
- YouTube can change its site or player at any time, which may affect the embedded stage or clip-marking flow.
- macOS 13+ Apple-silicon is the primary target; Intel and other platforms are untested. Windows/Linux are not supported by the current native host code.

If you find a bug or want to help close one of these gaps, see [Contributing](#contributing).

## Footage, privacy and safety

- **Originals only.** Cutline does not download, extract or re-encode YouTube videos; the only thing it can record is a stream that is live while you watch it, which the terms of YouTube or Twitch may not allow without permission. For videos it stores YouTube references and requires user-owned original files to export YouTube-sourced clips. Use it only with footage you have the rights to use, and respect YouTube's Terms of Service and copyright law.
- **Local by default.** Projects, history, media paths and caches stay on your Mac. No telemetry, analytics or Cutline account exists.
- **What is asked of GitHub.** About once a day (once more after a start when the note of the last time could not be kept), and when you look yourself, Cutline fetches one small file from the latest release on GitHub; **Update** then downloads the new app from there. GitHub sees what it sees of any download, such as your IP address and the name of the updater. Nothing about you, your projects or your media is sent. Switch it off in Settings ([Updates](#updates)).
- **Isolated web content.** The YouTube stage runs in a separate incognito child webview restricted to `youtube.com`; desktop commands are only accepted from Cutline's own main webview. The app enforces a strict Content-Security-Policy (subject to the MUI style exception documented in `tests/shell.sh`).
- **Agents get a narrow Cutline toolset, not an OS sandbox.** Claude Code is started with `--strict-mcp-config` and only `mcp__cutline` pre-approved, so instructions encountered in YouTube pages cannot reach other MCP services connected to Claude. Its built-in tools still follow your own permission mode, and the agent process runs as your macOS user. The helper socket is user-private (`0600`). Agent-authored SVG is rendered as an image without scripts or external loads.
- **No silent upload.** Agents have no upload/publish tool. Uploads only happen when you confirm the review sheet in the UI, default to Private, and use credentials kept in your macOS Keychain.
- **Never share credentials.** Cutline ships no API keys, OAuth secrets or tokens. Settings lets you enter your own Google OAuth client ID/secret if you want to try publishing.

To report a vulnerability, follow [`SECURITY.md`](SECURITY.md).

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — process model, stage, timeline/preview, export pipeline, storage, agent bridge, security.
- [`docs/full-editor.md`](docs/full-editor.md) — what the full editor can do, its files, limits, languages and checks.
- [`docs/agent-tools.md`](docs/agent-tools.md) — agent terminal setup, MCP tool reference, safety model, example prompts.
- [`docs/development.md`](docs/development.md) — environment, build, test, packaging, troubleshooting, verification status and distribution licensing notes.
- [`docs/demo-script.md`](docs/demo-script.md) — demo video chapters, disclosure, production notes, and credits.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) · [`SECURITY.md`](SECURITY.md) · [`CHANGELOG.md`](CHANGELOG.md)

## Contributing

Contributions are welcome — especially fixes for the unverified areas above, packaging/notarization help, broader tests, and documentation improvements. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first, keep pull requests focused, and never commit personal media, credentials or agent state. For security issues, use the process in [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

## License

Cutline is released under the [MIT License](LICENSE). © 2026 Cutline contributors.

Third-party software and assets keep their own licenses: FFmpeg is invoked as an external executable and is not included in this repository; the demo video includes CC-BY 3.0 footage and original generated music; the interface uses MUI components (MIT) with a theme written for Cutline, and icons from Material Symbols (Apache 2.0). The editing engine uses open-source Rust crates, listed with their licences and sources in [`engine/THIRD-PARTY.md`](engine/THIRD-PARTY.md); the notices are also inside the app. See [Credits](#credits) and [`docs/demo-script.md`](docs/demo-script.md).

## Credits

- **Demo footage:** *Sintel* and *Big Buck Bunny* © Blender Foundation, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) via [durian.blender.org](https://durian.blender.org/) / [peach.blender.org](https://peach.blender.org/). Jellyfish clip via [test-videos.co.uk](https://test-videos.co.uk/), licensed CC BY 3.0. Demo music and edit animation are original, generated for the demo.
- **Font:** Public Sans (SIL Open Font License 1.1).
- **Interface:** [MUI](https://mui.com/material-ui/) components (MIT) with Cutline's own theme, and [Material Symbols](https://fonts.google.com/icons) icons (Apache License 2.0).
- **Built with:** [Tauri](https://tauri.app/), [Rust](https://www.rust-lang.org/), [Next.js](https://nextjs.org/), [React](https://react.dev/), [MUI](https://mui.com/), [FFmpeg](https://ffmpeg.org/), [xterm.js](https://xtermjs.org/), and the [Model Context Protocol](https://modelcontextprotocol.io/).
- **Agents tested:** [Claude Code](https://www.anthropic.com/claude-code), [OpenAI Codex](https://openai.com/codex/), [OpenCode](https://opencode.ai/).

If you believe an attribution is missing or incorrect, please open an issue so it can be fixed.
