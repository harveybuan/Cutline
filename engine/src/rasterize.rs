//! Makes one film of a clip with everything that is on it: its effects, masks, movement and what is
//! transparent. It plays smoothly in the place of the clip, which is put away and can come back.
use crate::kept_clip;
use crate::screen::View;
use crate::shapes::{only, other_track};
use filmcraft_engine::{EngineError, Job, JobKind, Session, commands};
use filmcraft_export::{ExportSettings, Format, GpuRendering, Progress, Report};
use filmcraft_project::{ClipId, ItemId, ItemKind, ParamValue, Project, TrackItem, TrackKind};
use filmcraft_time::{Tick, TimeRange};
use serde_json::{Value, json};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Instant;

const GONE: &str = "That clip is gone.";
const STOPPED: &str = "Stopped. The clip is as it was.";
const FOLDER: &str = "Rasterized";
/// How many times larger than the edit the film can be, for zooming in afterwards.
const SIZES: [f64; 3] = [0.5, 1., 2.];
/// A large picture with transparency and grain takes about this many bytes for each pixel.
const BYTES: f64 = 1.3;
/// What the disk keeps free.
const SPARE: f64 = 1e9;

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}
/// A clip as it was when its film was begun.
struct Work {
    view: View,
    epoch: u64,
    clip: ClipId,
    item: TrackItem,
    size: f64,
    /// A little more than the clip, for transitions at its ends.
    range: TimeRange,
    /// The edit with nothing but this clip.
    alone: Arc<Project>,
    to: Reserved,
}
/// Whatever the clip shows, down to its files.
fn shown<'a>(project: &'a Project, item: ItemId) -> Vec<&'a filmcraft_project::ProjectItem> {
    let mut next = vec![item];
    let mut all: Vec<&filmcraft_project::ProjectItem> = Vec::new();
    while let Some(id) = next.pop() {
        if all.iter().any(|i| i.id == id) {
            continue;
        }
        let Some(item) = project.item(id) else {
            continue;
        };
        all.push(item);
        match &item.kind {
            ItemKind::Sequence(q) => {
                next.extend(q.all_tracks().flat_map(|t| &t.items).map(|i| i.item));
            }
            ItemKind::Subclip { parent, .. } => next.push(*parent),
            _ => {}
        }
    }
    all
}
pub fn free_bytes(folder: &Path) -> Option<f64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(folder.as_os_str().as_bytes()).ok()?;
    // SAFETY: a zeroed structure of numbers, and a path that ends in zero.
    unsafe {
        let mut disk: libc::statvfs = std::mem::zeroed();
        (libc::statvfs(path.as_ptr(), &raw mut disk) == 0)
            .then(|| disk.f_bavail as f64 * disk.f_frsize as f64)
    }
}
/// The names a new film has on the disk, and the files behind them. A long job must neither write
/// over a file that somebody put under one of its names meanwhile, nor remove it.
pub struct Reserved {
    folder: PathBuf,
    name: String,
    kind: String,
    path: PathBuf,
    /// Keeps the name until the film is whole.
    empty: File,
    /// What the film is written into.
    film: Arc<File>,
    done: OnceLock<PathBuf>,
}
impl Reserved {
    /// Where the film is, or will be.
    pub fn path(&self) -> &Path {
        self.done.get().unwrap_or(&self.path)
    }
    /// Where it is written until it is whole.
    pub fn part(&self) -> PathBuf {
        part(&self.path)
    }
    pub fn film(&self) -> Arc<File> {
        self.film.clone()
    }
    /// Gives the whole film its name, or another one if that was taken from it.
    pub fn finish(&self) -> Result<(), String> {
        let told = |e: std::io::Error| format!("The film could not be written: {e}");
        let part = self.part();
        if !is(&part, &self.film) {
            return Err(
                "The unfinished film was moved or replaced, so nothing was changed.".into(),
            );
        }
        let free = is(&self.path, &self.empty) || !self.path.exists();
        let path = if free {
            self.path.clone()
        } else {
            let other = reserve(&self.folder, &self.name, &self.kind)?;
            let _ = std::fs::remove_file(other.part());
            other.path
        };
        std::fs::rename(&part, &path).map_err(told)?;
        let _ = self.done.set(path);
        Ok(())
    }
    /// For when nothing shows the film. Files of others stay.
    pub fn discard(&self) {
        for path in [&self.part(), &self.path, self.path()] {
            if is(path, &self.empty) || is(path, &self.film) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}
fn is(path: &Path, file: &File) -> bool {
    filmcraft_export::path_is_file(&path.to_string_lossy(), file)
}
fn part(path: &Path) -> PathBuf {
    let kind = path.extension().unwrap_or_default().to_string_lossy();
    path.with_extension(format!("part.{kind}"))
}
/// An empty file for what a clip becomes, with a name that was not taken. So nothing else gets it.
pub fn reserve(folder: &Path, name: &str, kind: &str) -> Result<Reserved, String> {
    let asked = name.to_owned();
    // Most clips are called like their file.
    let ending = Path::new(name).extension().is_some_and(|e| e.len() <= 4);
    let name = match Path::new(name).file_stem() {
        Some(stem) if ending => &stem.to_string_lossy(),
        _ => name,
    };
    let plain = |c: char| {
        if c.is_alphanumeric() || " -_".contains(c) {
            c
        } else {
            ' '
        }
    };
    let name: String = name.chars().map(plain).take(60).collect();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = if name.is_empty() { "Clip" } else { &name };
    for n in 1..100_000 {
        let path = folder.join(format!("{name} {n}.{kind}"));
        // The unfinished film has a name too, and a file that is there already is not ours.
        let both = File::create_new(&path).and_then(|empty| {
            let film = File::create_new(part(&path)).inspect_err(|_| {
                let _ = std::fs::remove_file(&path);
            })?;
            Ok((empty, Arc::new(film)))
        });
        match both {
            Ok((empty, film)) => {
                return Ok(Reserved {
                    folder: folder.to_owned(),
                    name: asked,
                    kind: kind.to_owned(),
                    path,
                    empty,
                    film,
                    done: OnceLock::new(),
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("The film could not be written: {e}")),
        }
    }
    Err("There are too many films of this clip.".into())
}
/// Effects that write the time or a name into the picture.
fn shows_place(item: &TrackItem) -> bool {
    let on = item.effects.iter().filter(|e| e.enabled);
    let mut on = on.map(|e| e.effect.as_str());
    on.any(|e| ["timecode", "clip_name", "metadata_burnin"].contains(&e))
}
/// How long before and after the clip its transitions show it, as far as it has material there.
pub fn beyond(project: &Project, view: &View, item: &TrackItem) -> (Tick, Tick) {
    let q = project.sequence(view.sequence);
    let track = q.and_then(|q| q.track(q.find_item(item.id)?.0));
    let (mut before, mut after) = (Tick::ZERO, Tick::ZERO);
    for t in track.into_iter().flat_map(|t| &t.transitions) {
        if t.to == Some(item.id) {
            before = before.max(item.start - t.start);
        }
        if t.from == Some(item.id) {
            after = after.max(t.end() - item.end());
        }
    }
    let moves = item.graphic.as_ref().is_some_and(|g| {
        g.has_responsive_time() || g.roll.mode != filmcraft_project::RollMode::Off
    });
    // These go by the length of the clip, or stand still.
    if moves || item.frame_hold.is_some() {
        return (Tick::ZERO, Tick::ZERO);
    }
    let speed = item.speed.abs().max(1e-6);
    let whole = project.item(item.item).map_or(Tick::ZERO, |i| i.duration());
    let early = Tick((item.source_in.0 as f64 / speed) as i64);
    let late = Tick(((whole - item.source_out()).0.max(0) as f64 / speed) as i64);
    let (early, late) = if item.reverse {
        (late, early)
    } else {
        (early, late)
    };
    (before.min(early).min(item.start), after.min(late))
}
impl Work {
    fn of(s: &Session, params: &Value) -> Result<Self, String> {
        let view = View::of(s).ok_or("There is no sequence yet.")?;
        let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
        let q = view.project.sequence(view.sequence).ok_or(GONE)?;
        let (track, item) = q.find_item(clip).ok_or(GONE)?;
        let track = q.track(track).ok_or(GONE)?;
        if track.kind != TrackKind::Video {
            return Err("This clip has no picture.".into());
        }
        if track.locked {
            return Err(format!("{} is locked.", track.name));
        }
        let size = params["size"].as_f64().unwrap_or(1.);
        if !SIZES.contains(&size) {
            return Err("size must be 0.5, 1 or 2.".into());
        }
        let source = view.project.item(item.item).ok_or(GONE)?;
        if matches!(
            source.kind,
            ItemKind::AdjustmentLayer { .. } | ItemKind::Script(_)
        ) {
            return Err("An adjustment layer shows what is below it, so it cannot be one film. Nest it with the clips below it first.".into());
        }
        if let Some(name) = other_track(item) {
            return Err(format!(
                "{name} needs another track. Nest both clips first, then rasterize the nest."
            ));
        }
        crate::exports::complete(s, &[item.item])?;
        if source.metadata.contains_key(kept_clip::ORIGINAL) && source.as_media().is_some() {
            return Err("This clip is one film already.".into());
        }
        let folder = s.path.as_deref().and_then(|p| Path::new(p).parent());
        let folder = folder.filter(|p| !p.as_os_str().is_empty());
        let data = filmcraft_engine::autosave::default_data_dir();
        let folder = folder.map(Path::to_owned).or(data);
        let folder = folder.ok_or("Save the project first.")?.join(FOLDER);
        std::fs::create_dir_all(&folder)
            .map_err(|e| format!("The folder for the film could not be made: {e}"))?;
        let (range, alone) = Self::alone(&view, item)?;
        let rate = q.settings.frame_rate;
        let frames = (range.duration.0 as f64 / rate.frame_duration().0.max(1) as f64).ceil();
        let pixels = f64::from(q.settings.width) * f64::from(q.settings.height) * size * size;
        let needed = frames * pixels * BYTES;
        if free_bytes(&folder).is_some_and(|free| free < needed + SPARE) {
            return Err(format!(
                "There may not be enough room on the disk: this can take up to {:.1} GB.",
                needed / 1e9
            ));
        }
        Ok(Self {
            to: reserve(&folder, &item.name, "mov")?,
            epoch: s.document_epoch,
            clip,
            item: item.clone(),
            size,
            range,
            alone: Arc::new(alone),
            view,
        })
    }
    /// The edit with this clip alone, somewhat longer where transitions show more of it, and when
    /// its film begins and ends.
    fn alone(view: &View, item: &TrackItem) -> Result<(TimeRange, Project), String> {
        let mut project = (*view.project).clone();
        let (before, after) = beyond(&project, view, item);
        let q = project.sequence_mut(view.sequence).ok_or(GONE)?;
        let rate = q.settings.frame_rate;
        only(q, item.id);
        (q.mark_in, q.mark_out, q.work_area) = (None, None, None);
        let (_, placed) = q.find_item_mut(item.id).ok_or(GONE)?;
        placed.enabled = true;
        if before > Tick::ZERO || after > Tick::ZERO {
            let of_file = |t: Tick| Tick((t.0 as f64 * item.speed.abs()).round() as i64);
            placed.start = placed.start - before;
            placed.duration = placed.duration + before + after;
            let earlier = if item.reverse { after } else { before };
            placed.source_in = (placed.source_in - of_file(earlier)).max(Tick::ZERO);
        }
        // How it mixes with what is below is for the film that takes its place.
        if let Some(mode) = placed
            .effect_mut("opacity")
            .and_then(|e| e.params.get_mut(MODE))
        {
            (mode.value, mode.keyframes) = (ParamValue::Choice(0), Vec::new());
        }
        let first = rate.tick_of(rate.frame_at(placed.start));
        let range = TimeRange::from_bounds(first, placed.end());
        Ok((range, project))
    }
    fn settings(&self) -> ExportSettings {
        ExportSettings {
            format: Format::ProRes,
            prores_profile: "4444".into(),
            alpha: true,
            path: self.to.part().to_string_lossy().into_owned(),
            output_file: Some(self.to.film()),
            range: Some(self.range),
            scale: self.size as f32,
            include_audio: false,
            // Exactly what an export would show.
            gpu_rendering: GpuRendering::Off,
            ..ExportSettings::default()
        }
    }
    fn run(&self, job: &Progress) -> Result<Report, String> {
        let services = self.view.services.clone();
        let media = &self.view.media;
        let sources = media.full_res_provider(self.alone.clone(), services);
        let sources = sources.own_sources().recording();
        let settings = self.settings();
        let film =
            || filmcraft_export::export(&self.alone, self.view.sequence, &settings, &sources, job);
        let items = shown(&self.alone, self.item.item);
        let media = items.iter().filter_map(|i| i.as_media()).map(|m| &m.media);
        let watch = crate::chroma::Watch::new(media, false);
        let done = filmcraft_export::on_own_threads(0, film);
        let stopped = job.cancel.load(Ordering::Relaxed);
        match done {
            _ if stopped => Err(STOPPED.into()),
            Ok(_) if watch.damaged() => Err(crate::chroma::DAMAGED.into()),
            Ok(report) => match crate::exports::gap(
                &serde_json::json!(sources.offline_used()),
                "A file of this clip went missing meanwhile. Nothing was replaced.",
            ) {
                Some(why) => Err(why),
                None => self.to.finish().map(|()| Report {
                    path: self.to.path().to_string_lossy().into_owned(),
                    ..report
                }),
            },
            Err(e) => Err(format!("The film could not be made: {e}")),
        }
    }
    /// Puts the film in the place of the clip, as one undo step.
    fn take(&self, s: &mut Session, job: &Progress) -> Result<(), String> {
        if job.cancel.load(Ordering::Relaxed) {
            return Err(STOPPED.into());
        }
        if s.document_epoch != self.epoch {
            return Err("Another project was opened, so nothing was replaced.".into());
        }
        let now = View::of(s).ok_or(GONE)?;
        let q = now.project.sequence(self.view.sequence).ok_or(GONE)?;
        let item = q.find_item(self.clip).ok_or(GONE)?.1;
        // It may have been moved, which the film does not mind unless an effect shows the time.
        let like = TrackItem {
            start: self.item.start,
            name: self.item.name.clone(),
            label: self.item.label,
            custom_label_color: self.item.custom_label_color,
            markers: self.item.markers.clone(),
            link: self.item.link,
            group: self.item.group,
            enabled: self.item.enabled,
            ..item.clone()
        };
        let placed = (item.start, &item.name) == (self.item.start, &self.item.name);
        // A transition may show more of it by now.
        let (before, after) = beyond(&now.project, &now, item);
        let room = self.item.start - self.range.start >= before
            && self.range.end() - self.item.end() >= after;
        crate::exports::complete(s, &[item.item])?;
        let same = like == self.item
            && (placed || !shows_place(item))
            && room
            && q.settings == self.old().settings
            && shown(&now.project, item.item) == shown(&self.view.project, item.item);
        if !same {
            return Err("The clip was changed meanwhile, so it was not replaced.".into());
        }
        let path = self.to.path().to_string_lossy().into_owned();
        let done = s.edit_group("Rasterize", |s| {
            // The ordinary import would also make the copies the user wants of new footage.
            let made = commands::import_streamed(s, &path, None)?;
            let (clip, sequence) = (self.clip, self.view.sequence);
            s.edit("Rasterize", |project, state| {
                let gone = || EngineError::Other(GONE.into());
                let q = project.sequence(sequence).ok_or_else(gone)?;
                let item = q.find_item(clip).ok_or_else(gone)?.1.clone();
                let size = (q.settings.width, q.settings.height);
                let film = project.source_size(made).ok_or_else(gone)?;
                // Its pixels are as wide as those of the edit.
                let par = q.settings.par;
                if let Some(ItemKind::Media(m)) = project.item_mut(made).map(|i| &mut i.kind) {
                    m.interpret.par = Some(par);
                }
                let place = self.film(&item, made, size, film);
                kept_clip::replace(project, sequence, clip, place)?;
                state.selection = vec![clip];
                Ok(())
            })
        });
        done.map_err(|e| e.to_string())
    }
    fn old(&self) -> &filmcraft_project::Sequence {
        // It was there when this began.
        self.view
            .project
            .sequence(self.view.sequence)
            .expect("the sequence of the clip")
    }
    fn film(&self, item: &TrackItem, film: ItemId, size: (u32, u32), own: (u32, u32)) -> TrackItem {
        let mut effects = filmcraft_project::effect::intrinsic_video();
        let mode = item.effect("opacity").filter(|e| e.enabled);
        let mode = mode.and_then(|e| e.params.get(MODE));
        for e in &mut effects {
            if e.effect == "motion"
                && let Some(scale) = e.params.get_mut("scale")
            {
                scale.value = ParamValue::Float(100. / self.size);
            }
            if let (Some(to), Some(mode)) = (e.params.get_mut(MODE), mode) {
                to.value = mode.value.clone();
            }
            filmcraft_project::resolve_auto_points(e, size, own);
        }
        TrackItem {
            item: film,
            effects,
            source_in: self.item.start - self.range.start,
            speed: 1.,
            reverse: false,
            frame_hold: None,
            hold_filters: false,
            scale_to_frame: false,
            multicam: None,
            graphic: None,
            field_options: None,
            time_interpolation: Default::default(),
            ..item.clone()
        }
    }
}
/// The parameter of Opacity that says how a clip mixes with what is below it.
const MODE: &str = "blend";

/// Begins the film, and gives the number of the job.
pub fn start(session: &Arc<Mutex<Session>>, params: &Value) -> Result<Value, String> {
    let (work, id, progress, result) = {
        let mut s = lock(session);
        let work = Work::of(&s, params)?;
        let id = s.next_job_id();
        let job = Job::new(id, format!("Rasterize {}", work.item.name), JobKind::Other);
        let both = (job.progress.clone(), job.result.clone());
        s.jobs.push(job);
        (work, id, both.0, both.1)
    };
    let session = session.clone();
    std::thread::spawn(move || {
        let begun = Instant::now();
        let all = || {
            let report = work.run(&progress)?;
            work.take(&mut lock(&session), &progress).map(|()| report)
        };
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(all));
        if !matches!(done, Ok(Ok(_))) {
            // Nothing shows it.
            work.to.discard();
        }
        let done = done.unwrap_or_else(|_| Err("The film could not be made.".into()));
        let text = match &done {
            Ok(_) => format!("“{}” is one film now.", work.item.name),
            Err(why) => why.clone(),
        };
        lock(&progress.status).clone_from(&text);
        let mut s = lock(&session);
        if done.is_ok() || progress.cancel.load(Ordering::Relaxed) {
            s.toast(text);
        } else {
            s.error_toast("raster.start", text);
        }
        progress.finished.store(true, Ordering::Relaxed);
        *lock(&result) = Some(done.map(|report| Report {
            seconds: begun.elapsed().as_secs_f64(),
            ..report
        }));
    });
    Ok(json!({"job": id}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_film_gets_a_name_of_its_own() {
        let folder = std::env::temp_dir().join(format!("cutline-names-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let name = |name: &str| reserve(&folder, name, "mov").unwrap().path().to_owned();
        assert_eq!(name("My/../title: “A”"), folder.join("My title A 1.mov"));
        assert_eq!(name("My title A"), folder.join("My title A 2.mov"));
        assert_eq!(name("///"), folder.join("Clip 1.mov"));
        // The unfinished film never takes the place of a file either.
        std::fs::write(folder.join("Beach 1.part.mov"), "mine").unwrap();
        assert_eq!(name("Beach"), folder.join("Beach 2.mov"));
        assert!(!folder.join("Beach 1.mov").exists());
        let mine = std::fs::read(folder.join("Beach 1.part.mov")).unwrap();
        assert_eq!(mine, b"mine");
        assert_eq!(name("Holiday 2.5.mp4"), folder.join("Holiday 2 5 1.mov"));
        assert!(free_bytes(&folder).unwrap() > 0.);
        std::fs::remove_dir_all(&folder).unwrap();
    }
    #[test]
    fn a_film_neither_takes_nor_removes_the_files_of_others() {
        use std::io::Write;
        let folder = std::env::temp_dir().join(format!("cutline-taken-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let read = |path: &Path| String::from_utf8(std::fs::read(path).unwrap()).unwrap();
        let taken = |path: &Path| {
            std::fs::remove_file(path).unwrap();
            std::fs::write(path, "mine").unwrap();
        };
        let all = || std::fs::read_dir(&folder).unwrap().count();
        let film = || {
            let made = reserve(&folder, "Beach", "mov").unwrap();
            (&*made.film()).write_all(b"film").unwrap();
            made
        };
        let plain = film();
        plain.finish().unwrap();
        assert_eq!((read(plain.path()), all()), ("film".into(), 1));
        plain.discard();
        assert_eq!(all(), 0);
        // Somebody else has its name when it is whole.
        let made = film();
        taken(&made.path);
        made.finish().unwrap();
        assert_eq!(
            (read(&made.path), read(made.path())),
            ("mine".into(), "film".into())
        );
        made.discard();
        assert_eq!((read(&made.path), all()), ("mine".into(), 1));
        // Or that of the unfinished one.
        let made = film();
        taken(&made.part());
        assert!(made.finish().is_err());
        made.discard();
        assert_eq!((read(&made.part()), all()), ("mine".into(), 2));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
