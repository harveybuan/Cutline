//! Makes the picture of a clip 2 or 4 times as large: a new file beside the edit, which only this
//! clip shows. For the project the picture stays as large as it was, and only has more in it. So
//! the clip's place, effects and masks are untouched, whatever is changed later.
pub mod film;
pub mod picture;
pub mod steady;

use crate::object::model::Model;
use crate::rasterize::{Reserved, beyond, free_bytes, reserve};
use crate::screen::View;
use film::{Brake, Film, How, Read, Shown, finish, raw, tiles};
use filmcraft_color::ColorSpace;
use filmcraft_engine::{EngineError, Job, JobKind, Session, commands};
use filmcraft_export::{ExportSettings, Format, Progress, Report};
use filmcraft_frame::PixelData;
use filmcraft_media::{FrameRequest, MediaKind, SharedSource};
use filmcraft_project::{
    BinEntry, ClipId, EffectInstance, FileStamp, ItemId, ItemKind, MediaClip, MediaRef, ParamValue,
    Project, SequenceSettings, TrackItem, TrackKind,
};
use filmcraft_render::SourceProvider;
use filmcraft_render::vfx::clip_key;
use filmcraft_time::{Tick, TimeRange};
use picture::Picture;
use serde_json::{Value, json};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::{Duration, Instant};
use steady::Steady;

