//! Runs the editing engine, a separate program that sits beside this one, and passes messages
//! between it and the editor page. It starts when it is first needed. If it dies, the page is
//! told and the next request starts it again.
use super::{blocking, library::grant, update::Edit, Desktop};
use crate::{
    modules::media::{infrastructure::fingerprint, profile},
    shared::{msg, Outcome},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicI64, AtomicU64, Ordering},
        mpsc, Arc, Condvar, Mutex, MutexGuard, PoisonError,
    },
    time::Duration,
};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State};
use uuid::Uuid;

const JSON: u8 = 1;
const FRAME: u8 = 2;
/// Larger than any message the engine sends. A longer one means the pipe is out of step.
const LIMIT: usize = 512 * 1024 * 1024;
const STOPPED: &str = "The editing engine stopped. Your last saved edit is safe. Try again.";
type Reply = Result<Value, String>;
type Waiting = Mutex<HashMap<u64, mpsc::Sender<Reply>>>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The newest picture. The page asks for the one after the last it has, so frames never queue.
#[derive(Default)]
struct Frames {
    last: Mutex<(u64, Vec<u8>)>,
    fresh: Condvar,
}
impl Frames {
    fn put(&self, data: Vec<u8>) {
        let mut last = lock(&self.last);
        *last = (last.0 + 1, data);
        self.fresh.notify_all();
    }
    /// The number of the frame, then the frame. Empty when nothing new came in time.
    fn after(&self, seen: u64, patience: Duration) -> Vec<u8> {
        let old = |l: &mut (u64, Vec<u8>)| l.0 == 0 || l.0 == seen;
        let (mut last, _) = self
            .fresh
            .wait_timeout_while(lock(&self.last), patience, old)
            .unwrap_or_else(PoisonError::into_inner);
        if old(&mut last) {
            return vec![];
        }
        let mut out = Vec::with_capacity(last.1.len() + 8);
        out.extend(last.0.to_le_bytes());
        out.extend(&last.1);
        out
    }
}

struct Running {
    child: Child,
    input: Option<ChildStdin>,
    serial: u64,
    /// Exports this engine was asked for and has not reported the end of.
    exports: Arc<AtomicI64>,
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default)]
pub struct Engine {
    running: Mutex<Option<Running>>,
    waiting: Arc<Waiting>,
    frames: Arc<Frames>,
    next: AtomicU64,
}

fn program() -> Outcome<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("CUTLINE_ENGINE") {
        return Ok(path.into());
    }
    let path = std::env::current_exe()
        .map_err(msg)?
        .with_file_name("cutline-engine");
    if path.is_file() {
        Ok(path)
    } else {
        Err("This copy of Cutline has no editing engine. Build it with scripts/engine.sh.".into())
    }
}
/// One message: its kind and content. `None` at the end or when the stream makes no sense.
fn receive(from: &mut impl Read) -> Option<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    from.read_exact(&mut head).ok()?;
    let size = u32::from_le_bytes(head[1..5].try_into().ok()?) as usize;
    if size > LIMIT {
        return None;
    }
    let mut data = vec![0; size];
    from.read_exact(&mut data).ok()?;
    Some((head[0], data))
}
/// Hand replies to whoever asked and everything else to `event`.
fn listen(mut from: impl Read, waiting: &Waiting, frames: &Frames, event: impl Fn(Value)) {
    while let Some((kind, data)) = receive(&mut from) {
        match kind {
            FRAME => frames.put(data),
            JSON => {
                let Ok(mut value) = serde_json::from_slice::<Value>(&data) else {
                    continue;
                };
                let Some(id) = value["id"].as_u64() else {
                    event(value);
                    continue;
                };
                if let Some(asker) = lock(waiting).remove(&id) {
                    let _ = asker.send(match value["error"].as_str() {
                        Some(e) => Err(e.into()),
                        None => Ok(value["result"].take()),
                    });
                }
            }
            _ => return,
        }
    }
}

