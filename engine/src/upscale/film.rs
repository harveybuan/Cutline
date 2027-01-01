//! Makes the frames of a file larger, one after the other, and hands them to the exporter.
use super::picture::{self, Picture};
use super::steady::{Sizes, Steady, grey};
use crate::object::model::{Model, TILE};
use filmcraft_frame::{AudioBuffer, VideoFrame};
use filmcraft_media::{FrameRequest, MediaError, MediaInfo, MediaSource, SharedSource};
use filmcraft_time::{FrameRate, Tick};
use rayon::prelude::*;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::sync_channel;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// A point of the answer depends on what is this close at most, so tiles lie that much over each
/// other and fit without a seam.
const REACH: usize = 22;
const STEP: usize = TILE - 2 * REACH;
/// Frames that are made before they are asked for, and that stay after.
const AHEAD: i64 = 4;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct How {
    /// 2 or 4.
    pub times: usize,
    /// With the model, or by sharpening alone.
    pub model: bool,
    /// How much of the detail found goes into the picture.
    pub strength: f32,
}

/// Where tiles begin along a side.
fn begins(side: usize) -> Vec<usize> {
    if side <= TILE {
        return vec![0];
    }
    let mut all: Vec<usize> = (0..side - TILE).step_by(STEP).collect();
    all.push(side - TILE);
    all
}
/// How many tiles a picture takes.
pub fn tiles(w: usize, h: usize, how: How) -> usize {
    match (how.model, how.times) {
        (false, _) => 0,
        (true, 4) => {
            tiles(w, h, How { times: 2, ..how }) + tiles(w * 2, h * 2, How { times: 2, ..how })
        }
        (true, _) => begins(w).len() * begins(h).len(),
    }
}
type Colours = [Vec<f32>; 3];
/// Twice as large through the model.
fn modelled(
    model: &mut Model,
    from: &Colours,
    (w, h): (usize, usize),
    stop: &dyn Fn() -> bool,
) -> Result<Colours, String> {
    let mut large = [(); 3].map(|()| vec![0f32; w * h * 4]);
    let mut tile = vec![0u16; 3 * TILE * TILE];
    for &top in &begins(h) {
        for &left in &begins(w) {
            tile.par_chunks_mut(TILE).enumerate().for_each(|(i, row)| {
                let y = (top + i % TILE).min(h - 1);
                let line = &from[i / TILE][y * w..][..w];
                for (x, to) in row.iter_mut().enumerate() {
                    *to = (line[(left + x).min(w - 1)] * 65535. + 0.5) as u16;
                }
            });
            if stop() {
                return Err("Stopped.".into());
            }
            let made = model.large(&tile)?;
            // What lies near an edge of the tile is right only where the picture ends there.
            let inner = |begin: usize, all: usize| {
                let first = if begin == 0 { 0 } else { begin + REACH };
                let last = if begin + TILE >= all {
                    all
                } else {
                    begin + TILE - REACH
                };
                (first * 2, last * 2)
            };
            let ((x0, x1), (y0, y1)) = (inner(left, w), inner(top, h));
            let wide = TILE * 2;
            for (c, large) in large.iter_mut().enumerate() {
                let rows = large[y0 * w * 2..y1 * w * 2].par_chunks_mut(w * 2);
                rows.enumerate().for_each(|(i, row)| {
                    let y = y0 + i - top * 2;
                    let from = &made[(c * wide + y) * wide..][x0 - left * 2..x1 - left * 2];
                    for (to, v) in row[x0..x1].iter_mut().zip(from) {
                        *to = f32::from(*v) / 65535.;
                    }
                });
            }
        }
    }
    Ok(large)
}
/// What a picture becomes, before its detail is steadied.
pub struct Raw {
    small: Picture,
    made: Option<Colours>,
}
pub fn raw(
    model: &mut Model,
    small: Picture,
    how: How,
    stop: &dyn Fn() -> bool,
) -> Result<Raw, String> {
    let made = if how.model {
        let (w, h) = (small.w, small.h);
        let mut large = modelled(model, &small.rgb, (w, h), stop)?;
        if how.times == 4 {
            large = modelled(model, &large, (w * 2, h * 2), stop)?;
        }
        Some(large)
    } else {
        None
    };
    Ok(Raw { small, made })
}
/// The large picture, and the same without any detail added.
pub fn finish(raw: Raw, how: How, steady: &mut Steady) -> (Picture, Colours) {
    let Raw { small, made } = raw;
    let (w, h, n) = (small.w, small.h, how.times);
    let (wide, tall) = (w * n, h * n);
    let plain = small.rgb.each_ref().map(|c| picture::enlarged(c, w, h, n));
    let detail = match &made {
        Some(made) => [0, 1, 2].map(|c| picture::detail(&made[c], &plain[c], wide, tall, n)),
        None => [0, 1, 2].map(|c| picture::sharper(&plain[c], wide, tall, n)),
    };
    drop(made);
    let held = steady.hold(grey(&small.rgb), grey(&plain), detail, Sizes { w, h, n });
    let rgb = [0, 1, 2].map(|c| {
        let both = plain[c].par_iter().zip(&held[c]);
        both.map(|(p, d)| (p + d * how.strength).clamp(0., 1.))
            .collect()
    });
    let alpha = small.alpha.as_ref();
    let alpha = alpha.map(|a| picture::enlarged(a, w, h, n));
    let large = Picture {
        w: wide,
        h: tall,
        rgb,
        alpha,
    };
    (large, plain)
}

