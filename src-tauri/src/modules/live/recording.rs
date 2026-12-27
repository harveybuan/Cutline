//! A stream goes through this program into FFmpeg, which writes it as short pieces. Old pieces are
//! dropped, and clips are cut from the rest while the recording goes on.
use super::{
    domain::Source,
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
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
pub const LONGEST_CLIP: f64 = 600.;
/// A recording stops before the drive is full.
const SPARE: u64 = 5_000_000_000;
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
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Saved {
    pub path: String,
    pub name: String,
    pub start: f64,
    pub end: f64,
}
struct Inner {
    pieces: Vec<Piece>,
    /// When the last piece was finished.
    arrived: Instant,
    chat: Vec<Message>,
    clips: Vec<Saved>,
    /// Why it is over. Nothing while it runs.
    end: Option<String>,
}
pub struct Recording {
    pub source: Source,
    dir: PathBuf,
    /// Seconds that are kept.
    keep: f64,
    stop: AtomicBool,
    full: AtomicBool,
    /// The stream broke off and is asked for again.
    away: AtomicBool,
    bytes: AtomicU64,
    fetching: Mutex<Option<Child>>,
    inner: Mutex<Inner>,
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
        mut fetch: impl FnMut() -> Option<Command> + Send + 'static,
    ) -> Outcome<Arc<Self>> {
        if dir.exists() {
            std::fs::remove_dir_all(dir).map_err(msg)?;
        }
        std::fs::create_dir_all(dir).map_err(msg)?;
        if spare(dir) < SPARE {
            return Err("Free at least 5 GB on this Mac before recording.".into());
        }
        let mut from = begin(fetch().ok_or("There is nothing to record.")?, dir)?;
        let writer = ffmpeg()
            // A stream that comes back goes on where it was, without a hole or a step back.
            .args(["-dts_delta_threshold", "1"])
            .args(["-i", "pipe:0", "-map", "0:v:0?", "-map", "0:a:0?"])
            .args(["-c", "copy", "-f", "segment", "-segment_time", "4"])
            .args(["-segment_format", "mpegts", "-segment_list_type", "csv"])
            .args(["-segment_list_size", "0", "-segment_list"])
            .arg(dir.join(LIST))
            .arg("%08d.ts")
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(File::create(dir.join("write.log")).map_err(msg)?)
            .spawn();
        let to = match writer {
            Ok(child) => child,
            Err(e) => {
                let _ = from.kill();
                let _ = from.wait();
                return Err(format!("Could not start FFmpeg: {e}"));
            }
        };
        let rec = Arc::new(Self {
            source,
            dir: dir.to_path_buf(),
            keep,
            stop: AtomicBool::new(false),
            full: AtomicBool::new(false),
            away: AtomicBool::new(false),
            bytes: AtomicU64::new(0),
            fetching: Mutex::new(None),
            inner: Mutex::new(Inner {
                pieces: vec![],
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
    fn pump(&self, mut from: Child, mut into: ChildStdin, mut fetch: Fetch) {
        let mut buf = vec![0u8; 1 << 16];
        let mut misses = 0;
        loop {
            let mut out = from.stdout.take().expect("stdout was piped");
            *self.fetching.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
            let mut got = 0u64;
            let mut broken = false;
            // Asked again here, as a stop can come while the next one starts.
            while !self.stop.load(Ordering::Relaxed) {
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
                self.bytes.fetch_add(n as u64, Ordering::Relaxed);
            }
            self.hang_up();
            misses = if got > 0 { 0 } else { misses + 1 };
            // What never began is not waited for.
            if broken || self.size() == 0 || misses >= PATIENCE {
                return;
            }
            self.away.store(true, Ordering::Relaxed);
            // The first try is quick, as most breaks are short.
            for _ in 0..if misses == 0 { 4 } else { 40 } {
                if self.stop.load(Ordering::Relaxed) {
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
    fn run(self: Arc<Self>, from: Child, mut to: Child, fetch: Fetch) {
        // The stream passes through here, so both programs end when this one does.
        let into = to.stdin.take().expect("stdin was piped");
        let own = self.clone();
        let pump = std::thread::spawn(move || own.pump(from, into, fetch));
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
                self.arrive(Piece {
                    file,
                    start,
                    end,
                    loud,
                    heard,
                });
            }
            if done {
                break matches!(status, Ok(Some(s)) if s.success());
            }
            std::thread::sleep(Duration::from_millis(250));
        };
        self.hang_up();
        let _ = pump.join();
        let read = |name: &str| std::fs::read_to_string(self.dir.join(name)).unwrap_or_default();
        let (log, trouble) = (read("fetch.log"), read("write.log"));
        let mut inner = self.lock();
        inner.end = Some(if self.full.load(Ordering::Relaxed) {
            "Stopped, because the drive is almost full.".into()
        } else if self.stop.load(Ordering::Relaxed) {
            "Stopped.".into()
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
    /// On a full drive the oldest five minutes go first. A recording that has no more than that
    /// cannot give any.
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
    fn drop_before(&self, inner: &mut Inner, time: f64) {
        let gone = inner.pieces.iter().take_while(|p| p.end < time).count();
        for p in inner.pieces.drain(..gone) {
            let _ = std::fs::remove_file(self.dir.join(p.file));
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
    pub fn size(&self) -> u64 {
        self.bytes.load(Ordering::Relaxed)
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
        self.check(start, end, 300.)?;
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
        self.check(start, end, 300.)?;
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
    fn check(&self, start: f64, end: f64, longest: f64) -> Outcome<()> {
        let (from, to) = self.span();
        if !start.is_finite() || !end.is_finite() || end - start < 0.5 {
            return Err("end must be after start.".into());
        }
        if end - start > longest {
            return Err(format!("At most {longest} seconds at once."));
        }
        if start < from - 0.01 || end > to + 0.01 {
            return Err(format!(
                "Only {from:.1} to {to:.1} seconds are recorded and still kept."
            ));
        }
        Ok(())
    }
    /// Cut a clip into a new file. It is encoded again, so it starts at the very frame.
    pub fn clip(&self, start: f64, end: f64, name: &str, dest: &Path) -> Outcome<Saved> {
        self.check(start, end, LONGEST_CLIP)?;
        let (files, first) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args(["-n", "-f", "mpegts", "-i", "pipe:0"])
            .args(["-ss", &format!("{:.3}", (start - first).max(0.))])
            .args(["-t", &format!("{:.3}", end - start)])
            .args(["-map", "0:v:0?", "-map", "0:a:0?"])
            .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"])
            .args(["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k"])
            .args(["-af", "aresample=async=1:first_pts=0"]);
        self.keep_file(cmd, files, dest)?;
        Ok(self.record(start, end, name, dest))
    }
    /// Everything that is still kept as one file, without encoding it again.
    pub fn whole(&self, name: &str, dest: &Path) -> Outcome<Saved> {
        let (start, end) = self.span();
        let (files, _) = self.open(start, end)?;
        let mut cmd = ffmpeg();
        cmd.args([
            "-n", "-f", "mpegts", "-i", "pipe:0", "-map", "0", "-c", "copy",
        ]);
        self.keep_file(cmd, files, dest)?;
        Ok(self.record(start, end, name, dest))
    }
    fn record(&self, start: f64, end: f64, name: &str, dest: &Path) -> Saved {
        let saved = Saved {
            path: dest.to_string_lossy().into(),
            name: name.into(),
            start,
            end,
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
    pub fn look(&self, start: f64, end: f64, count: usize) -> Outcome<Vec<u8>> {
        self.check(start, end, 300.)?;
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
        Ok(picture)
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