/// On the larger file: where its clip came from, and how large the picture is for the project.
const LARGER: &str = "Cutline Larger";
/// What the page cannot set on a file by itself.
pub const MARKS: [&str; 1] = [LARGER];
const GONE: &str = "That clip is gone.";
const NO_PICTURE: &str = "This clip has no picture.";
const STOPPED: &str = "Stopped. The clip is as it was.";
const FOLDER: &str = "Upscaled";
/// Seconds before and after what the clip shows, to trim it a little later.
const SPARE: f64 = 1.;
/// Points of the largest picture that is made: 4 times 720p, or 2 times 1440p.
const MOST: usize = 17_000_000;
/// Bytes a film takes for each point of a frame: ProRes 422, and 4444 with transparency.
const BYTES: [f64; 2] = [0.3, 0.7];
/// What the disk keeps free.
const ROOM: f64 = 1e9;
/// Seconds for a tile in the model, and for a million large points in the rest, until it is known
/// better.
const TILE_TIME: f64 = 0.04;
const POINT_TIME: f64 = 0.03;

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}
fn how(params: &Value) -> Result<How, String> {
    let times = match params["times"].as_u64() {
        None | Some(2) => 2,
        Some(4) => 4,
        _ => return Err("times must be 2 or 4.".into()),
    };
    let model = match params["way"].as_str() {
        None | Some("model") => true,
        Some("fast") => false,
        _ => return Err("way must be model or fast.".into()),
    };
    let strength = params["strength"].as_f64().unwrap_or(100.);
    if !(0. ..=100.).contains(&strength) {
        return Err("strength must be from 0 to 100.".into());
    }
    Ok(How {
        times,
        model,
        strength: strength as f32 / 100.,
    })
}
/// The file a clip shows, as it is read for this.
struct Subject {
    clip: ClipId,
    item: TrackItem,
    media: MediaClip,
    /// It knows afterwards whether something else had to be shown for a frame.
    sources: Arc<filmcraft_engine::media_pool::PoolProvider>,
    watch: crate::chroma::Watch,
    source: SharedSource,
    /// What the project takes for the size of the picture.
    size: (u32, u32),
    still: bool,
}
impl Subject {
    fn of(view: &View, params: &Value) -> Result<Self, String> {
        let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
        let q = view.project.sequence(view.sequence).ok_or(GONE)?;
        let (track, item) = q.find_item(clip).ok_or(GONE)?;
        if q.track(track).is_none_or(|t| t.kind != TrackKind::Video) {
            return Err(NO_PICTURE.into());
        }
        let project = &view.project;
        if let Some(ItemKind::Sequence(_)) = project.item(item.item).map(|i| &i.kind) {
            return Err("This is a nest. Open it and make the clips in it larger.".into());
        }
        let found = project.resolve_media(item.item);
        let (id, media, _) = found.ok_or(
            "Titles, graphics and adjustment layers are sharp at any size already, so there is nothing to make larger.",
        )?;
        let marked = project
            .item(id)
            .is_some_and(|i| i.metadata.contains_key(LARGER));
        if marked {
            return Err("This clip was made larger already. Bring the original back first.".into());
        }
        let kind = media.info.kind;
        if kind == MediaKind::AudioOnly {
            return Err(NO_PICTURE.into());
        }
        if kind == MediaKind::Synthetic {
            return Err(
                "This picture is drawn by Cutline at any size, so there is nothing to make larger."
                    .into(),
            );
        }
        let size = project.source_size(item.item).ok_or(NO_PICTURE)?;
        let sources = view
            .media
            .full_res_provider(project.clone(), view.services.clone());
        let sources = Arc::new(sources.own_sources().recording());
        let source = sources
            .source(item.item)
            .filter(|s| !s.is_offline_slate() && s.info().video.is_some())
            .ok_or("The file of this clip is not available.")?;
        Ok(Self {
            clip,
            item: item.clone(),
            media: media.clone(),
            sources,
            watch: crate::chroma::Watch::new(std::iter::once(&media.media), true),
            source,
            size,
            still: kind == MediaKind::Still,
        })
    }
    /// The first frame that is made larger, and how many there are.
    fn frames(&self, view: &View) -> (i64, i64) {
        if self.still {
            return (0, 1);
        }
        let rate = self.source.info().frame_rate();
        let (from, to) = needed(view, &self.item);
        let (from, to) = match self.item.frame_hold {
            Some(_) => (from, to),
            None => {
                let spare = Tick::from_seconds_f64(SPARE);
                (from - spare, to + spare)
            }
        };
        let last = rate.frame_at(self.source.info().duration - Tick(1)).max(0);
        let first = rate.frame_at(from.max(Tick::ZERO)).clamp(0, last);
        let end = rate.frame_at(to - Tick(1)).clamp(first, last);
        (first, end - first + 1)
    }
    fn first_frame(&self, at: Tick) -> Result<Arc<filmcraft_frame::VideoFrame>, String> {
        let read = || self.source.video_frame(FrameRequest::full(at));
        let frame = filmcraft_media::cancel::with_background(true, read);
        let frame = frame.map_err(|e| format!("The picture could not be read: {e}"))?;
        self.sound()?;
        Ok(frame)
    }
    /// FilmCraft shows a card for frames it cannot read, which must not become a part of a film.
    fn sound(&self) -> Result<(), String> {
        if self.sources.offline_used().is_empty() && !self.watch.damaged() {
            return Ok(());
        }
        Err("A part of this file cannot be read.".into())
    }
}
/// From when to when a clip shows its file, with its transitions and with effects that look at other
/// times. Neither ends where the file does.
fn needed(view: &View, item: &TrackItem) -> (Tick, Tick) {
    if let Some(held) = item.frame_hold {
        return (held, held + Tick(1));
    }
    let (before, after) = beyond(&view.project, view, item);
    let (back, on) = reach(&item.effects, before > Tick::ZERO);
    let (before, after) = (before + back, after + on);
    let (early, late) = if item.reverse {
        (after, before)
    } else {
        (before, after)
    };
    let of_file = |t: Tick| Tick((t.0 as f64 * item.speed.abs()).round() as i64);
    (
        item.source_in - of_file(early),
        item.source_out() + of_file(late),
    )
}
/// How far back and ahead of the picture that is shown effects look for others.
fn reach(effects: &[EffectInstance], transition: bool) -> (Tick, Tick) {
    let (mut back, mut on) = (0f64, 0f64);
    for e in effects.iter().filter(|e| e.enabled) {
        // The lowest and the highest value of a setting.
        let ends = |name: &str| {
            let param = e.params.get(name);
            let all = param.into_iter().flat_map(|p| {
                let keys = p.keyframes.iter().map(|k| &k.value);
                std::iter::once(&p.value).chain(keys)
            });
            let all = all.filter_map(ParamValue::as_f64);
            all.fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)))
        };
        match e.effect.as_str() {
            "echo" => {
                let ((first, last), (_, count)) = (ends("time"), ends("count"));
                let count = count.clamp(0., 30.);
                back = back.max(-first * count);
                on = on.max(last * count);
            }
            // It holds a picture for this long, counted from where the clip begins. Only a
            // transition shows what is before that.
            "posterize_time" if transition => back = back.max(1. / ends("rate").0.max(0.01)),
            _ => {}
        }
    }
    (Tick::from_seconds_f64(back), Tick::from_seconds_f64(on))
}
/// The size of the file and when it was written, to see whether somebody writes it again.
fn written_at(media: &MediaClip) -> Option<FileStamp> {
    let MediaRef::File { path } = &media.media else {
        return None;
    };
    let now = std::fs::metadata(path).ok()?;
    Some(FileStamp::new(now.len(), now.modified().ok()?))
}
/// Pictures that keep light itself can be brighter than white, which the larger file cannot hold.
/// The others are drawn as sRGB, whatever they were.
fn space_of(found: ColorSpace, frame: &filmcraft_frame::VideoFrame) -> Result<ColorSpace, String> {
    let PixelData::RgbaF32(light) = &frame.data else {
        return Ok(found);
    };
    let plain = [ColorSpace::Srgb, ColorSpace::Rec709, ColorSpace::Linear709].contains(&found);
    if plain && light.iter().all(|v| (-0.001..=1.001).contains(v)) {
        return Ok(ColorSpace::Srgb);
    }
    Err("This picture holds more light than a screen shows, as EXR and HDR files do. Making those larger is not possible yet.".into())
}
fn fits(w: u32, h: u32, how: How) -> Result<(), String> {
    let all = w as usize * h as usize * how.times * how.times;
    if all <= MOST {
        return Ok(());
    }
    let less = how.times == 4 && all / 4 <= MOST;
    Err(format!(
        "{w} by {h} is too large to be made {} times as large. {}",
        how.times,
        if less {
            "Choose 2 times."
        } else {
            "It is sharp enough for a 4K edit as it is."
        }
    ))
}