/// A job that is stopped, or waits for a while.
pub struct Brake<'a> {
    pub stop: &'a AtomicBool,
    pub pause: &'a AtomicBool,
}
impl Brake<'_> {
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}
#[derive(Default)]
struct State {
    /// Each with whether somebody has it. The exporter asks for some at once, in any order.
    frames: BTreeMap<i64, (Arc<VideoFrame>, bool)>,
    /// The latest frame somebody asked for, and how many were made.
    wanted: i64,
    made: i64,
    wrong: Option<String>,
    over: bool,
}
/// The large frames, as a file the exporter can read from. They are made in order on threads of
/// their own: each needs the one before, and the exporter asks for some at once.
pub struct Film {
    info: MediaInfo,
    rate: FrameRate,
    count: i64,
    state: Mutex<State>,
    changed: Condvar,
}
/// What is read: the frames of a file from `first` on.
pub struct Read {
    pub source: SharedSource,
    pub first: i64,
    pub size: (u32, u32),
}
impl Film {
    pub fn new(info: MediaInfo, count: i64) -> Self {
        Self {
            rate: info.frame_rate(),
            info,
            count,
            state: Mutex::default(),
            changed: Condvar::new(),
        }
    }
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
    /// What went wrong while the frames were made.
    pub fn wrong(&self) -> Option<String> {
        self.state().wrong.clone()
    }
    /// Nobody wants more frames.
    pub fn close(&self) {
        self.state().over = true;
        self.changed.notify_all();
    }
    pub fn fail(&self, why: String) {
        self.state().wrong.get_or_insert(why);
        self.changed.notify_all();
    }
    /// Makes all frames. Returns when they are made, are not wanted any more, or something is wrong.
    pub fn make(&self, read: &Read, model: &mut Model, how: How, brake: &Brake) {
        let over = || self.state().over || brake.stopped();
        // While one frame is in the model, the one before is put together.
        let (give, take) = sync_channel::<Raw>(1);
        let pool = || {
            let cores = std::thread::available_parallelism().map_or(4, std::num::NonZero::get);
            let threads = (cores / 2).max(2);
            rayon::ThreadPoolBuilder::new().num_threads(threads).build()
        };
        let (Ok(front), Ok(back)) = (pool(), pool()) else {
            return self.fail("There are no threads for this.".into());
        };
        std::thread::scope(|s| {
            // It goes when this is left, in whatever way, and the other thread knows that no more come.
            let give = give;
            s.spawn(move || {
                let mut steady = Steady::default();
                for (i, raw) in (0..).zip(take) {
                    let frame = back.install(|| picture::frame(&finish(raw, how, &mut steady).0));
                    let mut state = self.state();
                    while i > state.wanted + AHEAD && !state.over && !brake.stopped() {
                        let wait = self.changed.wait_timeout(state, Duration::from_millis(100));
                        state = wait.unwrap_or_else(PoisonError::into_inner).0;
                    }
                    if state.over || brake.stopped() {
                        return;
                    }
                    let first = state.wanted - AHEAD;
                    state.frames.retain(|n, (_, had)| !*had || *n >= first);
                    state.frames.insert(i, (Arc::new(frame), false));
                    state.made = i + 1;
                    drop(state);
                    self.changed.notify_all();
                }
            });
            for i in 0..self.count {
                while brake.pause.load(Ordering::Relaxed) && !over() {
                    std::thread::sleep(Duration::from_millis(50));
                }
                if over() {
                    return;
                }
                let time = read.source.info().frame_rate().tick_of(read.first + i);
                let one = || {
                    let frame = read.source.video_frame(FrameRequest::full(time));
                    let frame = frame.map_err(|e| format!("A frame could not be read: {e}"))?;
                    if (frame.width, frame.height) != read.size {
                        return Err("The picture changes its size in this file.".into());
                    }
                    raw(model, picture::read(&frame)?, how, &|| brake.stopped())
                };
                match front.install(one) {
                    Ok(raw) => {
                        if give.send(raw).is_err() {
                            return;
                        }
                    }
                    Err(why) => return self.fail(why),
                }
            }
        });
    }
}
/// What the exporter reads from.
pub struct Shown {
    pub film: Arc<Film>,
    pub stop: Arc<filmcraft_export::Progress>,
}
impl MediaSource for Shown {
    fn info(&self) -> &MediaInfo {
        &self.film.info
    }
    fn video_frame(&self, ask: FrameRequest) -> filmcraft_media::Result<Arc<VideoFrame>> {
        let film = &self.film;
        let i = film.rate.frame_at(ask.time.max(Tick::ZERO));
        let i = i.clamp(0, film.count - 1);
        let mut state = film.state();
        if i > state.wanted {
            state.wanted = i;
            film.changed.notify_all();
        }
        loop {
            if let Some((frame, had)) = state.frames.get_mut(&i) {
                *had = true;
                return Ok(frame.clone());
            }
            if i < state.made {
                return Err(MediaError::Decode(
                    "This frame is not kept any more.".into(),
                ));
            }
            if let Some(why) = &state.wrong {
                return Err(MediaError::Decode(why.clone()));
            }
            if state.over || self.stop.cancel.load(Ordering::Relaxed) {
                return Err(MediaError::Cancelled);
            }
            let wait = film.changed.wait_timeout(state, Duration::from_millis(100));
            state = wait.unwrap_or_else(PoisonError::into_inner).0;
        }
    }
    fn audio(&self, _: i64, _: usize, _: u32) -> filmcraft_media::Result<AudioBuffer> {
        Err(MediaError::NoStream("audio"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tiles_cover_every_point_once() {
        for side in [1, 100, 512, 513, 720, 981, 1280, 1920, 2560] {
            let all = begins(side);
            let mut next = 0;
            for &begin in &all {
                let first = if begin == 0 { 0 } else { begin + REACH };
                let last = if begin + TILE >= side {
                    side
                } else {
                    begin + TILE - REACH
                };
                assert!(first <= next && last > next, "{side}: {all:?}");
                next = last;
            }
            assert_eq!(next, side);
        }
        let how = How {
            times: 4,
            model: true,
            strength: 1.,
        };
        assert_eq!(tiles(640, 360, how), 2 + 3 * 2);
        assert_eq!(
            tiles(
                640,
                360,
                How {
                    model: false,
                    ..how
                }
            ),
            0
        );
    }
    /// Frames of one colour each, which says their number.
    struct Numbered(MediaInfo);
    impl MediaSource for Numbered {
        fn info(&self) -> &MediaInfo {
            &self.0
        }
        fn video_frame(&self, ask: FrameRequest) -> filmcraft_media::Result<Arc<VideoFrame>> {
            let n = self.0.frame_rate().frame_at(ask.time) as u8;
            Ok(Arc::new(VideoFrame::rgba8(8, 6, [n, n, n, 255].repeat(48))))
        }
        fn audio(&self, _: i64, _: usize, _: u32) -> filmcraft_media::Result<AudioBuffer> {
            Err(MediaError::NoStream("audio"))
        }
    }
    fn info() -> MediaInfo {
        serde_json::from_value(serde_json::json!({
            "name": "n", "kind": "Movie", "duration": Tick::from_seconds_f64(4.).0, "container": "mov",
            "video": null, "start_timecode": null, "file_size": null,
        }))
        .unwrap()
    }
    #[test]
    fn frames_that_are_asked_for_in_any_order_all_come() {
        let how = How {
            times: 2,
            model: false,
            strength: 0.,
        };
        let (stop, pause) = (
            Arc::new(filmcraft_export::Progress::default()),
            AtomicBool::new(false),
        );
        let film = Arc::new(Film::new(info(), 40));
        let shown = Shown {
            film: film.clone(),
            stop: stop.clone(),
        };
        let read = Read {
            source: Arc::new(Numbered(info())),
            first: 10,
            size: (8, 6),
        };
        let mut model = Model::new(std::path::PathBuf::new());
        let brake = Brake {
            stop: &stop.cancel,
            pause: &pause,
        };
        let rate = info().frame_rate();
        std::thread::scope(|s| {
            s.spawn(|| film.make(&read, &mut model, how, &brake));
            for batch in 0..4 {
                // The last of ten first, as happens when many threads ask at once.
                let asks: Vec<_> = (0..10)
                    .rev()
                    .map(|i| {
                        let (shown, i) = (&shown, batch * 10 + i);
                        std::thread::sleep(Duration::from_millis(1));
                        s.spawn(move || (i, shown.video_frame(FrameRequest::full(rate.tick_of(i)))))
                    })
                    .collect();
                for ask in asks {
                    let (i, frame) = ask.join().unwrap();
                    let seen = f64::from(frame.unwrap().to_rgba8()[0]);
                    assert!(
                        (seen - (10 + i) as f64).abs() <= 1.,
                        "frame {i} shows {seen}"
                    );
                }
            }
            // One that is long gone is an error, and nobody waits for it.
            assert!(shown.video_frame(FrameRequest::full(Tick::ZERO)).is_err());
            film.close();
        });
    }
    #[test]
    fn without_a_model_a_picture_gets_larger_and_keeps_its_transparency() {
        let (w, h) = (20, 10);
        let small = Picture {
            w,
            h,
            rgb: [0.2, 0.5, 0.7].map(|v| vec![v; w * h]),
            alpha: Some(vec![0.5; w * h]),
        };
        let how = How {
            times: 4,
            model: false,
            strength: 1.,
        };
        let raw = Raw { small, made: None };
        let (large, _) = finish(raw, how, &mut Steady::default());
        assert_eq!((large.w, large.h), (80, 40));
        assert!(large.rgb[2].iter().all(|v| (v - 0.7).abs() < 1e-4));
        assert!(large.alpha.unwrap().iter().all(|v| (v - 0.5).abs() < 1e-4));
    }
}
