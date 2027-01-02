//! H.264 with full colour (4:4:4), as screen recorders write it. Neither the Mac's hardware nor
//! FilmCraft decodes it, so FFmpeg does, when it is there. It gets the compressed pictures of the
//! file and gives back whole ones as they were coded: nothing is scaled, converted or kept on disk.
use filmcraft_codecs::hw::{NalStreamInfo, StreamInfo};
use filmcraft_codecs::{CodecError, DecodedFrame, Result, VideoDecoder, register_video_decoder};
use filmcraft_frame::{AudioBuffer, Chroma, PixelData, VideoFrame};
use filmcraft_isobmff::{CodecConfig, SampleEntry};
use filmcraft_media::{
    AudioStreamInfo, FrameRequest, MediaInfo, MediaSource, SharedReader, SharedSource, cancel,
};
use filmcraft_project::MediaRef;
use filmcraft_render::offline::{OfflineReason, slate_rgba8};
use filmcraft_time::Tick;
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

/// Silence for this long means that FFmpeg hangs.
const PATIENCE: Duration = Duration::from_secs(8);
/// Pictures FFmpeg may hold back beyond those it puts in order, before it is waited for.
const AHEAD: usize = 6;
/// And at the very most, as each can take many megabytes once it is decoded.
const MOST: usize = 40;
const THREADS: usize = 4;
pub const DAMAGED: &str =
    "A video is damaged, and some of its pictures cannot be read. Nothing was saved.";
const START: [u8; 4] = [0, 0, 0, 1];
/// Begins every picture, so the one before it is known to be complete.
const DELIMITER: [u8; 6] = [0, 0, 0, 1, 9, 0xF0];

/// Tried before the other decoders. Everything but this one format is left to them.
pub fn register() {
    register_video_decoder(factory);
    filmcraft_codecs::register_reader_opener(mp4);
    filmcraft_codecs::register_reader_opener(mkv);
}
fn mp4(name: &str, head: &[u8], from: &SharedReader) -> Option<Opened> {
    filmcraft_codecs::mp4::reader_opener(name, head, from).map(|s| watched(s, from))
}
fn mkv(name: &str, head: &[u8], from: &SharedReader) -> Option<Opened> {
    filmcraft_codecs::mkv::reader_opener(name, head, from).map(|s| watched(s, from))
}
type Opened = filmcraft_media::Result<SharedSource>;
fn watched(source: Opened, from: &SharedReader) -> Opened {
    let inner = source?;
    let video = inner.info().video.as_ref();
    if !video.is_some_and(|v| v.codec.starts_with("H.264")) {
        return Ok(inner);
    }
    let file = (from.len(), from.modified());
    Ok(Arc::new(Watched { inner, file }))
}

