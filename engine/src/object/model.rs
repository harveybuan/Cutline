//! EdgeTAM in a program of its own. The engine starts itself again with `--object-model`, and that
//! copy holds the model, answers over a private pipe and ends when it is not needed. Whatever
//! happens to it, the edit is in the other one.
//!
//! Each message is a line of JSON, followed by as many raw bytes as its `bytes` says.
use serde_json::{Value, json};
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
/// Milliseconds without work after which the program ends and gives its memory back.
const REST: i32 = 90_000;
/// Longer than the first start takes, which prepares the model for this Mac.
const PATIENCE: Duration = Duration::from_secs(60);

/// Both parts of the model, as scripts/edgetam.py writes them.
macro_rules! part {
    ($name:literal) => {
        [
            (
                concat!($name, ".mlpackage/Manifest.json"),
                include_bytes!(concat!(
                    "../../models/edgetam/",
                    $name,
                    ".mlpackage/Manifest.json"
                )) as &[u8],
            ),
            (
                concat!($name, ".mlpackage/Data/com.apple.CoreML/model.mlmodel"),
                include_bytes!(concat!(
                    "../../models/edgetam/",
                    $name,
                    ".mlpackage/Data/com.apple.CoreML/model.mlmodel"
                )),
            ),
            (
                concat!($name, ".mlpackage/Data/com.apple.CoreML/weights/weight.bin"),
                include_bytes!(concat!(
                    "../../models/edgetam/",
                    $name,
                    ".mlpackage/Data/com.apple.CoreML/weights/weight.bin"
                )),
            ),
        ]
    };
}
const PARTS: [(&str, [(&str, &[u8]); 3]); 2] = [("see", part!("see")), ("mark", part!("mark"))];

unsafe extern "C" {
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
        grids: *mut f32,
        good: *mut f32,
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

/// The model itself, in this program.
struct Open(*mut c_void);
impl Open {
    fn at(folder: &Path) -> Result<Self, String> {
        let bytes = PARTS.iter().flat_map(|(_, files)| files);
        let all = bytes.flat_map(|(_, b)| b.iter());
        let mark = all.fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
            (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
        });
        let name = format!("object-{mark:016x}");
        let home = folder.join(&name);
        let compiled = |part: &str| home.join(format!("{part}.mlmodelc"));
        if PARTS.iter().any(|(part, _)| !compiled(part).is_dir()) {
            prepare(folder, &name)?;
        }
        let (see, mark) = (c_path(&compiled("see"))?, c_path(&compiled("mark"))?);
        // SAFETY: both are paths that end in zero and live through the call.
        let model = told(|why, room| unsafe {
            let model = cutline_object_open(see.as_ptr(), mark.as_ptr(), why, room);
            (!model.is_null()).then_some(model)
        })?;
        Ok(Self(model))
    }
    fn see(&mut self, rgba: &[u8]) -> Result<(), String> {
        if rgba.len() != SIDE * SIDE * 4 {
            return Err("The picture has another size.".into());
        }
        // SAFETY: the model is open, and the picture has the size that was just checked.
        told(|why, room| unsafe {
            (cutline_object_see(self.0, rgba.as_ptr(), why, room) != 0).then_some(())
        })
    }
    fn mark(&mut self, clicks: &[Click], earlier: Option<&[f32]>) -> Result<Marked, String> {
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
        // SAFETY: every length is the one the other side reads or writes.
        told(|why, room| unsafe {
            let done = cutline_object_mark(
                self.0,
                points.as_ptr(),
                labels.as_ptr(),
                clicks.len() as c_int,
                earlier.as_ref().map_or(std::ptr::null(), |e| e.as_ptr()),
                grids.as_mut_ptr(),
                good.as_mut_ptr(),
                why,
                room,
            );
            (done != 0).then_some(())
        })?;
        if grids.iter().chain(&good).any(|v| !v.is_finite()) {
            return Err("The model gave no answer.".into());
        }
        let grids = grids.chunks_exact(CELLS).map(<[f32]>::to_vec).collect();
        Ok(Marked { grids, good })
    }
}
/// Writes the model out and lets Core ML prepare it for this Mac. Done once for each version.
fn prepare(folder: &Path, name: &str) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    let home = folder.join(name);
    let work = folder.join(format!("{name}.{}", std::process::id()));
    std::fs::create_dir_all(&work).map_err(text)?;
    std::fs::create_dir_all(&home).map_err(text)?;
    let done = PARTS.iter().try_for_each(|(part, files)| {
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
    // A picture is the largest thing that is sent.
    if size > SIDE * SIDE * 4 + CELLS * 4 {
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

/// The whole life of the second program.
pub fn serve(folder: &Path) {
    let (mut from, mut to) = (BufReader::new(std::io::stdin()), std::io::stdout());
    let mut model = None;
    while !from.buffer().is_empty() || comes(from.get_ref(), REST) {
        let Some((head, bytes)) = receive(&mut from) else {
            return;
        };
        let mut answer = || -> Result<(Value, Vec<u8>), String> {
            let model = match &mut model {
                Some(model) => model,
                none => none.insert(Open::at(folder)?),
            };
            if head["do"] == "see" {
                model.see(&bytes)?;
                return Ok((json!({}), Vec::new()));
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
}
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
        for _ in 0..2 {
            let running = match &mut self.running {
                Some(running) => running,
                none => none.insert(Running::start(&self.folder)?),
            };
            match running.answer(key, picture, clicks, earlier) {
                Ok(marked) => return Ok(marked),
                Err(Failed::Told(why)) => return Err(why),
                Err(Failed::Gone) => self.running = None,
            }
        }
        Err("The object model stopped. Try again.".into())
    }
}
