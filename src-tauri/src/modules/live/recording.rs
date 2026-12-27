//! A stream goes through this program into FFmpeg, which writes it as short pieces. Old pieces are
//! dropped, and clips are cut from the rest while the recording goes on.
use super::{domain::Source, moments::Sound};
use crate::shared::{msg, tool, Outcome};
use serde::Serialize;
use std::{
    fs::File,
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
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

#[derive(Clone, Debug)]
pub struct Piece {
    file: String,
    pub start: f64,
    pub end: f64,
    pub db: f64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Message {
    pub time: f64,
    pub who: String,
    pub text: String,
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
    bytes: AtomicU64,
    inner: Mutex<Inner>,
}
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
/// The usual level of a piece in decibels, or silence when it has no sound.
fn level(path: &Path) -> f64 {
    const SILENCE: f64 = -70.;
    let Ok(mut child) = ffmpeg()
        .arg("-nostdin")
        .arg("-i")
        .arg(path)
        .args(["-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return SILENCE;
    };
    let mut data = vec![];
    let read = child
        .stdout
        .take()
        .map(|mut out| out.read_to_end(&mut data));
    let _ = child.wait();
    if !matches!(read, Some(Ok(_))) || data.len() < 2 {
        return SILENCE;
    }
    let power = data
        .chunks_exact(2)
        .map(|b| (f64::from(i16::from_le_bytes([b[0], b[1]])) / 32768.).powi(2))
        .sum::<f64>()
        / (data.len() / 2) as f64;
    (10. * power.max(1e-9).log10()).max(SILENCE)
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
    /// `fetch` writes the stream to its output. `dir` belongs to this recording and is emptied.
    pub fn start(source: Source, dir: &Path, keep: f64, mut fetch: Command) -> Outcome<Arc<Self>> {
        if dir.exists() {
            std::fs::remove_dir_all(dir).map_err(msg)?;
        }
        std::fs::create_dir_all(dir).map_err(msg)?;
        if spare(dir) < SPARE {
            return Err("Free at least 5 GB on this Mac before recording.".into());
        }
        let log = dir.join("fetch.log");
        let mut from = fetch
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(File::create(&log).map_err(msg)?)
            .spawn()
            .map_err(|e| match e.kind() {
                std::io::ErrorKind::NotFound => {
                    "Recording needs Streamlink. Install it with: brew install streamlink".into()
                }
                _ => msg(e),
            })?;
        let writer = ffmpeg()
            .args([
                "-i", "pipe:0", "-map", "0:v:0?", "-map", "0:a:0?", "-c", "copy",
            ])
            .args([
                "-f",
                "segment",
                "-segment_time",
                "4",
                "-segment_format",
                "mpegts",
            ])
            .args(["-segment_list_type", "csv", "-segment_list_size", "0"])
            .arg("-segment_list")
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
            bytes: AtomicU64::new(0),
            inner: Mutex::new(Inner {
                pieces: vec![],
                arrived: Instant::now(),
                chat: vec![],
                clips: vec![],
                end: None,
            }),
        });
        let own = rec.clone();
        std::thread::spawn(move || own.run(from, to));
        Ok(rec)
    }
    /// A thread that panicked leaves plain lists behind, which can still be used.
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn run(self: Arc<Self>, mut from: Child, mut to: Child) {
        // The stream passes through here, so both programs end when this one does.
        let (mut out, mut into) = (from.stdout.take().unwrap(), to.stdin.take().unwrap());
        let own = self.clone();
        let pump = std::thread::spawn(move || {
            let mut buf = vec![0u8; 1 << 16];
            while let Ok(n) = out.read(&mut buf) {
                if n == 0 || into.write_all(&buf[..n]).is_err() {
                    break;
                }
                own.bytes.fetch_add(n as u64, Ordering::Relaxed);
            }
        });
        let mut killed = false;
        let mut seen = 0;
        let written = loop {
            // Asked before the list is read, so that the last pieces are not missed.
            let status = to.try_wait();
            let done = !matches!(status, Ok(None));
            if !killed && spare(&self.dir) < SPARE {
                self.full.store(true, Ordering::Relaxed);
                self.stop.store(true, Ordering::Relaxed);
            }
            if self.stop.load(Ordering::Relaxed) && !killed {
                let _ = from.kill();
                killed = true;
            }
            let text = std::fs::read_to_string(self.dir.join(LIST)).unwrap_or_default();
            for (file, start, end) in listed(&text).into_iter().skip(seen) {
                seen += 1;
                let db = level(&self.dir.join(&file));
                self.arrive(Piece {
                    file,
                    start,
                    end,
                    db,
                });
            }
            if done {
                break matches!(status, Ok(Some(s)) if s.success());
            }
            std::thread::sleep(Duration::from_millis(250));
        };
        let _ = from.kill();
        let _ = from.wait();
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
    fn arrive(&self, piece: Piece) {
        let mut inner = self.lock();
        inner.arrived = Instant::now();
        let oldest = piece.end - self.keep;
        inner.pieces.push(piece);
        let gone = inner.pieces.iter().take_while(|p| p.end < oldest).count();
        for p in inner.pieces.drain(..gone) {
            let _ = std::fs::remove_file(self.dir.join(p.file));
        }
        let from = inner.pieces[0].start;
        let old = inner.chat.partition_point(|m| m.time < from);
        inner.chat.drain(..old);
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
    pub fn moments(&self) -> Vec<super::moments::Moment> {
        let (sound, chat): (Vec<_>, Vec<_>) = {
            let inner = self.lock();
            let sound = |p: &Piece| Sound {
                start: p.start,
                end: p.end,
                db: p.db,
            };
            (
                inner.pieces.iter().map(sound).collect(),
                inner.chat.iter().map(|m| m.time).collect(),
            )
        };
        super::moments::find(&sound, &chat)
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
             scale={width}:-2,tile={columns}x{rows}",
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
fn feed(mut cmd: Command, files: Vec<File>) -> Outcome<Vec<u8>> {
    let log = tempfile::NamedTempFile::new().map_err(msg)?;
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log.reopen().map_err(msg)?)
        .spawn()
        .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
    let mut into = child.stdin.take().expect("stdin was piped");
    let pump = std::thread::spawn(move || {
        for f in files {
            // FFmpeg stops reading once it has all it needs.
            if std::io::copy(&mut BufReader::new(f), &mut into).is_err() {
                return;
            }
        }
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