/// A file as it is known here: its length, and when it was written.
type File = (u64, Option<SystemTime>);
/// How many cards each file gave, to something that is written out and to anything else.
static CARDS: Mutex<Option<HashMap<File, [usize; 2]>>> = Mutex::new(None);
/// Notices the cards among the pictures of a file. Only a picture somebody asked for counts.
struct Watched {
    inner: SharedSource,
    file: File,
}
impl Watched {
    fn note(&self, frame: &VideoFrame) {
        // H.264 itself never gives this kind.
        if matches!(frame.data, PixelData::Rgba8(_)) {
            let mut cards = CARDS.lock().unwrap_or_else(PoisonError::into_inner);
            let of = cards.get_or_insert_default().entry(self.file).or_default();
            of[usize::from(!cancel::exact())] += 1;
        }
    }
}
impl MediaSource for Watched {
    fn info(&self) -> &MediaInfo {
        self.inner.info()
    }
    fn video_frame(&self, req: FrameRequest) -> filmcraft_media::Result<Arc<VideoFrame>> {
        self.inner.video_frame(req).inspect(|f| self.note(f))
    }
    fn video_frame_unturned(
        &self,
        req: FrameRequest,
    ) -> filmcraft_media::Result<(Arc<VideoFrame>, u8)> {
        let shown = self.inner.video_frame_unturned(req);
        shown.inspect(|(f, _)| self.note(f))
    }
    fn audio(&self, start: i64, n: usize, rate: u32) -> filmcraft_media::Result<AudioBuffer> {
        self.inner.audio(start, n, rate)
    }
    fn audio_info(&self) -> Option<&AudioStreamInfo> {
        self.inner.audio_info()
    }
    fn audio_stream(
        &self,
        stream: usize,
        start: i64,
        n: usize,
        rate: u32,
    ) -> filmcraft_media::Result<AudioBuffer> {
        self.inner.audio_stream(stream, start, n, rate)
    }
    fn reel(&self) -> Option<String> {
        self.inner.reel()
    }
}
/// The files one job reads, and how many cards they had given when it began.
pub struct Watch {
    files: Vec<File>,
    /// The job does not read as one that writes a file.
    any: bool,
    before: usize,
}
impl Watch {
    pub fn new<'a>(media: impl Iterator<Item = &'a MediaRef>, any: bool) -> Self {
        let file = |m: &MediaRef| match m {
            MediaRef::File { path } => {
                let about = Path::new(path).metadata().ok()?;
                Some((about.len(), about.modified().ok()))
            }
            MediaRef::Generator(_) => None,
        };
        let mut files: Vec<File> = media.filter_map(file).collect();
        files.sort_unstable();
        files.dedup();
        let mut watch = Self {
            files,
            any,
            before: 0,
        };
        watch.before = watch.cards();
        watch
    }
    fn cards(&self) -> usize {
        let cards = CARDS.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(cards) = &*cards else { return 0 };
        let of = self.files.iter().filter_map(|f| cards.get(f));
        of.map(|[out, other]| out + if self.any { *other } else { 0 })
            .sum()
    }
    /// Whether a card got into what the job made.
    pub fn damaged(&self) -> bool {
        self.cards() != self.before
    }
}
fn factory(entry: &SampleEntry) -> Option<Result<Box<dyn VideoDecoder>>> {
    if !matches!(entry.codec, CodecConfig::Avc(_)) {
        return None;
    }
    let info = NalStreamInfo::from_entry(entry)?.ok()?;
    if info.chroma_format_idc != 3
        || info.interlaced
        || info.bit_depth_luma != info.bit_depth_chroma
    {
        return None;
    }
    let Some(program) = program() else {
        return Some(Err(CodecError::Unsupported(
            "H.264 with full colour (4:4:4) needs FFmpeg, which is not installed".into(),
        )));
    };
    Some(Ok(Box::new(Full {
        program,
        info: StreamInfo::Nal(info.clone()),
        nal: info,
        running: None,
        refused: None,
        broken: false,
    })))
}
/// Where the app looks for it, too.
fn program() -> Option<PathBuf> {
    let beside = std::env::current_exe()
        .ok()
        .map(|p| p.with_file_name("ffmpeg"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    beside
        .into_iter()
        .chain(["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].map(PathBuf::from))
        .chain(std::env::split_paths(&path).map(|p| p.join("ffmpeg")))
        .find(|p| p.is_file())
}

struct Full {
    program: PathBuf,
    info: StreamInfo,
    nal: NalStreamInfo,
    running: Option<Running>,
    /// Why FFmpeg cannot give the pictures of this file, which no other start changes.
    refused: Option<String>,
    /// FFmpeg gave up. It can only go on where nothing before is needed.
    broken: bool,
}
/// One FFmpeg, from a place where decoding can start.
struct Running {
    child: Child,
    input: Option<Sender<Vec<u8>>>,
    output: Receiver<std::result::Result<PixelData, String>>,
    complaint: Option<JoinHandle<String>>,
    /// The times of the pictures inside, and how many have each. They come out in this order.
    inside: BTreeMap<i64, usize>,
    count: usize,
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Running {
    /// What FFmpeg said about its end.
    fn why(&mut self) -> String {
        let _ = self.child.kill();
        let said = self.complaint.take().and_then(|c| c.join().ok());
        let said = said.unwrap_or_default();
        said.lines().next().unwrap_or("it ended early").to_owned()
    }
    fn next(&mut self) -> Option<i64> {
        let mut first = self.inside.first_entry()?;
        let pts = *first.key();
        *first.get_mut() -= 1;
        if *first.get() == 0 {
            first.remove();
        }
        self.count -= 1;
        Some(pts)
    }
}

impl Full {
    fn start(&self) -> Result<Running> {
        let threads = if cancel::background() { 1 } else { THREADS };
        let mut child = Command::new(&self.program)
            .args(["-v", "error", "-nostdin", "-xerror"])
            // A damaged picture ends it. Repaired or left out, it would pass for a good one.
            .args(["-err_detect", "explode", "-strict", "strict"])
            .args(["-threads", &threads.to_string()])
            .args(["-probesize", "32", "-analyzeduration", "0"])
            .args(["-f", "h264", "-i", "pipe:0", "-map", "0:v:0"])
            .args(["-fps_mode", "passthrough", "-strict", "-1"])
            .args(["-flush_packets", "1", "-f", "yuv4mpegpipe", "pipe:1"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| CodecError::Unsupported(format!("FFmpeg did not start: {e}")))?;
        let (Some(mut stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(CodecError::Decode("FFmpeg has no pipes".into()));
        };
        let (input, samples) = channel::<Vec<u8>>();
        std::thread::spawn(move || {
            for sample in samples {
                if stdin.write_all(&sample).is_err() {
                    break;
                }
            }
        });
        let complaint = std::thread::spawn(move || {
            let (mut said, mut from) = (Vec::new(), stderr);
            let _ = from.by_ref().take(4096).read_to_end(&mut said);
            let _ = std::io::copy(&mut from, &mut std::io::sink());
            String::from_utf8_lossy(&said).into_owned()
        });
        let (give, output) = channel();
        let (size, bits) = (self.nal.size(), self.nal.bit_depth_luma);
        std::thread::spawn(move || {
            let mut from = BufReader::with_capacity(1 << 20, stdout);
            if let Err(why) = read(&mut from, size, bits, |p| give.send(Ok(p)).is_ok()) {
                let _ = give.send(Err(why));
            }
        });
        let mut first = Vec::new();
        for set in &self.nal.parameter_sets {
            first.extend(START);
            first.extend(set);
        }
        let _ = input.send(first);
        Ok(Running {
            child,
            input: Some(input),
            output,
            complaint: Some(complaint),
            inside: BTreeMap::new(),
            count: 0,
        })
    }
    /// A card in the place of a picture that cannot be had. Without one the picture before it
    /// would be shown in its place, and nobody would notice.
    fn lost(&self, pts: i64) -> DecodedFrame {
        let (width, height) = self.nal.size();
        let card = slate_rgba8(
            width as usize,
            height as usize,
            "H.264 4:4:4",
            OfflineReason::Unreadable,
        );
        DecodedFrame {
            pts,
            frame: VideoFrame::rgba8(width, height, card),
            draft: false,
        }
    }
    /// Cards for everything that is still inside.
    fn lose(&mut self, why: &CodecError, out: &mut Vec<DecodedFrame>) {
        log::warn!("H.264 4:4:4: {why}");
        if let Some(mut run) = self.running.take() {
            while let Some(pts) = run.next() {
                out.push(self.lost(pts));
            }
        }
        self.broken = true;
    }
    /// Take what is ready, and wait while more than `keep` are inside.
    fn take(&mut self, keep: usize, out: &mut Vec<DecodedFrame>) -> Result<()> {
        let (width, height) = self.nal.size();
        let (color, par) = (self.nal.color, self.nal.par);
        let Some(run) = self.running.as_mut() else {
            return Ok(());
        };
        let mut since = Instant::now();
        loop {
            let wait = if run.count > keep { 50 } else { 0 };
            match run.output.recv_timeout(Duration::from_millis(wait)) {
                Ok(Ok(data)) => {
                    let Some(pts) = run.next() else {
                        return Err(CodecError::Decode("FFmpeg gave a picture too many".into()));
                    };
                    let frame = VideoFrame {
                        width,
                        height,
                        data,
                        color,
                        par,
                        pts: Tick::ZERO,
                    };
                    let draft = false;
                    out.push(DecodedFrame { pts, frame, draft });
                    since = Instant::now();
                }
                Ok(Err(why)) => return Err(CodecError::Decode(why)),
                Err(RecvTimeoutError::Timeout) if run.count <= keep => return Ok(()),
                Err(RecvTimeoutError::Timeout) => {
                    if cancel::cancelled() {
                        return Err(CodecError::Cancelled);
                    }
                    // Some hold back more. They get more, up to a limit.
                    if run.input.is_some() && run.count <= MOST && since.elapsed() >= SOON {
                        return Ok(());
                    }
                    if since.elapsed() > PATIENCE {
                        return Err(CodecError::Decode("FFmpeg does not answer".into()));
                    }
                }
                Err(RecvTimeoutError::Disconnected) if run.count == 0 && run.input.is_none() => {
                    return Ok(());
                }
                Err(RecvTimeoutError::Disconnected) => {
                    let why = run.why();
                    // The one format it can decode and not hand over like this.
                    if why.contains("yuv4mpeg") {
                        let why = "H.264 with RGB colours cannot be read yet".to_owned();
                        self.refused = Some(why.clone());
                        return Err(CodecError::Unsupported(why));
                    }
                    return Err(CodecError::Decode(format!("FFmpeg: {why}")));
                }
            }
        }
    }
}
const SOON: Duration = Duration::from_millis(100);

impl VideoDecoder for Full {
    fn decode(&mut self, sample: &[u8], pts: i64) -> Result<Vec<DecodedFrame>> {
        if let Some(why) = &self.refused {
            return Err(CodecError::Unsupported(why.clone()));
        }
        if self.info.parameters_changed(sample) {
            self.running = None;
            return Err(CodecError::Unsupported(
                "H.264 4:4:4 that changes its format on the way".into(),
            ));
        }
        let mut bytes = Vec::with_capacity(sample.len() + 64);
        bytes.extend(DELIMITER);
        let mut whole = 0;
        for nal in self.nal.nals(sample) {
            whole += self.nal.length_size + nal.len();
            if nal.first().is_some_and(|h| h & 0x1f != 9) {
                bytes.extend(START);
                bytes.extend(nal);
            }
        }
        let mut out = vec![];
        if whole != sample.len() || whole == 0 {
            let why = CodecError::Decode("a picture of this file is cut off".into());
            self.lose(&why, &mut out);
        }
        if self.broken && !self.nal.is_irap(sample) {
            out.push(self.lost(pts));
            return Ok(out);
        }
        self.broken = false;
        if self.running.is_none() {
            self.running = Some(self.start()?);
        }
        if let Some(run) = self.running.as_mut() {
            *run.inside.entry(pts).or_default() += 1;
            run.count += 1;
            // When FFmpeg is gone, reading from it says why.
            let _ = run.input.as_ref().map(|i| i.send(bytes));
        }
        match self.take(self.nal.reorder + AHEAD, &mut out) {
            // The sample is inside, and its picture comes with a later one.
            Ok(()) | Err(CodecError::Cancelled) => {}
            Err(CodecError::Unsupported(why)) => return Err(CodecError::Unsupported(why)),
            Err(why) => self.lose(&why, &mut out),
        }
        Ok(out)
    }
    fn flush(&mut self) -> Vec<DecodedFrame> {
        let mut out = vec![];
        if let Some(run) = self.running.as_mut() {
            run.input = None;
        }
        match self.take(0, &mut out) {
            // The next request says so.
            Ok(()) | Err(CodecError::Cancelled | CodecError::Unsupported(_)) => {}
            Err(why) => self.lose(&why, &mut out),
        }
        self.reset();
        out
    }
    fn reset(&mut self) {
        self.running = None;
        self.broken = false;
    }
    fn name(&self) -> &str {
        "FFmpeg H.264 4:4:4"
    }
    /// Only where nothing before is needed. After any other start FFmpeg leaves pictures out, and
    /// the rest would get the wrong times.
    fn is_random_access(&self, sample: &[u8]) -> Option<bool> {
        Some(self.nal.is_irap(sample))
    }
    fn is_disposable(&self, sample: &[u8]) -> bool {
        self.nal.is_disposable(sample)
    }
}

/// The pictures of a YUV4MPEG2 stream, which says in words what they are.
fn read(
    from: &mut impl BufRead,
    (width, height): (u32, u32),
    bits: u32,
    mut give: impl FnMut(PixelData) -> bool,
) -> std::result::Result<(), String> {
    let line = |from: &mut dyn BufRead| {
        let mut line = Vec::new();
        let _ = from.take(1024).read_until(b'\n', &mut line);
        String::from_utf8_lossy(&line).trim_end().to_owned()
    };
    let head = line(from);
    if head.is_empty() {
        return Ok(());
    }
    let layout = if bits == 8 {
        "C444".to_owned()
    } else {
        format!("C444p{bits}")
    };
    for wanted in [format!("W{width}"), format!("H{height}"), layout] {
        if !head.split(' ').any(|word| word == wanted) {
            return Err(format!("FFmpeg gave other pictures than expected: {head}"));
        }
    }
    let points = width as usize * height as usize;
    while line(from).starts_with("FRAME") {
        let mut plane = || {
            let mut bytes = vec![0; points * if bits == 8 { 1 } else { 2 }];
            from.read_exact(&mut bytes).ok().map(|()| bytes)
        };
        let (Some(a), Some(b), Some(c)) = (plane(), plane(), plane()) else {
            return Ok(());
        };
        let (chroma, alpha) = (Chroma::C444, None);
        let data = if bits == 8 {
            PixelData::Yuv8 {
                planes: [a, b, c].map(Arc::new),
                chroma,
                alpha,
            }
        } else {
            let wide = |p: Vec<u8>| {
                let pairs = p.chunks_exact(2);
                Arc::new(pairs.map(|b| u16::from_le_bytes([b[0], b[1]])).collect())
            };
            PixelData::Yuv16 {
                planes: [a, b, c].map(wide),
                chroma,
                bits,
                alpha: None,
            }
        };
        if !give(data) {
            break;
        }
    }
    Ok(())
}
