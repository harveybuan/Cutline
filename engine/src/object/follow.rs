//! Follows an object through its clip: a job that looks at one frame after the other, and writes
//! where the object is as keyframes of its masks.
use super::keys::{self, Frame, Slot, Walk, is_away, replace};
use super::model::{Model, SIDE};
use super::outline::{Shape, area, shapes};
use super::{PICTURE, joined};
use crate::screen::View;
use filmcraft_engine::{EngineError, Job, JobKind, Session};
use filmcraft_export::{Progress, Report};
use filmcraft_media::{FrameRequest, SharedSource};
use filmcraft_project::{ClipId, ItemId, Keyframe, Mask, MaskMode, MaskPath, Param, TrackItem};
use filmcraft_render::SourceProvider;
use filmcraft_time::Tick;
use image::imageops::{FilterType, resize};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// Masks Object Mask makes are called this, with a number when there are several objects.
pub const NAME: &str = "Object";
pub const HOLE: &str = ", hole";
/// Pictures read at once when going backward, as files are made to be read forward.
const BACK: usize = 16;
/// Twenty minutes at 30 frames a second. That many keyframes are as much as a project can carry.
const MOST_FRAMES: usize = 36_000;
const GONE: &str = "That clip is gone.";

/// The masks that are one object together.
#[derive(Clone, PartialEq)]
pub struct Group {
    pub effect: usize,
    pub masks: Vec<usize>,
    names: Vec<String>,
}
fn base(name: &str) -> &str {
    name.strip_suffix(HOLE).unwrap_or(name)
}
impl Group {
    /// Those with the same name, if Object Mask made them, or just the one that was asked for.
    pub fn of(item: &TrackItem, params: &Value) -> Result<Self, String> {
        let effect = params["effect"].as_u64().ok_or("effect is required.")? as usize;
        let first = params["mask"].as_u64().unwrap_or(0) as usize;
        let on = item.effects.get(effect).ok_or("That effect is gone.")?;
        Self::among(&on.masks, effect, first)
    }
    fn among(masks: &[Mask], effect: usize, first: usize) -> Result<Self, String> {
        let named = masks.get(first).ok_or("That mask is gone.")?;
        let whole = base(&named.name);
        let together = |(i, m): &(usize, &Mask)| {
            *i == first || (whole.starts_with(NAME) && base(&m.name) == whole)
        };
        let all: Vec<(usize, &Mask)> = masks.iter().enumerate().filter(together).collect();
        Ok(Self {
            effect,
            masks: all.iter().map(|(i, _)| *i).collect(),
            names: all.iter().map(|(_, m)| m.name.clone()).collect(),
        })
    }
    fn name(&self) -> &str {
        base(&self.names[0])
    }
    /// A mask the user drew keeps being one mask.
    fn alone(&self) -> bool {
        !self.name().starts_with(NAME)
    }
    fn hole(&self, index: usize) -> bool {
        self.names[index].ends_with(HOLE)
    }
    fn on<'a>(&'a self, item: &'a TrackItem) -> impl Iterator<Item = &'a Mask> {
        let on = item.effects.get(self.effect);
        self.masks.iter().filter_map(move |i| on?.masks.get(*i))
    }
    fn paths(&self, item: &TrackItem, time: Tick) -> Vec<MaskPath> {
        self.on(item).map(|m| m.path_at(time)).collect()
    }
    /// Those of these shapes that are there, and which of them are holes.
    fn seen(&self, paths: Vec<MaskPath>, size: (f64, f64)) -> Vec<(MaskPath, bool)> {
        let all = paths.into_iter().enumerate();
        let all = all.map(|(i, path)| (path, self.hole(i)));
        all.filter(|(p, _)| p.vertices.len() >= 3 && !is_away(p, size))
            .collect()
    }
    pub fn there(&self, item: &TrackItem, time: Tick, size: (f64, f64)) -> Vec<(MaskPath, bool)> {
        self.seen(self.paths(item, time), size)
    }
}
/// A name for the masks of another object on the same effect.
pub fn free_name(masks: &[Mask]) -> String {
    let taken = |name: &String| masks.iter().any(|m| base(&m.name) == name);
    let numbered = (2..).map(|n| format!("{NAME} {n}"));
    let mut all = std::iter::once(NAME.to_owned()).chain(numbered);
    all.find(|name| !taken(name)).unwrap_or_default()
}

