# Object Mask implementation plan (step 2 of 6)

**Goal:** click an object, or drag a box around it, and get an ordinary mask on the effect of your choice, for the user and for agents.

**Architecture:** EdgeTAM, converted to two Core ML models (20.6 MB), is part of the engine program. The engine starts itself a second time as a small helper that holds the model, so a crash or its memory never touches the edit. The answer, a coarse grid of numbers, becomes one or more smooth outlines, and those become masks with the engine's own commands, as one undo step.

**Spec:** [`../specs/2027-01-01-color-and-ai-tools-design.md`](../specs/2027-01-01-color-and-ai-tools-design.md), step 2.

**Changed since the spec, decided by the user on 2027-01-01:** the model comes with the app instead of being downloaded, because it turned out small. The download manager is built with the upscaling models in step 5.

## What was measured first

`scripts/edgetam.py` makes the models. Against Meta's own code on this M4, ten clicks and boxes on real objects: 97.7 % the same area on average, 89 % at worst. A picture takes 15 to 50 ms to read, a click about 45 ms. Meta's exporter leaves out the colour normalisation the model was trained with; ours has it inside.

One click often gives a part (a face, not the person). A box or a second click gives the whole. So the tool has all three, and **Smaller** and **Larger** for a single click.

## Global constraints

- Apache-2.0, with Meta's licence beside the model and in the app. No picture leaves the Mac. Nothing is downloaded.
- macOS 13 and later, Apple silicon.
- An edit happens only when the user picks what the mask is for. Choosing the object changes nothing, and Escape leaves no trace.
- The helper ends by itself after 90 seconds without work. If it stops in the middle, the next request starts it again, and the edit goes on meanwhile.
- Masks are ordinary ones: they can be edited by hand, tracked, feathered, saved and undone. At most 90 points for one outline, 6 pieces and 6 holes.
- Work on branch `color-grading`. Nothing is pushed.

## Review focus

1. An object that touches the edge of the picture: the mask must go past the edge, or a feathered cut-out gets a soft line there.
2. A clip that is scaled, rotated, moved, slowed down, reversed or held, and video from a phone that is turned.
3. Two quick clicks, a click while the playhead moves, and a clip that is deleted before the answer comes.
4. An object with a hole (a cup's handle) and one in two pieces; the same with **Everything else**.
5. A detailed outline must not make playback crawl.

## Parts

### 1. The helper: `engine/src/object/model.m`, `model.rs`, `engine/build.rs`, `engine/models/edgetam/`

`cutline-engine --object-model <folder>` reads one JSON line at a time, with raw bytes after it when it says `"bytes"`. `see` takes a 1024 × 1024 RGBA picture, `mark` takes clicks `[[x, y, kind]]` (kind 1 belongs, 0 does not, 2 and 3 are box corners) and optionally the grid of the answer before. The models are unpacked and compiled into `<folder>` once for each version.

- [ ] `Model::see(&mut self, key, rgba) -> Result<(), String>`, `Model::mark(&mut self, clicks, earlier) -> Result<Marked, String>` with `Marked { grids: [Vec<f32>; 4], good: [f32; 4] }`.
- [ ] A helper that was killed is started again for the next request.

### 2. From grid to outlines: `engine/src/object/outline.rs`

`pub fn outlines(grid: &[f32], clicks: &[Click], size: (f64, f64)) -> Vec<Outline>` with `Outline { path: MaskPath, hole: bool }`.

- [ ] Specks are dropped unless they were clicked, small holes are closed unless they were clicked away.
- [ ] The line goes between the grid's points where the value crosses zero, so it is finer than the grid. Long runs become few smooth points; real corners stay.
- [ ] Drawn again, an outline covers at least 97 % of the same area as the grid.

### 3. Requests: `engine/src/object/mod.rs`

| Request | Gives |
| --- | --- |
| `object.find` `{clip, seconds, clicks, part?, frame?}` | `{outlines: [{path, hole}], share, good, parts}`; `frame: true` means 0..1 of the edit's picture instead of the clip's pixels |
| `object.mask` the same and `{use, outside?}` | one undo step; `use` is `cutout`, `blur`, `pixelate`, `colour` or the number of an effect on the clip |

- [ ] Clicks are answered one after the other, each with the answer before it, and remembered, so adding one is one step of work.
- [ ] `outside` turns the whole object round, pieces and holes included.

### 4. The tool: `pro-object.tsx`, `pro-object-model.ts`, `pro-overlay-draw.tsx`, `pro-graphics-tool.ts`

- [ ] Click adds, ⌥-click takes away, dragging draws a box, ⌫ takes the last click back, Escape leaves.
- [ ] The object is shown tinted with its outline. A bar below offers **Smaller**, **Larger**, **Everything else**, **Cut out**, **Blur**, **Pixelate** and **Colour**.

### 5. Agents: `mask_object`

`{clip*, time*, x, y | box, add, remove, use*, outside, part}` in parts of the picture that `look_at_edit` shows.

### 6. Finish

- [ ] `engine/tests/object.py` with the built engine, all earlier checks, docs, licences, one independent review, one round of fixes, commit. Then stop: step 3 waits for the user.