/// How long the work took the last time, for the next guess.
struct Pace {
    tile: f64,
    points: f64,
}
static PACE: Mutex<Pace> = Mutex::new(Pace {
    tile: TILE_TIME,
    points: POINT_TIME,
});
fn guess(w: usize, h: usize, how: How, frames: i64) -> f64 {
    let pace = lock(&PACE);
    let points = (w * h * how.times * how.times) as f64 / 1e6 * pace.points;
    // Both go on side by side.
    (tiles(w, h, how) as f64 * pace.tile).max(points) * frames as f64 * 1.15
}

/// The size of the part that is shown before the work begins, and what is read around it.
const PART: (usize, usize) = (1040, 368);
const AROUND: usize = 32;
/// For looking only. It has a helper program of its own, which rests when nobody looks.
static LOOKER: LazyLock<Mutex<Model>> =
    LazyLock::new(|| Mutex::new(Model::new(crate::object::folder())));
/// Called now and then. Does nothing while somebody looks.
pub fn tidy() {
    if let Ok(mut model) = LOOKER.try_lock() {
        model.tidy();
    }
}
fn cut(p: &Picture, x: usize, y: usize, w: usize, h: usize) -> Picture {
    let one = |from: &Vec<f32>| -> Vec<f32> {
        (y..y + h)
            .flat_map(|row| from[row * p.w + x..][..w].iter().copied())
            .collect()
    };
    Picture {
        w,
        h,
        rgb: p.rgb.each_ref().map(one),
        alpha: p.alpha.as_ref().map(one),
    }
}
fn jpeg(p: &Picture) -> Result<Value, String> {
    let byte = |v: f32| (v * 255. + 0.5) as u8;
    let point = |i: usize| {
        let clear = p.alpha.as_ref().map_or(1., |a| a[i]);
        p.rgb.each_ref().map(|c| byte(c[i].clamp(0., 1.) * clear))
    };
    crate::media::jpeg(p.w, p.h, (0..p.w * p.h).flat_map(point).collect())
}
/// The whole picture at the size of a stamp, to choose a part of it.
fn stamp(p: &Picture) -> Picture {
    let n = p.w.div_ceil(176).max(p.h.div_ceil(176)).max(1);
    let (w, h) = ((p.w / n).max(1), (p.h / n).max(1));
    let one = |from: &Vec<f32>| -> Vec<f32> {
        let mean = |i: usize| {
            let (x, y) = (i % w * n, i / w * n);
            let rows = (y..(y + n).min(p.h)).flat_map(|y| &from[y * p.w..][x..(x + n).min(p.w)]);
            let (sum, count) = rows.fold((0., 0.), |(s, c), v| (s + v, c + 1.));
            sum / count
        };
        (0..w * h).map(mean).collect()
    };
    Picture {
        w,
        h,
        rgb: p.rgb.each_ref().map(one),
        alpha: p.alpha.as_ref().map(one),
    }
}
/// A part of the picture before and after, and what the whole would take.
pub fn look(view: &View, params: &Value) -> Result<Value, String> {
    let how = how(params)?;
    let subject = Subject::of(view, params)?;
    let at = params["seconds"].as_f64().filter(|s| s.is_finite());
    let at = Tick::from_seconds_f64(at.ok_or("seconds is required.")?);
    let item = &subject.item;
    let at = at.clamp(item.start, Tick(item.end().0 - 1));
    let frame = subject.first_frame(crate::media::shown_at(view, item, at))?;
    fits(frame.width, frame.height, how)?;
    let all = picture::read(&frame)?;
    let (n, mut model) = (how.times, lock(&LOOKER));
    let (w, h) = ((PART.0 / n).min(all.w), (PART.1 / n).min(all.h));
    let middle = |name: &str, all: usize, part: usize| {
        let at = params[name].as_f64().filter(|v| v.is_finite());
        let at = at.unwrap_or(0.5).clamp(0., 1.) * all as f64;
        (at as usize).saturating_sub(part / 2).min(all - part)
    };
    let (x, y) = (middle("x", all.w, w), middle("y", all.h, h));
    let (x0, y0) = (x.saturating_sub(AROUND), y.saturating_sub(AROUND));
    let (x1, y1) = ((x + w + AROUND).min(all.w), (y + h + AROUND).min(all.h));
    let some = cut(&all, x0, y0, x1 - x0, y1 - y0);
    let some_alpha = some.alpha.clone();
    let count = tiles(some.w, some.h, how);
    let begun = Instant::now();
    let raw = raw(&mut model, some, how, &|| false)?;
    if count > 0 {
        // The first one may have had to start the model.
        let took = begun.elapsed().as_secs_f64() / count as f64;
        let mut pace = lock(&PACE);
        pace.tile = pace.tile.min(took.max(0.01));
    }
    let (made, plain) = finish(raw, how, &mut Steady::default());
    let plain = Picture {
        rgb: plain,
        alpha: some_alpha.map(|a| picture::enlarged(&a, x1 - x0, y1 - y0, n)),
        ..made.clone()
    };
    let inner = |p: &Picture| cut(p, (x - x0) * n, (y - y0) * n, w * n, h * n);
    let (first, frames) = subject.frames(view);
    let points = (all.w * all.h * n * n) as f64;
    let clear = all.alpha.is_some();
    Ok(json!({
        "whole": jpeg(&stamp(&all))?, "before": jpeg(&inner(&plain))?, "after": jpeg(&inner(&made))?,
        "from": {"width": all.w, "height": all.h}, "to": {"width": all.w * n, "height": all.h * n},
        "part": [x as f64 / all.w as f64, y as f64 / all.h as f64, w as f64 / all.w as f64, h as f64 / all.h as f64],
        "still": subject.still, "first": first, "frames": frames, "item": subject.item.item.0,
        "seconds": guess(all.w, all.h, how, frames),
        "bytes": points * frames as f64 * if subject.still { 2.5 } else { BYTES[usize::from(clear)] },
    }))
}

