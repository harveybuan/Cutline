//! Cutline's editing engine. It holds one edit in memory and does what Cutline asks over a private
//! pipe: run a command, draw a frame, play. The crates named in Cargo.toml do the editing, drawing,
//! mixing and encoding. This program never opens a network port, and it ends when Cutline does.
mod adopt;
mod chroma;
mod exports;
mod kept;
mod kept_clip;
mod lanes;
mod looks;
mod media;
mod microphone;
mod object;
mod pack;
mod play_ahead;
mod player;
mod rasterize;
mod screen;
mod shapes;
mod shuttle;
mod speech;
mod upscale;
mod versions;
mod wire;
mod youtube;

use base64::Engine as _;
use exports::Exports;
use filmcraft_engine::{Event, FsServices, Session, autosave::AutosaveConfig, commands};
use filmcraft_time::Tick;
use player::{Player, Run};
use screen::{Screen, Shot, View};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::io::BufRead;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

struct Gpu(filmcraft_gpu::ExportRenderer);
impl filmcraft_export::FrameRenderer for Gpu {
    fn render(
        &mut self,
        project: &filmcraft_project::Project,
        seq: filmcraft_project::ItemId,
        t: Tick,
        opts: filmcraft_render::RenderOptions,
        sources: &dyn filmcraft_render::SourceProvider,
    ) -> Option<filmcraft_render::Image> {
        self.0.render(project, seq, t, opts, sources)
    }
    fn caps(&self) -> filmcraft_render::plan::DeviceCaps {
        self.0.caps()
    }
    fn render_rgba8(
        &mut self,
        project: &filmcraft_project::Project,
        seq: filmcraft_project::ItemId,
        t: Tick,
        opts: filmcraft_render::RenderOptions,
        sources: &dyn filmcraft_render::SourceProvider,
    ) -> Option<(usize, usize, Vec<u8>)> {
        self.0.render_rgba8(project, seq, t, opts, sources)
    }
}

/// Making something new in the bin is an edit like any other.
const IN_GROUPS: [&str; 15] = [
    "file.import",
    "file.importAaf",
    "file.importImageSequence",
    "file.newSequence",
    "file.newSequenceFromClip",
    "file.newBin",
    "file.newBinFromSelection",
    "file.newSearchBin",
    "file.newOfflineFile",
    "file.newAdjustmentLayer",
    "file.newBarsAndTone",
    "file.newBlackVideo",
    "file.newColorMatte",
    "file.newCountingLeader",
    "file.newTransparentVideo",
];
struct Engine {
    session: Arc<Mutex<Session>>,
    screen: Arc<Screen>,
    player: Player,
    readers: Readers,
    exports: Arc<Mutex<Exports>>,
}
/// Something to read from a file, for the request with this id.
struct Job {
    id: Value,
    work: Box<dyn FnOnce() -> Result<Value, String> + Send>,
}
/// More than fits on any screen. A page that asks for more has moved on from the first ones.
const WAITING: usize = 200;
/// A few threads that read files for the timeline. Every request gets an answer.
#[derive(Clone, Default)]
struct Readers(Arc<(Mutex<VecDeque<Job>>, Condvar)>);
impl Readers {
    fn new(count: usize) -> Self {
        let readers = Self::default();
        for _ in 0..count {
            let readers = readers.clone();
            std::thread::spawn(move || {
                loop {
                    let Job { id, work } = readers.next();
                    // A damaged file must not take a reader with it.
                    let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work));
                    reply(
                        &id,
                        done.unwrap_or_else(|_| Err("This file could not be read.".into())),
                    );
                }
            });
        }
        readers
    }
    fn next(&self) -> Job {
        let (jobs, wake) = &*self.0;
        let mut jobs = jobs.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            if let Some(job) = jobs.pop_front() {
                return job;
            }
            jobs = wake.wait(jobs).unwrap_or_else(PoisonError::into_inner);
        }
    }
    fn add(&self, job: Job) {
        let (jobs, wake) = &*self.0;
        let mut jobs = jobs.lock().unwrap_or_else(PoisonError::into_inner);
        jobs.push_back(job);
        let late = if jobs.len() > WAITING {
            jobs.pop_front()
        } else {
            None
        };
        drop(jobs);
        wake.notify_one();
        if let Some(late) = late {
            reply(&late.id, Err("Too much was asked for at once.".into()));
        }
    }
}
fn hold(session: &Mutex<Session>) -> MutexGuard<'_, Session> {
    session.lock().unwrap_or_else(PoisonError::into_inner)
}

