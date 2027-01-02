# Changelog

All notable changes to Cutline are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Updates from inside the app**: Cutline looks for a newer version about once a day and says so. **Update** downloads it, checks its signature, replaces the app and starts it again, and waits while anything could be lost. It can be switched off in Settings. Copies built without the release key only point to Releases.
- Version tags make a signed draft release on GitHub, and `scripts/version.sh --check` keeps the version numbers in step.
- **Object mask**: drag a box around an object, or click it, and blur it, pixelate it, cut it out or grade only that, or everything else. More clicks add to it or take away from it. The result is an ordinary mask that can be edited. It runs on your Mac with EdgeTAM, an open model that comes with Cutline (about 35 MB).
- **People and things are found by themselves** in the object mask tool: click a name to choose the whole subject, to mask it, follow it or zoom in on it. With YOLOX-tiny, an open model that comes with Cutline (about 10 MB).
- **Follow an object**: its mask takes its shape in every frame, through turns, partly covered, and after it was hidden. It says from when to when the object was not in the picture, and where another shot begins. Runs in the background, can be stopped, and corrected from any frame.
- **Attach a title** to an object that is followed, or keep the object in the middle of the picture.
- **Crop zoom**: choose a person or thing, and the picture follows it in one step.
- **Make shapes** of a logo, picture, title or video frame: layers that stay sharp at any size, or an SVG file.
- **Fine edges** for masks: finds hair, fur and gaps near the outline by their colour. Off until you turn it up.
- **Upscale** a video or picture to 2 or 4 times its size, with a small AI model on this Mac or by sharpening alone. Compare before and after first. Place, effects, masks and sound stay as they are, and the original comes back at any time. Agents can do it too, with `upscale_clip`.
- **Rasterize** a clip with heavy effects to one film that plays smoothly, with its transparency, and **bring the editable version back** at any time.
- **Agents can mask and follow objects** too, with the new tools `find_subjects`, `mask_object`, `track_object` and `attach_to_object`, and use the others as well with `vectorize`, `rasterize` and `restore_editable`.
- **Look library** in the Colour panel: LUTs from Premiere Pro, Final Cut Pro, DaVinci Resolve and your own folders, twelve looks of Cutline's own, camera conversions and grades you saved, each shown on the picture under the playhead. One click puts a look on every chosen clip. Reads `.cube`, `.3dl`, Adobe's `.look`, and CDL files.
- **Before and after the grade**: a line across the monitor that you can drag, also while playing.
- **Saved grades** go with you to every project, LUTs included.
- **Log footage is noticed**, with the camera conversions one click away.
- **Agents can grade with your looks**: two new tools, `list_looks` and `apply_look`.
- **Live clips**: watch Twitch or a YouTube live stream on the stage, record it, and cut clips while it goes on. A small model on your Mac recognises laughter, cheering, shouting and more; Cutline marks those moments and jumps in sound or chat, cuts in a pause or on the beat, and can save strong ones by itself over the whole stream. It goes on when a stream breaks off. Needs Streamlink.
- **Know what is said in a live stream**: turn on speech to text and every moment quotes the words at its peak. Agents can read what was said, to choose, cut and name clips better. It runs on your Mac with a Whisper model that you download once.
- **An agent that watches live**: one click starts Claude Code, Codex or OpenCode on the recording, with seven new tools to wait for moments, listen, look, read chat and speech, and save clips. A part in which nothing happens is not saved.
- **Livelier clips**: captions of what is said, a gentle zoom at the peak, even loudness and a soft end. On by default, under the arrow beside Record; a clip that cannot be dressed up is saved plain.
- **What kind of moment**: cards say funny, joke, hype, fail, shock, rage, sweet or story when sound, words and chat agree, and why. With speech to text on, moments that only the words give away are proposed too.
- **The terminal can be made wider or narrower** by dragging its left edge, or with the arrow keys once the edge has focus. The width is remembered. A double-click or Enter goes back to the usual width, and the same now works on the edges between the panels.

- **Recorded as**: say that a source is DJI D-Log, D-Log M or D-Cinelike, in the Inspector. D-Log is converted by Cutline, D-Log M with the table you download from DJI, in the preview and in exports, once. The original is never changed, and the full editor takes it over.

### Changed

- How far upscaling, rasterizing and following an object are stays in sight above the timeline, with a button to stop them.
- **Graded clips play smoothly.** LUTs, curves, wheels and HSL are drawn by the graphics chip: on an M4, 1080p with two LUTs takes about 16 ms a picture instead of 94. Exports are the same as before.
- On a Mac whose video hardware can encode HEVC, live recordings are compressed while they are recorded; a 1080p60 stream took less than half the room. Past 20 GB, or half of the free space, the oldest part is dropped, down to the last two minutes. Saved clips are encoded with a ceiling on their bit rate.
- Agents may ask a few seconds past what is recorded: the range is shortened instead of refused.
- The panels on the right stay open beside the terminal when the window has room for them.
- All panels keep the same distance from their sides, small fields are as dense as the controls around them, and the project name is in the middle of the window.
- The tabs of the panels use the room their scroll arrows took. The menu beside them still lists every panel.
- Undo and redo of the full editor are in the top bar only, no longer a second time above the timeline.

### Fixed

