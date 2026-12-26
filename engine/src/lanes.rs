//! One file seen twice at the same time, such as in a dissolve between two parts of a recording.
//! A file has one decoder, which would jump back and forth between the two places for every
//! picture. Here each place gets a decoder of its own. While the edit plays, the next clip's first
//! picture is read before its cut, so the picture does not stand still there.
use crate::screen::View;
use filmcraft_frame::AudioBuffer;
use filmcraft_media::{FrameRequest, MediaInfo, MediaSource, Result, SharedSource};
use filmcraft_project::{ClipId, ItemId};
use filmcraft_render::SourceProvider;
use filmcraft_time::Tick;
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// The first decoder and its spares. More places than this take turns.
const MOST: usize = 4;
/// A decoder that is asked to go on this far does not have to jump.
const NEAR: i64 = 2 * 254_016_000_000;
/// How long a spare one is kept after it was last needed.
const IDLE: Duration = Duration::from_secs(20);

struct Lane {
    source: SharedSource,
    last: Option<Tick>,
    turn: u64,
}
/// The decoders of one file.
struct Lanes {
    main: SharedSource,
    lanes: Mutex<(Vec<Lane>, u64)>,
}
/// Which decoder reaches a moment first: one that is just before it, else the one that rested
/// the longest.
fn choose(lanes: &[(Option<Tick>, u64)], at: Tick) -> usize {
    let near = |last: Option<Tick>| {
        last.map(|last| at.0 - last.0)
            .filter(|ahead| (0..NEAR).contains(ahead))
    };
    let going_on = lanes
        .iter()
        .enumerate()
        .filter_map(|(i, (last, _))| Some((near(*last)?, i)))
        .min();
    // A moment a little further on may as well be another place, so an unused decoder takes it.
    let going_on = going_on
        .filter(|(ahead, _)| *ahead < NEAR / 8 || lanes.iter().all(|(last, _)| last.is_some()));
    going_on.map_or_else(
        || {
            let rested = lanes.iter().enumerate().min_by_key(|(_, (_, turn))| *turn);
            rested.map_or(0, |(i, _)| i)
        },
        |(_, i)| i,
    )
}
impl Lanes {
    /// Send the decoder that rested the longest to a moment that is needed soon. The one that is
    /// playing stays where it is, even when the moment is only a little further on.
    fn rested(&self, time: Tick) -> SharedSource {
        let mut held = self.lanes.lock().unwrap_or_else(PoisonError::into_inner);
        held.1 += 1;
        let turn = held.1;
        let mut best = 0;
        for i in 1..held.0.len() {
            if held.0[i].turn < held.0[best].turn {
                best = i;
            }
        }
        let lane = &mut held.0[best];
        lane.last = Some(time);
        lane.turn = turn;
        lane.source.clone()
    }
    fn at(&self, time: Tick) -> SharedSource {
        let mut held = self.lanes.lock().unwrap_or_else(PoisonError::into_inner);
        held.1 += 1;
        let turn = held.1;
        let state: Vec<_> = held.0.iter().map(|l| (l.last, l.turn)).collect();
        let lane = &mut held.0[choose(&state, time)];
        lane.last = Some(time);
        lane.turn = turn;
        lane.source.clone()
    }
}
impl MediaSource for Lanes {
    fn info(&self) -> &MediaInfo {
        self.main.info()
    }
    fn video_frame(&self, req: FrameRequest) -> Result<Arc<filmcraft_frame::VideoFrame>> {
        self.at(req.time).video_frame(req)
    }
    fn video_frame_unturned(
        &self,
        req: FrameRequest,
    ) -> Result<(Arc<filmcraft_frame::VideoFrame>, u8)> {
        self.at(req.time).video_frame_unturned(req)
    }
    fn audio(&self, start: i64, frames: usize, sample_rate: u32) -> Result<AudioBuffer> {
        self.main.audio(start, frames, sample_rate)
    }
    fn is_offline_slate(&self) -> bool {
        self.main.is_offline_slate()
    }
    fn still_orientation(&self) -> image::metadata::Orientation {
        self.main.still_orientation()
    }
}