/// A moment of the edit, the time keyframes have then, and that of the picture it shows.
#[derive(Clone, Copy)]
struct Moment {
    at: Tick,
    inner: Tick,
    shown: Tick,
}
/// What is followed, as it was when it began.
struct Work {
    view: View,
    clip: ClipId,
    item: ItemId,
    group: Group,
    paths: Vec<MaskPath>,
    /// The same with all their keyframes, and the document they are in.
    was: Vec<Param>,
    epoch: u64,
    start: Moment,
    /// Away from the start, later and earlier in the edit.
    ways: Vec<Vec<Moment>>,
    size: (f64, f64),
}
fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}
/// How long a frame of the edit is, and how many of them a clip has.
pub fn frames_of(view: &View, item: &TrackItem) -> Result<(Tick, usize), String> {
    let q = view.project.sequence(view.sequence);
    let q = q.ok_or("There is no sequence yet.")?;
    let step = q.settings.frame_rate.frame_duration();
    let count = (item.duration.0 as f64 / step.0.max(1) as f64).ceil();
    Ok((step, count.max(1.) as usize))
}
impl Work {
    fn of(view: View, epoch: u64, params: &Value) -> Result<Self, String> {
        let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
        let at = params["seconds"].as_f64().filter(|n| n.is_finite());
        let at = Tick::from_seconds_f64(at.ok_or("seconds is required.")?);
        let (item, _) = crate::media::moment_of(&view, clip, at)?;
        let q = view.project.sequence(view.sequence);
        let (track, placed) = q.and_then(|q| q.find_item(clip)).ok_or(GONE)?;
        let locked = q.and_then(|q| q.track(track)).filter(|t| t.locked);
        if let Some(track) = locked {
            return Err(format!("{} is locked.", track.name));
        }
        let group = Group::of(placed, params)?;
        let (step, count) = frames_of(&view, placed)?;
        let moment = |i: usize| {
            let at = (placed.start + Tick(step.0 * i as i64)).min(placed.end() - Tick(1));
            Moment {
                at,
                inner: placed.effect_time_at(at),
                shown: crate::media::shown_at(&view, placed, at),
            }
        };
        let now = ((at - placed.start).0 / step.0.max(1)) as usize;
        let now = now.min(count - 1);
        let start = moment(now);
        if count > 1 && moment(0).inner == moment(count - 1).inner {
            return Err("This clip stands still, so there is nothing to follow.".into());
        }
        let later = || (now + 1..count).map(moment).collect::<Vec<_>>();
        let earlier = || (0..now).rev().map(moment).collect::<Vec<_>>();
        let mut ways = match params["direction"].as_str().unwrap_or("forward") {
            "forward" => vec![later()],
            "backward" => vec![earlier()],
            "both" => vec![later(), earlier()],
            _ => return Err("direction must be forward, backward or both.".into()),
        };
        ways.retain(|w| !w.is_empty());
        if ways.is_empty() {
            return Err("The clip has no more frames that way.".into());
        }
        if ways.iter().map(Vec::len).sum::<usize>() > MOST_FRAMES {
            return Err(
                "This is too long to follow at once. Cut the clip into parts first.".into(),
            );
        }
        let size = view.project.source_size(item).ok_or(PICTURE)?;
        let size = (f64::from(size.0), f64::from(size.1));
        let paths = group.paths(placed, start.inner);
        let seen = group.seen(paths.clone(), size);
        if keys::drawn(&seen, size).iter().sum::<f32>() < 4. {
            return Err(
                "The mask is empty here. Move the playhead to where it lies on the object.".into(),
            );
        }
        Ok(Self {
            clip,
            item,
            was: group.on(placed).map(|m| m.path.clone()).collect(),
            epoch,
            group,
            paths,
            start,
            ways,
            size,
            view,
        })
    }
    fn slots(&self) -> Vec<Slot> {
        let paths = self.paths.iter().enumerate();
        let slot = |(i, path): (usize, &MaskPath)| Slot {
            hole: self.group.hole(i),
            start: Some(path.clone()),
        };
        paths.map(slot).collect()
    }
    fn count(&self) -> usize {
        self.ways.iter().map(Vec::len).sum()
    }
    /// A reader of its own, so the monitor and the small pictures do not send it to and fro.
    fn reader(&self) -> Result<SharedSource, String> {
        let (project, services) = (self.view.project.clone(), self.view.services.clone());
        let pool = self.view.media.full_res_provider(project, services);
        let source = pool.own_sources().source(self.item);
        let source = source.ok_or("This clip has no file.")?;
        if source.info().video.is_none() || source.is_offline_slate() {
            return Err(PICTURE.into());
        }
        Ok(source)
    }
    /// Which frame of the file is shown. Slow motion shows each several times.
    fn frame_of(&self, moment: &Moment) -> i64 {
        let rate = self.view.project.item_rate(self.item);
        rate.frame_at(moment.shown)
    }
}

