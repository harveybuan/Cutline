# The full editor

Cutline has two editors. The simple one is for quick cuts. The full one has the tools of a professional editor: effects, colour, keyframes, a sound mixer, captions, several cameras and exchange with other programs.

![The full editor with its monitors, tracks, effects and media](media/screenshot-full-editor.jpg)

Click **Full editor** in the top bar. The first time, your simple edit is rebuilt there: tracks, trims, dissolves, titles, movement, sound levels and marks. The simple edit stays as it was, and changes in one editor do not reach the other. A project that has a full edit opens in the full editor from then on.

## What it can do

| Area | Features |
| --- | --- |
| Editing | Selection, track select, ripple, roll, rate stretch, razor, slip, slide and hand tools. Insert, overwrite, lift, extract, close gap, copy, paste, paste insert, link, group, nest, subclips, markers, sync locks, track targeting, trim view, several sequences in tabs, pictures and sound waves on the clips, marks for frames used twice and for cuts that take nothing out, 200 undo steps with a history list |
| Effects | 132 video effects, 58 audio effects, 116 transitions, presets, adjustment layers, blend modes, speed changes with frame blending or optical flow, frame hold, stabiliser, scene cut detection |
| Looking and playing | Source and edit monitors with rulers that zoom, a reference monitor for a second moment, magnification from 10 to 1600 %, full screen, separate quality for playing and for standing still, guides with saved sets, safe margins, grids, comparison, play in to out, around the playhead or slowly, loops, playing backwards with sound and faster without a higher pitch, inserting or dragging only the picture or only the sound of a clip |
| Animation | Keyframes on every parameter that can move, with linear, curved, hold and eased steps, on the timeline and in Controls |
| Picture | Move, scale and rotate on the picture, masks with tracking, titles and shapes with fill, stroke, background and shadow |
| Colour | Basic correction, a library of looks with pictures of your own frame, LUT files (`.cube`, `.3dl`, `.look`) and CDL (`.cdl`, `.cc`, `.ccc`), camera conversions, curves, wheels, HSL secondary, vignette, saved grades, before and after on the monitor, colour match, waveform, parade, vectorscope and histogram |
| Sound | Track mixer with inserts, sends, submixes and automation of every send and effect value, clip gain, loudness matching, repair, ducking music under speech, music remix to a length, voice recording with a countdown, narration from text, level and loudness meters, sound while scrubbing |
| Text | Caption tracks, import and export of SRT, VTT, SCC, MCC, STL, TTML and DFXP, speech to text, editing by transcript, removal of pauses and filler words |
| Several cameras | Synchronise, multicam clips, live switching |
| Files | Looking through the Mac's folders, proxies, finding missing files in a folder, collecting the edit and its files in one folder (sequences of pictures travel in the `.cutline` file instead), older versions to go back to, image sequences, import of Premiere Pro project files (sequences, clips, transitions, markers and basic colour), import and export of FCP XML, FCPXML, OTIO, EDL and AAF, export of OMF |
| Bringing in | Files from the Finder dropped on a track at a moment, or anywhere else to add them to Media |
| Organising | Bins as a list with columns, as pictures or placed freely, labels with names and shades of your own, colours kept with the project, metadata, markers that become YouTube chapters, a lined script with takes, marks, pictures, search and marking while you listen |
| Export | YouTube presets, H.264, HEVC (with the Mac's encoder), ProRes, DNxHR, image sequences, GIF, WAV, AAC, MP3, FLAC, burned-in captions or a caption file, name, timecode or picture on top, loudness target, your own presets, a preview that plays with its own range, queue, several sequences at once |
| The app | 19 languages, a darkest, dark and light look or the one of macOS, five colours for what is chosen, stronger contrast, less motion, a bigger or smaller interface, what to open at the start, panels in windows of their own, up to three media panels, lessons in the **Learn** panel, help, facts about the system, what this Mac can read and write, a log |

Every command is in the menus or in the search (`⇧⌘P`), and nearly all can have a key of your choice, the tools and playback included. Those that first need a choice, such as which effect, cannot, and undo, redo, copy, cut, paste and the search keep theirs. Choose what is in each area in the layout menu at the right, under **Panels**. Agents have the editing commands among them, but no files of yours, no microphone and no upload, see [`agent-tools.md`](agent-tools.md#full-editor).

The full editor reads and writes video by itself. It needs FFmpeg only for H.264 with full colour (4:4:4), as some screen recorders write it; without FFmpeg such a file is marked as one that cannot be read. H.264 with RGB colours cannot be read yet. The graphics chip draws the edit (Metal), and the processor does what it cannot. Pictures that were drawn are kept, up to the room set under **Settings → Memory**. A file that is on screen twice, as in a dissolve between two parts of one recording, is read by a decoder for each place, the next clip is opened before its cut, and the small pictures on the timeline have a reader of their own, so none of them holds up playback.

## YouTube

Mark a moment on the **YouTube** tab and it goes to the end of the timeline, as in the simple editor. Cutline never downloads from YouTube. Until you choose your own file of the video it plays from YouTube, behind your titles and graphics. It shows its cover until it has been played once. You can cut, move and arrange it before that. Its effects appear, and exporting, rendering previews and collecting files become possible, once the file is there. If your file starts at another moment you enter by how much, and every clip keeps its moment.

## Files

- The full edit is saved by itself in the app's data folder, `Engine/Edits/<project id>.fcproj`. If Cutline ends unexpectedly, the unsaved work is offered when you open that project again. While you work an older version is kept every few minutes, see **File → Older versions**.
- **Save** puts it into the `.cutline` file as well, under `Edit/`, together with the media it uses. A file you remove from the edit stays in there, because undo can bring it back. Older versions of Cutline open the simple edit of such a file and ignore the rest.
- When a `.cutline` file holds another version than this Mac, Cutline asks which one to open.

## Object mask

Choose the object mask tool above the monitor, or search for it with `⇧⌘P`, while a video clip is selected.

- **Click a name.** People, animals, vehicles and other everyday things are found by themselves, each with its name, as soon as the playhead rests. A click on one chooses all of it. Names can be wrong, above all in drawn or dark pictures, and not everything is found.
- **Drag a box** around an object. That works best, and it need not be tight.
- **Click** an object. One click can mean a part or the whole, so **Smaller** and **Larger** offer the other answers.
- **Correct it** with more clicks: a click adds, `⌥`-click takes away, `⌫` takes the last one back.
- Then say what the mask is for: **Cut out**, **Blur**, **Pixelate**, **Colour**, or **On an effect…** the clip has already. With **Everything else** the mask is for the rest of the picture, such as a background to blur. Nothing changes before that, and one undo takes all of it back.

The result is an ordinary mask with a few points. Move them by hand, or change its feather in **Masks**.

**Fine edges** in **Masks** finds hair, fur and gaps the outline lacks. It says how many pixels from the outline to look, and 0, where it starts, is the outline alone. Try 20 to 60 for hair.

- It tells the object from what is behind it by colour, so the two must differ. It takes what was behind a soft edge out of its colour when the object is cut out.
- Hair before something of its own colour, glass and smoke stay as weak as the outline or get worse. Look at the picture, and go back to 0 where it does not help. A model made for this would do better, but would be another large download.
- Every frame is worked out on its own, on the processor, which makes playing slower. Exports do the same.

### Following an object

Turn on **Follow it** beside the uses, and the new mask follows its object through the whole clip. Or do it later in **Masks**: backward, both ways or forward from the playhead.

- The mask takes the object's shape in every frame, also when it turns, grows or is partly covered. When it goes behind something and comes back, it is found again. While it is not in the picture there is no mask, and a message says from when to when.
- It works in the background, about a tenth of a second for each frame on an M4, and waits while the edit plays. Go on editing meanwhile. **Stop** keeps what was found so far. If the mask itself is changed or deleted before it is done, nothing is written.
- **Where it is wrong**, move the playhead there, correct the mask by hand and follow again in one direction. The other side stays as it is.
- In a clip with several shots it goes on after a cut, and often finds the object again, but it can also take something else for it. The message names every cut, so you know where to look. For sure results cut the clip there first.
- **Attach a title…** lets a title, or any other clip above, keep the place it has beside the object now. It can also grow and shrink with it. **Keep in the middle** moves the clip itself, as close as you choose and without showing an edge. Do that first and attach titles after it, as they follow the object where it is in the finished picture.
- **Only track** makes a mask that changes nothing in the picture, just to be followed.
- **Crop zoom** does it in one step: the object is followed, and then the clip moves along and keeps it in the middle, at 140 %. The movement is written as keyframes. **Keep in the middle** in **Masks** changes how close it is.

Everything is written as ordinary keyframes, and each of these is one undo step. A mask you drew yourself can follow its object too, and takes its shape then. The arrows beside its name are the older tracker, which moves your own shape along instead. A clip of more than 20 minutes has to be cut into parts first.

The model is [EdgeTAM](https://github.com/facebookresearch/EdgeTAM) by Meta, and names come from [YOLOX-tiny](https://github.com/Megvii-BaseDetection/YOLOX) by Megvii, which knows 80 kinds of things. Both are under the Apache License 2.0, part of Cutline (about 45 MB together), run on your Mac and send nothing anywhere. They work in a program of their own that starts with the tool and ends after 90 seconds without work, and following uses another that ends with it; the very first click takes a second or two, while macOS prepares it. Three of its four parts run on the Neural Engine and one on the graphics chip, which is where each is fast and right. Hair, glass and smoke get a soft edge, not single strands. `scripts/edgetam.py` and `scripts/yolox.py` show how they were converted.

## Shapes and films

They are in the menu of a clip, under **Clip** and in the search, and so is **Upscale…** below.

**Make shapes…** turns the picture of a clip into shapes that stay sharp at any size, with its effects and masks in them.

- A picture, logo or title gives its place to them. Of a video, the frame at the playhead goes above it, for up to five seconds.
- **Logo** is for few flat colours and gives the cleanest lines; what is transparent stays so, and so does an area one can evenly see through. Soft edges become sharp ones. **Picture** makes areas of colour of a photo, like a poster. **One colour** takes only what is dark.
- **Without the background** leaves out the colour around the picture's edge, but not where it is enclosed.
- Each shape is a layer under **Graphics** with its own colour, place and size. There are at most 80 layers: with more shapes, those of one colour share a layer where they can, and the smallest are left out. Curves are written as many short lines, at most a twentieth of a pixel off, so there are no curve handles to pull.
- **Save as SVG…** writes all shapes with their curves to a file. It shows the picture as it is, not changes made to the layers later.

**Rasterize…** makes one film of a clip, with its effects, masks, movement and transparency in it. It looks the same in the edit and in exports, and plays as easily as any film.

- It works in the background on the processor, about 15 pictures a second at 1080p on an M4. Go on editing meanwhile. If the clip itself is changed before it is done, it is not replaced. The **History** panel shows how far it is and can stop it.
- **Twice as large** is for zooming in later. Blend modes stay on the clip, and a dissolve at its ends goes on working.
- The film is a ProRes 4444 file in the folder `Rasterized` beside the edit: about 250 MB for ten seconds at 1080p. Cutline never deletes it.
- An adjustment layer, or an effect that looks at another track, needs the clips below it. Nest them first and rasterize the nest.

**Bring back original** undoes either of them at any later time, also for a part of the clip, and keeps place, length and cuts. If the clip was changed otherwise since, it asks first. Until then the original waits in the bin **Editable versions**. Delete it there, and it cannot come back.

The shapes are made by [craft-trace](https://github.com/storytold/craft-libs), under the MIT or Apache License 2.0. It is no AI model and needs no download.

## Upscaling

**Upscale…** makes the picture of a video or picture 2 or 4 times as large, for zooming in or for an edit that is larger than the file.

- **AI** finds detail with a small model and removes the blocks and ripples of strong compression. **Fast** only makes edges steeper, without halos. Drag the line to compare a part before and after, click the small picture for another part, and lower **Strength** when it is too much.
- Nothing else about the clip changes. For the edit the picture is as large as before and only has more in it, so place, effects, masks and keyframes fit, also when you change them later. The sound is not touched.
- What the clip shows is made, with what its transitions and effects like Echo need of the file, and a second on each side, so it can still be trimmed a little. For more than that, or an Echo that looks further back, bring the original back first. Without effects and in the colours of the file: log and HDR footage stays what it is.
- The window says how long it takes and how much room. On an M4 it is about 4 pictures a second from 720p to 1440p with AI and 10 without, and about 1 a second for 4 times as large. Go on editing meanwhile. How far it is stays in sight above the timeline, as for following and rasterizing; **Pause** frees the Mac for a while, **Cancel** leaves everything as it was. When the clip shows more by then, or its file was changed, it is not replaced.
- The new file is ProRes 422 (4444 with transparency, PNG for a picture) in the folder `Upscaled` beside the edit: about 1 GB for 30 seconds at 1440p. Cutline never deletes it.
- **Bring back original** lets the clip show its original file again and keeps all cuts and effects made since.
- The largest result is 17 million pixels: 4 times 720p, or 2 times 1440p. Titles and shapes are sharp at any size already.
- Several clips are made one after the other. A video whose frames come at uneven times, as some phones record, gets the even rate its file names; the edit shows it at that rate as well. Pictures that are brighter than white, as in EXR and HDR files, cannot be made larger yet.
- AI can only guess what a small picture does not show. Writing, faces and fine patterns that cannot be seen in the original may come out wrong, most of all at 4 times.

The model is [2xNomosUni_span_multijpg](https://github.com/Phhofm/models/releases/tag/2xNomosUni_span_multijpg) by Philip Hofmann, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), a [SPAN](https://github.com/hongyuanyu/SPAN) network. It is part of the app (0.9 MB) and runs on the Neural Engine. Cutline takes only fine detail from it, keeps the colours of the original, and carries the detail on along the movement so that it flickers less.

## Looks and LUTs

Open **Look library** in the Colour panel. Every look is shown on the picture under the playhead; a click puts it on all chosen clips, and **Strength** makes it weaker or stronger.

- **Looks** are for the finished picture, **Cameras** turn log footage into a normal picture first. Searching finds both, and a look is used as what the switch above says.
- Cutline finds the LUTs of Premiere Pro, Final Cut Pro and DaVinci Resolve in their usual folders, when those are on this Mac. Add any other folder with the button beside the switch. The files stay where they are, and they belong to the people who made them. A look you use is kept in the project, so the edit also works without the file.
- Twelve looks are Cutline's own. They are formulas in `engine/src/looks/own.rs`.
- When an object of the clip has colours of its own, **Colours for** chooses whether the panel works on them or on the **Whole picture**. The object's go on top. A camera conversion always belongs to the whole picture.
- **Save this grade** keeps all colour work of a clip under a name, with its LUTs, for every project. Masks and keyframes are not part of it. A clip that has a camera conversion already keeps its own; the grade brings everything else.
- Footage that is grey and flat, as cameras record it in log, gets a hint to choose a camera first. Files that say what they are need none: they are converted by themselves.
- **Comparison → Before and after the grade** in the monitor's menu splits the picture. Drag the line; it also works while playing.
- Resolve's `.dctl` files are programs, not tables, and cannot be read. Nor can `.look` files with a mask.

While the edit plays or you drag a control, curves, wheels, HSL, built-in looks and LUTs that begin with a one-dimensional table (CDL files among them) are drawn from a small table of the grade, which the graphics chip does at full speed. As soon as it rests, the exact picture takes its place. Exports are always exact.

## Speech

Speech to text and narration run on your Mac. The recognition models, and the natural voices (about 335 MB), are downloaded only when you click the button that names their size, from the source shown there. A simple built-in voice needs no download.

## Known limits

- While a YouTube clip plays live, the handles on the picture are out of reach under it, only the uppermost of several is shown, and its position and size follow the clip but not its rotation.
- **Look for a newer version** asks GitHub and shows what is new. **Update** downloads it, checks its signature, replaces the app and starts it again; nothing is downloaded before you press it. It waits until nothing would be lost. See [Updates](../README.md#updates).
- Drag the edges between the panels, the timeline and the terminal to resize them. A double-click on an edge goes back to the usual size.
- Panels move between the left and the right area, by dragging a tab or from its menu, and one can fill the window. The monitors, YouTube and the cameras stay in the middle. Every panel but YouTube can open in a window of its own; closing that window puts it back. In its own window the monitor shows the cover of a YouTube clip, not the live video.
- All media panels show files the same way, as a list or as pictures. Each has its own bin, search and selection.
- Messages from the editing engine are in English in every language.
- The export queue is kept until the app closes, and each job takes the sequence as it is when its turn comes.
- Third-party plug-ins and most camera raw formats are not supported.
- Not tried by hand yet: recording with a real microphone, the speech models that are downloaded, sound cards other than the built-in one, and dragging files in from the Finder (its steps are tested, the drag itself is not).

## Languages

English stays in the code and is the key. `frontend/src/ui/words/<language>.json` holds the translations, and every element of the page looks its texts up as it is made (`jsxImportSource` in `tsconfig.json`). `{0}` stands for a name or number. Put `translate="no"` on an element that shows what the user wrote. Code must not look for elements by a label, because labels change with the language; use a `data-` attribute.

Most translations were made with AI, and few were read by a native speaker, so corrections are welcome. `frontend/tests/words.test.mjs` fails when a language lacks more than one text in twenty. A text without a translation is shown in English.

## Building and checking

`frontend/tests/pro-coverage.test.mjs` checks that every command and every setting on the list of the full editor (`frontend/tests/fixtures/`) can be reached, or says why it is left out.

```sh
source scripts/env.sh
bash scripts/engine.sh                  # builds the engine and prints its path
python3 engine/tests/check.py <engine>     # exports, YouTube rules, crash, packing
python3 engine/tests/chroma.py <engine>    # H.264 with full colour, in any order, damaged and missing
python3 engine/tests/formats.py <engine>   # writes and opens every export, interchange and caption format
python3 engine/tests/coverage.py <engine>  # applies and draws all 306 effects and transitions
python3 engine/tests/looks.py <engine>     # the library of looks, saved grades and before and after
python3 engine/tests/grades.py <engine>    # colours of the whole picture and of an object on one clip
python3 engine/tests/fine.py <engine>      # fine edges of masks
python3 engine/tests/grading.py <engine>   # graded pictures: how fast, and how close to the exact ones
python3 engine/tests/object.py <engine>    # object masks with the real model on shots of the demo video
(cd engine && cargo test --release)
CUTLINE_ENGINE=<engine> tauri dev       # a development build uses this engine
python3 engine/tests/bridge.py <engine> <empty folder>  # the page in a browser with the real engine
python3 scripts/licenses.py             # rewrites engine/THIRD-PARTY.md after a dependency change
```

`scripts/package-macos.sh` builds the engine too and puts it beside the app's own program, with the licences in `Contents/Resources/Licenses`. The first engine build compiles about 525 packages.

The engine uses open-source Rust crates. Their names, licences and sources are in [`engine/THIRD-PARTY.md`](../engine/THIRD-PARTY.md), and they are pinned in `engine/Cargo.toml`. FilmCraft comes with a few changes of ours: `scripts/filmcraft.sh` holds its version, gets it into `engine/filmcraft` and applies what is in [`engine/patches`](../engine/patches/README.md). `scripts/engine.sh` runs it first. After changing a revision, run the checks above, and update `frontend/tests/fixtures/commands.json`, whose test fails when a command is neither reachable nor deliberately left out.
