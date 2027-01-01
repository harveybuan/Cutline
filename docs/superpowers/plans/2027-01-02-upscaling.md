# Upscaling, plan

**Goal:** make a clip or picture 2 or 4 times as large, with or without an AI model, without touching anything else about it.

**Spec:** `docs/superpowers/specs/2027-01-01-color-and-ai-tools-design.md`, step 5. **Done when** length, frames and sound match the original exactly, and stopping half-way leaves nothing broken.

## What was measured first

On an M4, with real photos that were shrunk, moved and compressed like video:

| Question | Answer |
| --- | --- |
| Which model | `2xNomosUni_span_multijpg` by Philip Hofmann, **CC BY 4.0** for the weights, 0.9 MB. Real-ESRGAN's owner never said that its licence covers the weights |
| 4x | The 2x model twice. It is closer to the true picture than the 4x model of the same author (27.7 against 27.3 dB) and flickers less. Only one model ships |
| Colour | The model shifts colours and brightness (by 5 to 10 of 255). Taking everything broad from the plain enlargement and only detail from the model removes that, and makes it closer to the truth than the plain enlargement is |
| Flicker | About twice that of a plain enlargement. Carrying the detail on along the movement takes up to two thirds of the difference away |
| Speed | 130 ms for a million points on the Neural Engine, 430 on the graphics chip |
| Seams | A point depends on at most 20 points around it, so tiles that overlap by 22 fit exactly |

## Decisions

| Topic | Decision |
| --- | --- |
| How the clip uses the film | Its file is larger, but the project keeps the size of the original for it. The renderer works in those points, so effects, masks, keyframes and Motion stay as they are, also when they are changed later |
| What is enlarged | The part of the file the clip shows and a second on each side, as it is in the file: without effects, in the file's own colour values, which are read in the same colour space afterwards |
| The file | ProRes 422 in the folder `Upscaled` beside the edit, ProRes 4444 with transparency, PNG for a picture. Sound is not touched |
| Without a model | Plain enlargement and sharpening that never goes beyond the values around a point, so there are no halos |
| Limit | 17 million points, which is 4x for 720p and 2x for 1440p |
| Bringing the original back | `clip.restore`, the same as for shapes and films. It only points the clip back, so later cuts and effects stay |
| Stop and go on | The job can be paused and go on while Cutline is open. Stopping removes the unfinished file |
| The model | In the helper program of the object tools, in a process of its own for each job |

## Tasks

1. `scripts/span.py`, `engine/models/span/`, licences.
2. `engine/src/upscale/picture.rs`: a frame as red, green and blue in the file's own values and back, plain enlargement, broad and fine parts, sharpening. Unit tests with exact values.
3. `engine/src/upscale/steady.rs`: movement of blocks, and detail carried on along it. Unit tests: a still picture with noise, a moved one, a cut.
4. `engine/src/object/model.rs`, `model.m`: tiles through the model.
5. `engine/src/upscale/film.rs`: a source that gives the large frames in order to FilmCraft's exporter, made ahead on a thread of its own.
6. `engine/src/upscale/mod.rs`: requests `upscale.look`, `upscale.start`, `upscale.pause`; `clip.restore` for it.
7. Page: window **Upscale…** with before and after, and the agent tool `upscale_clip`.
8. `engine/tests/upscale.py` with the real engine, docs, words.

## Review focus

1. The clip is trimmed, cut, moved or removed while its film is made.
2. Reversed, held and sped-up clips, subclips, turned phone videos, odd sizes.
3. Log and HDR files keep their reading.
4. The engine is closed, or the model ends, in the middle of a film.
5. The edit is saved and opened again, and the film or the original is not there.