/// The spare decoders of the files that needed some lately.
#[derive(Default)]
pub struct Spares {
    files: HashMap<ItemId, (Arc<Lanes>, Instant)>,
    /// The moment drawn last, to know whether the edit is playing.
    last: Option<Tick>,
    /// The clips that begin soon and were handed to `reader` already.
    ahead: HashSet<ClipId>,
    reader: Reader,
}
/// Reads pictures ahead of their time, one after the other. When more is wanted than fits, it
/// has to wait for the next picture that is drawn.
struct Reader(SyncSender<Ahead>);
struct Ahead {
    from: Decoders,
    time: Tick,
    scale: f32,
}
enum Decoders {
    Several(Arc<Lanes>),
    One(SharedSource),
}
/// Decoders of the Mac itself are few, and playback needs them, too.
const QUEUE: usize = 4;
impl Default for Reader {
    fn default() -> Self {
        let (send, wanted) = sync_channel::<Ahead>(QUEUE);
        std::thread::spawn(move || {
            for Ahead { from, time, scale } in wanted {
                let read = std::panic::AssertUnwindSafe(|| {
                    let source = match from {
                        Decoders::Several(lanes) => lanes.rested(time),
                        Decoders::One(source) => source,
                    };
                    // The file may have been replaced by one with sound only, which must not be asked.
                    if source.info().video.is_none() {
                        return;
                    }
                    let _ = source.video_frame_unturned(FrameRequest { time, scale });
                });
                // A damaged file must not end this.
                let _ = std::panic::catch_unwind(read);
            }
        });
        Self(send)
    }
}
impl Spares {
    /// Close the decoders of files that were not on screen lately.
    pub fn tidy(&mut self) {
        self.files.retain(|_, (_, used)| used.elapsed() < IDLE);
    }
    /// What to draw one moment with.
    pub fn sources(&mut self, view: &View, at: Tick, scale: f32) -> impl SourceProvider + use<> {
        let pool = view
            .media
            .provider(view.project.clone(), view.services.clone());
        self.tidy();
        let mut ready: HashMap<ItemId, Arc<Lanes>> = HashMap::new();
        for (media, uses) in seen(view, at) {
            // One place needs no more than the file's own decoder. But the one that plays may be a
            // spare from a cut just before, and going back to the first would mean a jump.
            if uses < 2 && !self.files.contains_key(&media) {
                continue;
            }
            let Some(main) = pool.source(media).filter(|s| !s.is_offline_slate()) else {
                continue;
            };
            let known = self.files.get(&media).filter(|(lanes, _)| {
                // After a relink the pool holds another source.
                let count = lanes.lanes.lock().map_or(0, |l| l.0.len());
                Arc::ptr_eq(&lanes.main, &main) && count >= uses.min(MOST)
            });
            let lanes = match known {
                Some((lanes, _)) => lanes.clone(),
                None => open(view, media, main, uses.min(MOST)),
            };
            self.files.insert(media, (lanes.clone(), Instant::now()));
            ready.insert(media, lanes);
        }
        self.read_ahead(view, at, scale, &ready, &pool);
        let project = view.project.clone();
        move |item: ItemId| -> Option<SharedSource> {
            let media = project.resolve_media(item).map(|(media, _, _)| media);
            match media.and_then(|m| ready.get(&m)) {
                Some(lanes) => Some(lanes.clone()),
                None => pool.source(item),
            }
        }
    }
    /// While the edit plays, read the first picture of the clips that begin within a second.
    fn read_ahead(
        &mut self,
        view: &View,
        at: Tick,
        scale: f32,
        ready: &HashMap<ItemId, Arc<Lanes>>,
        pool: &dyn SourceProvider,
    ) {
        let step = self.last.map_or(0, |last| at.0 - last.0);
        self.last = Some(at);
        if step <= 0 || step > NEAR / 8 {
            self.ahead.clear();
            return;
        }
        let Some(sequence) = view.project.sequence(view.sequence) else {
            return;
        };
        let mut next: Vec<_> = sequence
            .video_tracks
            .iter()
            .flat_map(|t| &t.items)
            .filter(|c| c.enabled && c.start > at && c.start.0 - at.0 < NEAR / 2)
            .collect();
        next.sort_by_key(|c| c.start);
        self.ahead.retain(|id| next.iter().any(|c| c.id == *id));
        for clip in next {
            if self.ahead.contains(&clip.id) {
                continue;
            }
            let Some((media, m, _)) = view.project.resolve_media(clip.item) else {
                continue;
            };
            if m.info.kind != filmcraft_media::MediaKind::Movie {
                continue;
            }
            let from = match ready.get(&media) {
                Some(lanes) => Decoders::Several(lanes.clone()),
                // The only decoder of a file that is on screen now is left alone.
                None if on_screen(view, sequence, media, at) => continue,
                None => match pool.source(media) {
                    Some(source) => Decoders::One(source),
                    None => continue,
                },
            };
            let time = clip.source_time_at(clip.start);
            if self.reader.0.try_send(Ahead { from, time, scale }).is_err() {
                return;
            }
            self.ahead.insert(clip.id);
        }
    }
}