type Picture = Result<Vec<u8>, String>;
fn read(source: &SharedSource, time: Tick) -> Picture {
    let take = || source.video_frame(FrameRequest::full(time));
    let frame = filmcraft_media::cancel::with_background(true, take).map_err(|e| e.to_string())?;
    let whole = image::RgbaImage::from_raw(frame.width, frame.height, frame.to_rgba8().to_vec());
    let whole = whole.ok_or("The picture is incomplete.")?;
    let side = SIDE as u32;
    Ok(resize(&whole, side, side, FilterType::Triangle).into_raw())
}
/// Reads ahead while the model works. Ends when nobody takes the pictures any more.
fn read_ahead(run: &Run, source: &SharedSource, way: &[Moment], to: &SyncSender<Picture>) {
    let work = run.work;
    let mut times: Vec<Tick> = Vec::new();
    let mut last = work.frame_of(&work.start);
    for moment in way {
        let frame = work.frame_of(moment);
        if frame != last {
            times.push(moment.shown);
            last = frame;
        }
    }
    let back = times.len() > 1 && times[1] < times[0];
    for part in times.chunks(if back { BACK } else { 1 }) {
        let mut ready: Vec<Picture> = Vec::with_capacity(part.len());
        for time in part.iter().rev() {
            run.wait();
            if run.stopped() {
                return;
            }
            ready.push(read(source, *time));
        }
        while let Some(picture) = ready.pop() {
            let over = picture.is_err();
            if to.send(picture).is_err() || over {
                return;
            }
        }
    }
}

/// A picture as 16 by 16 colours, to see whether the next one shows something else.
fn glance(picture: &[u8]) -> Vec<f32> {
    const PARTS: usize = 16;
    let side = SIDE / PARTS;
    let mut all = vec![0f32; PARTS * PARTS * 3];
    for y in (4..SIDE).step_by(8) {
        for x in (4..SIDE).step_by(8) {
            let to = (y / side * PARTS + x / side) * 3;
            for (sum, v) in all[to..to + 3]
                .iter_mut()
                .zip(&picture[(y * SIDE + x) * 4..])
            {
                *sum += f32::from(*v) * 64. / (side * side) as f32;
            }
        }
    }
    all
}
/// Notices cuts. In film and drone shots the fastest movement changed a picture by 18, and cuts
/// changed it by 35 and more.
struct Cuts {
    last: Vec<f32>,
    usual: f32,
}
impl Cuts {
    fn from(picture: &[u8]) -> Self {
        let last = glance(picture);
        Self { last, usual: 1. }
    }
    fn is_one(&mut self, picture: &[u8]) -> bool {
        let now = glance(picture);
        let pairs = now.iter().zip(&self.last);
        let change = pairs.map(|(a, b)| (a - b).abs()).sum::<f32>() / now.len() as f32;
        let cut = change > 25. && change > self.usual * 3.;
        if !cut {
            self.usual = (self.usual * 0.7 + change * 0.3).max(1.);
        }
        self.last = now;
        cut
    }
}

/// Only one at a time: each needs a helper of its own.
static BUSY: AtomicBool = AtomicBool::new(false);
struct Turn;
impl Turn {
    fn take() -> Result<Self, String> {
        let free = BUSY.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire);
        let busy = "Another object is being followed. Wait for it, or stop it.";
        free.map(|_| Self).map_err(|_| busy.into())
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}

