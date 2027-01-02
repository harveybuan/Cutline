# Changes to FilmCraft

`scripts/filmcraft.sh` puts the FilmCraft version named in it into `engine/filmcraft` and applies these files in order. `engine/Cargo.toml` builds from there. Remove a file, and move the version on, when FilmCraft has the change itself.

| File | What and why | Where it comes from |
| --- | --- | --- |
| `0001-gpu-grading.patch` | LUTs run on the graphics chip, exactly as on the processor. Curves, wheels, HSL, built-in looks and LUTs with a 1D table run there as a table of the grade (after a vignette, only what follows it is in the table), but only when `RenderOptions::sampled_grades` is on. Cutline turns it on for the monitor and never for an export. | [storytold/filmcraft#6289](https://github.com/storytold/filmcraft/pull/6289) and [#6839](https://github.com/storytold/filmcraft/pull/6839), under FilmCraft's own licence (MIT or Apache-2.0). `sampled_grades`, the order around the vignette and the smaller table are ours. |
| `0002-fine-edges.patch` | Masks have `fine`: how far from their line the edge is looked for in the picture, by colour (`render/src/fine.rs`). 0 draws and saves exactly as before. | Made for Cutline |
| `0003-whole-picture-grades.patch` | The `lumetri.*` commands work on the colours of the whole picture, and put them below those with masks, which are for an object. | Made for Cutline |
