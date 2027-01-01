# Colour grading implementation plan (step 1 of 6)

**Goal:** LUTs and grades play smoothly, and a library of LUTs, looks and saved grades can be browsed, tried on your own frame and applied by the user or an agent.

**Architecture:** FilmCraft gets two GPU changes as a patch that `scripts/filmcraft.sh` applies. The engine process owns the library (`engine/src/looks/`): it reads files, draws their pictures and applies them as one undo step. The page only shows the library and asks. Agents get two tools on top of the same requests.

**Tech stack:** Rust (engine, `roxmltree`), WGSL, TypeScript and React with MUI, `node --test`, Python checks against the built engine.

**Spec:** [`../specs/2027-01-01-color-and-ai-tools-design.md`](../specs/2027-01-01-color-and-ai-tools-design.md), step 1.

## Global constraints

- An export keeps the exact calculation: `RenderOptions::sampled_grades` is on only in `engine/src/screen.rs`.
- LUT files of other companies are read where they are. None is copied into Cutline or its repository. A LUT in use is stored in the project.
- At most 8 MB for one file, 5,000 files and 6 folders deep for one scan. Links out of a folder are not followed.
- A bad file never stops the others: it is left out of the pictures, with its reason.
- The new agent tools take the id of a look. They never pass or receive a path, and cannot add folders or save grades. The older commands `lumetri.setLook` and `lumetri.setInputLut` still read a file the user named, as before.
- New texts are in English. Code must not look for elements by a label.
- Work on branch `color-grading` only. `auto-update` and `ui-cleanup` belong to other sessions. Nothing is pushed.

## Review focus

1. A `.cube` with a 1D shaper, a narrow domain or Windows line ends: same colours as on the processor.
2. A folder that was moved or a drive that was taken out: the library still opens, and says which folder is missing.
3. A LUT changed on disk after it was used: the project keeps the colours it had.
4. A saved grade with a LUT, opened in another project: the LUT comes with it.
5. A clip whose name is in the selection but is sound only, or on a locked track: refused with a reason, nothing half done.

## Tasks

### 1. Fast grades

Files: `engine/patches/0001-gpu-grading.patch`, `scripts/filmcraft.sh`, `scripts/engine.sh`, `engine/Cargo.toml`, `engine/src/screen.rs`, `engine/tests/grading.py`.

- [ ] FilmCraft's own render and GPU tests pass with the patch, `a_sampled_grade_is_only_drawn_when_asked_for` among them.
- [ ] `engine/tests/grading.py <engine>`: for a look LUT, two LUTs, curves, wheels and HSL, the moving picture adds at most 4 of 255 to the gap an ungraded picture has (999 of 1000 values), the resting one is within 2, and a 1080p frame takes 33 ms or less for 95 of 100 frames in two of three runs.
- [ ] The exported frame of a clip with wheels is the same as from an engine without the patch.

### 2. Reading looks: `engine/src/looks/files.rs`

Produces `pub struct Read { pub name: String, pub lut: Lut, pub text: Arc<str>, pub format: &'static str }` and `pub fn read(path: &Path) -> Result<Vec<Read>, String>` for `.cube`, `.3dl`, `.look`, `.cdl`, `.cc`, `.ccc`. Anything but `.cube` and `.3dl` becomes `.cube` text.

- [ ] `.look`: `<LUT>` with `<size>"N"</size>` and `<data>"…"</data>`, 32-bit little-endian floats in hexadecimal, red fastest. A mask in the file, a wrong count or a value that is not finite is refused.
- [ ] CDL: `out = clamp(in × slope + offset)^power`, then saturation around luma `0.2126, 0.7152, 0.0722`, clamped to 0..1, as a fine line for every colour and a 17³ table for saturation, so hundreds of them stay small. A `.ccc` gives one look for each correction, named by its `id`.
- [ ] Tests: known colours for each format, a document with a DTD refused, a truncated file refused with its reason.

### 3. The library: `engine/src/looks/mod.rs`, `own.rs`

Kept in `<data>/Looks/library.json` (`folders`, `favourites`) and `<data>/Looks/Grades/*.json`.

| Request | Gives |
| --- | --- |
| `library` | `{looks: [{id, name, folder, kind: "file"｜"own"｜"builtin"｜"grade", slot: "look"｜"camera", favourite}], folders: [{id, label, path, own, missing}]}` |
| `library.folder` `{add: path}` or `{remove: id}` | the same |
| `library.favourite` `{id, on}` | the same |
| `library.pictures` `{ids, clip, seconds, width, slot}` | `{url, columns, cell, drawn: [id], failed: {id: reason}}`, 24 at most |
| `library.apply` `{id, clips, slot?, strength?}` | one undo step; `strength` 0..200 |
| `grade.save` `{clip, name, seconds}`, `grade.remove` `{id}` | the library |
| `grade.flat` `{clip, seconds}` | `{flat: bool}`: looks like log footage and has no camera LUT |
| `before` `{at: 0..1｜null, across: bool}` | the monitor shows the edit without its grades on the first side |

- [ ] Known folders are listed only when they exist: Adobe (`Application Support/Adobe/Common/LUTs`, in `/Library` and the user's), Premiere's own (`Contents/Lumetri/LUTs` inside the app), Resolve (`Application Support/Blackmagic Design/DaVinci Resolve/LUT`), Final Cut (`Application Support/ProApps/Camera LUTs`).
- [ ] Our own looks, twelve of them, are written as colour formulas and generated as 33³ tables. Grey stays grey in the black and white ones, every output is in 0..1 and rising input never falls.
- [ ] Applying twice uses one stored LUT. A grade replaces the values of the clip's Color Grading and keeps its masks.
- [ ] Unit tests for ids, folders, slots, grades and the review focus; `engine/tests/looks.py` drives every request against the built engine.

### 4. The page

Files: new `pro-looks.tsx` and `pro-looks-model.ts`; small changes in `pro-color.tsx`, `pro-viewer-math.ts`, `pro-viewer-screen.tsx`, `pro-viewer-actions.ts`; new `frontend/tests/pro-looks.test.mjs`.

- [ ] Library in the Colour panel: search, folder, favourites, pictures of the frame under the playhead, 24 to a page, strength for the look in use, add and remove a folder, save this grade.
- [ ] A look goes on every selected video clip.
- [ ] "This looks like log footage" with the camera looks one click away, only when `grade.flat` says so.
- [ ] Comparison gets **Before and after the grade**, with the divider that is already there.

### 5. Agents

Files: `tools.json`, `agents/mod.rs`, `pro-agent.ts`, `use-agent-tools.ts`, `pro-agent.test.mjs`, `docs/agent-tools.md`.

- [ ] `list_looks` `{words?, slot?}` returns id, name, folder and slot, never a path, 60 at most.
- [ ] `apply_look` `{look*, clips*, strength?, slot?}` is one undo step.

### 6. Finish

- [ ] Docs, changelog, `THIRD-PARTY.md`, all engine checks, page tests, `cargo test --workspace`, a run of the real app with pictures, one independent review, one round of fixes.