fn main() {
    // The second program, which only holds the object model. See object/model.rs.
    let mut given = std::env::args_os().skip(1);
    if given.next().is_some_and(|a| a == object::model::ARGUMENT) {
        if let Some(folder) = given.next() {
            object::model::serve(std::path::Path::new(&folder));
        }
        return;
    }
    filmcraft_platform::register();
    chroma::register();
    filmcraft_export::register_frame_renderer(|| {
        Some(Box::new(Gpu(filmcraft_gpu::ExportRenderer::new()?)))
    });
    let mut session = Session::new(Arc::new(FsServices));
    session.voiceover.input = Some(Box::new(microphone::Microphone::default()));
    if let Some(dir) = std::env::args_os().nth(1) {
        // Speech models and caches belong with Cutline's other data.
        let _ = filmcraft_engine::autosave::set_data_dir_override(dir.clone().into());
        let config = AutosaveConfig::new(dir);
        if let Err(e) = session.start_autosave(config) {
            wire::json(
                &json!({"event": "notice", "error": true, "message": format!("Crash recovery is off: {e}")}),
            );
        }
    }
    let screen = Arc::new(Screen::default());
    screen.clone().run();
    let mut engine = Engine {
        session: Arc::new(Mutex::new(session)),
        screen,
        player: Player::default(),
        readers: Readers::new(3),
        exports: Arc::default(),
    };
    background(
        engine.session.clone(),
        engine.exports.clone(),
        engine.player.rolling.clone(),
    );
    let (speech, asked) = std::sync::mpsc::channel::<(Value, Value)>();
    std::thread::spawn(move || {
        for (id, params) in asked {
            let done = std::panic::catch_unwind(|| speech::words(&params));
            reply(
                &id,
                done.unwrap_or_else(|_| Err("This could not be written down.".into())),
            );
        }
    });
    let (object, chosen) = std::sync::mpsc::channel::<(String, Value, Value)>();
    let (shared, rolling) = (engine.session.clone(), engine.player.rolling.clone());
    std::thread::spawn(move || {
        for (method, id, params) in chosen {
            let work = || {
                // Playback comes first. An agent may ask while the user is watching. Following is a
                // job that waits by itself.
                let begun = std::time::Instant::now();
                while method != "object.follow" && rolling.load(Ordering::Acquire) > 0 {
                    if begun.elapsed() > Duration::from_secs(20) {
                        return Err("The edit is playing. Pause it first.".into());
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                let result = object::ask(&method, &shared, &rolling, &params)?;
                if !object::changes(&method) {
                    return Ok(result);
                }
                let mut s = hold(&shared);
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            };
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work));
            reply(
                &id,
                done.unwrap_or_else(|_| Err("This picture could not be read.".into())),
            );
        }
    });
    let (shape, pictured) = std::sync::mpsc::channel::<(String, Value, Value)>();
    let shared = engine.session.clone();
    std::thread::spawn(move || {
        for (method, id, params) in pictured {
            let work = || {
                let result = shapes::ask(&method, &shared, &params)?;
                if !shapes::changes(&method) {
                    return Ok(result);
                }
                let mut s = hold(&shared);
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            };
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work));
            reply(
                &id,
                done.unwrap_or_else(|_| Err("This picture could not be made into shapes.".into())),
            );
        }
    });
    wire::json(&json!({"event": "ready", "version": env!("CARGO_PKG_VERSION")}));
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(request) = serde_json::from_str::<Value>(&line) else {
            wire::json(
                &json!({"event": "notice", "error": true, "message": "Unreadable request."}),
            );
            continue;
        };
        let method = request["method"].as_str().unwrap_or_default();
        if matches!(method, "graph" | "picture" | "still") {
            engine.look(method, &request);
            continue;
        }
        // The model can take a second. One after the other, so clicks are answered in their order.
        if object::REQUESTS.contains(&method) {
            let (id, params) = (request["id"].clone(), request["params"].clone());
            let _ = object.send((method.to_owned(), id, params));
            continue;
        }
        // Takes up to some seconds.
        if shapes::REQUESTS.contains(&method) {
            let (id, params) = (request["id"].clone(), request["params"].clone());
            let _ = shape.send((method.to_owned(), id, params));
            continue;
        }
        if method == "upscale.look" {
            engine.larger(&request);
            continue;
        }
        if looks::LOOKS.contains(&method) {
            engine.library(method, &request);
            continue;
        }
        // Takes seconds and needs nothing of the edit, so it must not hold it up. One after the
        // other, as each uses every core.
        if method == "words" {
            let _ = speech.send((request["id"].clone(), request["params"].clone()));
            continue;
        }
        let result = engine.answer(method, &request["params"]);
        if !steady(method, &request["params"]) {
            engine.screen.forget();
        }
        reply(&request["id"], result);
    }
    engine.halt();
    engine
        .exports
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .abandon();
    stop_jobs(&engine.session);
    hold(&engine.session).shutdown();
}
/// Films that are not finished take their files away when they are stopped. The app waits two
/// seconds for the engine to leave.
fn stop_jobs(session: &Mutex<Session>) {
    let running: Vec<_> = hold(session)
        .jobs
        .iter()
        .map(|job| job.progress.clone())
        .filter(|job| !job.finished.load(Ordering::Acquire))
        .collect();
    for job in &running {
        job.cancel.store(true, Ordering::Release);
    }
    let begun = std::time::Instant::now();
    while begun.elapsed() < Duration::from_millis(1500)
        && running
            .iter()
            .any(|job| !job.finished.load(Ordering::Acquire))
    {
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn reply(id: &Value, result: Result<Value, String>) {
    wire::json(&match result {
        Ok(result) => json!({"id": id, "result": result}),
        Err(error) => json!({"id": id, "error": error}),
    });
}

/// Finished exports, tracking and transcripts reach the edit even while nobody asks for anything.
fn background(
    session: Arc<Mutex<Session>>,
    exports: Arc<Mutex<Exports>>,
    rolling: Arc<AtomicUsize>,
) {
    std::thread::spawn(move || {
        let mut last = None;
        let mut ended = false;
        loop {
            std::thread::sleep(Duration::from_millis(120));
            media::tidy();
            object::tidy();
            upscale::tidy();
            let mut s = hold(&session);
            s.poll_persistence();
            // Whatever stopped playback, the microphone must not go on listening. A take that
            // cannot be placed is kept, and the record button tries again.
            let left_on = s.voiceover.recording() && rolling.load(Ordering::Acquire) == 0;
            if left_on && !ended {
                player::finish_take(&mut s);
            }
            ended = left_on;
            let done = exports
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .settle(&mut s);
            done.iter().for_each(wire::json);
            tell(&mut s);
            // Agents and finished jobs change the edit or the selection behind the page's back.
            let now = Some((
                s.render_revision(),
                s.revision,
                s.state.active_sequence,
                s.state.selection.clone(),
                s.state.project_selection.clone(),
                s.state.source_item,
                unreadable(&s),
            ));
            if now != last {
                last = now;
                let state = summary(&s);
                drop(s);
                wire::json(&json!({"event": "changed", "state": state}));
            }
        }
    });
}
fn tell(session: &mut Session) {
    upscale::keep_sizes(session);
    for event in session.drain_events() {
        if let Event::Toast { message, error } = event {
            wire::json(&json!({"event": "notice", "error": error, "message": message}));
        }
    }
}
fn length(s: &Session) -> Tick {
    s.active_sequence().map_or(Tick::ZERO, |q| q.duration())
}
/// Files that turned out not to be readable, which is only known once a picture was asked for.
fn unreadable(s: &Session) -> usize {
    let bad = |id: &filmcraft_project::ItemId| {
        let why = s.media.offline_status(*id);
        why.is_some_and(|w| w.reason == filmcraft_render::offline::OfflineReason::Unreadable)
    };
    s.project.items.keys().filter(|id| bad(id)).count()
}
fn summary(s: &Session) -> Value {
    json!({
        "revision": s.render_revision(),
        "dirty": s.is_dirty(),
        "undo": s.history.undo.last().map(|step| &step.0),
        "redo": s.history.redo.last().map(|step| &step.0),
        "playhead": s.playhead().seconds(),
        "duration": length(s).seconds(),
        "path": s.path,
        "recording": s.voiceover.recording(),
        "unreadable": unreadable(s),
    })
}
/// Requests that cannot change what a moment of the edit looks like.
fn steady(method: &str, params: &Value) -> bool {
    match method {
        "run" => commands::command_specs()
            .iter()
            .any(|c| Some(c.id) == params["command"].as_str() && !c.journal),
        _ => [
            "frame", "play", "pause", "state", "commands", "clip", "outputs", "length", "system",
            "before",
        ]
        .contains(&method),
    }
}
/// What a command is given, ready for the checks.
fn input_of(step: &Value) -> Value {
    let input = step.get("input").filter(|v| !v.is_null()).cloned();
    exports::plain(input.unwrap_or_else(|| json!({})))
}
fn seconds(params: &Value, name: &str) -> Result<Tick, String> {
    let value = params[name]
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("{name} must be a number of seconds."))?;
    Ok(Tick::from_seconds_f64(value))
}

impl Engine {
    /// Reading a file can take seconds, so it never holds up an edit.
    fn look(&self, method: &str, request: &Value) {
        let view = View::of(&hold(&self.session));
        let (method, request, id) = (method.to_owned(), request.clone(), request["id"].clone());
        let work = Box::new(move || {
            let params = &request["params"];
            let view = view.ok_or("There is no sequence yet.")?;
            if method == "still" {
                return media::still(&view, seconds(params, "seconds")?, 960);
            }
            let width = params["width"].as_u64().unwrap_or(160).clamp(16, 1920) as usize;
            if let Some(path) = params["path"].as_str().filter(|_| method == "picture") {
                return media::picture_of_file(&view, path, seconds(params, "seconds")?, width);
            }
            let item = params["item"].as_u64().ok_or("item is required.")?;
            if method == "graph" {
                return media::graph(&view, item);
            }
            let mut at = seconds(params, "seconds")?;
            if params["within"].as_bool().unwrap_or(false) {
                at = at.saturating_add(media::begins(&view, item));
            }
            media::picture(&view, item, at, width)
        });
        self.readers.add(Job { id, work });
    }
    /// Hundreds of files may have to be read for the library, so it never holds up an edit.
    fn library(&self, method: &str, request: &Value) {
        let view = View::of(&hold(&self.session));
        let (method, request, id) = (method.to_owned(), request.clone(), request["id"].clone());
        let work = Box::new(move || looks::look(&method, view.as_ref(), &request["params"]));
        self.readers.add(Job { id, work });
    }
    /// The model takes up to some seconds for a picture.
    fn larger(&self, request: &Value) {
        let view = View::of(&hold(&self.session));
        let (request, id) = (request.clone(), request["id"].clone());
        let work = Box::new(move || {
            let view = view.ok_or("There is no sequence yet.")?;
            upscale::look(&view, &request["params"])
        });
        self.readers.add(Job { id, work });
    }
    /// Playback and recording belong together, so whatever ends one ends the other.
    fn halt(&mut self) {
        self.player.stop();
        player::finish_take(&mut hold(&self.session));
    }
    fn answer(&mut self, method: &str, params: &Value) -> Result<Value, String> {
        match method {
            "run" => {
                let id = params["command"].as_str().ok_or("command is required.")?;
                let input = input_of(params);
                // The edit that plays or records is about to be put away.
                if [
                    "file.open",
                    "file.newProject",
                    "file.revert",
                    "file.recover",
                ]
                .contains(&id)
                {
                    self.halt();
                }
                let mut s = hold(&self.session);
                exports::check(&mut s, id, &input)?;
                let result = if upscale::links(&s, id) {
                    s.edit_group("Link Media", |s| {
                        let result = s.execute(id, input)?;
                        upscale::linked(s).map(|()| result)
                    })
                } else if looks::begins(&s, id, &input) {
                    s.edit_group("Colour", |s| s.execute(id, input))
                } else {
                    s.execute(id, input)
                };
                let result = result.map_err(|e| e.to_string())?;
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            }
            // Several commands as one undo step. If one fails, none of them happened.
            "group" => {
                let label = params["label"].as_str().unwrap_or("Edit").to_owned();
                let steps = params["steps"].as_array().ok_or("steps is required.")?;
                let steps: Vec<(&str, Value)> = steps
                    .iter()
                    .map(|step| (step["command"].as_str().unwrap_or_default(), input_of(step)))
                    .collect();
                let mut s = hold(&self.session);
                for (id, _) in &steps {
                    // They move through the history that a group needs to take itself back.
                    if ["edit.undo", "edit.redo"].contains(id)
                        || id.starts_with("history.")
                        || id.starts_with("file.") && !IN_GROUPS.contains(id)
                    {
                        return Err(format!("{id} cannot be part of a group. Run it by itself."));
                    }
                }
                let results = s
                    .edit_group(&label, |s| {
                        steps
                            .iter()
                            .map(|(id, input)| {
                                // Not before its turn: an earlier step may have opened another
                                // sequence. A refusal takes back what the steps before it did.
                                exports::check(s, id, input)
                                    .map_err(filmcraft_engine::EngineError::Other)?;
                                let done = s.execute(id, input.clone())?;
                                if upscale::links(s, id) {
                                    upscale::linked(s)?;
                                }
                                Ok(done)
                            })
                            .collect::<Result<Vec<_>, _>>()
                    })
                    .map_err(|e| e.to_string())?;
                tell(&mut s);
                Ok(json!({"results": results, "state": summary(&s)}))
            }
            // Every command with whether it can run now, and why not.
            "commands" => {
                let s = hold(&self.session);
                Ok(commands::command_specs()
                    .iter()
                    .map(|c| {
                        json!({"id": c.id, "label": c.label, "menu": c.menu, "shortcut": c.shortcut, "params": c.params,
                            "query": !c.journal, "blocked": (c.enabled)(&s).err()})
                    })
                    .collect())
            }
            // One clip with every effect, keyframe and mask, and its values at the playhead.
            "clip" => {
                let id =
                    filmcraft_project::ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
                let s = hold(&self.session);
                let (track, item) = s
                    .active_sequence()
                    .and_then(|q| q.find_item(id))
                    .ok_or("That clip is gone.")?;
                let time = item.source_time_at(s.playhead());
                let now: Vec<Value> = item
                    .effects
                    .iter()
                    .map(|e| {
                        e.params
                            .iter()
                            .map(|(name, p)| (name.clone(), json!(p.value_at(time))))
                            .collect::<serde_json::Map<_, _>>()
                            .into()
                    })
                    .collect();
                // As large as the renderer takes it, and how wide its pixels are beside the edit's.
                let wide = s.active_sequence().and_then(|q| {
                    let ratio = filmcraft_project::par_ratio;
                    let own = ratio(s.project.source_par(item.item)?);
                    Some(own / ratio(filmcraft_project::sane_par(q.settings.par)))
                });
                let size = s.project.source_size(item.item);
                let size =
                    size.map(|(w, h)| json!({"width": w, "height": h, "par": wide.unwrap_or(1.)}));
                let kept = s.project.item(item.item);
                let kept = kept.is_some_and(|i| i.metadata.contains_key(kept_clip::ORIGINAL))
                    || upscale::is_larger(&s, item.id);
                Ok(
                    json!({"track": track.0, "clip": item, "now": now, "mediaTime": time.0, "kept": kept, "size": size}),
                )
            }
            // Rebuild an edit of the simple editor as a full project.
            "adopt" => {
                self.halt();
                let mut s = hold(&self.session);
                let result = adopt::adopt(
                    &mut s,
                    &params["project"],
                    &params["paths"],
                    &params["tables"],
                )?;
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            }
            "pack" => {
                let folder = params["folder"].as_str().ok_or("folder is required.")?;
                pack::pack(&mut hold(&self.session), std::path::Path::new(folder))
            }
            "unpack" => {
                let inside = params["inside"].as_str().ok_or("inside is required.")?;
                pack::unpack(inside, params["path"].as_str().ok_or("path is required.")?)
            }
            "export" => {
                let mut s = hold(&self.session);
                self.exports
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .begin(&mut s, params)
            }
            // What a clip and the empty sequence it would be the first in differ in.
            "mismatch" => {
                let s = hold(&self.session);
                let item = params["item"].as_u64().map(filmcraft_project::ItemId);
                let found = item
                    .or(s.state.source_item)
                    .and_then(|i| commands::clip_mismatch(&s, i));
                let told = |q: &filmcraft_project::SequenceSettings| {
                    format!("{} × {} at {} fps", q.width, q.height, q.frame_rate.label())
                };
                Ok(match (found, s.active_sequence()) {
                    (Some(clip), Some(q)) => {
                        json!({"clip": told(&clip), "sequence": told(&q.settings)})
                    }
                    _ => Value::Null,
                })
            }
            // Look whether files changed on disk. The answer comes with the next question.
            "files.look" => {
                hold(&self.session).start_media_scan();
                Ok(Value::Null)
            }
            "files.changed" => {
                let mut s = hold(&self.session);
                let found = s.poll_media_scan().transpose().map_err(|e| e.to_string())?;
                let changed = found.and_then(|r| r["refreshed"].as_array().map(Vec::len));
                if changed.is_some_and(|n| n > 0) {
                    tell(&mut s);
                }
                Ok(json!(changed.unwrap_or(0)))
            }
            // The sound cards by name, for the settings.
            "outputs" => {
                use cpal::traits::{DeviceTrait, HostTrait};
                let all = cpal::default_host().output_devices();
                let named = all.map_err(|e| e.to_string())?;
                let named = named.filter_map(|d| d.description().ok().map(|n| n.name().to_owned()));
                Ok(json!(named.collect::<Vec<_>>()))
            }
            // Which file is at a place now, for telling later whether it is still the same.
            "mark" => {
                let path = params["path"].as_str().ok_or("path is required.")?;
                Ok(json!(
                    exports::mark(std::path::Path::new(path)).map(|m| format!("{m:?}"))
                ))
            }
            "recover" => {
                self.halt();
                let id = params["id"].as_str().ok_or("id is required.")?;
                let name = params["name"].as_str().ok_or("name is required.")?;
                let mut s = hold(&self.session);
                let result = versions::recover(&mut s, id, name);
                tell(&mut s);
                Ok(json!({"result": result?, "state": summary(&s)}))
            }
            "restore" => {
                self.halt();
                let version = params["version"].as_str().ok_or("version is required.")?;
                let name = params["name"].as_str().ok_or("name is required.")?;
                let mut s = hold(&self.session);
                let result = versions::restore(&mut s, version, name);
                tell(&mut s);
                Ok(json!({"result": result?, "state": summary(&s)}))
            }
            // One picture with every named look on it, side by side.
            "looks" => {
                let mut input = params.clone();
                let (data, mut made) = through_file("png", |file| {
                    input["path"] = json!(file);
                    hold(&self.session).execute("lumetri.presetThumbnails", input)
                })?;
                made["url"] = json!(format!("data:image/png;base64,{data}"));
                Ok(made)
            }
            "library.apply" => {
                let chosen = looks::choose(params)?;
                let mut s = hold(&self.session);
                let result = looks::apply(&mut s, &chosen)?;
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            }

            "raster.start" => rasterize::start(&self.session, params),
            "upscale.start" => upscale::start(&self.session, params),
            "upscale.pause" => upscale::pause(params),
            "clip.restore" => {
                let mut s = hold(&self.session);
                let clip = params["clip"].as_u64().ok_or("clip is required.")?;
                let clip = filmcraft_project::ClipId(clip);
                let result = if upscale::is_larger(&s, clip) {
                    upscale::restore(&mut s, clip)?
                } else {
                    kept_clip::restore(&mut s, params)?
                };
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            }
            // The edit without its grades on one side of the monitor. No number turns it off.
            "before" => {
                let at = params["at"].as_f64().filter(|n| n.is_finite());
                let split = at.map(|at| kept::Split {
                    at: (at.clamp(0., 1.) * 10_000.).round() as u16,
                    across: params["across"].as_bool().unwrap_or(true),
                });
                let mut before = self.screen.before.lock();
                **before.as_mut().map_err(|e| e.to_string())? = split;
                Ok(Value::Null)
            }
            // Everything said in one file, whether the edit uses it or not.
            "transcript" => {
                let item = params["item"].as_u64().ok_or("item is required.")?;
                let s = hold(&self.session);
                let found = s.project.transcripts.get(&filmcraft_project::ItemId(item));
                let found = found.ok_or("This file has no transcript.")?;
                serde_json::to_value(&**found).map_err(|e| e.to_string())
            }
            // A voice before it is used. Nothing is added to the edit.
            "hear" => {
                let mut input = params.clone();
                let (sound, _) = through_file("wav", |file| {
                    input["path"] = json!(file);
                    hold(&self.session).execute("tts.preview", input)
                })?;
                Ok(json!({"wav": sound}))
            }
            // The colours the user keeps with the project, with their names.
            "palette" => {
                let s = hold(&self.session);
                let named = |c| s.project.custom_color_names.get(c);
                let all = s.project.custom_colors.iter();
                Ok(all
                    .map(|c| json!({"color": c.hex(), "name": named(c)}))
                    .collect())
            }
            // How long a file is, before it takes the place of a video.
            "length" => {
                let path = params["path"].as_str().ok_or("path is required.")?;
                let source = filmcraft_engine::media_pool::MediaPool::default()
                    .open_file(path, &FsServices)
                    .map_err(|e| e.to_string())?;
                Ok(json!(source.info().duration.seconds()))
            }
            "youtube" => Ok(youtube::list(&hold(&self.session)).into()),
            "youtube.add" | "youtube.original" => {
                self.halt();
                let mut s = hold(&self.session);
                let adding = method == "youtube.add";
                let label = if adding {
                    "Add YouTube clip"
                } else {
                    "Link original"
                };
                let result = s
                    .edit_group(label, |s| {
                        let done = if adding {
                            youtube::add(s, params)
                        } else {
                            youtube::original(s, params)
                        };
                        done.map_err(filmcraft_engine::EngineError::Other)
                    })
                    .map_err(|e| e.to_string())?;
                tell(&mut s);
                Ok(json!({"result": result, "state": summary(&s)}))
            }
            "state" => Ok(summary(&hold(&self.session))),
            "frame" => {
                let scale = params["scale"].as_f64().unwrap_or(0.5).clamp(0.05, 1.) as f32;
                if let Ok(mut s) = self.player.scale.lock() {
                    *s = scale;
                }
                let mut s = hold(&self.session);
                let at = if params["seconds"].is_null() {
                    s.playhead()
                } else {
                    seconds(params, "seconds")?
                };
                let at = s.sequence_rate().snap(at.max(Tick::ZERO));
                let moved = at != s.playhead();
                s.set_playhead(at);
                if moved && s.prefs.audio.scrub_audio && !self.player.playing() {
                    self.player.scrub(&s, at);
                }
                let view = View::of(&s).ok_or("There is no sequence to show.")?;
                drop(s);
                self.screen.show(Shot {
                    view,
                    at,
                    scale,
                    playing: false,
                });
                Ok(json!({"seconds": at.seconds()}))
            }
            "play" => {
                self.halt();
                let shared = self.session.clone();
                let s = hold(&shared);
                let speed = params["speed"]
                    .as_f64()
                    .filter(|n| n.is_finite() && *n != 0.)
                    .unwrap_or(1.)
                    .clamp(-32., 32.);
                let end = length(&s);
                let low = if params["from"].is_null() {
                    Tick::ZERO
                } else {
                    seconds(params, "from")?
                };
                let high = if params["to"].is_null() {
                    end
                } else {
                    seconds(params, "to")?.min(end)
                };
                if high <= low {
                    return Err("There is nothing to play.".into());
                }
                let now = s.playhead();
                let (from, until) = if speed < 0. {
                    (if now <= low { high } else { now }, low)
                } else {
                    (if now >= high || now < low { low } else { now }, high)
                };
                let run = Run {
                    from,
                    until,
                    repeat: params["loop"].as_bool().unwrap_or(false),
                    speed,
                };
                self.player
                    .play(&s, self.session.clone(), self.screen.clone(), run);
                Ok(json!({"from": from.seconds(), "to": until.seconds()}))
            }
            // What this copy can read and write on this Mac.
            "system" => {
                let mut report = filmcraft_engine::project_tools::system_report();
                let chip = self.screen.chip.load(Ordering::Acquire);
                if let Some(checks) = report["checks"].as_array_mut() {
                    checks.push(json!({"name": "Graphics chip", "ok": chip,
                        "detail": if chip { "draws the edit" } else { "not used; the processor draws the edit" }}));
                }
                let (pictures, bytes) = self.screen.memory();
                report["pictures"] = json!({"count": pictures, "bytes": bytes});
                Ok(report)
            }
            "live" => {
                self.screen
                    .live
                    .store(params["on"].as_bool().unwrap_or(false), Ordering::Release);
                Ok(Value::Null)
            }
            // Record the microphone from the playhead while the edit plays.
            "record" => {
                self.halt();
                let shared = self.session.clone();
                let mut s = hold(&shared);
                let input = if params.is_object() {
                    params.clone()
                } else {
                    json!({})
                };
                let take = s
                    .execute("audio.voiceover.start", input)
                    .map_err(|e| e.to_string())?;
                let from = Tick(take["captureStart"].as_i64().unwrap_or(0));
                let most = player::take_limit(&s);
                let until = take["punchOut"].as_i64().map_or(most, |end| {
                    most.min(Tick(end + take["postroll"].as_i64().unwrap_or(0)))
                });
                let run = Run {
                    from,
                    until,
                    repeat: false,
                    speed: 1.,
                };
                self.player
                    .play(&s, self.session.clone(), self.screen.clone(), run);
                Ok(take)
            }
            "pause" => {
                self.halt();
                Ok(summary(&hold(&self.session)))
            }
            _ => Err(format!("Unknown request {method}.")),
        }
    }
}

/// Some commands only write files. This gives what they wrote, in base64, and leaves no file.
fn through_file(
    kind: &str,
    write: impl FnOnce(&std::path::Path) -> filmcraft_engine::Result<Value>,
) -> Result<(String, Value), String> {
    let file = std::env::temp_dir().join(format!("cutline-{}.{kind}", std::process::id()));
    let done = write(&file);
    let data = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);
    let done = done.map_err(|e| e.to_string())?;
    let data = data.map_err(|e| e.to_string())?;
    Ok((base64::engine::general_purpose::STANDARD.encode(data), done))
}

