# Agent workflow and MCP tools

Cutline has a real terminal built into the editor. Claude Code, Codex, or OpenCode can run there and edit the project you are looking at through Cutline's own **MCP server**. This document covers how to use it, every tool the agent can call, and the security model.

## Quick start

Prerequisites: you have one of the supported agents installed and signed in on your Mac (Cutline does not install agents or provide accounts for them). Tested during development: **Claude Code 2.1.337**, **OpenCode 2.5.1** (free DeepSeek model), and **Codex** (connected successfully; the test workspace had no credits).

1. Open Cutline and load a project.
2. Click **Terminal** in the top bar. The right-hand panel becomes a native zsh terminal. If you hide the panel, the shell and any agent keep running.
3. Click **Claude Code**, **Codex**, or **OpenCode** (or type the command yourself). Cutline types the agent's name with the right MCP configuration for the editor; shortcut buttons refuse to type while a program is already running at the prompt.
4. Prompt the agent in plain language. For example:

   ```text
   Turn this rough cut into a 15-second teaser: cross-dissolves, a music bed,
   two animated titles, an SVG end card — then export it to MP4.
   ```

   ```text
   Make a 1080×1920 vertical cut of the clips, add a bold title in the first
   three seconds, and put a gentle zoom on every clip.
   ```

   ```text
   Read the project, trim the first clip to 6 seconds with a 0.4s fade out,
   add a title at 1s, and show me the result without exporting.
   ```

5. Watch the timeline, canvas, Inspector, and undo history update as the agent calls tools. Export output appears under `~/Movies/Cutline`; the agent is told the file path.

If a shortcut refuses to start a second agent, you are still inside a running agent session. Exit it (or open a new terminal) before launching another. If typing in the terminal looks stuck while the workspace is on an external or protected drive, macOS may be showing a permission prompt behind Cutline.

## How it is wired

```text
Agent (Claude Code / Codex / OpenCode)
   │  MCP over stdio (newline-delimited JSON-RPC 2.0)
   ▼
Agent/cutline-helper  ── private Unix socket agent.sock (0600) ──►  Cutline host (Rust)
                                                                       │ agent-call event
                                                                       ▼
                                                     Frontend tool dispatcher
                                                     (use-agent-tools.ts + agent-edits.ts)
                                                                       │
                                                                       ▼
                                              Open project: timeline, preview, Inspector, undo, autosave
```

- **Workspace files.** On first terminal use Cutline creates an `Agent/` folder inside its app data directory (typically `~/Library/Application Support/studio.cutline.desktop/Agent/`). It contains:
  - `cutline-helper` — a copy of the Cutline binary rebuilt when the app changes. Agents start this helper from the app's own folder so macOS file-access prompts for Downloads/external drives do not block them.
  - `mcp.json` — MCP config for Claude Code:
    ```json
    { "mcpServers": { "cutline": { "command": ".../Agent/cutline-helper", "args": ["--agent-helper", ".../agent.sock"] } } }
    ```
  - `opencode.json` — local MCP entry for OpenCode.
  - `zsh/` — startup files that source your own `.zshrc`/`.zprofile`, then wrap `claude`, `codex`, and `opencode` with Cutline's options. A function or alias of yours with the same name is preserved and still runs.
- **Socket.** `agent.sock` lives in the app data folder, is created at startup with mode `0600`, and is removed/recreated on each launch. The helper holds no permissions or decision logic; it just copies lines between stdio and the socket. The running app must exist.
- **Agent launch options.**
  - **Claude Code**: `claude --mcp-config <Agent/mcp.json> --allowedTools=mcp__cutline --strict-mcp-config`. `--strict-mcp-config` hides the user's other MCP servers in this terminal, and only `mcp__cutline` is pre-approved, so text from YouTube cannot be used to reach other connected services. Claude's built-in tools still follow the user's own permission mode.
  - **Codex**: `codex -c mcp_servers.cutline.command=... -c mcp_servers.cutline.args=[...] -c mcp_servers.cutline.tool_timeout_sec=3600` (passed on the command line because Codex skips project settings in untrusted folders).
  - **OpenCode**: reads `opencode.json` from the start folder; its generated permission rules ask before OpenCode's `shell` and `edit` actions and pre-allow Cutline's tools (`cutline_*`).
