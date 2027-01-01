//! Draws the edit on its own thread. Only the newest request matters, so a slow frame never
//! builds a queue behind it.
use crate::kept::{Kept, Picture, Split};
use crate::lanes::Spares;
use crate::wire;
use filmcraft_engine::{Services, Session};
use filmcraft_gpu::ExportRenderer;
use filmcraft_project::{ItemId, ItemKind, Project};
use filmcraft_render::{RenderOptions, SourceProvider, render_sequence_rgba8};
use filmcraft_time::Tick;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// How long nothing is drawn before what is not needed is put away.
const REST: Duration = Duration::from_secs(5);
/// A rough picture that is still on screen after this is drawn again as it really is: playback or a
/// drag has ended.
const DRAFT: Duration = Duration::from_millis(250);

/// Everything a frame needs, taken from the session at one moment.
#[derive(Clone)]
pub struct View {
    pub project: Arc<Project>,
    pub sequence: ItemId,
    pub media: Arc<filmcraft_engine::media_pool::MediaPool>,
    pub services: Arc<dyn Services>,
    pub revision: u64,
    /// Bytes for pictures that were drawn before.
    pub memory: usize,
    /// The user allows rougher pictures while playing.
    pub draft: bool,
}
impl View {
    pub fn of(s: &Session) -> Option<Self> {
        Some(Self {
            project: s.project.clone(),
            sequence: s.state.active_sequence?,
            media: s.media.clone(),
            services: s.services.clone(),
            revision: s.render_revision(),
            memory: s.prefs.memory.frame_cache_mb as usize * 1_000_000,
            draft: s.prefs.playback.draft_decode,
        })
    }
}
impl View {
    /// The same moment without the YouTube videos that have no file yet.
    pub fn without_waiting(mut self) -> Self {
        self.project = without_waiting(&self);
        self
    }
}
#[derive(Clone)]
pub struct Shot {
    pub view: View,
    pub at: Tick,
    pub scale: f32,
    /// Drawn while playing, when a rougher picture that is there in time is worth more.
    pub playing: bool,
}
#[derive(Default)]
pub struct Screen {
    /// The newest request, and which turn of the kept pictures it belongs to.
    next: Mutex<Option<(Shot, u64)>>,
    wake: Condvar,
    /// Leave YouTube videos without a file out, because the page shows them live under this
    /// picture. Nothing but the page's own view uses this.
    pub live: AtomicBool,
    /// Show the edit without its grades on the first side of this line.
    pub before: Mutex<Option<Split>>,
    kept: Mutex<Kept>,
    /// The moment drawn last, for whoever waits for it.
    done: Mutex<Option<Tick>>,
    drawn: Condvar,
    /// The graphics chip draws, not the processor alone.
    pub chip: AtomicBool,
}
impl Screen {
    pub fn show(&self, shot: Shot) {
        let turn = self.kept().turn;
        *self.next.lock().unwrap_or_else(PoisonError::into_inner) = Some((shot, turn));
        self.wake.notify_one();
    }
    fn finished(&self, at: Tick) {
        *self.done.lock().unwrap_or_else(PoisonError::into_inner) = Some(at);
        self.drawn.notify_all();
    }
    /// Draw this and wait until it is there, but not longer than `most`.
    pub fn show_and_wait(&self, shot: Shot, most: Duration) {
        let at = shot.at;
        *self.done.lock().unwrap_or_else(PoisonError::into_inner) = None;
        self.show(shot);
        let done = self.done.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = self
            .drawn
            .wait_timeout_while(done, most, |done| *done != Some(at));
    }
    fn kept(&self) -> MutexGuard<'_, Kept> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }
    /// Something other than the edit changed what a moment looks like, such as a setting.
    pub fn forget(&self) {
        self.kept().forget();
    }
    /// How many pictures are kept, and their bytes.
    pub fn memory(&self) -> (usize, usize) {
        self.kept().size()
    }
    /// The newest request, or nothing when none came for a while.
    fn take(&self, most: Duration) -> Option<(Shot, u64)> {
        let next = self.next.lock().unwrap_or_else(PoisonError::into_inner);
        let (mut next, _) = self
            .wake
            .wait_timeout_while(next, most, |next| next.is_none())
            .unwrap_or_else(PoisonError::into_inner);
        next.take()
    }
    pub fn run(self: Arc<Self>) {
        std::thread::spawn(move || {
            let mut gpu = ExportRenderer::new();
            let mut spares = Spares::default();
            // What is only roughly on screen now, to be drawn well once nothing follows it.
            let mut rough: Option<Shot> = None;
            self.chip.store(gpu.is_some(), Ordering::Release);
            loop {
                let patience = if rough.is_some() { DRAFT } else { REST };
                let (shot, turn, exact) = match (self.take(patience), rough.take()) {
                    (Some((shot, turn)), _) => (shot, turn, false),
                    (None, Some(shot)) => (shot, self.kept().turn, true),
                    (None, None) => {
                        spares.tidy();
                        continue;
                    }
                };
                let Shot {
                    mut view,
                    at,
                    scale,
                    playing,
                } = shot;
                let draft = view.draft && playing && scale <= 0.5;
                // Curves, wheels and HSL are drawn from a table of the grade while things move.
                let sampled = !exact && is_graded(&view);
                if draft || sampled {
                    rough = Some(Shot {
                        view: view.clone(),
                        at,
                        scale,
                        playing: false,
                    });
                }
                let live = self.live.load(Ordering::Acquire);
                let before = *self.before.lock().unwrap_or_else(PoisonError::into_inner);
                let key = (
                    view.revision,
                    view.sequence.0,
                    at.0,
                    scale.to_bits(),
                    (live, draft, sampled, before),
                );
                let found = self.kept().get(&key);
                if let Some(p) = found {
                    wire::frame(p.width, p.height, at.seconds(), view.revision, &p.rgba);
                    self.finished(at);
                    continue;
                }
                if live {
                    view.project = without_waiting(&view);
                }
                let drawn = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let sources = spares.sources(&view, at, scale);
                    filmcraft_media::cancel::with_draft(draft, || {
                        let mut drawn = draw(gpu.as_mut(), &view, at, scale, sampled, &sources);
                        if let Some(split) = before {
                            let plain = View {
                                project: without_grades(&view.project),
                                ..view.clone()
                            };
                            let plain = draw(gpu.as_mut(), &plain, at, scale, false, &sources);
                            beside(&mut drawn, &plain, split);
                        }
                        drawn
                    })
                }));
                self.finished(at);
                match drawn {
                    Ok((width, height, rgba)) => {
                        wire::frame(width, height, at.seconds(), view.revision, &rgba);
                        let rgba = Arc::new(rgba);
                        let picture = Picture {
                            width,
                            height,
                            rgba,
                        };
                        self.kept().put(turn, key, picture, view.memory);
                    }
                    Err(_) => {
                        log::error!("a frame could not be drawn");
                        gpu = ExportRenderer::new();
                    }
                }
            }
        });
    }
}
/// Whether any clip of any sequence has a grade, since sequences can be inside each other.
fn is_graded(view: &View) -> bool {
    view.project.items.values().any(|item| match &item.kind {
        ItemKind::Sequence(q) => {
            let clips = q.video_tracks.iter().flat_map(|t| &t.items);
            clips
                .flat_map(|clip| &clip.effects)
                .any(|e| e.enabled && e.effect == crate::looks::GRADING)
        }
        _ => false,
    })
}
/// The edit with its colour effects switched off, in every sequence.
fn without_grades(project: &Project) -> Arc<Project> {
    let mut plain = project.clone();
    for item in plain.items.values_mut() {
        if let ItemKind::Sequence(q) = &mut item.kind {
            let clips = Arc::make_mut(q)
                .video_tracks
                .iter_mut()
                .flat_map(|t| t.items.iter_mut());
            for effect in clips.flat_map(|clip| clip.effects.iter_mut()) {
                effect.enabled &= effect.effect != crate::looks::GRADING;
            }
        }
    }
    Arc::new(plain)
}
/// Puts the first side of one picture on another of the same size.
fn beside(onto: &mut Drawn, from: &Drawn, split: Split) {
    let (width, height, _) = *onto;
    if (from.0, from.1) != (width, height) {
        return;
    }
    let part = |all: usize| (all * usize::from(split.at)).div_ceil(10_000).min(all);
    let (across, down) = if split.across {
        (part(width), height)
    } else {
        (width, part(height))
    };
    let lines = onto.2.chunks_exact_mut(width * 4);
    for (to, from) in lines.zip(from.2.chunks_exact(width * 4)).take(down) {
        to[..across * 4].copy_from_slice(&from[..across * 4]);
    }
}
/// The edit with every YouTube video that has no file switched off.
fn without_waiting(view: &View) -> Arc<Project> {
    let waiting = |id: &ItemId| {
        view.project.item(*id).is_some_and(|i| {
            i.metadata.contains_key(crate::youtube::VIDEO)
                && i.as_media().is_some_and(|m| m.offline)
        })
    };
    let mut project = (*view.project).clone();
    if let Some(q) = project.sequence_mut(view.sequence) {
        for clip in q.video_tracks.iter_mut().flat_map(|t| t.items.iter_mut()) {
            clip.enabled &= !waiting(&clip.item);
        }
    }
    Arc::new(project)
}
/// Width, height and the pixels.
type Drawn = (usize, usize, Vec<u8>);
/// The GPU draws what it can and the reference renderer does the rest on the processor. `sampled`
/// draws grades the GPU has no code for from a table of them, which is close but not exact.
pub fn draw(
    gpu: Option<&mut ExportRenderer>,
    view: &View,
    at: Tick,
    scale: f32,
    sampled: bool,
    sources: &dyn SourceProvider,
) -> Drawn {
    let options = RenderOptions {
        scale,
        captions: true,
        sampled_grades: sampled,
        ..Default::default()
    };
    // `render_rgba8` would be solid. What is see-through shows a live video or a chequerboard.
    gpu.and_then(|g| g.render(&view.project, view.sequence, at, options, sources))
        .map(|image| (image.w, image.h, image.over_black_with_alpha_rgba8()))
        .unwrap_or_else(|| {
            render_sequence_rgba8(&view.project, view.sequence, at, options, sources)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_split_takes_the_first_side_from_the_plain_picture() {
        let whole = |v: u8| (4, 2, vec![v; 32]);
        let firsts = |d: &Drawn| d.2.iter().step_by(4).copied().collect::<Vec<_>>();
        let split = |at, across| {
            let mut onto = whole(9);
            beside(&mut onto, &whole(1), Split { at, across });
            firsts(&onto)
        };
        assert_eq!(split(5_000, true), [1, 1, 9, 9, 1, 1, 9, 9]);
        assert_eq!(split(5_000, false), [1, 1, 1, 1, 9, 9, 9, 9]);
        assert_eq!(split(0, true), [9; 8]);
        assert_eq!(split(10_000, false), [1; 8]);
        // A picture of another size is no match, as while the monitor changes its size.
        let mut onto = whole(9);
        beside(
            &mut onto,
            &(2, 2, vec![1; 16]),
            Split {
                at: 5_000,
                across: true,
            },
        );
        assert_eq!(firsts(&onto), [9; 8]);
    }
}
