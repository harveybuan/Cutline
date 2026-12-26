# Cutline demo video — script, disclosure and credits

The demo is a 70-second walkthrough of Cutline: previewing a rough cut, launching an agent in the built-in terminal, watching it edit the real timeline through Cutline's MCP tools, exporting an MP4 with FFmpeg, and reviewing the result inside the app.

- Video: [`media/cutline-demo.mp4`](media/cutline-demo.mp4) (1920×1080, 30 fps, H.264 High + AAC, 69.91 s, ~16 MB)
- Poster: [`media/cutline-demo-poster.jpg`](media/cutline-demo-poster.jpg)
- Also embedded at the top of the [README](../README.md#watch-the-demo).

## Demo disclosure

**This is a scripted product walkthrough, not a recording of a live AI session or a live YouTube session.**

The video was recorded from the **real built Cutline frontend** (`frontend/out`, compiled from the source in this repository) running in headless Chrome, with a small **scripted host bridge** standing in for the parts of the macOS app that cannot run in a browser. The tool calls are issued as genuine `agent-call` events and executed by Cutline's real frontend tool dispatcher (`use-agent-tools.ts`) and real edit rules (`agent-edits.ts`), so the timeline, canvas, Inspector, undo history and export dialog you see are the actual UI responding to those edits. Everything else about the host and agent is simulated for the recording.

| Part | Real in the demo? | Notes |
| --- | --- | --- |
| Cutline frontend UI, theme, timeline, canvas preview, Inspector, undo history | **Yes** | Built static export from this repo. |
| Frontend tool dispatcher and edit validation (`agent-call` → `use-agent-tools.ts` → `agent-edits.ts`) | **Yes** | All 13 shown tool calls run through the real dispatcher. |
| Export dialog, in-app review player, project fixture | **Yes** | Review player plays a pre-rendered teaser file. |
| Tauri IPC host, SQLite projects, file pickers, FFmpeg render, MCP helper/socket | Simulated | `bridge.js` answers the limited IPC surface used by the UI; `export_edit` returns a receipt for a teaser rendered ahead of time. |
| Terminal output, Claude Code session, agent prompts and timing | Simulated | Scripted text output; no live LLM or Claude Code process is involved. |
| YouTube stage and native child webviews | Not shown / simulated | No YouTube session or network video is used in the video; the fixture project is built from local CC-BY sample clips. |
| OAuth, Keychain, publishing/upload | Not shown | No credentials or uploads are involved. |
| Voiceover, captions, intro/outro cards, cursor highlight, music, teaser edit | Produced for the demo | macOS `say` narration, rendered HTML cards/captions, Playwright recording, FFmpeg composition, original synthesized music. |

The fixture project ("Coast Weekend", 1920×1080) contains three open-movie clips, a music track and an end-card image; the agent prompt asks for a 15-second teaser using those materials. The demo intentionally shows only the editor, agent terminal, export dialog and review player — not the YouTube stage or publishing flow.

## Chapters

| Time | Chapter | What happens | Narration |
| --- | --- | --- | --- |
| 0:00 | Intro | Cutline title card. | “Meet Cutline: an open-source, local-first video manager and multitrack editor for YouTube, with an AI agent built in.” |
| 0:05 | The rough cut | The workspace opens with three clips and a 30-second timeline. The user clicks play; the canvas previews the cut. | “Here's a rough cut. Hit play to preview it in the canvas.” |
| 0:10 | Editing capabilities | Inspector and timeline visible as preview plays. | “Trim, split, layer titles and music, or animate any clip.” |
| 0:14 | Terminal | Terminal panel opens; Claude Code is launched. | “Open Cutline's built-in Terminal and launch Claude Code, Codex, or OpenCode.” |
| 0:19 | Agent reads the project | The terminal shows the prompt and `get_project`; the first trims land on the timeline via `update_clip`. | “The agent reads the project and calls Cutline's own MCP tools, updating the real timeline live.” |
| 0:25 | Trims, dissolves, music | Sintel, Jellyfish and Big Buck Bunny get trimmed and overlapped with 0.4 s fade-ins; `import_file` adds `Night Drive.wav`, and a second `get_project` + `update_clip` places the music bed under the edit. | “It trims the clips, adds cross-dissolves, and imports a music bed.” |
| 0:30 | Titles and SVG graphic | `add_title` adds “OPEN / MOVIES” and “A CUTLINE TEASER” on their own tracks; `create_graphic` rasterises an SVG end card into a layered picture. | “Next, two animated titles on their own tracks, and an SVG turned into a layered graphic.” |
| 0:36 | Real timeline, undoable | Full timeline with titles, music waveform, video tracks and end card; the preview jumps to the graphic. | “Every change lands on the real timeline and can be undone.” |
| 0:41 | Marked range + FFmpeg export | `set_project` sets the range; `playback` seeks; `export_edit` renders an MP4 marked-range export with FFmpeg and the agent reports the output path. | “Then it marks a range and exports an MP4 with FFmpeg.” |
| 0:45 | No upload, originals untouched | Agent session completes: 13 tool calls, export saved to `~/Movies/Cutline/Coast Weekend.mp4`; no upload action is offered. | “Uploading is never offered, and your originals stay untouched.” |
| 0:48 | Back in the editor | Terminal hides; the user selects the title, adjusts its Inspector, plays the edit preview across the dissolve and titles. | “Back in the full editor, adjust clips in the Inspector, and preview the sequence.” |
| 0:56 | End card + review export | Preview reaches the end-card graphic; Export is clicked, the Review export dialog opens and plays the rendered MP4 inside Cutline. | “Then review the exported file right inside Cutline.” |
| 1:01 | Originals only | Review closes; back in the editor. | “Only your originals. YouTube clips link to files you own.” |
| 1:04 | Outro | Outro card: “Edit with your AI agent.” + GitHub URL. | “Cutline. Open source, local-first, built for your AI agent. Star it on GitHub.” |
| 1:09.9 | End | Fade out. | — |

The scripted agent session in the video makes 13 tool calls: `get_project`, `update_clip` ×3 (Sintel, Jellyfish, Big Buck Bunny), `import_file` (Night Drive.wav), `get_project`, `update_clip` (music bed placement), `add_title` ×2, `create_graphic`, `set_project` (export range), `playback` (seek), and `export_edit` (MP4, marked range).

## Production notes

- **Capture**: the static export was served locally and recorded with Playwright (Chromium/Chrome, 1920×1080 viewport). A visible pointer arrow and mint click ripple were injected only for legibility of interactions; clean, cursor-free captures of the same flow were used for the README screenshots.
- **Host/agent bridge**: `demo-data.js` (fixture project, media metadata, waveform peaks, export receipt) and an injected script replacing `window.__TAURI_INTERNALS__` for the commands used by the UI. It emits `agent-call` events through the real terminal panel and returns tool results to the scripted agent loop. No network services, real credentials, or LLM APIs are used during capture.
- **Teaser render**: the 15.5 s review file was assembled ahead of time from CC-BY open-movie clips with cross-dissolves, title overlays, the original music bed and end card, matching the timeline state the fixture reaches.
- **Cards**: intro (5.0 s) and outro (5.75 s) are HTML/CSS rendered deterministically at 30 fps in headless Chrome using the Web Animations API and the bundled Public Sans variable font.
- **Captions**: 18 caption pills rendered as transparent PNG overlays and burned in at 30 fps at the bottom of the frame.
- **Audio**: narration generated with macOS `say -v Samantha -r 200`, pitch/level matched and limited; an original ambient synth bed (92 BPM, 48 kHz, generated with Python/numpy) plays underneath, louder in the intro/outro and ducked under speech; final mix encoded AAC 48 kHz stereo 192 kbps, about −13 LUFS integrated, peak around −1.1 dBFS.
- **Final encode**: 1920×1080 at 30 fps, H.264 High/yuv420p (BT.709), CRF 19, fast-start MP4, 69.91 s, ~16 MB (under GitHub's 100 MB file limit).

## Credits and licenses

### Demo footage (CC BY 3.0)

The demo's review teaser uses excerpts of open movies, trimmed, reordered, composited with dissolves/titles and an end card for this demo:

- ***Sintel*** © Blender Foundation — [durian.blender.org](https://durian.blender.org/) — licensed under [Creative Commons Attribution 3.0 Unported (CC BY 3.0)](https://creativecommons.org/licenses/by/3.0/).
- ***Big Buck Bunny*** © Blender Foundation — [peach.blender.org](https://peach.blender.org/) — licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Jellyfish** sample clip via [test-videos.co.uk](https://test-videos.co.uk/) — licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); trimmed and composited with dissolves and titles for this demo.

No YouTube footage is used in the demo video. The open-movie clips appear only as local fixture media inside the simulated Cutline project and the pre-rendered review file.

### Original material

- **Music**: “Night Drive” and the extended demo soundtrack bed are original ambient synthesizer pieces generated for this demo with a custom Python/numpy script; no samples or third-party audio recordings are used.
- **Voiceover**: synthetic macOS `say` voice (Samantha, rate 200), scripted for this demo.
- **Graphics and edit**: intro/outro cards, captions, captions/layout, Cutline logo and UI are original to Cutline (MIT License, © 2026 Cutline contributors).
- **Fonts**: Public Sans (SIL Open Font License 1.1) via `@fontsource-variable/public-sans`.

### Software shown

Cutline is MIT-licensed open-source software. The demo uses and/or depicts Next.js, React, MUI, Tauri, Rust, FFmpeg, xterm.js, Claude Code (name referenced in the scripted terminal), and open-movie sample media. Claude Code is a product of Anthropic; Cutline is not affiliated with or endorsed by Anthropic, Google/YouTube, OpenAI, OpenCode, or the Blender Foundation. Third-party names and marks belong to their respective owners.

If you reuse or re-upload this demo video, keep the attribution above (or an equivalent credit list pointing to the sources and CC BY 3.0) for the open-movie clips.