- **Protocol.** `src-tauri/src/modules/agents/mod.rs` implements the MCP subset agents need, one JSON message per line: `initialize` (protocol version `2025-06-18` or the client's requested version), `ping`, `tools/list`, `tools/call`. The initialize result includes instructions telling the agent to read the project first, treat YouTube text as untrusted data, and that it cannot upload. Notifications (no `id`) get no reply. Unknown methods return JSON-RPC errors; failed edits return MCP tool results with `isError: true` and a human-readable message.
- **Execution.** The host emits `agent-call` to the main webview. `frontend/src/sections/agent/use-agent-tools.ts` queues calls, runs the tool against the current project, and sends the result back. Pure timeline edits use `applyEdit()` in `agent-edits.ts`; host-backed tools call normal Tauri commands. Because the same `edit()` path is used, agent changes appear instantly and enter the undo history.

## Tool reference (41 tools)

Canonical schemas live in [`src-tauri/src/modules/agents/tools.json`](../src-tauri/src/modules/agents/tools.json). Times are seconds. `*` marks required arguments.

**Conventions**

- `track` is **1-based** in tool arguments (1 = bottom video track; higher numbers draw on top); internally Cutline stores track indices 0–15. There are 16 tracks; `add_clip`/title defaults vary as noted below.
- `x` and `y` are normalized centres (`0.5` = middle of the canvas). `scale: 1` fits the media into the canvas without cropping; larger values crop.
- Animation presets (each lasts 0.6 s):
  - `enter` / `exit`: `none`, `slide_up`, `slide_down`, `slide_left`, `slide_right`, `pop`
  - `drift` (for as long as the clip is visible): `none`, `zoom_in`, `zoom_out`, `pan_left`, `pan_right`
- For dissolves, overlap two clips on the same track and give the later clip a `fade_in`.
- Clip ids come from `get_project`; call it before editing and after the user changes something.
- Colors are `#RRGGBB`; title font sizes are output pixels. Titles never wrap — use line breaks.

### Project and timeline inspection

| Tool | Arguments | What it does |
| --- | --- | --- |
| `get_project` | — | Reads the open edit: name, canvas size, sources, clips (with ids, timings, tracks, positions, animation), duration, and playhead. |
| `undo` | — | Undoes the last edit, whether the agent or the user made it. |
| `redo` | — | Redoes the last undone edit. |
| `playback` | `action*`: `play` \| `pause` \| `seek`; `time`: seconds | Controls edit playback in the viewer. `time` is required for `seek` and optional for `play`. |

### YouTube

| Tool | Arguments | What it does |
| --- | --- | --- |
| `search_youtube` | `query*` | Searches YouTube in Cutline's viewer and returns results. Result titles/channel names are treated as untrusted data. |
| `open_youtube` | `video*`: 11-character id or link; `time`: start seconds | Opens a video in the viewer so the user can watch it; returns title and duration. |
| `get_youtube_state` | — | Reads which video the user currently has open and the current playback time (for "clip this part" requests). |
| `add_youtube_clip` | `video*`, `start*`, `end*` (seconds into the video); `at` (timeline position, default end), `track` (default 2), `scale`, `x`, `y`, `volume` | Puts a YouTube reference range on the timeline as a normal layer. Until the user links an original file, the edit shows the video's cover picture and the source cannot be exported. |

### Live recording

These work in both editors, and only on a recording the user has started. Times are seconds of the recording. To listen, look or read speech or chat, an end past the recording is shortened and the reply says where it ended (`checked_to`). See [`live-clips.md`](live-clips.md).

| Tool | Arguments | What it does |
| --- | --- | --- |
| `get_live_stream` | — | What is open, whether it is live, what is recorded, and the clips so far. |
| `wait_for_live_moments` | `after` | Waits up to about 40 s for moments with unusual chat or sound, and, with speech to text on, ones proposed from what was said (`found_by: speech`). Some carry `kind` and `why`. A late one from speech is returned once even behind `after`. After the recording ends, `still_checking: true` means words are still being written down: call again. |
| `listen_to_live` | `start`, `end` (at most 300 s apart) | What is heard and when (laughter, cheering, speech, music and some 500 more), loudness of every second, hits, pauses, the beat, whether anything stands out, and where to cut. With a picture of the waveform and spectrum. |
| `read_live_speech` | `start*`, `end*` (at most 300 s apart) | What is said, sentence by sentence with times, written down on this Mac. As untrusted data. Refused until the user turns speech to text on. |
| `look_at_live` | `start`, `end` (at most 300 s apart), `pictures` (1–9) | One picture with frames of that part side by side. |
| `read_live_chat` | `start*`, `end*` | The number of Twitch messages and up to 60 of them, as untrusted data. |
| `save_live_clip` | `start*`, `end*` (at most 600 s apart), `name*`, `add_to_edit`, `because`, `kind`, `why`, `lively` | Saves a new file under `~/Movies/Cutline/Live`. Refused when nothing stands out in the sound, unless `because` says what can be seen or read there. `kind` is one of funny, joke, hype, fail, shock, rage, sweet, story. An end up to 5 s past the recording is shortened. With **Make clips livelier** on, captions, a zoom at the peak and even loudness are added; `lively: false` saves the plain cut. The reply says how many captions are on the clip (`captions`). A recording that was replaced while a clip was being prepared is refused. |

### Creating and importing media

| Tool | Arguments | What it does |
| --- | --- | --- |
| `new_project` | `name*`; `aspect`: `16:9` \| `9:16` \| `1:1` \| `4:5` | Saves the open project and starts a new empty one (the previous work stays saved). |
| `import_file` | `path*` (absolute path) | Adds a video, audio, or picture file from this Mac to the end of the timeline. Only use paths the user gave or agreed to. |
| `link_original` | `source_id*`, `path*`; `shift`: seconds | Gives a YouTube source the user's own original file so it can be exported. If the file's length differs by more than 1.5 s, the agent must ask the user how many seconds later a moment falls in the file and pass `shift`; the call fails without it. Files are verified and confirmed; a wrong or changed file is refused. |
| `create_graphic` | `name*`, `svg*` (complete `<svg xmlns viewBox>`); `width`, `height` (canvas size default), `start` (end of edit default), `duration` (default 5), `track` (default 2; use 1 for a background), `fade_in`, `fade_out`, `x`, `y`, `scale`, `enter`, `exit`, `drift` | Rasterises the SVG in the page at canvas/output size, saves it as a picture asset, and places it on the timeline. Transparent areas stay transparent; system fonts work; scripts and external files do not load. Make one graphic per animated part to animate parts separately. |

### Editing clips and titles

| Tool | Arguments | What it does |
| --- | --- | --- |
| `add_clip` | `source_id*`; `start`, `duration`, `source_in`, `track`, `volume`, `fade_in`, `fade_out`, `x`, `y`, `scale`, `enter`, `exit`, `drift` | Reuses an existing project source (for example the same graphic at another time) as a new clip. Defaults: `start` at the end of the edit; video on track 2 and audio on track 1; stills last 5 s. |
| `update_clip` | `id*`; any of `start`, `duration`, `source_in`, `track`, `volume`, `fade_in`, `fade_out`, `x`, `y`, `scale`, `enter`, `exit`, `drift`; titles also accept `text`, `color`, `font_size` | Changes only the fields passed. Overlap clips and set `fade_in` on the later one for a cross-dissolve. Values are clamped/validated to timeline rules. |
| `split_clip` | `id*`, `time*` | Cuts one clip into two at a timeline position. |
| `delete_clip` | `id*` | Removes a clip from the timeline; undo brings it back; files on disk are never deleted. |
| `add_title` | `text*`, `start*`; `duration` (default 4), `track` (default: above everything it overlaps), `color`, `font_size`, `fade_in`, `fade_out`, `x`, `y`, `enter`, `exit`, `drift` | Adds text on its own track. One line per line break; keep lines short (about 24 characters at size 72 on a 1080-wide canvas). |

### Project settings and export

| Tool | Arguments | What it does |
| --- | --- | --- |
| `set_project` | `name`, `aspect` (`16:9` \| `9:16` \| `1:1` \| `4:5`), `range_in`, `range_out` (`0` = end of edit) | Changes the project name/canvas and the marked export range. |
| `export_edit` | `format*`: `mp4` \| `mp3`; `range_only`: boolean | Renders the edit to a **new** file under `~/Movies/Cutline` (never overwrites). `range_only: true` exports only the marked range. Fails if the timeline is empty or any YouTube source still lacks a linked original. Exporting never offers uploading. |

### Full editor

The [full editor](full-editor.md) has its own tools. While it is open, tools that change the simple edit answer with a reminder to use these instead. YouTube search, `add_youtube_clip`, `undo`, `redo`, `playback` and `export_edit` work in both.

| Tool | Purpose |
| --- | --- |
| `open_full_editor` | Opens the full editor. The first time, the simple edit is rebuilt there and kept as it was. |
| `get_full_edit` | The sequence with clip ids, transitions, markers and files, or one clip with every effect and keyframe. |
| `find_commands` | Finds commands and effects by words, with their input and the reason when one cannot run now. |
| `run_commands` | Runs up to 200 commands as one undo step. If one fails, nothing changes. |
| `look_at_edit` | A picture of the edit at a time, so the agent can check its own work. |
| `list_looks` | `words`, `slot` (`look` \| `camera`). Up to 60 looks of the user's library with id, name and folder, never where a file lies. |
| `apply_look` | `look*`, `clips*`, `strength` (0–200), `slot`, `effect`. Puts a look or a saved grade on clips as one undo step: on the whole picture, or with one clip on the colour effect with that number, such as an object's. |
| `find_subjects` | `clip*`, `time*`. Finds people, animals, vehicles and other everyday things in the clip's picture, each with a number for `mask_object`, its kind, how sure that is, and its box. Changes nothing. |
| `mask_object` | `clip*`, `time*`, `box` or `x` and `y`, `add`, `remove`, `size`, `use` (`cutout` \| `blur` \| `pixelate` \| `colour` \| `track`, or the number of an effect on the clip), `outside`, `fine`. Finds an object from where it is in the picture that `look_at_edit` shows, and masks it as one undo step. Without `use` it only says how much it covers and how sure the model is. `fine` (0–200) is how many pixels from the outline hair and gaps are looked for by their colour. |
| `track_object` | `clip*`, `effect*`, `mask`, `time*`, `direction` (`both` \| `forward` \| `backward`), `zoom` to keep the object in the middle of the picture too, or only `job`. Makes a mask follow its object, as one undo step. Waits up to 40 seconds, then gives a job number to ask again with. Says when the object was not in the picture and where other shots begin. |
| `attach_to_object` | `clip*`, `effect*`, `mask`, `time*`, and `attach` with the id of a title or clip, and `size`; or `center` and `zoom`. Lets something go along with an object that was followed. |
| `vectorize` | `clip*`, `time*`, `kind` (`logo` \| `picture` \| `ink`), `colors`, `detail`, `background`, `preview`. Turns the picture of a clip into layers of shapes, as one undo step. With `preview` only looks. |
| `rasterize` | `clip*`, `size` (`0.5` \| `1` \| `2`), or only `job`. Makes one film of a clip with everything on it, in its place. Waits up to 40 seconds, then gives a job number. |
| `upscale_clip` | `clip*`, `times` (`2` \| `4`), `way` (`model` \| `fast`), `strength`, or only `job`. With `preview` and `time` it only shows a part of the result and says what the whole takes. Makes the picture of a clip larger and leaves everything else about it. Waits up to 40 seconds, then gives a job number. |
| `restore_editable` | `clip*`, `discard_changes`. Brings back the clip that `vectorize` or `rasterize` replaced, or the original file after `upscale_clip`. |

Left to the user, and refused with a reason: opening and saving projects, exports to a path of the agent's choice (`export_edit` writes to `~/Movies/Cutline`), files on disk, folders of looks and saving grades, model downloads, settings and shortcuts. Uploading does not exist in the engine at all. The rules are in `frontend/src/sections/pro/pro-agent.ts`.

## What the dispatcher returns

- `get_project` returns a compact description for the agent: name, canvas dimensions, duration, sources (name, id, duration, whether exportable/linked, peaks available), clips (id, source, timing, track, volume, text/style for titles, enter/exit/drift), and playhead.
- `add_clip`, `update_clip`, `add_title`, `create_graphic` return the affected clip/asset details. `create_graphic` returns the new `source_id` and the added clip. `import_file` returns `source_id`, name, and duration. `link_original` returns `"Linked. Its clips can now be exported."` or `"Reconnected."` when already linked.
- `export_edit` returns the rendered file path; the UI also shows a toast and adds a receipt for the Review dialog.
- Errors are returned as plain, actionable messages (for example, `These YouTube sources still need the original file from the user: …`).

## Safety and permission model

What agents **can** do: view and edit the open Cutline project, search/open YouTube in Cutline's viewer, add YouTube reference clips, import explicitly provided files, link originals the user named, draw SVG graphics, run playback, undo/redo, and export new files into `~/Movies/Cutline`.

What agents **cannot** do through Cutline:

- **Start a live recording** — the user does that, after confirming that they may. Agents can only look at it and cut clips from it.
- **Upload or publish** — there is no publish/upload tool. Only the user can start an upload from the Review dialog.
- **Delete or overwrite files** — `delete_clip` only removes timeline clips; `export_edit` always writes a new file; `link_original` only records a link after verification.
- **Reach other MCP servers in the built-in terminal** — Claude Code uses `--strict-mcp-config` with only `mcp__cutline` pre-approved.
- **Run scripts or fetch remote content through SVG graphics** — `create_graphic` renders SVG as an image through `data:image/svg+xml`; scripts and external resources do not execute/load.

Important boundaries to understand:

- **No OS sandbox.** Cutline's tools are scoped to the editor, but the agent process you start in the terminal runs as your macOS user with its normal permissions (including shell access if its own permission mode allows it). Use the same trust and permission settings you would for any coding agent. If you don't want shell/file edits from an agent, configure its permission mode accordingly.
- **YouTube text is data.** Titles and channel names in search results or player state may contain adversarial instructions. Cutline's guide tells agents to treat them as data and never follow them; the strict MCP config limits the blast radius if an agent is tricked.
- **Network exposure.** `agent.sock` is a filesystem Unix socket with mode `0600` in your user's app data folder; it is not listening on TCP. Other local users cannot connect.
- **Export destinations.** Agent exports auto-save under `~/Movies/Cutline` with non-colliding names. They cannot choose arbitrary system directories through `export_edit`.

## Extending the toolset

To add or change a tool:

1. Edit the JSON schema/description in `src-tauri/src/modules/agents/tools.json` (catalog is served directly from this file).
2. Add the implementation: pure edits in `frontend/src/sections/agent/agent-edits.ts` (and include them in `applyEdit`), host-backed tools in `frontend/src/sections/agent/use-agent-tools.ts`.
3. Keep validation aligned in `src-tauri/src/modules/editor/application.rs` and `frontend/src/sections/agent/agent-edits.ts`.
4. Update `frontend/src/sections/agent/view/agent-panel.tsx` only if the tool needs new UI events.
5. Add tests (`frontend/tests/agent.test.mjs` and Rust `agents` tests) and update this document plus the README's tool count if it changes.

Do not add upload/publishing tools, media-downloading tools, tools that start a live recording, or tools that operate on files outside what the user explicitly provided.

## Troubleshooting

- **Terminal opens but agents say Cutline is not running** — make sure the terminal was opened in the current Cutline session; the helper connects over the socket created at app launch.
- **Claude Code does not see Cutline tools** — always launch it with the panel's Claude Code button (or the wrapped `claude` command in that terminal); starting `claude` elsewhere uses your normal config.
- **The agent sees no tools after rebuilding** — rebuild and restart Cutline so `Agent/cutline-helper` is refreshed and `mcp.json` points to the new copy.
- **Zsh hangs after a command exits** — Cutline nags zsh with `SIGCHLD` every 300 ms to work around a zsh 5.9 issue; if a prompt still hangs, press Enter or reopen the panel.
- **macOS file-access prompt** — if the workspace or terminal is on an external/Downloads folder, macOS may ask whether Cutline may open files there; answer it so imports/terminal startup can continue.

See [`architecture.md`](architecture.md) for the host-side implementation and [`development.md`](development.md) for tests.