impl Engine {
    fn start(&self, app: &AppHandle) -> Outcome<Running> {
        let data = app.state::<Desktop>().root.join("Engine");
        std::fs::create_dir_all(&data).map_err(msg)?;
        let mut child = Command::new(program()?)
            .arg(&data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| format!("The editing engine did not start: {e}"))?;
        let input = child.stdin.take();
        let output = child.stdout.take().ok_or(STOPPED)?;
        let serial = self.next.fetch_add(1, Ordering::Relaxed);
        let (app, waiting, frames) = (app.clone(), self.waiting.clone(), self.frames.clone());
        let exports = Arc::new(AtomicI64::new(0));
        let ended = exports.clone();
        std::thread::spawn(move || {
            listen(BufReader::new(output), &waiting, &frames, |event| {
                if event["event"] == "exported" {
                    ended.fetch_sub(1, Ordering::Relaxed);
                }
                let _ = app.emit_to("main", "engine", event);
            });
            let engine = &app.state::<Desktop>().engine;
            let mut running = lock(&engine.running);
            if running.as_ref().is_some_and(|r| r.serial == serial) {
                *running = None;
                // Nobody else will answer these.
                for (_, asker) in lock(&waiting).drain() {
                    let _ = asker.send(Err(STOPPED.into()));
                }
                let _ = app.emit_to("main", "engine", json!({"event": "gone"}));
            }
        });
        Ok(Running {
            child,
            input,
            serial,
            exports,
        })
    }
    pub fn ask(&self, app: &AppHandle, method: &str, params: Value) -> Reply {
        // Held while the request runs, and before an engine could be started: none starts and no
        // edit changes while the app is being replaced.
        let desktop = app.state::<Desktop>();
        let _pass = desktop.gate.enter("The full editor is working")?;
        self.send(app, method, params, None)
    }
    /// Without `patience` the engine is started if need be and waited for as long as it takes.
    /// With it, which is how an update asks past the shut gate, only a running one is asked.
    fn send(
        &self,
        app: &AppHandle,
        method: &str,
        params: Value,
        patience: Option<Duration>,
    ) -> Reply {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        let mut running = lock(&self.running);
        if running.is_none() {
            if patience.is_some() {
                return Err(STOPPED.into());
            }
            *running = Some(self.start(app)?);
        }
        let exports = running.as_ref().ok_or(STOPPED)?.exports.clone();
        counted(&exports, method, move || {
            lock(&self.waiting).insert(id, tx);
            let line = json!({"id": id, "method": method, "params": params}).to_string() + "\n";
            let sent = running
                .as_mut()
                .and_then(|r| r.input.as_mut())
                .is_some_and(|input| input.write_all(line.as_bytes()).is_ok());
            drop(running);
            if !sent {
                lock(&self.waiting).remove(&id);
                return Err(STOPPED.into());
            }
            match patience {
                None => rx.recv().unwrap_or_else(|_| Err(STOPPED.into())),
                Some(most) => rx.recv_timeout(most).unwrap_or_else(|_| {
                    lock(&self.waiting).remove(&id);
                    Err(STOPPED.into())
                }),
            }
        })
    }
    /// What a running engine is busy with, for an update. `None` while none runs, and `Some(None)`
    /// when it did not say. It is never started for this.
    pub fn now(&self, app: &AppHandle) -> Option<Option<Edit>> {
        let exports = lock(&self.running).as_ref()?.exports.clone();
        let patience = Some(Duration::from_secs(5));
        Some(Edit::settled(|| {
            // The jobs first: the state read after them knows what the finished ones changed.
            let jobs = json!({"command": "jobs.list", "input": {}});
            let jobs = self.send(app, "run", jobs, patience).ok()?;
            let state = self.send(app, "state", json!({}), patience).ok()?;
            Edit::read(&state, &jobs, exports.load(Ordering::Relaxed) > 0)
        }))
    }
    /// Close the engine and wait for it to leave by itself. Says whether it did. One that did not
    /// is killed.
    pub fn end(&self, patience: Duration) -> bool {
        let Some(mut running) = lock(&self.running).take() else {
            return true;
        };
        // Closing the pipe lets the engine write down unsaved changes and leave by itself.
        drop(running.input.take());
        let until = std::time::Instant::now() + patience;
        while std::time::Instant::now() < until {
            if !matches!(running.child.try_wait(), Ok(None)) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }
    pub fn stop(&self) {
        self.end(Duration::from_secs(2));
    }
}
/// An export counts from before it is asked for, and no longer when asking for it fails.
fn counted(exports: &AtomicI64, method: &str, ask: impl FnOnce() -> Reply) -> Reply {
    let export = i64::from(method == "export");
    exports.fetch_add(export, Ordering::Relaxed);
    let reply = ask();
    if reply.is_err() {
        exports.fetch_sub(export, Ordering::Relaxed);
    }
    reply
}

#[tauri::command]
pub async fn engine(app: AppHandle, method: String, mut params: Value) -> Reply {
    if method == "adopt" {
        // Where the user's conversion tables are. The page does not know and does not choose.
        params["tables"] = json!(profile::tables(&app.state::<Desktop>().root));
    }
    blocking(move || app.state::<Desktop>().engine.ask(&app, &method, params)).await
}
#[tauri::command]
pub async fn engine_frame(desktop: State<'_, Desktop>, after: u64) -> Outcome<Response> {
    let frames = desktop.engine.frames.clone();
    let data = blocking(move || Ok(frames.after(after, Duration::from_millis(900)))).await?;
    Ok(Response::new(data))
}
/// Where the full edit of a project is kept, and whether there is one yet.
#[tauri::command]
pub async fn engine_edit(desktop: State<'_, Desktop>, id: String) -> Outcome<Value> {
    let folder = edits(&desktop.root);
    blocking(move || {
        let path = folder.join(edit_name(&id)?);
        std::fs::create_dir_all(&folder).map_err(msg)?;
        Ok(json!({"Path": path, "Exists": path.is_file()}))
    })
    .await
}
/// Inside a `.cutline` file: the full edit with its media, and which edit here it was made from.
const INSIDE: &str = "Edit";
const STAMP: &str = "stamp";

/// How the full edit in a project file relates to the one on this Mac.
#[derive(Debug, PartialEq)]
pub enum Packed {
    /// There is none in the file, or it is the one that is here.
    Nothing,
    /// There is none here yet. This is where the file keeps it.
    New(PathBuf),
    /// Both exist and are not the same.
    Different(PathBuf),
}
fn edits(root: &Path) -> PathBuf {
    root.join("Engine").join("Edits")
}
/// The file that holds a project's full edit.
pub fn edit_file(root: &Path, id: &str) -> Outcome<PathBuf> {
    Ok(edits(root).join(edit_name(id)?))
}
/// What the edit here was unpacked from: the file's stamp, and the edit's own digest right after.
fn origin(edit: &Path) -> PathBuf {
    edit.with_extension("from")
}
pub fn packed(root: &Path, id: &str, file: &Path) -> Outcome<Packed> {
    let inside = file.join(INSIDE).join("Edit.fcproj");
    if !inside.is_file() {
        return Ok(Packed::Nothing);
    }
    let here = edits(root).join(edit_name(id)?);
    if !here.is_file() {
        return Ok(Packed::New(inside));
    }
    let stamp = std::fs::read_to_string(file.join(INSIDE).join(STAMP)).unwrap_or_default();
    let now = fingerprint(&here)?;
    let from = std::fs::read_to_string(origin(&here)).unwrap_or_default();
    let same = !stamp.is_empty() && (stamp == now || from == format!("{stamp} {now}"));
    Ok(if same {
        Packed::Nothing
    } else {
        Packed::Different(inside)
    })
}
/// Put the full edit into the project file that was just saved.
#[tauri::command]
pub async fn engine_pack(app: AppHandle, project: String) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let _pass = state.gate.enter("Saving a project")?;
        let file = state
            .store()?
            .file(&project)
            .ok_or("Save the project first.")?;
        let here = edits(&state.root).join(edit_name(&project)?);
        let part = file.join(format!(".edit-{}", Uuid::new_v4()));
        let done = state.engine.ask(&app, "pack", json!({"folder": part}))?;
        let put = std::fs::write(part.join(STAMP), fingerprint(&here)?)
            .map_err(msg)
            .and_then(|()| replace(&part, &file.join(INSIDE)));
        if put.is_err() {
            let _ = std::fs::remove_dir_all(&part);
        }
        put.map(|()| done)
    })
    .await
}
/// Swap a finished folder in. The one before it stays until the new one is in place. Its media
/// moves along even when the edit no longer shows it: undo here, or a copy of the project, can
/// still use a file whose only place is this one.
fn replace(new: &Path, place: &Path) -> Outcome<()> {
    let old = place.with_file_name(format!(".edit-{}", Uuid::new_v4()));
    let had = place.exists();
    let mut kept = vec![];
    if had {
        std::fs::rename(place, &old).map_err(msg)?;
        let entries = std::fs::read_dir(&old).map_err(msg)?.flatten();
        kept.extend(entries.map(|f| f.file_name()));
        kept.retain(|name| !new.join(name).exists());
    }
    let back = |moved: &[std::ffi::OsString]| {
        for name in moved {
            let _ = std::fs::rename(new.join(name), old.join(name));
        }
        if had {
            let _ = std::fs::rename(&old, place);
        }
    };
    for (n, name) in kept.iter().enumerate() {
        if let Err(e) = std::fs::rename(old.join(name), new.join(name)) {
            back(&kept[..n]);
            return Err(msg(e));
        }
    }
    if let Err(e) = std::fs::rename(new, place) {
        back(&kept);
        return Err(msg(e));
    }
    if had {
        let _ = std::fs::remove_dir_all(old);
    }
    Ok(())
}
/// Remember where an edit came from, so that opening the same file again asks nothing.
#[tauri::command]
pub async fn engine_unpacked(
    desktop: State<'_, Desktop>,
    project: String,
    inside: String,
) -> Outcome<()> {
    let (root, gate) = (desktop.root.clone(), desktop.gate.clone());
    blocking(move || {
        let _pass = gate.enter("Opening a project")?;
        let here = edits(&root).join(edit_name(&project)?);
        let stamp = PathBuf::from(inside).with_file_name(STAMP);
        let stamp = std::fs::read_to_string(stamp).unwrap_or_default();
        let digest = fingerprint(&here)?;
        std::fs::write(origin(&here), format!("{stamp} {digest}")).map_err(msg)
    })
    .await
}
/// Project ids come from project files too, so they never choose the folder.
fn edit_name(id: &str) -> Outcome<String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    if id.is_empty() || id.len() > 64 || !id.chars().all(plain) {
        return Err("This project has an unusual id. Save it as a copy first.".into());
    }
    Ok(format!("{id}.fcproj"))
}
/// A finished export joins the project's other exports, so it can be reviewed and uploaded.
#[tauri::command]
pub async fn engine_exported(app: AppHandle, project: String, path: String) -> Outcome<Value> {
    blocking(move || {
        let desktop = app.state::<Desktop>();
        let _pass = desktop.gate.enter("Keeping an export")?;
        let path = PathBuf::from(path);
        let digest = fingerprint(&path)?;
        let file = grant(&app, &path)?;
        let id = Uuid::new_v4().to_string();
        let store = app.state::<Desktop>().store()?;
        store.finish(&id, &file, &digest, &project)?;
        Ok(json!({"Id": id, "Path": file}))
    })
    .await
}
/// Agents export without a dialog, so they get a new file in one known folder.
#[tauri::command]
pub async fn engine_new_path(app: AppHandle, name: String, format: String) -> Outcome<String> {
    let movies = app.path().video_dir().map_err(msg)?;
    blocking(move || {
        let path = unused(&movies, &name.replace(['/', ':', '\\'], "-"), &format)?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}
fn unused(movies: &Path, name: &str, format: &str) -> Outcome<PathBuf> {
    if format.is_empty() || !format.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Choose a file format.".into());
    }
    let dir = movies.join("Cutline");
    std::fs::create_dir_all(&dir).map_err(msg)?;
    let name: String = name.trim_start_matches('.').chars().take(80).collect();
    (1..1000)
        .map(|n| match n {
            1 => dir.join(format!("{name}.{format}")),
            n => dir.join(format!("{name} {n}.{format}")),
        })
        .find(|p| !p.exists())
        .ok_or("Clear out the Movies/Cutline folder first.".into())
}
/// An address at which the page can play one file of the edit, for the source monitor.
#[tauri::command]
pub async fn engine_media(app: AppHandle, path: String) -> Outcome<String> {
    blocking(move || {
        let known = app.state::<Desktop>().engine.ask(
            &app,
            "run",
            json!({"command": "media.status", "input": {}}),
        )?;
        address(&known["result"], &path)?;
        Ok(asset(&grant(&app, Path::new(&path))?))
    })
    .await
}
/// Show one file of the edit in the Finder.
#[tauri::command]
pub async fn engine_reveal(app: AppHandle, item: u64) -> Outcome<()> {
    blocking(move || {
        let found = app.state::<Desktop>().engine.ask(
            &app,
            "run",
            json!({"command": "file.reveal", "input": {"items": [item]}}),
        )?;
        let path = found["result"]["paths"][0]
            .as_str()
            .filter(|p| Path::new(p).exists())
            .ok_or("This file is not where it was.")?;
        std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(msg)?;
        Ok(())
    })
    .await
}
/// As `convertFileSrc` in the page writes it.
fn asset(path: &str) -> String {
    let mut out = String::from("asset://localhost/");
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte.into());
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}
/// Only files of the open edit. The page has no other reason to read a file.
fn address(status: &Value, path: &str) -> Outcome<()> {
    let known = status
        .as_array()
        .is_some_and(|all| all.iter().any(|m| m["path"] == path));
    if known {
        Ok(())
    } else {
        Err("This file is not part of the edit.".into())
    }
}
/// The commands only take paths, so the choice of a file stays with the user and macOS.
#[tauri::command]
pub async fn engine_pick(extensions: Vec<String>, many: bool) -> Outcome<Vec<String>> {
    let mut window = rfd::AsyncFileDialog::new();
    if !extensions.is_empty() {
        window = window.add_filter("Files", &extensions);
    }
    let chosen = if many {
        window.pick_files().await.unwrap_or_default()
    } else {
        window.pick_file().await.into_iter().collect()
    };
    Ok(chosen
        .iter()
        .map(|f| f.path().to_string_lossy().into_owned())
        .collect())
}
/// Let the user choose a folder. None when they changed their mind.
#[tauri::command]
pub async fn engine_folder() -> Outcome<Option<String>> {
    Ok(rfd::AsyncFileDialog::new()
        .pick_folder()
        .await
        .map(|f| f.path().to_string_lossy().into_owned()))
}
#[tauri::command]
pub async fn engine_save_as(name: String, extensions: Vec<String>) -> Outcome<Option<String>> {
    let mut window = rfd::AsyncFileDialog::new().set_file_name(name);
    if !extensions.is_empty() {
        window = window.add_filter("Files", &extensions);
    }
    let chosen = window.save_file().await;
    Ok(chosen.map(|f| f.path().to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(kind: u8, data: &[u8]) -> Vec<u8> {
        let mut out = vec![kind];
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(data);
        out
    }
    #[test]
    fn replies_reach_their_asker_and_events_reach_the_page() {
        let waiting = Mutex::new(HashMap::new());
        let (tx, good) = mpsc::channel();
        let (tx2, bad) = mpsc::channel();
        lock(&waiting).extend([(7, tx), (8, tx2)]);
        let mut stream = message(JSON, br#"{"event":"changed"}"#);
        stream.extend(message(JSON, br#"{"id":8,"error":"no clips selected"}"#));
        stream.extend(message(JSON, br#"{"id":7,"result":{"ok":true}}"#));
        let events = Mutex::new(vec![]);
        listen(&stream[..], &waiting, &Frames::default(), |e| {
            lock(&events).push(e)
        });
        assert_eq!(good.recv().unwrap().unwrap()["ok"], true);
        assert_eq!(bad.recv().unwrap().unwrap_err(), "no clips selected");
        assert_eq!(lock(&events)[0]["event"], "changed");
        assert!(lock(&waiting).is_empty());
    }
    #[test]
    fn an_export_counts_from_before_it_is_asked_for() {
        let exports = AtomicI64::new(0);
        let count = || exports.load(Ordering::Relaxed);
        let during = |method, reply: Reply| {
            let mut seen = 0;
            let _ = counted(&exports, method, || {
                seen = count();
                reply
            });
            (seen, count())
        };
        assert_eq!(during("export", Err("no".into())), (1, 0));
        assert_eq!(during("state", Ok(Value::Null)), (0, 0));
        assert_eq!(during("export", Ok(Value::Null)), (1, 1));
    }
    #[test]
    fn only_the_newest_frame_is_kept_and_none_is_sent_twice() {
        let frames = Frames::default();
        assert!(frames.after(0, Duration::from_millis(1)).is_empty());
        frames.put(vec![1]);
        frames.put(vec![2]);
        let got = frames.after(0, Duration::from_millis(1));
        assert_eq!((got[0], got[8]), (2, 2));
        assert!(frames.after(2, Duration::from_millis(1)).is_empty());
    }
    #[test]
    fn only_files_of_the_edit_can_be_played() {
        let status = json!([{"path": "/a.mp4"}]);
        assert!(address(&status, "/a.mp4").is_ok());
        assert!(address(&status, "/etc/hosts").is_err());
        assert!(address(&Value::Null, "/a.mp4").is_err());
        assert_eq!(
            asset("/a b/é.mp4"),
            "asset://localhost/%2Fa%20b%2F%C3%A9.mp4"
        );
    }
    #[test]
    fn automatic_exports_never_replace_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let first = unused(dir.path(), "My edit", "mp4").unwrap();
        std::fs::write(&first, "x").unwrap();
        let next = unused(dir.path(), "My edit", "mp4").unwrap();
        assert!(next.ends_with("Cutline/My edit 2.mp4"));
        assert!(unused(dir.path(), "My edit", "../mp4").is_err());
    }
    #[test]
    fn a_project_id_cannot_choose_another_folder() {
        assert_eq!(edit_name("0b1c-2d").unwrap(), "0b1c-2d.fcproj");
        for id in ["", "../x", "a/b", "a.b", &"a".repeat(65)] {
            assert!(edit_name(id).is_err(), "{id}");
        }
    }
    #[test]
    fn a_project_file_never_hides_a_newer_edit() {
        let dir = tempfile::tempdir().unwrap();
        let (root, file) = (dir.path().join("app"), dir.path().join("A.cutline"));
        let state = || packed(&root, "p", &file).unwrap();
        std::fs::create_dir_all(edits(&root)).unwrap();
        std::fs::create_dir_all(file.join(INSIDE)).unwrap();
        assert_eq!(state(), Packed::Nothing);
        let inside = file.join(INSIDE).join("Edit.fcproj");
        std::fs::write(&inside, "packed").unwrap();
        assert_eq!(state(), Packed::New(inside.clone()));
        // Saved from this Mac: the stamp names the edit that is here.
        let here = edits(&root).join("p.fcproj");
        std::fs::write(&here, "first").unwrap();
        let stamp = fingerprint(&here).unwrap();
        std::fs::write(file.join(INSIDE).join(STAMP), &stamp).unwrap();
        assert_eq!(state(), Packed::Nothing);
        std::fs::write(&here, "changed since").unwrap();
        assert_eq!(state(), Packed::Different(inside.clone()));
        // Unpacked from this file, then changed.
        let now = fingerprint(&here).unwrap();
        std::fs::write(origin(&here), format!("{stamp} {now}")).unwrap();
        assert_eq!(state(), Packed::Nothing);
        std::fs::write(&here, "changed again").unwrap();
        assert_eq!(state(), Packed::Different(inside));
    }
    #[test]
    fn a_new_edit_takes_the_place_of_the_old_one_and_no_media_is_lost() {
        let dir = tempfile::tempdir().unwrap();
        let (new, place) = (dir.path().join("new"), dir.path().join("Edit"));
        for (folder, files) in [
            (&place, ["Edit.fcproj", "only-copy.mp4"]),
            (&new, ["Edit.fcproj", "b.mp4"]),
        ] {
            std::fs::create_dir(folder).unwrap();
            for file in files {
                std::fs::write(
                    folder.join(file),
                    folder.file_name().unwrap().as_encoded_bytes(),
                )
                .unwrap();
            }
        }
        replace(&new, &place).unwrap();
        let read = |file: &str| std::fs::read_to_string(place.join(file)).unwrap();
        assert_eq!(read("Edit.fcproj"), "new");
        assert_eq!(
            (read("b.mp4"), read("only-copy.mp4")),
            ("new".into(), "Edit".into())
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        // Without a new folder the old one stays complete.
        assert!(replace(&new, &place).is_err());
        assert_eq!(read("only-copy.mp4"), "Edit");
    }
    #[test]
    fn a_broken_stream_ends_instead_of_asking_for_memory() {
        let mut stream = vec![JSON];
        stream.extend(u32::MAX.to_le_bytes());
        assert!(receive(&mut &stream[..]).is_none());
        assert!(receive(&mut &message(FRAME, b"abc")[..6]).is_none());
    }
}