/// A clip as it was when its larger film was begun.
struct Work {
    view: View,
    epoch: u64,
    subject: Subject,
    how: How,
    first: i64,
    count: i64,
    /// Of a frame in the file.
    size: (u32, u32),
    clear: bool,
    /// What the file says of its colours, before anybody chose another reading.
    space: ColorSpace,
    /// Of the file, when this was begun.
    stamp: Option<FileStamp>,
    to: Reserved,
}
impl Work {
    fn of(s: &Session, params: &Value) -> Result<Self, String> {
        let view = View::of(s).ok_or("There is no sequence yet.")?;
        let how = how(params)?;
        let subject = Subject::of(&view, params)?;
        let stamp = written_at(&subject.media);
        let seen = params["item"].as_u64();
        if seen.is_some_and(|id| id != subject.item.item.0) {
            return Err("The clip shows something else now. Look at it again first.".into());
        }
        let q = view.project.sequence(view.sequence).ok_or(GONE)?;
        let track = q.find_item(subject.clip).and_then(|(t, _)| q.track(t));
        if let Some(t) = track.filter(|t| t.locked) {
            return Err(format!("{} is locked.", t.name));
        }
        crate::exports::complete(s, &[subject.item.item])?;
        let (first, count) = subject.frames(&view);
        let rate = subject.source.info().frame_rate();
        let frame = subject.first_frame(rate.tick_of(first))?;
        let size = (frame.width, frame.height);
        fits(size.0, size.1, how)?;
        let clear = picture::read(&frame)?.alpha.is_some()
            || (subject.source.info().video.as_ref()).is_some_and(|v| v.has_alpha);
        let found = subject.media.interpret.color_space;
        let space = space_of(
            found.unwrap_or_else(|| ColorSpace::from_info(&frame.color)),
            &frame,
        )?;
        // Another reading may be chosen while the film is made. Its values are the same in any.
        let space = match &frame.data {
            PixelData::RgbaF32(_) => space,
            _ => ColorSpace::from_info(&frame.color),
        };
        let folder = s.path.as_deref().and_then(|p| Path::new(p).parent());
        let folder = folder.filter(|p| !p.as_os_str().is_empty());
        let data = filmcraft_engine::autosave::default_data_dir();
        let folder = folder.map(Path::to_owned).or(data);
        let folder = folder.ok_or("Save the project first.")?.join(FOLDER);
        std::fs::create_dir_all(&folder)
            .map_err(|e| format!("The folder for the film could not be made: {e}"))?;
        let points = f64::from(size.0) * f64::from(size.1) * (how.times * how.times) as f64;
        let needed = points * count as f64 * BYTES[usize::from(clear)];
        if free_bytes(&folder).is_some_and(|free| free < needed + ROOM) {
            return Err(format!(
                "There is not enough room on the disk: this takes about {:.1} GB.",
                needed / 1e9
            ));
        }
        let kind = if subject.still { "png" } else { "mov" };
        let stem = Path::new(&subject.item.name).file_stem();
        let stem = stem.map_or_else(
            || subject.item.name.clone(),
            |s| s.to_string_lossy().into_owned(),
        );
        Ok(Self {
            to: reserve(&folder, &format!("{stem} {}x", how.times), kind)?,
            epoch: s.document_epoch,
            subject,
            how,
            first,
            count,
            size,
            clear,
            space,
            stamp,
            view,
        })
    }
    fn run(&self, job: &Arc<Progress>, pause: &AtomicBool) -> Result<Report, String> {
        let mut model = Model::new(crate::object::folder());
        let done = if self.subject.still {
            self.picture(&mut model, job)
        } else {
            self.film(&mut model, job, pause)
        };
        match done {
            _ if job.cancel.load(Ordering::Relaxed) => Err(STOPPED.into()),
            Ok(report) => self.to.finish().map(|()| Report {
                path: self.to.path().to_string_lossy().into_owned(),
                ..report
            }),
            Err(why) => Err(why),
        }
    }
    fn picture(&self, model: &mut Model, job: &Progress) -> Result<Report, String> {
        job.total.store(1, Ordering::Relaxed);
        let frame = self.subject.first_frame(Tick::ZERO)?;
        let stop = || job.cancel.load(Ordering::Relaxed);
        let raw = raw(model, picture::read(&frame)?, self.how, &stop)?;
        let (made, _) = finish(raw, self.how, &mut Steady::default());
        let byte = |v: f32| (v.clamp(0., 1.) * 255. + 0.5) as u8;
        let [r, g, b] = &made.rgb;
        let clear = |i: usize| made.alpha.as_ref().map_or(255, |a| byte(a[i]));
        let rgba =
            (0..made.w * made.h).flat_map(|i| [byte(r[i]), byte(g[i]), byte(b[i]), clear(i)]);
        let file = filmcraft_export::encode_png(rgba.collect(), made.w as u32, made.h as u32);
        let file = file.map_err(|e| format!("The picture could not be made: {e}"))?;
        (&*self.to.film())
            .write_all(&file)
            .map_err(|e| format!("The picture could not be written: {e}"))?;
        job.done.store(1, Ordering::Relaxed);
        Ok(Report {
            frames: 1,
            bytes: file.len() as u64,
            ..Report::default()
        })
    }
    /// An edit with nothing in it but the large film, and the clip that shows it.
    fn alone(&self) -> Result<(Arc<Project>, ItemId, ItemId, TimeRange), String> {
        let rate = self.subject.source.info().frame_rate();
        let (w, h) = (
            self.size.0 * self.how.times as u32,
            self.size.1 * self.how.times as u32,
        );
        let mut project = (*self.view.project).clone();
        let (id, ..) = project.resolve_media(self.subject.item.item).ok_or(GONE)?;
        let long = rate.tick_of(self.count);
        if let Some(ItemKind::Media(m)) = project.item_mut(id).map(|i| &mut i.kind) {
            // Its values go into the film as they are.
            m.interpret = Default::default();
            m.info.duration = long;
            if let Some(v) = &mut m.info.video {
                (v.width, v.height, v.par, v.hdr) = (w, h, (1, 1), None);
                v.color = picture::film_color();
                v.has_alpha = self.clear;
            }
        }
        let settings = SequenceSettings {
            width: w,
            height: h,
            frame_rate: rate,
            ..SequenceSettings::default()
        };
        let sequence = project.new_sequence("Film", settings, 1, 0, None);
        let mut effects = filmcraft_project::effect::intrinsic_video();
        for e in &mut effects {
            filmcraft_project::resolve_auto_points(e, (w, h), (w, h));
        }
        let place = TrackItem {
            item: id,
            effects,
            start: Tick::ZERO,
            duration: long,
            source_in: Tick::ZERO,
            speed: 1.,
            reverse: false,
            enabled: true,
            link: None,
            group: None,
            markers: Vec::new(),
            frame_hold: None,
            hold_filters: false,
            scale_to_frame: false,
            multicam: None,
            graphic: None,
            field_options: None,
            time_interpolation: Default::default(),
            ..self.subject.item.clone()
        };
        let q = project.sequence_mut(sequence).ok_or(GONE)?;
        q.video_tracks.first_mut().ok_or(GONE)?.items.push(place);
        let all = TimeRange::new(Tick::ZERO, long);
        Ok((Arc::new(project), sequence, id, all))
    }
    fn film(
        &self,
        model: &mut Model,
        job: &Arc<Progress>,
        pause: &AtomicBool,
    ) -> Result<Report, String> {
        let (project, sequence, item, range) = self.alone()?;
        let info = project.item(item).and_then(|i| i.as_media());
        let info = info.ok_or(GONE)?.info.clone();
        let film = Arc::new(Film::new(info, self.count));
        let shown: SharedSource = Arc::new(Shown {
            film: film.clone(),
            stop: job.clone(),
        });
        let sources = |id: ItemId| (id == item).then(|| shown.clone());
        let settings = ExportSettings {
            format: Format::ProRes,
            prores_profile: if self.clear { "4444" } else { "standard" }.into(),
            alpha: self.clear,
            path: self.to.part().to_string_lossy().into_owned(),
            output_file: Some(self.to.film()),
            range: Some(range),
            include_audio: false,
            // The frames come one after the other, and are large.
            max_threads: 4,
            ..ExportSettings::default()
        };
        let read = Read {
            source: self.subject.source.clone(),
            first: self.first,
            size: self.size,
        };
        let brake = Brake {
            stop: &job.cancel,
            pause,
        };
        let done = std::thread::scope(|s| {
            s.spawn(|| {
                let make = || film.make(&read, model, self.how, &brake);
                let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(make));
                if made.is_err() {
                    film.fail("The film could not be made.".into());
                }
            });
            let write = || filmcraft_export::export(&project, sequence, &settings, &sources, job);
            let write = || filmcraft_export::on_own_threads(4, write);
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(write));
            film.close();
            done
        });
        if let Some(why) = film.wrong() {
            return Err(why);
        }
        self.subject.sound()?;
        match done {
            Ok(done) => done.map_err(|e| format!("The film could not be made: {e}")),
            Err(_) => Err("The film could not be made.".into()),
        }
    }
    /// Lets the clip show the larger file, as one undo step.
    fn take(&self, s: &mut Session, job: &Progress) -> Result<(), String> {
        if job.cancel.load(Ordering::Relaxed) {
            return Err(STOPPED.into());
        }
        if s.document_epoch != self.epoch {
            return Err("Another project was opened, so nothing was replaced.".into());
        }
        let now = View::of(s).ok_or(GONE)?;
        let (sequence, clip) = (self.view.sequence, self.subject.clip);
        let q = now.project.sequence(sequence).ok_or(GONE)?;
        let (track, item) = q.find_item(clip).ok_or(GONE)?;
        if q.track(track).is_some_and(|t| t.locked) {
            return Err("The track of this clip is locked.".into());
        }
        let rate = self.subject.source.info().frame_rate();
        let (from, end) = (
            rate.tick_of(self.first),
            rate.tick_of(self.first + self.count),
        );
        // It may have been moved, cut or given effects, which the larger picture does not mind.
        // A transition or an effect may show more of the file by now.
        let (first, last) = needed(&now, item);
        let whole = self.subject.source.info().duration;
        let inside = self.subject.still
            || (from <= first.max(Tick::ZERO).min(whole) && last.min(whole) <= end);
        let same = item.item == self.subject.item.item
            && now.project.resolve_media(item.item).is_some_and(|m| {
                let (now, was) = (m.1, &self.subject.media);
                now.media == was.media && now.interpret.raw == was.interpret.raw
            });
        if !same || !inside {
            return Err("The clip shows something else now, so it was not replaced.".into());
        }
        // A file that is away for now is the same one still.
        let written = |was: Option<FileStamp>, now: Option<FileStamp>| {
            was.zip(now).is_some_and(|(was, now)| was != now)
        };
        let read = |m: &MediaClip| m.last_read.as_ref().and_then(|r| r.stamp);
        let media = now.project.resolve_media(item.item).map(|m| m.1);
        if media.is_some_and(|m| {
            written(self.stamp, written_at(m)) || written(read(&self.subject.media), read(m))
        }) {
            return Err("The file of this clip was changed meanwhile, so it was not replaced. Make it larger again.".into());
        }
        let path = self.to.path().to_string_lossy().into_owned();
        let done = s.edit_group("Upscale", |s| {
            let made = commands::import_streamed(s, &path, None)?;
            s.edit("Upscale", |project, state| {
                let gone = || EngineError::Other(GONE.into());
                let (_, place) = project
                    .sequence_mut(sequence)
                    .and_then(|q| q.find_item_mut(clip))
                    .ok_or_else(gone)?;
                let from = if self.subject.still { Tick::ZERO } else { from };
                show(place, made, from);
                self.describe(project, made, from);
                let q = project.sequence(sequence).ok_or_else(gone)?;
                q.check().map_err(EngineError::Other)?;
                state.selection = vec![clip];
                Ok(())
            })
        });
        done.map_err(|e| e.to_string())
    }
    /// What the project has to know about the new file.
    fn describe(&self, project: &mut Project, made: ItemId, from: Tick) {
        let Some((id, was, _)) = project.resolve_media(self.subject.item.item) else {
            return;
        };
        let was = was.clone();
        let Some(item) = project.item_mut(made) else {
            return;
        };
        if let ItemKind::Media(m) = &mut item.kind {
            m.interpret.par = was.interpret.par;
            m.interpret.ignore_alpha = was.interpret.ignore_alpha;
            m.interpret.invert_alpha = was.interpret.invert_alpha;
            let own = if self.subject.still {
                ColorSpace::Srgb
            } else {
                ColorSpace::Rec709
            };
            let drawn = self.subject.still && self.space == own;
            let chosen = was.interpret.color_space.filter(|_| !drawn);
            let space = chosen.unwrap_or(self.space);
            m.interpret.color_space = (space != own).then_some(space);
            if let (Some(v), Some(old)) = (&mut m.info.video, &was.info.video) {
                (v.width, v.height) = self.subject.size;
                (v.par, v.hdr) = (old.par, old.hdr.clone());
            }
        }
        let path = match &was.media {
            MediaRef::File { path } => path.as_str(),
            _ => "",
        };
        // The clip may show a part of a file, which is another item than the file.
        let (size, times) = (self.subject.size, self.how.times as u32);
        let mark = json!({
            "item": self.subject.item.item.0, "file": id.0, "path": path, "from": from.0,
            // Numbers of items change when the edit is taken into another one. What the file is does not.
            "is": was.identity.map(|i| [json!(i.size), json!(format!("{:x}", i.fingerprint))]),
            "times": times, "size": [size.0, size.1], "film": [self.size.0 * times, self.size.1 * times],
        });
        item.metadata.insert(LARGER.into(), mark.to_string());
    }
}

