//! EdgeTAM in a program of its own. The engine starts itself again with `--object-model`, and that
//! copy holds the model, answers over a private pipe and ends when it is not needed. Whatever
//! happens to it, the edit is in the other one.
//!
//! Each message is a line of JSON, followed by as many raw bytes as its `bytes` says.
use super::subjects::{self, Subject};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::io::{BufRead, BufReader, Write};
use std::os::fd::AsRawFd;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

/// What the program is started with.
pub const ARGUMENT: &str = "--object-model";
/// The model sees pictures of this many pixels each way, whatever their shape was.
pub const SIDE: usize = 1024;
/// Its answers are grids of this many numbers each way: above zero belongs to the object.
pub const GRID: usize = 256;
const CELLS: usize = GRID * GRID;
/// Numbers in the memory of a frame and in a pointer to the object, and how many of them are looked
/// at: those of the frame it began with, and the last ones.
const MEMORY: usize = 512 * 64;
const POINTER: usize = 256;
const FRAMES: usize = 7;
const POINTERS: usize = 16;
/// What the model says where there is no object.
const NOTHING: f32 = -1024.;
/// Milliseconds without work after which the program ends and gives its memory back.
const REST: i32 = 90_000;
/// Longer than the first start takes, which prepares the model for this Mac.
const PATIENCE: Duration = Duration::from_secs(60);

/// The parts of the model, as scripts/edgetam.py writes them.
macro_rules! part {
    ($folder:literal, $name:literal) => {
        [
            (
                concat!($name, ".mlpackage/Manifest.json"),
                include_bytes!(concat!(
                    "../../models/",
                    $folder,
                    "/",
                    $name,
                    ".mlpackage/Manifest.json"
                )) as &[u8],
            ),
            (
                concat!($name, ".mlpackage/Data/com.apple.CoreML/model.mlmodel"),
                include_bytes!(concat!(
                    "../../models/",
                    $folder,
                    "/",
                    $name,
                    ".mlpackage/Data/com.apple.CoreML/model.mlmodel"
                )),
            ),
            (
                concat!($name, ".mlpackage/Data/com.apple.CoreML/weights/weight.bin"),
                include_bytes!(concat!(
                    "../../models/",
                    $folder,
                    "/",
                    $name,
                    ".mlpackage/Data/com.apple.CoreML/weights/weight.bin"
                )),
            ),
        ]
    };
}
const PARTS: [(&str, [(&str, &[u8]); 3]); 6] = [
    ("see", part!("edgetam", "see")),
    ("mark", part!("edgetam", "mark")),
    ("remember", part!("edgetam", "remember")),
    ("recall", part!("edgetam", "recall")),
    ("subjects", part!("yolox", "subjects")),
    ("large", part!("span", "large")),
];
/// A side of the square tile that is made twice as large at once.
pub const TILE: usize = 512;

