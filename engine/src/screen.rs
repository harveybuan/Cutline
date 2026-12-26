//! Draws the edit on its own thread. Only the newest request matters, so a slow frame never
//! builds a queue behind it.
use crate::kept::{Kept, Picture};
use crate::lanes::Spares;
use crate::wire;
use filmcraft_engine::{Services, Session};
use filmcraft_gpu::ExportRenderer;
use filmcraft_project::{ItemId, Project};
use filmcraft_render::{RenderOptions, SourceProvider, render_sequence_rgba8};
use filmcraft_time::Tick;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// How long nothing is drawn before what is not needed is put away.
const REST: Duration = Duration::from_secs(5);
/// A draft that is still on screen after this is drawn again as it really is: playback has ended.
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
            // The draft that is on screen now, to be drawn well once nothing follows it.
            let mut rough: Option<Shot> = None;
            self.chip.store(gpu.is_some(), Ordering::Release);
            loop {
                let patience = if rough.is_some() { DRAFT } else { REST };
                let (shot, turn) = match (self.take(patience), rough.take()) {
                    (Some(newest), _) => newest,
                    (None, Some(shot)) => (shot, self.kept().turn),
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
                if draft {
                    rough = Some(Shot {
                        view: view.clone(),
                        at,
                        scale,
                        playing: false,
                    });
                }
                let live = self.live.load(Ordering::Acquire);
                let key = (
                    view.revision,
                    view.sequence.0,
                    at.0,
                    scale.to_bits(),
                    (live, draft),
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
                        draw(gpu.as_mut(), &view, at, scale, &sources)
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
/// The GPU draws what it can and the reference renderer does the rest on the processor.
pub fn draw(
    gpu: Option<&mut ExportRenderer>,
    view: &View,
    at: Tick,
    scale: f32,
    sources: &dyn SourceProvider,
) -> (usize, usize, Vec<u8>) {
    let options = RenderOptions {
        scale,
        captions: true,
        ..Default::default()
    };
    // `render_rgba8` would be solid. What is see-through shows a live video or a chequerboard.
    gpu.and_then(|g| g.render(&view.project, view.sequence, at, options, sources))
        .map(|image| (image.w, image.h, image.over_black_with_alpha_rgba8()))
        .unwrap_or_else(|| {
            render_sequence_rgba8(&view.project, view.sequence, at, options, sources)
        })
}
