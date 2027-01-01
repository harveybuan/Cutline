//! A stream goes through this program into FFmpeg, which writes it as short pieces. Old pieces are
//! dropped, and clips are cut from the rest while the recording goes on.
use super::{
    domain::Source,
    lively::{self, Lively},
    moments::Sound,
    sound::{self, Heard, SLICE},
    yamnet::{self, Named, Reactions},
};
use crate::shared::{msg, tool, Outcome};
use serde::Serialize;
use std::{
    fs::File,
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
    time::{Duration, Instant},
};
pub const LONGEST_CLIP: f64 = 600.;
/// A recording stops before the drive is full.
const SPARE: u64 = 5_000_000_000;
/// The most and the least a recording is meant to take on the drive.
const MOST: u64 = 20_000_000_000;
const LEAST: u64 = 1_000_000_000;
/// Seconds at the end that the limit never takes.
const NEWEST: f64 = 120.;
const LIST: &str = "pieces.csv";
/// A stream that is not back after so many tries, which is about two minutes, has ended.
const PATIENCE: u32 = 12;
#[cfg(not(test))]
const PAUSE: Duration = Duration::from_millis(250);
#[cfg(test)]
const PAUSE: Duration = Duration::from_millis(5);

#[derive(Clone, Debug)]
pub struct Piece {
    file: String,
    bytes: u64,
    pub start: f64,
    pub end: f64,
    /// Loudness of every quarter second.
    pub loud: Vec<f64>,
    /// What was recognised, and when.
    heard: Vec<(f64, Reactions)>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Message {
    pub time: f64,
    pub who: String,
    pub text: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Listened {
    #[serde(flatten)]
    pub heard: Heard,
    /// What the sounds are.
    pub sounds: Vec<Named>,
    /// Where to cut near the ends of the range: on the beat, or else in a pause.
    pub cut_start: f64,
    pub cut_end: f64,
    /// Decibels of the loudest second above the usual level before.
    pub louder: f64,
    /// Something happens here: it is a moment, or louder than nearly everything before.
    pub stands_out: bool,
    /// Where the listening ended, which can be before what was asked for.
    pub end: f64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Saved {
    pub path: String,
    pub name: String,
    pub start: f64,
    pub end: f64,
    /// It has captions, zoom and even loudness, not just the cut.
    pub lively: bool,
    /// How many captions are on it.
    pub captions: usize,
}
struct Inner {
    pieces: Vec<Piece>,
    /// Dropped pieces whose files are still there, with their bytes.
    stuck: Vec<(String, u64)>,
    /// When the last piece was finished.
    arrived: Instant,
    chat: Vec<Message>,
    clips: Vec<Saved>,
    /// Why it is over. Nothing while it runs.
    end: Option<String>,
}
/// How a recording is written and kept within its room. Tests put their own parts in.
pub struct Setup {
    /// Whether this Mac can compress what it records.
    pub compresses: fn() -> bool,
    /// Compressing failed, so the next recording is kept as it arrives. The one after tries again.
    pub failed: &'static AtomicBool,
    /// The FFmpeg command that writes the pieces, compressed or as they arrive.
    pub writer: fn(bool) -> Command,
    /// Bytes it may take. Without one, it goes by the free room.
    pub limit: Option<u64>,
    pub remove: fn(&Path) -> std::io::Result<()>,
}
impl Default for Setup {
    fn default() -> Self {
        static FAILED: AtomicBool = AtomicBool::new(false);
        Self {
            compresses,
            failed: &FAILED,
            writer,
            limit: None,
            remove: |file| std::fs::remove_file(file),
        }
    }
}
/// Reads the stream from its input and writes it as pieces into the folder it runs in.
pub fn writer(hevc: bool) -> Command {
    let mut cmd = ffmpeg();
    // A stream that comes back goes on where it was, without a hole or a step back.
    cmd.args(["-dts_delta_threshold", "1"]);
    if hevc {
        cmd.args(["-hwaccel", "videotoolbox"]);
    }
    cmd.args(["-i", "pipe:0", "-map", "0:v:0?", "-map", "0:a:0?"]);
    if hevc {
        // Less than half the size. A whole picture every two seconds, which `look` counts on.
        cmd.args(["-c:v", "hevc_videotoolbox", "-q:v", "38", "-g", "120"])
            .args(["-force_key_frames", "expr:gte(t,n_forced*2)"])
            .args(["-c:a", "copy"]);
    } else {
        cmd.args(["-c", "copy"]);
    }
    cmd.args(["-f", "segment", "-segment_time", "4"])
        .args(["-segment_format", "mpegts", "-segment_list_type", "csv"])
        .args(["-segment_list_size", "0", "-segment_list", LIST])
        .arg("%08d.ts");
    cmd
}
fn writing(mut cmd: Command, dir: &Path) -> Outcome<Child> {
    cmd.current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(File::create(dir.join("write.log")).map_err(msg)?)
        .spawn()
        .map_err(|e| format!("Could not start FFmpeg: {e}"))
}
/// Counts recordings, so that nothing meant for one lands in another.
static RUNS: AtomicU64 = AtomicU64::new(1);
pub struct Recording {
    pub source: Source,
    /// Which recording this is since the app began.
    pub run: u64,
    dir: PathBuf,
    /// Seconds that are kept.
    keep: f64,
    /// Bytes on the drive after which the oldest part goes.
    pub limit: u64,
    /// The picture is encoded as HEVC, else kept as it arrives.
    hevc: AtomicBool,
    setup: Setup,
    /// The writer is gone, so nothing more is fetched for it.
    gone: AtomicBool,
    stop: AtomicBool,
    full: AtomicBool,
    /// The stream broke off and is asked for again.
    away: AtomicBool,
    /// Bytes that have come in.
    received: AtomicU64,
    fetching: Mutex<Option<Child>>,
    inner: Mutex<Inner>,
}
fn taken(inner: &Inner) -> u64 {
    let kept: u64 = inner.pieces.iter().map(|p| p.bytes).sum();
    kept + inner.stuck.iter().map(|(_, bytes)| bytes).sum::<u64>()
}
type Fetch = Box<dyn FnMut() -> Option<Command> + Send>;
/// Streamlink finds the stream behind an address and writes it out. It answers with an error for
/// anything that is not live.
pub fn fetcher(source: &Source) -> Command {
    let mut cmd = Command::new(tool("streamlink"));
    cmd.args([
        "--no-config",
        "--no-plugin-sideloading",
        "--webbrowser",
        "false",
        "--loglevel",
        "warning",
        "--retry-open",
        "3",
        "--stream-segment-timeout",
        "20",
        "--stdout",
    ])
    .arg(source.address())
    .arg("1080p60,1080p,720p60,720p,best");
    cmd
}
fn begin(mut fetch: Command, dir: &Path) -> Outcome<Child> {
    fetch
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(File::create(dir.join("fetch.log")).map_err(msg)?)
        .spawn()
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => {
                "Recording needs Streamlink. Install it with: brew install streamlink".into()
            }
            _ => msg(e),
        })
}
/// Half of the free room above the reserve, and between one and twenty gigabytes.
pub fn limit(free: u64) -> u64 {
    (free.saturating_sub(SPARE) / 2).clamp(LEAST, MOST)
}
/// This Mac can encode HEVC in hardware. Tried once, with a moment of a generated picture.
pub fn compresses() -> bool {
    static WORKS: OnceLock<bool> = OnceLock::new();
    *WORKS.get_or_init(|| {
        // Not `ffmpeg()`, whose allowed formats leave out the generated picture.
        Command::new(tool("ffmpeg"))
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(["-f", "lavfi", "-i", "color=black:s=320x180:d=0.2"])
            .args(["-c:v", "hevc_videotoolbox", "-q:v", "38"])
            .args(["-f", "null", "-"])
            .output()
            .is_ok_and(|o| o.status.success())
    })
}
fn ffmpeg() -> Command {
    let mut cmd = Command::new(tool("ffmpeg"));
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "mpegts,mov,matroska",
    ]);
    cmd
}
/// How a clip is encoded. The ceiling keeps a busy minute from making a huge file.
const SAVED: [&str; 16] = [
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "12M", "-bufsize", "24M",
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
];
/// The size of the picture in a piece, and whether it has sound.
fn probe(piece: File) -> Outcome<lively::Source> {
    let mut cmd = Command::new(tool("ffprobe"));
    cmd.args(["-v", "error", "-protocol_whitelist", "file,pipe"])
        .args([
            "-show_entries",
            "stream=codec_type,width,height",
            "-of",
            "json",
        ])
        .args(["-f", "mpegts", "-i", "pipe:0"]);
    let found: serde_json::Value = serde_json::from_slice(&feed(cmd, vec![piece])?).map_err(msg)?;
    let streams = found["streams"].as_array().cloned().unwrap_or_default();
    let of = |kind: &str| streams.iter().find(|s| s["codec_type"] == kind);
    let video = of("video").ok_or("There is no picture there.")?;
    let size = |name: &str| video[name].as_u64().unwrap_or(0) as u32;
    Ok(lively::Source {
        width: size("width"),
        height: size("height"),
        sound: of("audio").is_some(),
    })
}
/// The lines of FFmpeg's list that are complete: file, start and end.
pub fn listed(text: &str) -> Vec<(String, f64, f64)> {
    let whole = text.rfind('\n').map_or("", |n| &text[..n]);
    whole
        .lines()
        .filter_map(|line| {
            let mut parts = line.split(',');
            let file = parts.next()?;
            let (start, end) = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
            (end > start).then(|| (file.to_string(), start, end))
        })
        .collect()
}
/// The sound of a piece. Nothing when it has none.
fn sound_of(path: &Path) -> Vec<f32> {
    let Ok(file) = File::open(path) else {
        return vec![];
    };
    let mut cmd = ffmpeg();
    cmd.args(["-f", "mpegts", "-i", "pipe:0"])
        .args(plain_sound());
    feed(cmd, vec![file]).map_or(vec![], |data| sound::samples(&data))
}
/// One channel of plain samples, as `sound` reads them.
fn plain_sound() -> [String; 10] {
    [
        "-vn",
        "-ac",
        "1",
        "-ar",
        "RATE",
        "-f",
        "s16le",
        "-c:a",
        "pcm_s16le",
        "pipe:1",
    ]
    .map(|s| {
        if s == "RATE" {
            sound::RATE.to_string()
        } else {
            s.into()
        }
    })
}
fn spare(dir: &Path) -> u64 {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(dir.as_os_str().as_bytes()) else {
        return u64::MAX;
    };
    // SAFETY: the struct is plain numbers, and it is only read when the call has filled it.
    unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(path.as_ptr(), &mut s) != 0 {
            return u64::MAX;
        }
        #[allow(clippy::unnecessary_cast)]
        (s.f_bavail as u64).saturating_mul(s.f_frsize as u64)
    }
}
/// What Streamlink said, in words that help.
pub fn reason(log: &str) -> String {
    let line = log
        .lines()
        .rev()
        .find(|l| l.contains("error:"))
        .or(log.lines().last())
        .unwrap_or("")
        .trim();
    if line.contains("No playable streams") {
        return "Streamlink found no live stream to record. It may have just ended, be for members \
                only, or be blocked by your network. Try again in a moment.".into();
    }
    let line: String = line.chars().take(300).collect();
    format!("The stream could not be recorded. {line}")
        .trim()
        .into()
}