/// What became of the frames of one way, and why it ended before the last of them. The reason is
/// empty when the user stopped it.
struct Walked {
    walk: Walk,
    /// Whether the object was in the picture, for each frame.
    seen: Vec<(Tick, bool)>,
    /// When another shot begins.
    cuts: Vec<Tick>,
    why: Option<String>,
}
struct Run<'a> {
    session: &'a Mutex<Session>,
    work: &'a Work,
    job: &'a Progress,
    rolling: &'a AtomicUsize,
}
impl Run<'_> {
    fn stopped(&self) -> bool {
        self.job.cancel.load(Ordering::Relaxed)
    }
    /// There is no use in going on when another project is open. Looks only when that is free.
    fn check(&self) {
        let other = self.session.try_lock();
        if other.is_ok_and(|s| s.document_epoch != self.work.epoch) {
            self.job.cancel.store(true, Ordering::Relaxed);
        }
    }
    /// Playback comes first.
    fn wait(&self) {
        while self.rolling.load(Ordering::Acquire) > 0 && !self.stopped() {
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    fn look(&self, model: &mut Model, picture: &[u8]) -> Result<Vec<Shape>, String> {
        let step = model.next(picture)?;
        if !step.there {
            return Ok(Vec::new());
        }
        let found = shapes(&step.grid, &[], self.work.size);
        if !self.work.group.alone() {
            return Ok(found);
        }
        let size = |s: &Shape| area(&s.line).abs();
        let whole = found.into_iter().filter(|s| !s.hole);
        let largest = whole.max_by(|a, b| size(a).total_cmp(&size(b)));
        Ok(largest.into_iter().collect())
    }
    fn walk(
        &self,
        model: &mut Model,
        first: &[u8],
        slots: Vec<Slot>,
        way: &[Moment],
        done: usize,
    ) -> Walked {
        let work = self.work;
        let begin = work.group.seen(work.paths.clone(), work.size);
        let picture = work.frame_of(&work.start);
        let mut walked = Walked {
            walk: Walk::from(slots, work.start.inner, picture, work.size),
            seen: Vec::with_capacity(way.len()),
            cuts: Vec::new(),
            why: None,
        };
        let mut shots = Cuts::from(first);
        let ready = model.start(first, &keys::drawn(&begin, work.size));
        let source = match ready.and_then(|()| work.reader()) {
            Ok(source) => source,
            Err(why) => {
                walked.why = Some(why);
                return walked;
            }
        };
        let total = work.count();
        let Walked {
            walk, seen, cuts, ..
        } = &mut walked;
        let why = std::thread::scope(|scope| {
            // Its end here is gone when this is over, which ends the reading.
            let (to, from) = sync_channel::<Picture>(2);
            scope.spawn(move || read_ahead(self, &source, way, &to));
            let mut last = (picture, true);
            let mut before = work.start.at;
            for (i, moment) in way.iter().enumerate() {
                self.wait();
                self.check();
                if self.stopped() {
                    return Some(String::new());
                }
                let shown = work.frame_of(moment);
                let (mut found, mut cut) = (Vec::new(), false);
                if shown != last.0 {
                    let unread = || Err("The video could not be read.".into());
                    let picture = from.recv().unwrap_or_else(|_| unread());
                    cut = picture.as_ref().is_ok_and(|p| shots.is_one(p));
                    if cut {
                        // Going backward the shot begins with the frame before this one.
                        cuts.push(before.max(moment.at));
                    }
                    match picture.and_then(|p| self.look(model, &p)) {
                        Ok(shapes) => found = shapes,
                        Err(why) => return Some(why),
                    }
                    last = (shown, !found.is_empty());
                }
                walk.step(Frame {
                    time: moment.inner,
                    picture: shown,
                    cut,
                    shapes: found,
                });
                seen.push((moment.at, last.1));
                before = moment.at;
                let now = done + i + 1;
                self.job.done.store(now as u64, Ordering::Relaxed);
                *lock(&self.job.status) = format!("Frame {now} of {total}");
            }
            None
        });
        walked.why = why;
        walked
    }
}

/// `1:02.4`, as the timeline shows it.
fn clock(at: Tick) -> String {
    let tenths = (at.seconds() * 10.).round() as i64;
    let (minutes, rest) = (tenths / 600, tenths % 600);
    format!("{minutes}:{:02}.{}", rest / 10, rest % 10)
}
/// From when to when nothing was seen, for moments and whether it was seen then.
fn gaps(mut all: Vec<(Tick, bool)>) -> Vec<(Tick, Tick)> {
    all.sort_by_key(|a| a.0);
    let mut gaps: Vec<(Tick, Tick)> = Vec::new();
    let mut before = true;
    for (i, (at, seen)) in all.iter().enumerate() {
        let until = all.get(i + 1).map_or(*at, |n| n.0);
        match gaps.last_mut() {
            Some(gap) if !seen && !before => gap.1 = until,
            _ if !seen => gaps.push((*at, until)),
            _ => {}
        }
        before = *seen;
    }
    gaps
}
fn told(work: &Work, walked: &[Walked]) -> String {
    let count: usize = walked.iter().map(|w| w.seen.len()).sum();
    let mut all = vec![(work.start.at, true)];
    all.extend(walked.iter().flat_map(|w| &w.seen));
    let gaps = gaps(all);
    let mut text = match walked.iter().find_map(|w| w.why.as_ref()) {
        None => "Followed the object.".to_owned(),
        Some(why) if why.is_empty() => format!("Stopped. {count} frames are kept."),
        Some(why) => format!("Stopped after {count} frames, which are kept. {why}"),
    };
    if !gaps.is_empty() {
        let some = |g: &(Tick, Tick)| format!("{} to {}", clock(g.0), clock(g.1));
        let shown: Vec<String> = gaps.iter().take(3).map(some).collect();
        text += &format!(" It is not in the picture from {}", shown.join(", "));
        text += if gaps.len() > 3 { " and later." } else { "." };
    }
    let mut cuts: Vec<Tick> = walked.iter().flat_map(|w| w.cuts.clone()).collect();
    cuts.sort_unstable();
    if !cuts.is_empty() {
        let shown: Vec<String> = cuts.iter().take(4).map(|c| clock(*c)).collect();
        let more = if cuts.len() > 4 { " and later" } else { "" };
        let when = shown.join(", ");
        text += &format!(" Another shot begins at {when}{more}: check the mask there.");
    }
    text
}

type Made = (Vec<Slot>, Vec<Vec<Keyframe>>);
/// Puts the ways together. Later in the edit is earlier in the file when a clip is reversed.
fn make(work: &Work, walked: Vec<Walked>) -> Made {
    let start = work.start.inner;
    let goes_back = |way: &[Moment]| way.iter().any(|m| m.inner < start);
    let (mut before, mut after) = (None, None);
    for (way, walked) in work.ways.iter().zip(walked) {
        if goes_back(way) {
            before = Some(walked.walk);
        } else {
            after = Some(walked.walk);
        }
    }
    let picture = work.frame_of(&work.start);
    let none = |slots: &[Slot]| Walk::from(slots.to_vec(), start, picture, work.size);
    match (before, after) {
        (Some(before), Some(after)) => keys::lay(before, after),
        (Some(before), None) => {
            let after = none(&before.slots);
            keys::lay(before, after)
        }
        (None, after) => {
            let after = after.unwrap_or_else(|| none(&work.slots()));
            keys::lay(none(&after.slots), after)
        }
    }
}
/// Writes the keyframes, as one undo step.
fn write(s: &mut Session, work: &Work, (slots, made): Made) -> Result<(), String> {
    // Somebody may have gone on editing, or opened another project in which the same numbers mean
    // something else.
    if s.document_epoch != work.epoch {
        return Err("Another project was opened, so nothing was written.".into());
    }
    let now = View::of(s).ok_or("There is no sequence yet.")?;
    let q = now.project.sequence(work.view.sequence);
    let (track, item) = q.and_then(|q| q.find_item(work.clip)).ok_or(GONE)?;
    if q.and_then(|q| q.track(track)).is_some_and(|t| t.locked) {
        return Err("The track of this clip is locked.".into());
    }
    // The file itself, also behind a subclip, and what was last read of it: it may have been
    // replaced in its place.
    let file = |v: &View| {
        let media = v.project.resolve_media(work.item);
        media.map(|(id, m, _)| (id, m.media.clone(), m.identity, m.last_read.clone()))
    };
    let first = json!({"effect": work.group.effect, "mask": work.group.masks[0]});
    let same = item.item == work.item
        && file(&now) == file(&work.view)
        && Group::of(item, &first).as_ref() == Ok(&work.group)
        && work.group.on(item).map(|m| &m.path).eq(&work.was);
    if !same {
        return Err(
            "The mask was changed while its object was followed, so nothing was written.".into(),
        );
    }
    let (clip, sequence, group) = (work.clip, work.view.sequence, &work.group);
    s.edit("Follow object", |project, _| {
        let gone = || EngineError::Other(GONE.into());
        let q = project.sequence_mut(sequence).ok_or_else(gone)?;
        let (_, item) = q.find_item_mut(clip).ok_or_else(gone)?;
        let on = item.effects.get_mut(group.effect).ok_or_else(gone)?;
        let like = on.masks.get(group.masks[0]).cloned().ok_or_else(gone)?;
        for (j, made) in made.into_iter().enumerate() {
            let index = match group.masks.get(j) {
                Some(index) => *index,
                None => {
                    on.masks
                        .push(another(&like, group, slots[j].hole, work.size));
                    on.masks.len() - 1
                }
            };
            let mask = on.masks.get_mut(index).ok_or_else(gone)?;
            replace(&mut mask.path, made, Some(work.start.inner));
        }
        Ok(())
    })
    .map_err(|e| e.to_string())
}
/// A mask for a piece or a hole there was no mask for, like the first one of the object.
fn another(like: &Mask, group: &Group, hole: bool, size: (f64, f64)) -> Mask {
    // Which way round the whole object is, its first mask says.
    let (mode, inverted) = joined(hole, false, like.inverted);
    let name = if hole {
        format!("{}{HOLE}", group.name())
    } else {
        group.name().to_owned()
    };
    let mut mask = Mask::new(name, keys::away(size));
    mask.inverted = inverted;
    mask.mode = match like.mode {
        MaskMode::None => MaskMode::None,
        _ => MaskMode::from_name(mode).unwrap_or_default(),
    };
    mask.feather = like.feather.clone();
    mask.opacity = like.opacity.clone();
    mask.expansion = like.expansion.clone();
    mask.fine = like.fine.clone();
    mask
}

fn run(
    session: &Mutex<Session>,
    work: &Work,
    job: &Progress,
    rolling: &AtomicUsize,
    folder: PathBuf,
) -> Result<(String, usize), String> {
    let run = Run {
        session,
        work,
        job,
        rolling,
    };
    run.wait();
    if run.stopped() {
        return Err("Stopped.".into());
    }
    let first = read(&work.reader()?, work.start.shown)?;
    let mut walked: Vec<Walked> = Vec::new();
    {
        // The helper ends with this.
        let mut model = Model::new(folder);
        let mut done = 0;
        for way in &work.ways {
            let slots = match walked.last() {
                Some(before) => before.walk.slots.clone(),
                None => work.slots(),
            };
            walked.push(run.walk(&mut model, &first, slots, way, done));
            done += way.len();
            if walked.iter().any(|w| w.why.is_some()) {
                break;
            }
        }
    }
    let count = walked.iter().map(|w| w.seen.len()).sum();
    if count == 0 {
        let why = walked.into_iter().find_map(|w| w.why).unwrap_or_default();
        return Err(if why.is_empty() {
            "Stopped.".into()
        } else {
            why
        });
    }
    let text = told(work, &walked);
    let made = make(work, walked);
    write(&mut lock(session), work, made)?;
    Ok((text, count))
}
/// Begins to follow, and gives the number of the job.
pub fn start(
    session: &Arc<Mutex<Session>>,
    rolling: &Arc<AtomicUsize>,
    folder: PathBuf,
    params: &Value,
) -> Result<Value, String> {
    let (view, epoch) = {
        let s = lock(session);
        (View::of(&s), s.document_epoch)
    };
    let work = Work::of(view.ok_or("There is no sequence yet.")?, epoch, params)?;
    // The picture can go along with the object as soon as it is known where that is.
    let zoom = match &params["zoom"] {
        Value::Null => None,
        zoom => Some(super::attach::zoom_of(zoom)?),
    };
    if zoom.is_some() {
        let q = work.view.project.sequence(work.view.sequence);
        super::attach::is_uniform(q.and_then(|q| q.find_item(work.clip)).ok_or(GONE)?.1)?;
    }
    let turn = Turn::take()?;
    let frames = work.count();
    let (id, progress, result) = {
        let mut s = lock(session);
        let id = s.next_job_id();
        let job = Job::new(id, format!("Track {}", work.group.name()), JobKind::Other);
        job.progress.total.store(frames as u64, Ordering::Relaxed);
        let both = (job.progress.clone(), job.result.clone());
        s.jobs.push(job);
        (id, both.0, both.1)
    };
    let (session, rolling) = (session.clone(), rolling.clone());
    std::thread::spawn(move || {
        let begun = Instant::now();
        let all = || run(&session, &work, &progress, &rolling, folder);
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(all));
        let done = done.unwrap_or_else(|_| Err("This object could not be followed.".into()));
        drop(turn);
        let mut text = match &done {
            Ok((text, _)) | Err(text) => text.clone(),
        };
        // Whoever stopped it half-way does not want the rest either.
        if let Some(zoom) = zoom
            && done.is_ok()
            && !progress.cancel.load(Ordering::Relaxed)
        {
            let at = json!({"clip": work.clip.0, "effect": work.group.effect,
                "mask": work.group.masks[0], "zoom": zoom});
            text += &match super::attach::center_in(&session, &at, Some(work.view.sequence)) {
                Ok(_) => " The picture goes along with it.".to_owned(),
                Err(why) => format!(" The picture does not go along: {why}"),
            };
        }
        lock(&progress.status).clone_from(&text);
        let mut s = lock(&session);
        if done.is_ok() || progress.cancel.load(Ordering::Relaxed) {
            s.toast(text);
        } else {
            s.error_toast("object.follow", text);
        }
        progress.finished.store(true, Ordering::Relaxed);
        *lock(&result) = Some(done.map(|(_, frames)| Report {
            frames: frames as u64,
            seconds: begun.elapsed().as_secs_f64(),
            ..Default::default()
        }));
    });
    Ok(json!({"job": id, "frames": frames}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn masks_of_one_object_belong_together() {
        let mask = |name: &str| Mask::new(name, MaskPath::default());
        let masks = ["Object", "Object, hole", "Object 2", "Mask (1)", "Object"].map(mask);
        assert_eq!(free_name(&masks), "Object 3");
        assert_eq!(free_name(&masks[3..4]), "Object");
        let group = |first: usize| Group::among(&masks, 0, first).unwrap();
        assert_eq!(group(1).masks, [0, 1, 4]);
        assert!(group(1).hole(1) && !group(1).hole(2) && !group(1).alone());
        assert_eq!(group(2).masks, [2]);
        assert_eq!(group(3).masks, [3]);
        assert!(group(3).alone());
        assert!(Group::among(&masks, 0, 5).is_err());
    }
    #[test]
    fn a_cut_is_noticed_and_movement_is_not() {
        let picture = |shift: usize, other: bool| -> Vec<u8> {
            let all = (0..SIDE * SIDE).flat_map(|i| {
                let (x, y) = (i % SIDE + shift, i / SIDE);
                let v = if other {
                    y / 5
                } else {
                    (x / 200 % 2) * 120 + 40
                };
                [v as u8, v as u8, (v / 2) as u8, 255]
            });
            all.collect()
        };
        let mut cuts = Cuts::from(&picture(0, false));
        for i in 1..8 {
            assert!(!cuts.is_one(&picture(i * 12, false)), "{i}");
        }
        assert!(cuts.is_one(&picture(0, true)));
        assert!(!cuts.is_one(&picture(0, true)));
        assert!(cuts.is_one(&picture(0, false)));
    }
    #[test]
    fn the_time_it_was_not_seen_is_told() {
        let at = |n: i64| Tick::from_seconds_f64(n as f64 * 0.1);
        let all = |seen: &[i64]| (0..10).map(|i| (at(i), seen.contains(&i))).collect();
        assert!(gaps(all(&[0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).is_empty());
        assert_eq!(gaps(all(&[0, 1, 5, 6])), [(at(2), at(5)), (at(7), at(9))]);
        assert_eq!(clock(Tick::from_seconds_f64(62.44)), "1:02.4");
        assert_eq!(clock(Tick::from_seconds_f64(59.97)), "1:00.0");
    }
}