unsafe extern "C" {
    fn cutline_large_open(path: *const c_char, why: *mut c_char, room: usize) -> *mut c_void;
    fn cutline_large_make(
        model: *mut c_void,
        tile: *const u16,
        large: *mut u16,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_subjects_open(path: *const c_char, why: *mut c_char, room: usize) -> *mut c_void;
    fn cutline_subjects_find(
        model: *mut c_void,
        rgba: *const u8,
        boxes: *mut f32,
        sure: *mut f32,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_object_compile(
        package: *const c_char,
        to: *const c_char,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_object_open(
        see: *const c_char,
        mark: *const c_char,
        why: *mut c_char,
        room: usize,
    ) -> *mut c_void;
    fn cutline_object_open_memory(
        model: *mut c_void,
        remember: *const c_char,
        recall: *const c_char,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_object_remember(
        model: *mut c_void,
        mask: *const f32,
        memory: *mut f32,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_object_recall(
        model: *mut c_void,
        memories: *const f32,
        pointers: *const f32,
        has: *const f32,
        has_pointer: *const f32,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    fn cutline_object_see(
        model: *mut c_void,
        rgba: *const u8,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
    #[allow(clippy::too_many_arguments)]
    fn cutline_object_mark(
        model: *mut c_void,
        points: *const f32,
        labels: *const f32,
        count: c_int,
        earlier: *const f32,
        plain: c_int,
        recalled: c_int,
        grids: *mut f32,
        good: *mut f32,
        there: *mut f32,
        pointers: *mut f32,
        why: *mut c_char,
        room: usize,
    ) -> c_int;
}
/// Calls with room for a reason, which comes back when the call says it failed.
fn told<T>(call: impl FnOnce(*mut c_char, usize) -> Option<T>) -> Result<T, String> {
    let mut why = [0 as c_char; 512];
    call(why.as_mut_ptr(), why.len()).ok_or_else(|| {
        // SAFETY: the array is zeroed and the other side ends what it writes inside it.
        let why = unsafe { CStr::from_ptr(why.as_ptr()) };
        why.to_string_lossy().into_owned()
    })
}
fn c_path(path: &Path) -> Result<CString, String> {
    CString::new(path.as_os_str().as_encoded_bytes()).map_err(|e| e.to_string())
}

/// A click or a corner of a box: x and y from 0 to 1, and what it is.
pub type Click = [f32; 3];
pub const AWAY: f32 = 0.;
pub const BELONGS: f32 = 1.;
pub const CORNERS: [f32; 2] = [2., 3.];
#[derive(Clone)]
pub struct Marked {
    /// The first is the best whole for several clicks, the others are ways to read a single one.
    pub grids: Vec<Vec<f32>>,
    pub good: Vec<f32>,
}

/// Where the object is in a frame after the one it is followed from.
pub struct Step {
    pub grid: Vec<f32>,
    /// It is in the picture at all.
    pub there: bool,
}
/// How a picture is looked at.
#[derive(Clone, Copy, PartialEq)]
enum Look {
    /// By itself.
    Click,
    /// As the frame an object is followed from.
    Begin,
    /// With the frames before in mind.
    Recall,
}
struct Answer {
    marked: Marked,
    there: f32,
    pointers: Vec<f32>,
}
struct Memory {
    first: (Vec<f32>, Vec<f32>),
    /// The newest last.
    frames: VecDeque<Vec<f32>>,
    pointers: VecDeque<Vec<f32>>,
}

/// The model itself, in this program.
struct Open {
    model: *mut c_void,
    folder: PathBuf,
    can_remember: bool,
    memory: Option<Memory>,
}
impl Open {
    /// Where these parts are, prepared for this Mac.
    fn ready<const N: usize>(folder: &Path, parts: [&str; N]) -> Result<[CString; N], String> {
        let bytes = PARTS.iter().flat_map(|(_, files)| files);
        let all = bytes.flat_map(|(_, b)| b.iter());
        let mark = all.fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
            (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
        });
        let name = format!("object-{mark:016x}");
        let compiled = |part: &str| folder.join(&name).join(format!("{part}.mlmodelc"));
        let missing = |part: &&str| !compiled(part).is_dir();
        let missing: Vec<&str> = parts.into_iter().filter(missing).collect();
        if !missing.is_empty() {
            prepare(folder, &name, &missing)?;
        }
        let paths: Vec<CString> = parts
            .iter()
            .map(|part| c_path(&compiled(part)))
            .collect::<Result<_, _>>()?;
        paths
            .try_into()
            .map_err(|_| "The model is incomplete.".into())
    }
    fn at(folder: &Path) -> Result<Self, String> {
        let [see, mark] = Self::ready(folder, ["see", "mark"])?;
        // SAFETY: both are paths that end in zero and live through the call.
        let model = told(|why, room| unsafe {
            let model = cutline_object_open(see.as_ptr(), mark.as_ptr(), why, room);
            (!model.is_null()).then_some(model)
        })?;
        Ok(Self {
            model,
            folder: folder.into(),
            can_remember: false,
            memory: None,
        })
    }
    fn see(&mut self, rgba: &[u8]) -> Result<(), String> {
        if rgba.len() != SIDE * SIDE * 4 {
            return Err("The picture has another size.".into());
        }
        // SAFETY: the model is open, and the picture has the size that was just checked.
        told(|why, room| unsafe {
            (cutline_object_see(self.model, rgba.as_ptr(), why, room) != 0).then_some(())
        })
    }
    fn mark(&mut self, clicks: &[Click], earlier: Option<&[f32]>) -> Result<Marked, String> {
        Ok(self.answer(clicks, earlier, Look::Click)?.marked)
    }
    fn answer(
        &mut self,
        clicks: &[Click],
        earlier: Option<&[f32]>,
        look: Look,
    ) -> Result<Answer, String> {
        if clicks.is_empty() || clicks.len() > 16 || earlier.is_some_and(|e| e.len() != CELLS) {
            return Err("Between 1 and 16 clicks are possible.".into());
        }
        let side = SIDE as f32;
        let points: Vec<f32> = clicks
            .iter()
            .flat_map(|[x, y, _]| [x * side, y * side])
            .collect();
        let labels: Vec<f32> = clicks.iter().map(|c| c[2]).collect();
        // The model was trained on answers within these.
        let earlier: Option<Vec<f32>> =
            earlier.map(|e| e.iter().map(|v| v.clamp(-32., 32.)).collect());
        let (mut grids, mut good) = (vec![0f32; 4 * CELLS], vec![0f32; 4]);
        let (mut there, mut pointers) = (0f32, vec![0f32; 4 * POINTER]);
        // SAFETY: every length is the one the other side reads or writes.
        told(|why, room| unsafe {
            let done = cutline_object_mark(
                self.model,
                points.as_ptr(),
                labels.as_ptr(),
                clicks.len() as c_int,
                earlier.as_ref().map_or(std::ptr::null(), |e| e.as_ptr()),
                c_int::from(look == Look::Begin),
                c_int::from(look == Look::Recall),
                grids.as_mut_ptr(),
                good.as_mut_ptr(),
                &raw mut there,
                pointers.as_mut_ptr(),
                why,
                room,
            );
            (done != 0).then_some(())
        })?;
        let all = grids.iter().chain(&good).chain(&pointers);
        if !there.is_finite() || all.into_iter().any(|v| !v.is_finite()) {
            return Err("The model gave no answer.".into());
        }
        let grids = grids.chunks_exact(CELLS).map(<[f32]>::to_vec).collect();
        Ok(Answer {
            marked: Marked { grids, good },
            there,
            pointers,
        })
    }
    /// The memory of the last picture, with this mask in it.
    fn remember(&mut self, grid: &[f32]) -> Result<Vec<f32>, String> {
        let mut memory = vec![0f32; MEMORY];
        // SAFETY: both have the length the other side reads or writes.
        told(|why, room| unsafe {
            let (from, to) = (grid.as_ptr(), memory.as_mut_ptr());
            (cutline_object_remember(self.model, from, to, why, room) != 0).then_some(())
        })?;
        Ok(memory)
    }
    /// Begins to follow what the mask covers in the last picture, 0 to 1 for every cell.
    fn start(&mut self, mask: &[f32]) -> Result<(), String> {
        if mask.len() != CELLS {
            return Err("The mask has another size.".into());
        }
        if !self.can_remember {
            let [remember, recall] = Self::ready(&self.folder, ["remember", "recall"])?;
            // SAFETY: both are paths that end in zero and live through the call.
            told(|why, room| unsafe {
                let (a, b) = (remember.as_ptr(), recall.as_ptr());
                (cutline_object_open_memory(self.model, a, b, why, room) != 0).then_some(())
            })?;
            self.can_remember = true;
        }
        self.memory = None;
        // The model makes its own numbers from a mask: these are what it gives inside and outside.
        let own: Vec<f32> = mask.iter().map(|v| v * 5.515 - 2.603).collect();
        let nowhere = [[0., 0., -1.]];
        let answer = self.answer(&nowhere, Some(&own), Look::Begin)?;
        let sure: Vec<f32> = mask.iter().map(|v| v * 20. - 10.).collect();
        let memory = self.remember(&sure)?;
        self.memory = Some(Memory {
            first: (memory, answer.pointers[..POINTER].to_vec()),
            frames: VecDeque::new(),
            pointers: VecDeque::new(),
        });
        Ok(())
    }
    /// Finds it in the last picture.
    fn next(&mut self) -> Result<Step, String> {
        let memory = self.memory.as_ref().ok_or("Nothing is followed yet.")?;
        let mut memories = memory.first.0.clone();
        // The one just before this frame has the last place, so places stay empty after the first.
        memories.resize((FRAMES - memory.frames.len()) * MEMORY, 0.);
        memories.extend(memory.frames.iter().flatten());
        let empty = FRAMES - memory.frames.len();
        let has: Vec<f32> = (0..FRAMES)
            .map(|i| f32::from(u8::from(i == 0 || i >= empty)))
            .collect();
        let mut pointers = memory.first.1.clone();
        pointers.extend(memory.pointers.iter().flatten());
        let known = pointers.len() / POINTER;
        pointers.resize(POINTERS * POINTER, 0.);
        let has_pointer: Vec<f32> = (0..POINTERS)
            .map(|i| f32::from(u8::from(i < known)))
            .collect();
        // SAFETY: every length is the one the other side reads.
        told(|why, room| unsafe {
            let (a, b) = (memories.as_ptr(), pointers.as_ptr());
            let (c, d) = (has.as_ptr(), has_pointer.as_ptr());
            (cutline_object_recall(self.model, a, b, c, d, why, room) != 0).then_some(())
        })?;
        let answer = self.answer(&[[0., 0., -1.]], None, Look::Recall)?;
        let good = &answer.marked.good;
        let best = (1..4).max_by(|a, b| good[*a].total_cmp(&good[*b]));
        let best = best.unwrap_or(1);
        let there = answer.there > 0.;
        let grid = if there {
            answer.marked.grids[best].clone()
        } else {
            vec![NOTHING; CELLS]
        };
        let pointer = answer.pointers[best * POINTER..][..POINTER].to_vec();
        let kept = self.remember(&grid)?;
        if let Some(memory) = &mut self.memory {
            memory.frames.push_back(kept);
            memory.pointers.push_back(pointer);
            if memory.frames.len() >= FRAMES {
                memory.frames.pop_front();
            }
            if memory.pointers.len() >= POINTERS {
                memory.pointers.pop_front();
            }
        }
        Ok(Step { grid, there })
    }
}
/// Makes tiles twice as large.
struct Larger(*mut c_void);
impl Larger {
    fn at(folder: &Path) -> Result<Self, String> {
        let [path] = Open::ready(folder, ["large"])?;
        // SAFETY: a path that ends in zero and lives through the call.
        let model = told(|why, room| unsafe {
            let model = cutline_large_open(path.as_ptr(), why, room);
            (!model.is_null()).then_some(model)
        })?;
        Ok(Self(model))
    }
    fn make(&mut self, tile: &[u16]) -> Result<Vec<u16>, String> {
        if tile.len() != 3 * TILE * TILE {
            return Err("The picture has another size.".into());
        }
        let mut large = vec![0u16; 3 * 4 * TILE * TILE];
        // SAFETY: the model is open, and both lengths are those the other side reads and writes.
        told(|why, room| unsafe {
            let (from, to) = (tile.as_ptr(), large.as_mut_ptr());
            (cutline_large_make(self.0, from, to, why, room) != 0).then_some(())
        })?;
        Ok(large)
    }
}
/// The detector, which is opened by itself: it is there before anything was clicked.
struct Finder(*mut c_void);
impl Finder {
    fn at(folder: &Path) -> Result<Self, String> {
        let [path] = Open::ready(folder, ["subjects"])?;
        // SAFETY: a path that ends in zero and lives through the call.
        let model = told(|why, room| unsafe {
            let model = cutline_subjects_open(path.as_ptr(), why, room);
            (!model.is_null()).then_some(model)
        })?;
        Ok(Self(model))
    }
    fn find(&mut self, rgba: &[u8], part: [f32; 2]) -> Result<Vec<Subject>, String> {
        if rgba.len() != subjects::SIDE * subjects::SIDE * 4 {
            return Err("The picture has another size.".into());
        }
        let mut boxes = vec![0f32; subjects::PLACES * 4];
        let mut sure = vec![0f32; subjects::PLACES * 80];
        // SAFETY: the model is open, and every length is the one the other side reads or writes.
        told(|why, room| unsafe {
            let (b, s) = (boxes.as_mut_ptr(), sure.as_mut_ptr());
            (cutline_subjects_find(self.0, rgba.as_ptr(), b, s, why, room) != 0).then_some(())
        })?;
        Ok(subjects::chosen(&boxes, &sure, part))
    }
}
/// Writes parts of the model out and lets Core ML prepare them for this Mac. Done once for each version.
fn prepare(folder: &Path, name: &str, parts: &[&str]) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    let home = folder.join(name);
    let work = folder.join(format!("{name}.{}", std::process::id()));
    std::fs::create_dir_all(&work).map_err(text)?;
    std::fs::create_dir_all(&home).map_err(text)?;
    let wanted = PARTS.iter().filter(|(part, _)| parts.contains(part));
    let done = wanted.into_iter().try_for_each(|(part, files)| {
        for (place, bytes) in files {
            let file = work.join(place);
            std::fs::create_dir_all(file.parent().unwrap_or(&work)).map_err(text)?;
            std::fs::write(&file, bytes).map_err(text)?;
        }
        let to = home.join(format!("{part}.mlmodelc"));
        let (from, at) = (
            c_path(&work.join(format!("{part}.mlpackage")))?,
            c_path(&to)?,
        );
        // SAFETY: both are paths that end in zero and live through the call.
        let made = told(|why, room| unsafe {
            (cutline_object_compile(from.as_ptr(), at.as_ptr(), why, room) != 0).then_some(())
        });
        // Another Cutline may have been first.
        made.or_else(|why| if to.is_dir() { Ok(()) } else { Err(why) })
    });
    let _ = std::fs::remove_dir_all(&work);
    done?;
    // Those of earlier versions are of no use any more. Another Cutline may still run with one, so
    // only what has been there for two weeks goes.
    let old = |e: &std::fs::DirEntry| {
        let made = e.metadata().and_then(|m| m.modified()).ok();
        made.and_then(|m| m.elapsed().ok()) > Some(Duration::from_secs(14 * 24 * 3600))
    };
    for old in std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter(old)
    {
        let other = old.file_name().to_string_lossy().into_owned();
        if other.starts_with("object-") && !other.starts_with(name) {
            let _ = std::fs::remove_dir_all(old.path());
        }
    }
    Ok(())
}

/// False when nothing came in this time.
fn comes(from: &impl AsRawFd, most: i32) -> bool {
    let mut one = libc::pollfd {
        fd: from.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: one entry, which lives through the call.
    unsafe { libc::poll(&raw mut one, 1, most) > 0 }
}
fn send(to: &mut impl Write, mut head: Value, bytes: &[u8]) -> std::io::Result<()> {
    if !bytes.is_empty() {
        head["bytes"] = json!(bytes.len());
    }
    writeln!(to, "{head}")?;
    to.write_all(bytes)?;
    to.flush()
}
fn receive(from: &mut impl BufRead) -> Option<(Value, Vec<u8>)> {
    let mut line = String::new();
    if from.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let head: Value = serde_json::from_str(&line).ok()?;
    let size = head["bytes"].as_u64().unwrap_or(0) as usize;
    // A large tile is the largest thing that is sent.
    if size > 3 * 4 * TILE * TILE * 2 {
        return None;
    }
    let mut bytes = vec![0; size];
    from.read_exact(&mut bytes).ok()?;
    Some((head, bytes))
}
fn to_bytes(numbers: &[f32]) -> Vec<u8> {
    numbers.iter().flat_map(|n| n.to_le_bytes()).collect()
}
fn to_numbers(bytes: &[u8]) -> Vec<f32> {
    let four = bytes.as_chunks::<4>().0.iter();
    four.map(|b| f32::from_le_bytes(*b)).collect()
}

fn short_bytes(numbers: &[u16]) -> Vec<u8> {
    let mut bytes = vec![0; numbers.len() * 2];
    let to = bytes.as_chunks_mut::<2>().0.iter_mut();
    to.zip(numbers).for_each(|(b, n)| *b = n.to_le_bytes());
    bytes
}
fn short_numbers(bytes: &[u8]) -> Vec<u16> {
    let two = bytes.as_chunks::<2>().0.iter();
    two.map(|b| u16::from_le_bytes(*b)).collect()
}

/// The whole life of the second program.
pub fn serve(folder: &Path) {
    let (mut from, mut to) = (BufReader::new(std::io::stdin()), std::io::stdout());
    let (mut model, mut finder, mut larger) = (None, None, None);
    // While something is followed the other program may pause for long, and the memories are only
    // here. It closes the pipe when it is done.
    let rest = |model: &Option<Open>| match model {
        Some(Open {
            memory: Some(_), ..
        }) => -1,
        _ => REST,
    };
    while !from.buffer().is_empty() || comes(from.get_ref(), rest(&model)) {
        let Some((head, bytes)) = receive(&mut from) else {
            return;
        };
        let mut answer = || -> Result<(Value, Vec<u8>), String> {
            if head["do"] == "subjects" {
                let finder = match &mut finder {
                    Some(finder) => finder,
                    none => none.insert(Finder::at(folder)?),
                };
                let part: [f32; 2] =
                    serde_json::from_value(head["part"].clone()).map_err(|e| e.to_string())?;
                let found = finder.find(&bytes, part)?;
                let found: Vec<Value> = found.iter().map(Subject::json).collect();
                return Ok((json!({"subjects": found}), Vec::new()));
            }
            if head["do"] == "large" {
                let larger = match &mut larger {
                    Some(larger) => larger,
                    none => none.insert(Larger::at(folder)?),
                };
                let large = larger.make(&short_numbers(&bytes))?;
                return Ok((json!({}), short_bytes(&large)));
            }
            let model = match &mut model {
                Some(model) => model,
                none => none.insert(Open::at(folder)?),
            };
            if head["do"] == "see" {
                model.see(&bytes)?;
                return Ok((json!({}), Vec::new()));
            }
            if head["do"] == "start" {
                model.start(&to_numbers(&bytes))?;
                return Ok((json!({}), Vec::new()));
            }
            if head["do"] == "next" {
                let step = model.next()?;
                return Ok((json!({"there": step.there}), to_bytes(&step.grid)));
            }
            let clicks: Vec<Click> =
                serde_json::from_value(head["clicks"].clone()).map_err(|e| e.to_string())?;
            let earlier = (!bytes.is_empty()).then(|| to_numbers(&bytes));
            let marked = model.mark(&clicks, earlier.as_deref())?;
            Ok((
                json!({"good": marked.good}),
                to_bytes(&marked.grids.concat()),
            ))
        };
        let (head, bytes) = answer().unwrap_or_else(|why| (json!({"error": why}), Vec::new()));
        if send(&mut to, head, &bytes).is_err() {
            return;
        }
    }
}

struct Running {
    child: Child,
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    /// The picture it has read last.
    seen: Option<u64>,
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
/// It answered that it could not, or it is gone.
enum Failed {
    Told(String),
    Gone,
}
impl Running {
    fn start(folder: &Path) -> Result<Self, String> {
        let me = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut child = Command::new(me)
            .arg(ARGUMENT)
            .arg(folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let (to, from) = (child.stdin.take(), child.stdout.take());
        let gone = "The object model did not start.";
        Ok(Self {
            to: to.ok_or(gone)?,
            from: BufReader::new(from.ok_or(gone)?),
            child,
            seen: None,
        })
    }
    fn ask(&mut self, head: Value, bytes: &[u8]) -> Result<(Value, Vec<u8>), Failed> {
        // Writing and reading wait for the other side, however long it takes. When it takes too
        // long the other side is stopped, and both come back with nothing.
        let (done, waits) = std::sync::mpsc::channel::<()>();
        let id = self.child.id() as libc::pid_t;
        let watch = std::thread::spawn(move || {
            if waits.recv_timeout(PATIENCE) == Err(RecvTimeoutError::Timeout) {
                // SAFETY: only a signal. The number is still that of the child, which nobody has
                // waited for while this request goes on.
                unsafe { libc::kill(id, libc::SIGKILL) };
            }
        });
        let sent = send(&mut self.to, head, bytes).ok();
        let came = sent.and_then(|()| receive(&mut self.from));
        drop(done);
        let _ = watch.join();
        let (head, bytes) = came.ok_or(Failed::Gone)?;
        match head["error"].as_str() {
            Some(why) => Err(Failed::Told(why.into())),
            None => Ok((head, bytes)),
        }
    }
    fn answer(
        &mut self,
        key: u64,
        picture: &[u8],
        clicks: &[Click],
        earlier: Option<&[f32]>,
    ) -> Result<Marked, Failed> {
        if self.seen != Some(key) {
            self.seen = None;
            self.ask(json!({"do": "see"}), picture)?;
            self.seen = Some(key);
        }
        let earlier = earlier.map(to_bytes).unwrap_or_default();
        let (head, bytes) = self.ask(json!({"do": "mark", "clicks": clicks}), &earlier)?;
        let good: Vec<f32> =
            serde_json::from_value(head["good"].clone()).map_err(|_| Failed::Gone)?;
        let numbers = to_numbers(&bytes);
        if numbers.len() != 4 * CELLS || good.len() != 4 {
            return Err(Failed::Gone);
        }
        let grids = numbers.chunks_exact(CELLS).map(<[f32]>::to_vec).collect();
        Ok(Marked { grids, good })
    }
    fn subjects(&mut self, picture: &[u8], part: [f32; 2]) -> Result<Vec<Subject>, Failed> {
        let (head, _) = self.ask(json!({"do": "subjects", "part": part}), picture)?;
        let all = head["subjects"].as_array().ok_or(Failed::Gone)?;
        all.iter()
            .map(|s| Subject::read(s).ok_or(Failed::Gone))
            .collect()
    }
    fn start_from(&mut self, picture: &[u8], mask: &[f32]) -> Result<(), Failed> {
        self.seen = None;
        self.ask(json!({"do": "see"}), picture)?;
        self.ask(json!({"do": "start"}), &to_bytes(mask))?;
        Ok(())
    }
    fn next(&mut self, picture: &[u8]) -> Result<Step, Failed> {
        self.ask(json!({"do": "see"}), picture)?;
        let (head, bytes) = self.ask(json!({"do": "next"}), &[])?;
        let grid = to_numbers(&bytes);
        match head["there"].as_bool() {
            Some(there) if grid.len() == CELLS => Ok(Step { grid, there }),
            _ => Err(Failed::Gone),
        }
    }
}
const STOPPED: &str = "The object model stopped. Try again.";
/// The engine's side: starts the other program when it is needed.
pub struct Model {
    folder: PathBuf,
    running: Option<Running>,
}
impl Model {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            running: None,
        }
    }
    /// Lets go of a helper that has gone to rest, so macOS can forget it.
    pub fn tidy(&mut self) {
        let over = |r: &mut Running| !matches!(r.child.try_wait(), Ok(None));
        if self.running.as_mut().is_some_and(over) {
            self.running = None;
        }
    }
    /// What these clicks choose in a picture of `SIDE` by `SIDE` pixels. `key` tells pictures apart.
    pub fn answer(
        &mut self,
        key: u64,
        picture: &[u8],
        clicks: &[Click],
        earlier: Option<&[f32]>,
    ) -> Result<Marked, String> {
        // It may have gone to rest, or worse, so it gets a second start.
        self.twice(|running| running.answer(key, picture, clicks, earlier))
    }
    fn twice<T>(
        &mut self,
        mut ask: impl FnMut(&mut Running) -> Result<T, Failed>,
    ) -> Result<T, String> {
        for _ in 0..2 {
            let running = match &mut self.running {
                Some(running) => running,
                none => none.insert(Running::start(&self.folder)?),
            };
            match ask(running) {
                Ok(answer) => return Ok(answer),
                Err(Failed::Told(why)) => return Err(why),
                Err(Failed::Gone) => self.running = None,
            }
        }
        Err(STOPPED.into())
    }
    /// The people and things in a picture that fills these parts of a square of `subjects::SIDE`.
    pub fn subjects(&mut self, picture: &[u8], part: [f32; 2]) -> Result<Vec<Subject>, String> {
        self.twice(|running| running.subjects(picture, part))
    }
    /// A tile of red, green and blue one after the other, twice as large.
    pub fn large(&mut self, tile: &[u16]) -> Result<Vec<u16>, String> {
        let bytes = short_bytes(tile);
        self.twice(|running| {
            let (_, large) = running.ask(json!({"do": "large"}), &bytes)?;
            let large = short_numbers(&large);
            match large.len() == 3 * 4 * TILE * TILE {
                true => Ok(large),
                false => Err(Failed::Gone),
            }
        })
    }
    /// Begins to follow what the mask covers in this picture, 0 to 1 for each cell of the grid.
    pub fn start(&mut self, picture: &[u8], mask: &[f32]) -> Result<(), String> {
        self.twice(|running| running.start_from(picture, mask))
    }
    /// Finds it in the next picture. What it remembers ends with the helper, so there is no second try.
    pub fn next(&mut self, picture: &[u8]) -> Result<Step, String> {
        let running = self.running.as_mut().ok_or(STOPPED)?;
        running.next(picture).map_err(|failed| {
            if let Failed::Told(why) = failed {
                return why;
            }
            self.running = None;
            STOPPED.into()
        })
    }
}