impl Recording {
    /// Every command of `fetch` writes the stream to its output. When one ends, the next goes on
    /// with the same recording, until there is none or the stream stays away. `dir` belongs to
    /// this recording and is emptied.
    pub fn start(
        source: Source,
        dir: &Path,
        keep: f64,
        fetch: impl FnMut() -> Option<Command> + Send + 'static,
    ) -> Outcome<Arc<Self>> {
        Self::start_with(source, dir, keep, Setup::default(), fetch)
    }
    pub fn start_with(
        source: Source,
        dir: &Path,
        keep: f64,
        setup: Setup,
        mut fetch: impl FnMut() -> Option<Command> + Send + 'static,
    ) -> Outcome<Arc<Self>> {
        if dir.exists() {
            std::fs::remove_dir_all(dir).map_err(msg)?;
        }
        std::fs::create_dir_all(dir).map_err(msg)?;
        let free = spare(dir);
        if free < SPARE {
            return Err("Free at least 5 GB on this Mac before recording.".into());
        }
        let mut from = begin(fetch().ok_or("There is nothing to record.")?, dir)?;
        // Chosen once, so that one recording never mixes two kinds of picture.
        let hevc = !setup.failed.swap(false, Ordering::Relaxed) && (setup.compresses)();
        let to = match writing((setup.writer)(hevc), dir) {
            Ok(child) => child,
            Err(e) => {
                let _ = from.kill();
                let _ = from.wait();
                return Err(e);
            }
        };
        let rec = Arc::new(Self {
            source,
            run: RUNS.fetch_add(1, Ordering::Relaxed),
            dir: dir.to_path_buf(),
            keep,
            limit: setup.limit.unwrap_or_else(|| limit(free)),
            hevc: AtomicBool::new(hevc),
            setup,
            gone: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            full: AtomicBool::new(false),
            away: AtomicBool::new(false),
            received: AtomicU64::new(0),
            fetching: Mutex::new(None),
            inner: Mutex::new(Inner {
                pieces: vec![],
                stuck: vec![],
                arrived: Instant::now(),
                chat: vec![],
                clips: vec![],
                end: None,
            }),
        });
        let own = rec.clone();
        std::thread::spawn(move || own.run(from, to, Box::new(fetch)));
        Ok(rec)
    }
    /// Pass the stream on to FFmpeg, and fetch it again when it breaks off.
    fn pump(&self, mut from: Child, mut into: ChildStdin, fetch: &mut Fetch) {
        let mut buf = vec![0u8; 1 << 16];
        let mut misses = 0;
        loop {
            let mut out = from.stdout.take().expect("stdout was piped");
            *self.fetching.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
            let mut got = 0u64;
            let mut broken = false;
            // Asked again here, as a stop can come while the next one starts.
            while !self.halted() {
                let Ok(n) = out.read(&mut buf) else { break };
                if n == 0 {
                    break;
                }
                if into.write_all(&buf[..n]).is_err() {
                    broken = true;
                    break;
                }
                got += n as u64;
                self.away.store(false, Ordering::Relaxed);
                self.received.fetch_add(n as u64, Ordering::Relaxed);
            }
            self.hang_up();
            misses = if got > 0 { 0 } else { misses + 1 };
            // What never began is not waited for.
            if broken || self.received.load(Ordering::Relaxed) == 0 || misses >= PATIENCE {
                return;
            }
            self.away.store(true, Ordering::Relaxed);
            // The first try is quick, as most breaks are short.
            for _ in 0..if misses == 0 { 4 } else { 40 } {
                if self.halted() {
                    return;
                }
                std::thread::sleep(PAUSE);
            }
            let Some(Ok(next)) = fetch().map(|c| begin(c, &self.dir)) else {
                return;
            };
            from = next;
        }
    }
    /// Nothing more is to be passed on.
    fn halted(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || self.gone.load(Ordering::Relaxed)
    }
    fn hang_up(&self) {
        let child = self.fetching.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut child) = { child }.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    /// The stream broke off, and the recording waits for it.
    pub fn away(&self) -> bool {
        self.away.load(Ordering::Relaxed) && !self.over()
    }
    /// A thread that panicked leaves plain lists behind, which can still be used.
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn read_log(&self, name: &str) -> String {
        std::fs::read_to_string(self.dir.join(name)).unwrap_or_default()
    }
    fn run(self: Arc<Self>, mut from: Child, mut to: Child, mut fetch: Fetch) {
        let mut retried = false;
        let written = loop {
            let (written, back) = self.clone().feed_writer(from, to, fetch);
            // Compressing failed before it gave anything: once more, as the stream arrives.
            if written
                || !self.hevc.load(Ordering::Relaxed)
                || !self.lock().pieces.is_empty()
                || self.stop.load(Ordering::Relaxed)
                || self.read_log("fetch.log").contains("error:")
            {
                break written;
            }
            let Some(mut back) = back else {
                break written;
            };
            let Some(Ok(mut next)) = back().map(|c| begin(c, &self.dir)) else {
                break written;
            };
            let Ok(child) = writing((self.setup.writer)(false), &self.dir) else {
                let _ = next.kill();
                let _ = next.wait();
                break written;
            };
            (from, to, fetch) = (next, child, back);
            retried = true;
            self.hevc.store(false, Ordering::Relaxed);
            self.gone.store(false, Ordering::Relaxed);
            self.received.store(0, Ordering::Relaxed);
        };
        let (log, trouble) = (self.read_log("fetch.log"), self.read_log("write.log"));
        let mut inner = self.lock();
        // The same stream worked as it arrives, so it was the compressing that failed.
        if retried && !inner.pieces.is_empty() {
            self.setup.failed.store(true, Ordering::Relaxed);
        }
        inner.end = Some(if self.full.load(Ordering::Relaxed) {
            "Stopped, because the drive is almost full.".into()
        } else if self.stop.load(Ordering::Relaxed) {
            "Stopped.".into()
        } else if !written && self.hevc.load(Ordering::Relaxed) && !inner.pieces.is_empty() {
            self.setup.failed.store(true, Ordering::Relaxed);
            "Compression stopped working. What is recorded is kept, and the next recording is \
             kept as it arrives."
                .into()
        } else if !written && !(inner.pieces.is_empty() && log.contains("error:")) {
            // Without a stream FFmpeg fails as well, and then Streamlink knows better why.
            let why: String = trouble
                .lines()
                .next()
                .unwrap_or("")
                .chars()
                .take(300)
                .collect();
            format!("The recording could not be written. {why}")
                .trim()
                .into()
        } else if inner.pieces.is_empty() {
            reason(&log)
        } else {
            "The stream has ended.".into()
        });
    }
    /// Feeds one writer until it is done. Says whether it ended well, and gives back what fetches.
    fn feed_writer(
        self: Arc<Self>,
        from: Child,
        mut to: Child,
        mut fetch: Fetch,
    ) -> (bool, Option<Fetch>) {
        // The stream passes through here, so both programs end when this one does.
        let into = to.stdin.take().expect("stdin was piped");
        let own = self.clone();
        let pump = std::thread::spawn(move || {
            own.pump(from, into, &mut fetch);
            fetch
        });
        let mut killed = false;
        let mut seen = 0;
        let written = loop {
            // Asked before the list is read, so that the last pieces are not missed.
            let status = to.try_wait();
            let done = !matches!(status, Ok(None));
            if !killed && spare(&self.dir) < SPARE && !self.make_room() {
                self.full.store(true, Ordering::Relaxed);
                self.stop.store(true, Ordering::Relaxed);
            }
            if self.stop.load(Ordering::Relaxed) && !killed {
                self.hang_up();
                killed = true;
            }
            let text = std::fs::read_to_string(self.dir.join(LIST)).unwrap_or_default();
            for (file, start, end) in listed(&text).into_iter().skip(seen) {
                seen += 1;
                let plain = sound_of(&self.dir.join(&file));
                let loud = sound::levels(&plain);
                let looks = yamnet::hear(&plain);
                let heard = looks
                    .iter()
                    .enumerate()
                    .map(|(n, l)| (start + n as f64 * yamnet::EVERY, yamnet::reactions(l)))
                    .collect();
                let bytes = std::fs::metadata(self.dir.join(&file)).map_or(0, |m| m.len());
                self.arrive(Piece {
                    file,
                    bytes,
                    start,
                    end,
                    loud,
                    heard,
                });
            }
            self.keep_within();
            if done {
                break matches!(status, Ok(Some(s)) if s.success());
            }
            std::thread::sleep(Duration::from_millis(250));
        };
        self.gone.store(true, Ordering::Relaxed);
        self.hang_up();
        (written, pump.join().ok())
    }
    /// On a full drive the oldest five minutes go first. A recording of under a quarter of an
    /// hour cannot give any.
    fn make_room(&self) -> bool {
        let mut inner = self.lock();
        let Some(last) = inner.pieces.last().map(|p| p.end) else {
            return false;
        };
        let start = inner.pieces[0].start;
        if last - start < 900. {
            return false;
        }
        self.drop_before(&mut inner, start + 300.);
        true
    }
    /// Past its limit a recording gives up its oldest pieces, but never the last two minutes.
    fn keep_within(&self) {
        let mut inner = self.lock();
        // Files that stayed are tried again.
        for (file, bytes) in std::mem::take(&mut inner.stuck) {
            self.discard(&mut inner, file, bytes);
        }
        let Some(last) = inner.pieces.last().map(|p| p.end) else {
            return;
        };
        let mut taken = taken(&inner);
        let mut gone = 0;
        for p in &inner.pieces {
            if taken <= self.limit || p.end > last - NEWEST {
                break;
            }
            taken -= p.bytes;
            gone += 1;
        }
        self.drop_oldest(&mut inner, gone);
    }
    fn drop_before(&self, inner: &mut Inner, time: f64) {
        let gone = inner.pieces.iter().take_while(|p| p.end < time).count();
        self.drop_oldest(inner, gone);
    }
    /// A file that will not go still takes its room, and is remembered.
    fn discard(&self, inner: &mut Inner, file: String, bytes: u64) {
        match (self.setup.remove)(&self.dir.join(&file)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => inner.stuck.push((file, bytes)),
            _ => {}
        }
    }
    fn drop_oldest(&self, inner: &mut Inner, count: usize) {
        let gone: Vec<_> = inner.pieces.drain(..count).collect();
        for p in gone {
            self.discard(inner, p.file, p.bytes);
        }
        let from = inner.pieces.first().map_or(0., |p| p.start);
        let old = inner.chat.partition_point(|m| m.time < from);
        inner.chat.drain(..old);
    }
    fn arrive(&self, piece: Piece) {
        let mut inner = self.lock();
        inner.arrived = Instant::now();
        let oldest = piece.end - self.keep;
        inner.pieces.push(piece);
        self.drop_before(&mut inner, oldest);
    }
    /// People write about what they see now, which is just after the last finished piece.
    pub fn heard(&self, who: &str, text: &str) {
        let mut inner = self.lock();
        let Some(last) = inner.pieces.last() else {
            return;
        };
        let time = last.end + inner.arrived.elapsed().as_secs_f64().min(12.);
        let time = inner.chat.last().map_or(time, |m| m.time.max(time));
        inner.chat.push(Message {
            time,
            who: who.chars().take(40).collect(),
            text: text.chars().take(200).collect(),
        });
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
    /// It ended, or is about to.
    pub fn over(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || self.end().is_some()
    }
    pub fn end(&self) -> Option<String> {
        self.lock().end.clone()
    }
    /// The first and the last second that can be used.
    pub fn span(&self) -> (f64, f64) {
        let inner = self.lock();
        match (inner.pieces.first(), inner.pieces.last()) {
            (Some(a), Some(b)) => (a.start, b.end),
            _ => (0., 0.),
        }
    }
    /// What the recording takes on the drive.
    pub fn size(&self) -> u64 {
        taken(&self.lock())
    }
    pub fn clips(&self) -> Vec<Saved> {
        self.lock().clips.clone()
    }
    /// Loudness in quarters of a second from the first second that is kept, without gaps.
    fn curve(&self) -> (f64, Vec<f64>) {
        let inner = self.lock();
        let from = inner.pieces.first().map_or(0., |p| p.start);
        let mut all = vec![];
        for p in &inner.pieces {
            // Rounding must not add up over hours.
            all.resize(((p.start - from) / SLICE).round() as usize, sound::SILENCE);
            all.extend(&p.loud);
        }
        let to = inner.pieces.last().map_or(0., |p| p.end);
        all.resize(((to - from) / SLICE).round() as usize, sound::SILENCE);
        (from, all)
    }
    pub fn moments(&self) -> Vec<super::moments::Moment> {
        let (from, fine) = self.curve();
        let (_, to) = self.span();
        let second = (1. / SLICE) as usize;
        let sound: Vec<_> = fine
            .chunks(second)
            .enumerate()
            .map(|(n, c)| Sound {
                start: from + n as f64,
                end: from + n as f64 + 1.,
                db: c.iter().sum::<f64>() / c.len() as f64,
            })
            .collect();
        let (chat, heard): (Vec<_>, Vec<_>) = {
            let inner = self.lock();
            (
                inner.chat.iter().map(|m| m.time).collect(),
                inner.pieces.iter().flat_map(|p| p.heard.clone()).collect(),
            )
        };
        let mut found = super::moments::find(&sound, &chat, &heard);
        for m in &mut found {
            // Begin and end in a pause near the usual places.
            m.start = sound::pause_near(&fine, from, m.start, 6., 6.).max(from);
            m.end = sound::pause_near(&fine, from, m.end, 4., 6.).min(to);
        }
        found
    }
    /// Loudness of every second of the last `seconds`, for a graph, and where it begins.
    pub fn graph(&self, seconds: usize) -> (f64, Vec<f64>) {
        let (from, fine) = self.curve();
        let all: Vec<f64> = fine
            .chunks((1. / SLICE) as usize)
            .map(|c| c.iter().copied().fold(sound::SILENCE, f64::max).round())
            .collect();
        let skip = all.len().saturating_sub(seconds);
        (from + skip as f64, all[skip..].to_vec())
    }
    /// Listen closely to a range. The picture shows its waveform over its spectrum.
    pub fn listen(&self, start: f64, end: f64) -> Outcome<(Listened, Vec<u8>)> {
        let end = self.check(start, end, 300., f64::INFINITY)?;
        let trim = |first: f64| {
            [
                "-ss".into(),
                format!("{:.3}", (start - first).max(0.)),
                "-t".into(),
                format!("{:.3}", end - start),
            ]
        };
        let (files, first) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args(["-f", "mpegts", "-i", "pipe:0"])
            .args(["-af", "aresample=async=1:first_pts=0"])
            .args(trim(first))
            .args(plain_sound());
        let data = match feed(cmd, files) {
            // FFmpeg calls it a failure when a stream has no sound track.
            Err(e) if e.contains("not contain any stream") => vec![],
            other => other?,
        };
        if data.len() < sound::RATE {
            return Err("There is no sound there.".into());
        }
        let plain = sound::samples(&data);
        let heard = sound::listen(&plain, start);
        let sounds = yamnet::named(&yamnet::hear(&plain), start, 24);
        let mut cmd = ffmpeg();
        cmd.args(["-format_whitelist", "s16le", "-f", "s16le"])
            .args(["-ar", &sound::RATE.to_string(), "-ac", "1", "-i", "pipe:0"])
            .args([
                "-filter_complex",
                "asplit[a][b];[a]showwavespic=s=1200x160:colors=white[w];\
                 [b]showspectrumpic=s=1200x320:legend=0:scale=log[s];[w][s]vstack",
            ])
            .args([
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "-q:v",
                "4",
                "pipe:1",
            ]);
        let picture = pour(cmd, data)?;
        Ok((self.judge(heard, sounds, start, end), picture))
    }
    /// The plain sound of a range for the speech model. A second more at both ends, where there is
    /// one, keeps the first and the last word whole. Also says where it begins.
    pub fn sound(&self, start: f64, end: f64) -> Outcome<(Vec<u8>, f64)> {
        let end = self.check(start, end, 300., f64::INFINITY)?;
        let (from, to) = self.span();
        let (start, end) = ((start - 1.).max(from), (end + 1.).min(to));
        let (files, first) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args(["-f", "mpegts", "-i", "pipe:0"])
            .args(["-af", "aresample=async=1:first_pts=0"])
            .args(["-ss", &format!("{:.3}", (start - first).max(0.))])
            .args(["-t", &format!("{:.3}", end - start)])
            .args(plain_sound());
        match feed(cmd, files) {
            Err(e) if e.contains("not contain any stream") => {
                Err("There is no sound there.".into())
            }
            other => Ok((other?, start)),
        }
    }
    /// Compare a range with the ten minutes before it, and say where to cut.
    fn judge(&self, heard: Heard, sounds: Vec<Named>, start: f64, end: f64) -> Listened {
        let (from, fine) = self.curve();
        let slice = |t: f64| (((t - from) / SLICE).max(0.) as usize).min(fine.len());
        let seconds = |part: &[f64]| -> Vec<f64> {
            part.chunks((1. / SLICE) as usize)
                .map(|c| c.iter().sum::<f64>() / c.len() as f64)
                .collect()
        };
        // At the beginning of a recording there is only what comes after.
        let mut before = seconds(&fine[slice(start - 600.)..slice(start)]);
        if before.len() < 60 {
            before = seconds(&fine);
        }
        let loudest = heard.levels.iter().copied().fold(sound::SILENCE, f64::max);
        let louder = loudest - sound::share(&before, 0.5);
        let rare = loudest - sound::share(&before, 0.95);
        let moment = self
            .moments()
            .iter()
            .any(|m| m.time < end && m.time + 5. > start);
        let near = |wanted: f64, back: f64, on: f64| match &heard.beat {
            // In music a cut belongs on the beat.
            Some(b) => b
                .times
                .iter()
                .copied()
                .min_by(|x, y| (x - wanted).abs().total_cmp(&(y - wanted).abs()))
                .unwrap_or(wanted),
            None => sound::pause_near(&fine, from, wanted, back, on),
        };
        let (first, last) = self.span();
        Listened {
            cut_start: near(start, 3., 3.).max(first),
            cut_end: near(end, 3., 3.).min(last),
            louder: louder.round(),
            stands_out: moment || rare >= 2.,
            heard,
            sounds,
            end,
        }
    }
    /// How many messages were written in a range, and up to `most` of them spread over it.
    pub fn said(&self, start: f64, end: f64, most: usize) -> (usize, Vec<Message>) {
        let inner = self.lock();
        let from = inner.chat.partition_point(|m| m.time < start);
        let to = inner.chat.partition_point(|m| m.time < end).max(from);
        let all = &inner.chat[from..to];
        let step = all.len().div_ceil(most.max(1)).max(1);
        (all.len(), all.iter().step_by(step).cloned().collect())
    }
    /// The open pieces of a range and where the first one begins. An open file can still be read
    /// after it was dropped from the recording.
    fn open(&self, start: f64, end: f64) -> Outcome<(Vec<File>, f64)> {
        let inner = self.lock();
        let parts: Vec<_> = inner
            .pieces
            .iter()
            .filter(|p| p.end > start && p.start < end)
            .collect();
        let first = parts.first().ok_or("Nothing is recorded there.")?.start;
        let files = parts
            .iter()
            .map(|p| File::open(self.dir.join(&p.file)).map_err(msg))
            .collect::<Outcome<_>>()?;
        Ok((files, first))
    }
    /// The end that can be used. A stream goes on while it is asked about, so a caller is often a
    /// little past what is recorded: an end at most `beyond` seconds past it is shortened.
    fn check(&self, start: f64, end: f64, longest: f64, beyond: f64) -> Outcome<f64> {
        let (from, to) = self.span();
        if !start.is_finite() || !end.is_finite() || end - start < 0.5 {
            return Err("end must be after start.".into());
        }
        let used = if end > to && end <= to + beyond {
            to
        } else {
            end
        };
        if used - start > longest {
            return Err(format!("At most {longest} seconds at once."));
        }
        if start < from - 0.01 || used > to + 0.01 || used - start < 0.5 {
            return Err(format!(
                "Only {from:.1} to {to:.1} seconds are recorded and still kept."
            ));
        }
        Ok(used)
    }
    /// Cut a clip into a new file. It is encoded again, so it starts at the very frame.
    pub fn clip(&self, start: f64, end: f64, name: &str, dest: &Path) -> Outcome<Saved> {
        let end = self.check(start, end, LONGEST_CLIP, 5.)?;
        let (files, first) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args(["-n", "-f", "mpegts", "-i", "pipe:0"])
            .args(["-ss", &format!("{:.3}", (start - first).max(0.))])
            .args(["-t", &format!("{:.3}", end - start)])
            .args(["-map", "0:v:0?", "-map", "0:a:0?"])
            .args(SAVED)
            .args(["-af", "aresample=async=1:first_pts=0"]);
        self.keep_file(cmd, files, dest)?;
        Ok(self.record(start, end, name, dest, None))
    }
    /// A clip with what is said on it, a zoom at its peak and even loudness. When that cannot be
    /// made, or the clip is long, it is the plain one.
    pub fn lively_clip(
        &self,
        start: f64,
        end: f64,
        name: &str,
        dest: &Path,
        lively: &Lively,
    ) -> Outcome<Saved> {
        let used = self.check(start, end, LONGEST_CLIP, 5.)?;
        if used - start <= lively::LONGEST {
            if let Ok(captions) = self.dress(start, used, dest, lively) {
                return Ok(self.record(start, used, name, dest, Some(captions)));
            }
        }
        self.clip(start, end, name, dest)
    }
    /// Makes the lively file and says how many captions are on it.
    fn dress(&self, start: f64, end: f64, dest: &Path, lively: &Lively) -> Outcome<usize> {
        let source = probe(self.open(start, end)?.0.remove(0))?;
        let (files, first) = self.open(start, end)?;
        let pictures = tempfile::tempdir().map_err(msg)?;
        let duration = end - start;
        let at = (start, (start - first).max(0.), duration);
        let (inputs, graph) = lively::filters(lively, &source, at, pictures.path())?;
        // Each caption is two pictures: its shadow and itself.
        let captions = inputs.len() / 2;
        let mut cmd = ffmpeg();
        // A change of size on the way must not start the filters afresh.
        cmd.args(["-n", "-reinit_filter", "0", "-f", "mpegts", "-i", "pipe:0"]);
        for input in inputs {
            cmd.arg("-i").arg(input);
        }
        cmd.args(["-filter_complex", &graph, "-map", "[v]"]);
        if source.sound {
            cmd.args(["-map", "[a]"]);
        }
        cmd.args(["-t", &format!("{duration:.3}")]);
        cmd.args(SAVED);
        self.keep_file(cmd, files, dest)?;
        Ok(captions)
    }
    /// Everything that is still kept as one file, without encoding it again.
    pub fn whole(&self, name: &str, dest: &Path) -> Outcome<Saved> {
        let (start, end) = self.span();
        let (files, _) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args([
            "-n", "-f", "mpegts", "-i", "pipe:0", "-map", "0", "-c", "copy",
        ]);
        if self.hevc.load(Ordering::Relaxed) {
            cmd.args(["-tag:v", "hvc1"]);
        }
        self.keep_file(cmd, files, dest)?;
        Ok(self.record(start, end, name, dest, None))
    }
    /// `captions` is there for a lively clip.
    fn record(
        &self,
        start: f64,
        end: f64,
        name: &str,
        dest: &Path,
        captions: Option<usize>,
    ) -> Saved {
        let saved = Saved {
            path: dest.to_string_lossy().into(),
            name: name.into(),
            start,
            end,
            lively: captions.is_some(),
            captions: captions.unwrap_or(0),
        };
        self.lock().clips.push(saved.clone());
        saved
    }
    /// A file is only there once it is finished.
    fn keep_file(&self, mut cmd: Command, files: Vec<File>, dest: &Path) -> Outcome<()> {
        let temp = tempfile::tempdir_in(dest.parent().ok_or("Unsupported folder")?).map_err(msg)?;
        let part = temp.path().join("clip.mp4");
        cmd.args(["-movflags", "+faststart"]).arg(&part);
        feed(cmd, files)?;
        if std::fs::metadata(&part).map_or(0, |m| m.len()) < 1000 {
            return Err("Nothing usable is recorded there.".into());
        }
        if dest.exists() {
            return Err("That file is there already.".into());
        }
        std::fs::rename(&part, dest).map_err(msg)
    }
    /// Pictures from a range side by side, in reading order, as one JPEG.
    pub fn look(&self, start: f64, end: f64, count: usize) -> Outcome<(Vec<u8>, f64)> {
        let end = self.check(start, end, 300., f64::INFINITY)?;
        let (files, first) = self.open(start, end)?;
        let columns = match count {
            0 | 1 => 1,
            2..=4 => 2,
            _ => 3,
        };
        let rows = count.max(1).div_ceil(columns);
        let width = if count <= 1 { 1280 } else { 1440 / columns };
        let filter = format!(
            "trim=start={:.3}:duration={:.3},setpts=PTS-STARTPTS,fps={}/{:.3}:start_time=0,\
             tpad=stop=8:stop_mode=clone,scale={width}:-2,tile={columns}x{rows}",
            (start - first).max(0.),
            end - start,
            count.max(1),
            end - start,
        );
        let mut cmd = ffmpeg();
        // A stream has a whole picture about every two seconds. For a long range those are enough,
        // and reading only them is fast.
        if (end - start) / count.max(1) as f64 >= 5. {
            cmd.args(["-skip_frame", "nokey"]);
        }
        cmd.args(["-f", "mpegts", "-i", "pipe:0"])
            .args(["-an", "-vf", &filter, "-frames:v", "1", "-q:v", "4"])
            .args(["-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"]);
        let picture = feed(cmd, files)?;
        if !picture.starts_with(&[0xff, 0xd8]) {
            return Err("There is no picture there yet.".into());
        }
        Ok((picture, end))
    }
}
impl Drop for Recording {
    fn drop(&mut self) {
        self.stop();
    }
}
/// Pieces follow each other as one stream, with its own times.
fn feed(cmd: Command, files: Vec<File>) -> Outcome<Vec<u8>> {
    through(cmd, move |into| {
        for f in files {
            std::io::copy(&mut BufReader::new(f), into)?;
        }
        Ok(())
    })
}
fn pour(cmd: Command, data: Vec<u8>) -> Outcome<Vec<u8>> {
    through(cmd, move |into| into.write_all(&data))
}
fn through(
    mut cmd: Command,
    write: impl FnOnce(&mut ChildStdin) -> std::io::Result<()> + Send + 'static,
) -> Outcome<Vec<u8>> {
    let log = tempfile::NamedTempFile::new().map_err(msg)?;
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log.reopen().map_err(msg)?)
        .spawn()
        .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
    let mut into = child.stdin.take().expect("stdin was piped");
    // FFmpeg stops reading once it has all it needs, which is no failure.
    let pump = std::thread::spawn(move || {
        let _ = write(&mut into);
    });
    let mut out = vec![];
    let read = child
        .stdout
        .take()
        .expect("stdout was piped")
        .read_to_end(&mut out);
    let status = child.wait().map_err(msg)?;
    let _ = pump.join();
    read.map_err(msg)?;
    if !status.success() {
        let said = std::fs::read_to_string(log.path()).unwrap_or_default();
        let said: String = said.chars().take(400).collect();
        return Err(format!("FFmpeg failed. {}", said.trim()));
    }
    Ok(out)
}
