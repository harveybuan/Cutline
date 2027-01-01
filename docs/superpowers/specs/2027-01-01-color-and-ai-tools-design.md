# Professional colour and AI tools: design

Status: **waiting for approval**. Nothing here is built yet.

## Goal

Cutline's full editor should give a professional look and take over slow manual work. LUTs from Premiere Pro, Final Cut Pro and DaVinci Resolve work and play smoothly. Objects can be cut out, followed, turned into shapes and made sharper. An agent in the Terminal can do all of it, one visible and undoable step at a time.

**Rules**

- Every model and library is open source with a licence that allows commercial use, or is written here.
- Everything runs on the Mac. No picture leaves it.
- Originals are never changed. Every result can be undone.
- Models are downloaded only when the user clicks a button that names size, source and licence, as the speech models are.

**Not in this plan:** generating video, HDR grading, `.dctl` files (they are programs, not tables), third-party plug-ins, and these tools in the simple editor.

## What exists today

| Area | Already there | Missing |
| --- | --- | --- |
| LUTs | `.cube` and `.3dl`, a camera slot and a look slot with intensity, camera log conversions, eight looks, `.cube` export | Smooth playback, a library to browse, `.look` and CDL files |
| Grading | Basic, curves, wheels, HSL secondary, vignette, colour match, scopes | Before/after split, saved grades with pictures |
| Masks | Ellipse, box and pen on any effect, feather, keyframes, a tracker that follows texture | Selecting an object with a click |
| Tracking | The mask tracker, a stabiliser | Following an object that turns or changes shape, attaching a title to it |
| Vectors | SVG graphics drawn as pictures | Picture to shapes, and baking a clip on purpose |
| Scaling | Ordinary resizing | AI upscaling |

### LUTs are slow, so that comes first

Measured on this M4 with the built engine, 30 frames each, test pattern, full size:

| Clip | 1080p | 4K |
| --- | --- | --- |
| No effect | 11 ms (89 fps) | 41 ms (24 fps) |
| Basic sliders | 14 ms (73 fps) | 51 ms (19 fps) |
| One look LUT | **67 ms (15 fps)** | 295 ms (3 fps) |
| Camera LUT and look LUT | **94 ms (11 fps)** | 393 ms (3 fps) |
| Colour wheels | **59 ms (17 fps)** | 266 ms (4 fps) |

The engine (FilmCraft) leaves the graphics chip as soon as a clip has a LUT, a look, curves, wheels or HSL (`gpu_capable` in `crates/render/src/gpufx.rs`). Two open proposals there fix it: storytold/filmcraft#6289 (LUTs) and #6839 (the other grades). Neither is merged.

## Approaches

### Making grades fast

| Way | For | Against |
| --- | --- | --- |
| **A. Our own small copy of FilmCraft with those two changes (chosen)** | Fixes LUTs, curves, wheels and HSL. Dropped again when FilmCraft merges them | One more thing to keep up to date |
| B. Wait for FilmCraft | No work | No date, and LUTs stay at 15 fps |
| C. Work around it in Cutline | No copy | The engine still sends the clip to the processor |

### Storing an AI mask

| Way | For | Against |
| --- | --- | --- |
| **A. Outline as an ordinary mask with keyframes (chosen first)** | Works today with every effect, editable by hand, undoable, usable by agents | Hair and smoke get a soft edge, not real detail. Long clips make the project bigger |
| **B. Mask as a small grey video in the engine copy (later, step 6)** | Real hair and transparency | Needs new engine code and a file beside the project |
| C. Hidden track with Track Matte Key | No engine change | Uses up tracks (only 1 to 8), easy to knock out of sync |

### Running the models

**Core ML, with open models.** It is part of macOS, uses the graphics chip and Neural Engine, and adds nothing to the app's size. Core ML itself is Apple's, like the Metal layer Cutline already draws with; the models and our code stay open. If conversion fails, ONNX Runtime (MIT) is the fallback. Candle, already used for speech, would mean rewriting each model by hand.

## Models

| Job | Choice | Licence | Why |
| --- | --- | --- | --- |
| Cut out and follow an object | **EdgeTAM** | Apache-2.0, code and weights | Made for devices: 16 fps on an iPhone 15 Pro Max by its authors' figures. Comes with a Core ML export for single pictures |
| Upscale | **realesr-general-x4v3**, tested against **SPAN** | BSD-3 and Apache-2.0 code | Small networks made for this. **Neither repository states a licence for the weights separately: settle this before we ship one** |
| Fast upscale without a model | Written here: Lanczos and edge-aware sharpening | Ours | Instant, always available |
| Picture to shapes | **craft-trace** | MIT or Apache-2.0 | Same family as our engine, pure Rust, no model |
| Hair and background (step 6) | **BiRefNet** lite | MIT | Good edges, but heavy: test on 16 GB first |