- **History** goes back or forward several steps with one click again.
- Videos in H.264 with full colour (4:4:4), as some screen recorders write them, show and export in the full editor when FFmpeg is installed. A file that cannot be read is no longer called missing, and one that is gone says so in Media.
- A file that somebody puts where a clip is being rasterized to stays, and the film gets another name.
- An import or another long job no longer stops halfway while the window is hidden or the display sleeps. This needs macOS 14 or later.
- Importing shows nothing while you choose a file, and then what it is doing and how far it really is, instead of 80 % at once. It can be cancelled at any time, and a video whose picture cannot be read is refused.
- HEVC videos that macOS cannot play because of how they are labelled had a black preview. Cutline now makes a preview of them, also in projects from before. Exports still use the original.
- A project with large originals is shown at once when it is opened, while they are checked. The window stayed empty until then.
- A minute of a live stream whose words could not be written down is tried again instead of being lost.
- A check of the translations failed in a folder with a space in its name.
- YouTube's live chat no longer calls the browser too old.
- Twitch's search, which cannot work inside Cutline, now offers the channel or the category instead.
- The terminal no longer keeps saying that macOS may be asking once the agent answers.
- Cut-off field labels in Info and Source, lists drawn in the browser's own font, and buttons that wrapped one at a time in the mixer, in Export and above the timeline.

## [0.3.0] - 2026-12-27

Cutline gets a second, full editor beside the simple one. A rough cut can now be finished in the same app, from the first marked moment on YouTube to graded, mixed and captioned export, on your own Mac.

### Added

**The full editor**

- **Full editor** in the top bar rebuilds your simple edit with its tracks, trims, dissolves, titles, movement, sound levels and marks. The simple edit stays as it was, so trying it costs nothing.
- **Editing tools**: ripple, roll, slip, slide, rate stretch, razor and track select, insert and overwrite, nesting, subclips, groups, markers, several sequences in tabs, and 200 undo steps with a history list. Changing one cut no longer means moving everything after it by hand.
- **306 effects and transitions** (132 for the picture, 58 for sound, 116 transitions), adjustment layers, blend modes, masks with tracking, speed changes with optical flow, and a stabiliser.
- **Keyframes** on every value that can move, with easing, on the timeline and in Controls.
- **Colour**: correction, curves, wheels, LUT files, a secondary correction for one range of colours, matching of two shots, and four scopes to judge them by instead of by eye.
- **Sound**: a track mixer with inserts, sends, submixes and automation, loudness matching, repair, music that gets quieter under speech, voice recording, and music that fits a length.
- **Captions and words**: caption tracks, SRT, VTT, SCC, MCC, STL, TTML and DFXP files, speech to text on your Mac, editing by deleting words, and removal of pauses and filler words.
- **Several cameras**: synchronise them, then cut between them while the edit plays.
- **Exchange with other programs**: FCP XML, FCPXML, OTIO, EDL and AAF in and out, OMF out, and Premiere Pro project files in. Your work is not locked into Cutline.
- **Export**: H.264, HEVC, ProRes, DNxHR, image sequences, GIF, WAV, AAC, MP3 and FLAC, with YouTube presets, a loudness target, captions in the picture or in a file, your own presets and a queue.
- **Lined script**: place takes on the lines of a script and mark while you listen.

**Your workspace**

- Panels move between areas, fill the window or open in windows of their own, so a second screen can be used. Up to three media panels.
- Looks (darkest, dark, light or the one of macOS), five colours, stronger contrast, less motion, and an interface from 70 to 160 % of its size.
- 19 languages. Most translations were made with AI and few were read by a native speaker.
- Nearly every command can be searched (`⇧⌘P`) and given a key of your choice.
- A **Learn** panel with lessons, facts about the system for a problem report, a log, and a check for newer versions that asks GitHub only when you click it.
- Projects can be taken off the list without deleting them, and you choose what opens at the start.

**Agents**

- Five new tools, 24 in all: `open_full_editor`, `get_full_edit`, `find_commands`, `run_commands` and `look_at_edit`. Up to 200 commands count as one undo step, and nothing changes when one of them fails. An agent can look at a picture of the edit to check its own work. There is still no tool to upload.

**Safety of your work**

- Editing, drawing and encoding run in a helper program of their own. If it stops, the app stays open and offers your unsaved work. Older versions are kept every few minutes.
- `.cutline` files carry the full edit and its media. Older versions of Cutline open the simple edit in them.

### Changed

- **YouTube settings** is now **Settings**, with the look, language and size of the app above the YouTube part.
- Files dropped from the Finder land on the track and at the moment you drop them in the full editor, or in Media anywhere else.
- The full editor reads and writes video by itself and draws with the Mac's graphics chip. FFmpeg is still needed for the simple editor.
- The download is larger, because the editing engine is part of the app. The licences of everything it is built from are in `Contents/Resources/Licenses`.

### Fixed

- `tauri dev` starts again. It failed before it could open the window.

### Known limitations

- Changes in one editor do not reach the other after the first time.
- A YouTube clip still needs your own file of the video before its effects show and before it can be exported. Cutline does not download from YouTube.
- Not tried by hand yet: a real microphone, the speech models that are downloaded on request, other sound cards, and dragging files from the Finder.
- No third-party plug-ins and few camera raw formats. Messages of the editing engine are in English.
- The app is not notarized by Apple.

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
