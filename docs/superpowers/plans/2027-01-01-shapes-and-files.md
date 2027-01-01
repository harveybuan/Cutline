# Vectorize and rasterize, plan

**Goal:** a picture becomes editable shapes that stay sharp at any size, and a heavy clip becomes one file that plays smoothly and can be turned back with one click.

**Spec:** `docs/superpowers/specs/2027-01-01-color-and-ai-tools-design.md`, step 4. **Done when** a logo stays sharp at 400 %, and a rasterized clip matches the original picture.

## Constraints

- No change to FilmCraft. Shapes are its ordinary shape layers, so the edit opens in any copy of it.
- `craft-trace` (MIT or Apache-2.0) comes from the `craft-libs` revision that is used already. No model, no download.
- Originals are never changed, every step is one undo step, files on disk are never deleted.

## Decisions

| Question | Answer |
| --- | --- |
| Shape layers hold one outline of straight lines, without holes | Curves are written as points at most 0.05 pixels off. Holes are joined to their outline by a cut without width, which fills without a seam |
| Where the shapes lie | In a graphic the size of the clip's own picture, with the clip's Motion, so they cover it exactly and movement stays |
| Many shapes | At most 80 layers, as the engine keeps 96 drawn ones. Above that, neighbours of one colour in the stack become one layer, then small shapes go |
| A picture or a moving clip | A still is replaced. Of a moving clip the frame at the playhead becomes a graphic above it, for up to five seconds |
| Rasterized file | ProRes 4444 with transparency, Motion and effects in it. The blend mode stays on the clip |
| The editable version | Stays in the project as a sequence of its own in the bin **Editable versions**. The new file's details name it, so copies and parts of the clip find it too |
| Transitions at the clip | The file is made longer by what they show beyond the cut, as far as there is material |

## Parts

1. `engine/src/kept_clip.rs`: puts a clip away in a sequence, and brings it back with the trims made since.
2. `engine/src/shapes/`: `outline.rs` (curves to points, holes, one layer for several shapes), `svg.rs`, `mod.rs` (`shapes.trace` gives an SVG to look at, `shapes.make` puts it in the edit, `shapes.save` writes a file).
3. `engine/src/rasterize.rs`: `raster.start` begins a job, `raster.back` brings the editable version back.
4. Page: both in the clip's menu and the command search, a dialog with a preview for shapes, size and progress for files.
5. Agents: `vectorize`, `rasterize`, `restore_editable`.

## Tests first

- Points: a circle is within 0.05 pixels; a ring has no seam along its cut; SVG keeps curves and holes.
- Real engine: a logo made here at 100 %, as shapes at 400 %, against the same logo drawn at four times the size; its blurred enlargement must be clearly worse. Transparency, turned and moving clips, a frame of a video, too many shapes, an empty picture.
- Real engine: every frame before and after rasterizing, for a title that moves, blur with a mask, a fast and a reversed clip, a blend mode, and a dissolve at the cut. Stop, undo, trim then bring back, a part after a razor cut, another project opened, a clip changed meanwhile.

## What people are likely to meet

1. A photo instead of a logo: fewer colours, still an answer in seconds.
2. A clip without a file, or that still plays from YouTube: a clear refusal.
3. A full disk: nothing is changed in the edit and no half file is left.
4. Effects added after rasterizing: bringing the editable version back asks first.
5. A matte or adjustment that needs the tracks below: a clear refusal instead of a wrong picture.