Left out: Robust Video Matting (GPL-3.0), MatAnyone (S-Lab licence), CoTracker3 (non-commercial), PiperSR (AGPL and its own model licence), SAM 3 (Meta's own licence), FlashVSR (about 17 fps on a data-centre A100, far too heavy here).

## Steps

Each step is finished, tested and usable before the next one starts.

### 1. Colour

- **Speed.** The engine copy with both changes. The sampled table is used for the preview only; export keeps the exact calculation.
- **LUT library.** A panel with folders, search, favourites and a small picture of *your* frame with each LUT, plus strength.
- **LUTs you already own.** Cutline looks for the LUT folders of Premiere, Final Cut and Resolve, and you can add any folder. Their files are read where they are and never shipped with Cutline, because they belong to Adobe, Apple and Blackmagic. A LUT in use is stored in the project, so it works on another Mac.
- **Formats.** `.cube` covers all three programs. New: `.look` (Adobe) and CDL (`.cdl`, `.cc`, `.ccc`). `.mga` and `.dat` only when real sample files prove the reader right.
- **Our own looks.** A starter set made here, for film, teal and orange, clean skin, black and white, and night.
- **Workflow.** Before/after split, saved grades with pictures, a grade copied to many clips, and a suggested camera conversion for log footage.

*Done when:* a 1080p clip with two LUTs, curves and wheels draws in 33 ms or less for 95 of 100 frames on this M4; exported pixels are the same as before; a broken LUT file gives a clear message.

### 2. AI base and Object Mask

- The mask model comes with the app, because it is only about 20 MB (decided on 2027-01-01). The model manager (download with consent, checksum, remove) and background jobs with progress and cancel come with the larger models of step 5.
- Models run in a second process that closes when idle, so a crash never touches the edit and the memory comes back. Jobs wait while the edit is playing.
- **Object Mask tool:** click an object or draw a box, add or remove areas with more clicks, get a mask on any effect. Blur a face, grade only the sky, cut out a person.

*Done when:* a click gives a mask in under a second once the model is loaded, it can be edited by hand, and undo removes it in one step.

### 3. Tracking

- Follow the object through the clip, forwards and backwards. The mask is corrected at any frame and followed again from there.
- Keyframes are written only where the outline really changes, which keeps projects small.
- **Attach** a title, graphic, blur or zoom to the object.
- It stops and says so when the object is lost. It never guesses.

First version: EdgeTAM on each frame, guided by the last mask and the existing tracker. Its full video memory is not in the official Core ML export, so we convert that part ourselves afterwards.

*Done when:* test clips with turning, hiding and leaving objects are followed or stop with a reason, and ten seconds add less than 2 MB to a project.

### 4. Vectorize and rasterize

- **Vectorize** a picture, logo, frame or cut-out into shapes: editable in the full editor, and as an SVG file.
- **Rasterize** a title, graphic or clip with heavy effects into one file at a chosen size, with transparency. It plays smoothly, and the editable version comes back with one click.

*Done when:* a logo stays sharp at 400 %, and a rasterized clip matches the original picture.

### 5. Upscaling

- **Fast** (ours) or **AI**, 2x or 4x, for pictures and clips, with a one-frame preview before the long run.
- It makes a new file beside the original, and only the chosen clip uses it. **Restore original** is always there.
- Shows the time and disk space it needs first, and can be stopped and continued.
- Flicker between frames is measured and smoothed.

Expect this to be slow. By arithmetic, realesr-general-x4v3 on a 720p frame needs about 1.1 trillion multiplications, so the M4's graphics chip can do 2 frames a second at the very best. We measure both models on real clips, including the Neural Engine, and choose then.

*Done when:* length, frames and sound match the original exactly, and stopping half-way leaves nothing broken.

### 6. Fine edges

Soft masks in the engine copy and BiRefNet for hair, glass and backgrounds. Only if step 2's outlines are not good enough in real edits.

## Agents

An agent can already grade with `run_commands`, and check its work with `look_at_edit`. New tools, each one undo step:

| Tool | Does |
| --- | --- |
| `list_looks` | The LUTs and saved grades of the library, to apply by name instead of by file path |
| `mask_object` | Cuts out what is at a point or in a box |
| `track_object` | Follows a mask, or attaches a clip to it |
| `vectorize`, `rasterize` | As above |
| `upscale_clip` | Starts the job and returns its number |
| `ai_job` | Progress and cancel |

"Grade this like a night film and blur the number plate" works because the agent looks at the frame, finds the plate and passes its position. Downloading models and deleting files stay with the user.

## Testing

Written before the code in each step: LUT files with known colours, exported frames compared with today's, masks against hand-drawn ones, cancel and crash during a job, reopening and undoing, and a real agent session in the Terminal. Speed is measured with the same script as the table above.

## Before we start

| Topic | State |
| --- | --- |
| Disk space | 5.8 GB free of 228 GB. A second engine build and the model tools do not fit safely. About 15 GB is needed, or the build folder moves to the external drive (`BUILD=` in `scripts/env.sh`) |
| Auto-update | No code for it was found in any checkout. The session *Cutline live test on my Mac* uses this same folder, so this work gets its own branch and folder |
| `ui-cleanup` | Has 40 changed files that are not committed, the colour panel among them (two small spacing changes). Commit or merge it first |
| Publishing | The engine copy and the converted models must be online before a release can use them. They stay on this Mac until you say yes |

## Not verified

- The LUT folders and formats of the three programs: Adobe's page refused automated reading and Apple's does not list them, and none of the programs was found in Applications here. We check with real files.
- Every speed of an AI model on this Mac. No model was downloaded for this plan.
- The FilmCraft changes: read, not built or run here.