#[cfg(test)]
mod tests {
    use super::*;
    use filmcraft_engine::voiceover::{AudioInput, InputFormat};
    use std::sync::atomic::AtomicBool;

    /// Knows whether it is on, and hears nothing.
    struct Stub(Arc<AtomicBool>);
    impl AudioInput for Stub {
        fn devices(&self) -> Vec<String> {
            vec!["Stub".into()]
        }
        fn channels(&self, _: &str) -> u16 {
            1
        }
        fn start(&mut self, _: &str, sample_rate: u32) -> Result<InputFormat, String> {
            self.0.store(true, Ordering::Release);
            Ok(InputFormat {
                sample_rate,
                channels: 1,
            })
        }
        fn read(&mut self, frames: usize) -> Vec<Vec<f32>> {
            vec![vec![0.; frames]]
        }
        fn discard(&mut self) {}
        fn stop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    #[test]
    fn whatever_ends_playback_switches_the_microphone_off() {
        let on = Arc::new(AtomicBool::new(false));
        let folder =
            std::env::temp_dir().join(format!("cutline-engine-mic-{}", std::process::id()));
        let mut session = Session::new(Arc::new(FsServices));
        session.voiceover.input = Some(Box::new(Stub(on.clone())));
        let mut engine = Engine {
            session: Arc::new(Mutex::new(session)),
            screen: Arc::default(),
            player: Player::default(),
            readers: Readers::default(),
            exports: Arc::default(),
        };
        let video =
            json!({"video": "abcdefghij1", "title": "Talk", "duration": 60, "from": 0, "to": 9});
        engine
            .answer("youtube.add", &video)
            .expect("a sequence to record over");
        let endings = [
            ("pause", Value::Null),
            ("play", json!({})),
            ("youtube.add", video),
            (
                "run",
                json!({"command": "file.newProject", "input": {"force": true}}),
            ),
        ];
        for (method, params) in endings {
            let _ = engine.answer(
                "run",
                &json!({"command": "audio.voiceover.settings", "input": {"prerollSeconds": 0}}),
            );
            engine
                .answer("record", &json!({"dir": folder}))
                .expect(method);
            assert!(on.load(Ordering::Acquire), "{method}: recording");
            std::thread::sleep(Duration::from_millis(120));
            engine.answer(method, &params).expect(method);
            assert!(!on.load(Ordering::Acquire), "{method}: off");
            assert!(
                !hold(&engine.session).voiceover.recording(),
                "{method}: finished"
            );
        }
        let _ = std::fs::remove_dir_all(&folder);
        // Longer than the engine accepts in one take: the microphone goes off and what fits is kept.
        let _ = engine.answer(
            "youtube.add",
            &json!({"video": "abcdefghij1", "title": "Talk", "duration": 60, "from": 0, "to": 9}),
        );
        engine
            .answer("record", &json!({"dir": folder}))
            .expect("record");
        engine.player.stop();
        std::thread::sleep(Duration::from_millis(120));
        let mut s = hold(&engine.session);
        let most = player::take_limit(&s);
        assert!(most.seconds() < 268_435_456. / 48_000.);
        // The sound itself would take a gigabyte, so this take claims a very fast microphone.
        s.voiceover.rec.as_mut().expect("recording").format.channels = u16::MAX;
        s.set_playhead(Tick::from_seconds_f64(7200.));
        player::finish_take(&mut s);
        assert!(!on.load(Ordering::Acquire), "too long: off");
        assert!(!s.voiceover.recording(), "too long: finished");
        drop(s);
        let _ = std::fs::remove_dir_all(folder);
    }
}