fn on_screen(view: &View, sequence: &filmcraft_project::Sequence, media: ItemId, at: Tick) -> bool {
    let mut items = sequence.video_tracks.iter().flat_map(|t| &t.items);
    items.any(|c| {
        c.start.0 - NEAR / 2 <= at.0
            && at.0 < c.end().0 + NEAR / 2
            && c.start <= at
            && view.project.resolve_media(c.item).map(|m| m.0) == Some(media)
    })
}
fn open(view: &View, media: ItemId, main: SharedSource, count: usize) -> Arc<Lanes> {
    let copies = (1..count).filter_map(|_| {
        // Each provider opens a file of its own.
        let own = view
            .media
            .full_res_provider(view.project.clone(), view.services.clone())
            .own_sources();
        own.source(media).filter(|s| !Arc::ptr_eq(s, &main))
    });
    let lanes = std::iter::once(main.clone())
        .chain(copies)
        .map(|source| Lane {
            source,
            last: None,
            turn: 0,
        })
        .collect();
    Arc::new(Lanes {
        main,
        lanes: Mutex::new((lanes, 0)),
    })
}
/// The video files that clips show at about this moment, and how many clips do. Proxies are small
/// enough to take turns.
fn seen(view: &View, at: Tick) -> Vec<(ItemId, usize)> {
    let mut uses: HashMap<ItemId, usize> = HashMap::new();
    let Some(sequence) = view.project.sequence(view.sequence) else {
        return Vec::new();
    };
    if view.media.use_proxies() {
        return Vec::new();
    }
    for track in &sequence.video_tracks {
        // A transition shows a clip a little before it starts or after it ends.
        for clip in track
            .items
            .iter()
            .filter(|c| c.enabled && c.start.0 - NEAR / 2 <= at.0 && at.0 < c.end().0 + NEAR / 2)
        {
            let Some((media, m, _)) = view.project.resolve_media(clip.item) else {
                continue;
            };
            if m.info.video.is_some() && m.info.kind == filmcraft_media::MediaKind::Movie {
                *uses.entry(media).or_default() += 1;
            }
        }
    }
    uses.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: i64 = 254_016_000_000;
    #[test]
    fn each_place_keeps_its_decoder() {
        let mut lanes = [(None, 0), (None, 0)];
        let mut turn = 0;
        let mut ask = |at: i64| {
            let i = choose(&lanes, Tick(at));
            turn += 1;
            lanes[i] = (Some(Tick(at)), turn);
            i
        };
        let (a, b) = (ask(20 * S), ask(40 * S));
        assert_ne!(a, b);
        for frame in 1..90 {
            assert_eq!(ask(20 * S + frame * S / 30), a);
            assert_eq!(ask(40 * S + frame * S / 30), b);
        }
        // A jump takes the one that rested, and the other goes on undisturbed.
        assert_eq!(ask(5 * S), a);
        assert_eq!(ask(43 * S), b);
    }
    #[test]
    fn two_places_close_together_get_a_decoder_each() {
        let first = choose(&[(None, 0), (None, 0)], Tick(0));
        let mut lanes = [(None, 0), (None, 0)];
        lanes[first] = (Some(Tick(0)), 1);
        assert_ne!(choose(&lanes, Tick(S)), first);
        // With both in use, going on is better than going back.
        lanes[1 - first] = (Some(Tick(90 * S)), 2);
        assert_eq!(choose(&lanes, Tick(S)), first);
    }
}