/// A film that is made now, and can be made to wait.
struct Making {
    job: u64,
    /// The clip it is for, and the edit that is in.
    clip: (u64, ClipId),
    pause: Arc<AtomicBool>,
}
static MAKING: Mutex<Vec<Making>> = Mutex::new(Vec::new());
pub fn pause(params: &Value) -> Result<Value, String> {
    let job = params["job"].as_u64().ok_or("job is required.")?;
    let all = lock(&MAKING);
    let found = all.iter().find(|m| m.job == job);
    let pause = &found.ok_or("This is done already.")?.pause;
    // Without it, this only tells.
    if let Some(on) = params["on"].as_bool() {
        pause.store(on, Ordering::Relaxed);
    }
    Ok(json!({"job": job, "paused": pause.load(Ordering::Relaxed)}))
}
/// Begins the larger film, and gives the number of the job.
pub fn start(session: &Arc<Mutex<Session>>, params: &Value) -> Result<Value, String> {
    let pause = Arc::new(AtomicBool::new(false));
    let (work, id, progress, result) = {
        let mut s = lock(session);
        let clip = (s.document_epoch, params["clip"].as_u64().map(ClipId));
        let now = |m: &Making| (m.clip.0, Some(m.clip.1)) == clip;
        if lock(&MAKING).iter().any(now) {
            return Err("This clip is being made larger already.".into());
        }
        let work = Work::of(&s, params)?;
        let id = s.next_job_id();
        let job = Job::new(
            id,
            format!("Upscale {}", work.subject.item.name),
            JobKind::Other,
        );
        let both = (job.progress.clone(), job.result.clone());
        s.jobs.push(job);
        lock(&MAKING).push(Making {
            job: id,
            clip: (work.epoch, work.subject.clip),
            pause: pause.clone(),
        });
        (work, id, both.0, both.1)
    };
    let session = session.clone();
    std::thread::spawn(move || {
        // One after the other: each takes a lot of memory, and they would only share the speed.
        static TURN: Mutex<()> = Mutex::new(());
        let turn = loop {
            match TURN.try_lock() {
                Ok(turn) => break Some(turn),
                Err(TryLockError::Poisoned(turn)) => break Some(turn.into_inner()),
                Err(TryLockError::WouldBlock) if progress.cancel.load(Ordering::Relaxed) => {
                    break None;
                }
                Err(TryLockError::WouldBlock) => {
                    *lock(&progress.status) = "Waiting for the clip before it".into();
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        };
        let begun = Instant::now();
        let all = || {
            let report = work.run(&progress, &pause)?;
            work.take(&mut lock(&session), &progress).map(|()| report)
        };
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(all));
        if !matches!(done, Ok(Ok(_))) {
            // Nothing shows it.
            work.to.discard();
        }
        drop(turn);
        lock(&MAKING).retain(|m| m.job != id);
        let done = done.unwrap_or_else(|_| Err("The film could not be made.".into()));
        let text = match &done {
            Ok(_) => format!(
                "“{}” is {} times as large now.",
                work.subject.item.name, work.how.times
            ),
            Err(why) => why.clone(),
        };
        lock(&progress.status).clone_from(&text);
        let mut s = lock(&session);
        if done.is_ok() || progress.cancel.load(Ordering::Relaxed) {
            s.toast(text);
        } else {
            s.error_toast("upscale.start", text);
        }
        progress.finished.store(true, Ordering::Relaxed);
        *lock(&result) = Some(done.map(|report| Report {
            seconds: begun.elapsed().as_secs_f64(),
            ..report
        }));
    });
    Ok(json!({"job": id}))
}

/// Lets a clip show another item, in which everything lies `earlier` than in the one before. What is
/// kept in the time of the file goes along: where it begins, and every keyframe.
fn show(place: &mut TrackItem, item: ItemId, earlier: Tick) {
    let was = clip_key(place);
    place.item = item;
    place.source_in = place.source_in - earlier;
    place.frame_hold = place.frame_hold.map(|held| held - earlier);
    for effect in &mut place.effects {
        let masks = effect.masks.iter_mut();
        let masks = masks.flat_map(|m| {
            [
                &mut m.path,
                &mut m.feather,
                &mut m.opacity,
                &mut m.expansion,
                &mut m.fine,
            ]
        });
        for param in effect.params.values_mut().chain(masks) {
            for key in &mut param.keyframes {
                key.time = key.time - earlier;
            }
        }
    }
    // The frames are the same, so what was found out for steadying them stays right.
    let now = clip_key(place);
    for effect in &mut place.effects {
        if let Some(found) = effect.analysis.as_mut().filter(|a| a.clip == was) {
            found.clip = now;
        }
    }
}
fn mark_of(project: &Project, item: ItemId) -> Option<Value> {
    let (id, ..) = project.resolve_media(item)?;
    serde_json::from_str(project.item(id)?.metadata.get(LARGER)?).ok()
}
/// Whether the clip shows a file that was made larger.
pub fn is_larger(s: &Session, clip: ClipId) -> bool {
    let q = s.active_sequence().and_then(|q| q.find_item(clip));
    q.is_some_and(|(_, item)| mark_of(&s.project, item.item).is_some())
}
/// Lets the clip show its original again. Everything done to the clip since stays.
pub fn restore(s: &mut Session, clip: ClipId) -> Result<Value, String> {
    let sequence = s.state.active_sequence.ok_or("There is no sequence yet.")?;
    let found = s.project.sequence(sequence).and_then(|q| q.find_item(clip));
    let (track, now) = found.ok_or(GONE)?;
    let larger = now.item;
    let of = s.project.sequence(sequence).and_then(|q| q.track(track));
    if of.is_some_and(|t| t.locked) {
        return Err("The track of this clip is locked.".into());
    }
    let mark = mark_of(&s.project, larger).ok_or("This clip has no original.")?;
    let path = mark["path"].as_str().unwrap_or_default().to_owned();
    let from = Tick(mark["from"].as_i64().unwrap_or(0));
    let is_it = |id: &ItemId| {
        let Some((_, media, _)) = s.project.resolve_media(*id) else {
            return false;
        };
        let is = media.identity;
        let is = is.map(|i| json!([i.size, format!("{:x}", i.fingerprint)]));
        matches!(&media.media, MediaRef::File { path: now } if *now == path)
            || is.is_some_and(|is| is == mark["is"])
    };
    let known = |name: &str| Some(ItemId(mark[name].as_u64()?)).filter(is_it);
    let other = || {
        let files = s.project.items.values().filter(|i| i.as_media().is_some());
        files.map(|i| i.id).find(is_it)
    };
    let here = known("item").or_else(|| known("file")).or_else(other);
    if here.is_none() && !Path::new(&path).is_file() {
        return Err("The original is neither in the project nor where it was. Import it, and replace the clip with it.".into());
    }
    let copied = s.state.clipboard.iter().any(|(_, _, i)| i.item == larger);
    let done = s.edit_group("Bring back original", |s| {
        let original = match here {
            Some(id) => id,
            None => commands::import_streamed(s, &path, None)?,
        };
        s.edit("Bring back original", |project, _| {
            let gone = || EngineError::Other(GONE.into());
            let q = project.sequence_mut(sequence).ok_or_else(gone)?;
            let (_, place) = q.find_item_mut(clip).ok_or_else(gone)?;
            show(place, original, Tick(-from.0));
            q.check().map_err(EngineError::Other)?;
            // Another part or copy may still show it. The file itself always stays on the disk.
            let unused = {
                let sequences = project.sequences().filter_map(|i| i.as_sequence());
                let mut shown = sequences.flat_map(|q| q.all_tracks().flat_map(|t| &t.items));
                let mut others = project.items.values();
                let parent = |i: &ItemKind| matches!(i, ItemKind::Subclip { parent, .. } if *parent == larger);
                let lies = |e: &BinEntry| matches!(e, BinEntry::Item(id) if *id == larger);
                !copied
                    && !shown.any(|i| i.item == larger)
                    && !others.any(|i| parent(&i.kind))
                    && project.root.children.iter().any(lies)
            };
            if unused {
                project.items.remove(&larger);
                project.root.remove_item(larger);
            }
            Ok(())
        })
    });
    done.map_err(|e| e.to_string())?;
    Ok(json!({"clip": clip.0}))
}
/// Files that say their own size again, as after they were moved and linked anew, and the size the
/// project has to take. A file of another size is another one, which somebody chose.
fn told_wrong(project: &Project) -> Vec<(ItemId, (u32, u32), (u32, u32))> {
    let pair = |v: &Value| -> Option<(u32, u32)> {
        let one = |i: usize| u32::try_from(v[i].as_u64()?).ok();
        Some((one(0)?, one(1)?))
    };
    let one = |id: &ItemId| {
        let item = project.item(*id)?;
        let mark: Value = serde_json::from_str(item.metadata.get(LARGER)?).ok()?;
        let now = item.as_media()?.info.video.as_ref()?;
        let now = (now.width, now.height);
        let size = pair(&mark["size"])?;
        (now != size && Some(now) == pair(&mark["film"])).then_some((*id, now, size))
    };
    project.items.keys().filter_map(one).collect()
}
fn tell_size(project: &mut Project, id: ItemId, size: (u32, u32)) {
    if let Some(ItemKind::Media(m)) = project.item_mut(id).map(|i| &mut i.kind)
        && let Some(v) = &mut m.info.video
    {
        (v.width, v.height) = size;
    }
}
/// For when a file was only read again. Otherwise its clips would be shown larger.
pub fn keep_sizes(s: &mut Session) {
    let wrong = told_wrong(&s.project);
    if !wrong.is_empty() {
        let project = Arc::make_mut(&mut s.project);
        for (id, _, size) in wrong {
            tell_size(project, id, size);
        }
    }
}
/// Whether a command links files, which also moves the middle of clips whose file has another size.
pub fn links(s: &Session, command: &str) -> bool {
    ["media.relink", "media.linkMedia", "media.autoRelink"].contains(&command)
        && s.project
            .items
            .values()
            .any(|i| i.metadata.contains_key(LARGER))
}
/// Takes that back, in the same undo step as the linking.
pub fn linked(s: &mut Session) -> Result<(), EngineError> {
    let wrong = told_wrong(&s.project);
    if wrong.is_empty() {
        return Ok(());
    }
    s.edit("Link Media", |project, _| {
        for (id, now, size) in wrong {
            tell_size(project, id, size);
            let (x, y) = (
                f64::from(size.0) / f64::from(now.0),
                f64::from(size.1) / f64::from(now.1),
            );
            let sequences: Vec<ItemId> = project.sequences().map(|i| i.id).collect();
            for sequence in sequences {
                let Some(q) = project.sequence_mut(sequence) else {
                    continue;
                };
                let clips = q.video_tracks.iter_mut().flat_map(|t| &mut t.items);
                for clip in clips.filter(|c| c.item == id) {
                    let motion = clip.effect_mut("motion");
                    if let Some(anchor) = motion.and_then(|m| m.param_mut("anchor")) {
                        anchor.map_values(|v| match v {
                            ParamValue::Vec2(mut v) => {
                                (v.x, v.y) = (v.x * x, v.y * y);
                                ParamValue::Vec2(v)
                            }
                            other => other,
                        });
                    }
                }
            }
        }
        Ok(())
    })
}
