//! Looking for a newer version and putting it in place of this one. The address and the public key
//! are in `tauri.conf.json` and are fixed when the app is built. Only the user starts a download,
//! and nothing is replaced while anything could be lost. Agents have no part in it.
use super::{blocking, Desktop};
use crate::shared::Outcome;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    future::Future,
    path::Path,
    sync::{Condvar, Mutex, MutexGuard, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Only the app of this name replaces itself. A test build says another one while it is built.
const IDENTIFIER: &str = match option_env!("CUTLINE_UPDATE_ID") {
    Some(id) => id,
    None => "studio.cutline.desktop",
};
const DAY: u64 = 24 * 60 * 60;
/// How long GitHub has to answer, and how long a download may stand still.
const PATIENCE: Duration = Duration::from_secs(15);
const STALL: Duration = Duration::from_secs(30);
pub const SHUT: &str = "Cutline is installing an update. Try again after it has restarted.";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Work that an update must not interrupt holds a pass. Looking whether one is held and shutting
/// the gate are one step, and while the app is being replaced no new work starts.
#[derive(Default)]
pub struct Gate {
    held: Mutex<Held>,
    ended: Condvar,
}
#[derive(Default)]
struct Held {
    /// Waiting for short work to end, or shut. Nothing new enters then.
    shut: bool,
    work: Vec<&'static str>,
}
pub struct Pass<'a>(&'a Gate, &'static str);
pub struct Shut<'a>(&'a Gate);
impl Gate {
    pub fn enter(&self, what: &'static str) -> Outcome<Pass<'_>> {
        let mut held = lock(&self.held);
        if held.shut {
            return Err(SHUT.into());
        }
        held.work.push(what);
        Ok(Pass(self, what))
    }
    /// Shut the gate once what is running has ended. It refuses, and stays open, when that takes
    /// longer than `patience`.
    pub fn shut(&self, patience: Duration) -> Outcome<Shut<'_>> {
        let mut held = lock(&self.held);
        if held.shut {
            return Err(SHUT.into());
        }
        held.shut = true;
        let mut held = self.wait(held, patience);
        if let Some(what) = held.work.first() {
            let why = busy(what);
            held.shut = false;
            return Err(why);
        }
        Ok(Shut(self))
    }
    /// What still runs after waiting a while for it to end, without keeping anything out.
    fn idle(&self, patience: Duration) -> Option<&'static str> {
        self.wait(lock(&self.held), patience).work.first().copied()
    }
    fn wait<'a>(&self, held: MutexGuard<'a, Held>, patience: Duration) -> MutexGuard<'a, Held> {
        self.ended
            .wait_timeout_while(held, patience, |h| !h.work.is_empty())
            .unwrap_or_else(PoisonError::into_inner)
            .0
    }
}
impl Drop for Pass<'_> {
    fn drop(&mut self) {
        let mut held = lock(&self.0.held);
        if let Some(at) = held.work.iter().position(|w| *w == self.1) {
            held.work.swap_remove(at);
        }
        self.0.ended.notify_all();
    }
}
impl Drop for Shut<'_> {
    fn drop(&mut self) {
        lock(&self.0.held).shut = false;
    }
}
fn busy(what: &str) -> String {
    format!("Cutline is still busy: {what}. Install the update when that is done.")
}

/// What the editing engine is in the middle of.
#[derive(Debug, Default, PartialEq)]
pub struct Edit {
    pub recording: bool,
    pub dirty: bool,
    pub exporting: bool,
    pub working: bool,
}
impl Edit {
    /// From the engine's `state` and its list of jobs. `None` when either makes no sense.
    pub fn read(state: &Value, jobs: &Value, exporting: bool) -> Option<Self> {
        let jobs = jobs["result"].as_array()?;
        let finished: Option<Vec<bool>> = jobs.iter().map(|j| j["finished"].as_bool()).collect();
        Some(Self {
            recording: state["recording"].as_bool()?,
            dirty: state["dirty"].as_bool()?,
            exporting,
            working: finished?.contains(&false),
        })
    }
    /// Read until two readings in a row agree: something that ended in between changes the next
    /// one. `None` when a reading failed or they never agree.
    pub fn settled(mut read: impl FnMut() -> Option<Self>) -> Option<Self> {
        let mut last = read()?;
        for _ in 0..5 {
            let next = read()?;
            if next == last {
                return Some(next);
            }
            last = next;
        }
        None
    }
}
/// What the app is doing, as far as this side of it knows.
#[derive(Default)]
pub struct Now {
    pub recording: bool,
    pub working: Option<&'static str>,
    /// `None` while the engine is not running, `Some(None)` when it did not say.
    pub engine: Option<Option<Edit>>,
}
/// Why the app cannot be replaced now. Whatever is not known counts as a reason.
pub fn refusal(now: &Now) -> Option<String> {
    if now.recording {
        return Some("A live stream is being recorded. Stop the recording first.".into());
    }
    if let Some(what) = now.working {
        return Some(busy(what));
    }
    let edit = match &now.engine {
        None => return None,
        Some(None) => {
            return Some(
                "The full editor did not say whether it is busy. Try again in a moment.".into(),
            )
        }
        Some(Some(edit)) => edit,
    };
    let why = if edit.recording {
        "A voice-over is being recorded. Stop it first."
    } else if edit.exporting {
        "An export is running. Install the update when it is done."
    } else if edit.working {
        "The full editor is still working on something. Install the update when that is done."
    } else if edit.dirty {
        "The full edit is not saved yet. Wait a moment and try again."
    } else {
        return None;
    };
    Some(why.into())
}

/// Why this build never replaces itself.
fn not_this_build(identifier: &str, key: &str, debug: bool) -> Option<&'static str> {
    if debug {
        Some("This is a development build, which does not update itself.")
    } else if identifier != IDENTIFIER {
        Some("This copy goes by another name, so it does not update itself.")
    } else if key.is_empty() {
        Some("This copy cannot update itself yet. Get new versions from Releases.")
    } else {
        None
    }
}
/// Why the app cannot be replaced where it is. `program` is the file that runs.
fn not_this_place(program: &Path, read_only: impl Fn(&Path) -> bool) -> Option<&'static str> {
    let bundle = program
        .ancestors()
        .nth(3)
        .filter(|b| b.extension().is_some_and(|e| e == "app"));
    let Some(bundle) = bundle else {
        return Some("Only Cutline.app can update itself.");
    };
    if bundle
        .components()
        .any(|c| c.as_os_str() == "AppTranslocation")
    {
        Some("macOS runs this copy from a temporary place. Move Cutline to Applications, open it from there and try again.")
    } else if read_only(bundle) {
        Some("Cutline is on a disk that cannot be written to. Move it to Applications, open it from there and try again.")
    } else {
        None
    }
}
fn read_only(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return true;
    };
    // SAFETY: a valid C string, and a struct of numbers and names that zeroes can fill.
    unsafe {
        let mut found: libc::statfs = std::mem::zeroed();
        libc::statfs(path.as_ptr(), &mut found) != 0 || found.f_flags & libc::MNT_RDONLY as u32 != 0
    }
}
fn off(app: &AppHandle) -> Option<&'static str> {
    let config = app.config();
    let key = config.plugins.0.get("updater");
    let key = key.and_then(|u| u["pubkey"].as_str()).unwrap_or_default();
    not_this_build(&config.identifier, key, cfg!(debug_assertions)).or_else(|| {
        match std::env::current_exe() {
            Ok(program) => not_this_place(&program, read_only),
            Err(_) => Some("Cutline could not tell where it is."),
        }
    })
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
struct Found {
    version: String,
    notes: String,
}
/// Kept between starts: when GitHub was last asked and what it said.
#[derive(Default, Deserialize, Serialize)]
struct Memo {
    tried: u64,
    found: Option<Found>,
}
impl Memo {
    fn read(file: &Path) -> Self {
        let text = std::fs::read_to_string(file).unwrap_or_default();
        serde_json::from_str(&text).unwrap_or_default()
    }
    fn write(&self, file: &Path) {
        // Without it the next start asks again, which does no harm.
        let _ = serde_json::to_vec(self).map(|text| std::fs::write(file, text));
    }
    /// Once a day. A clock that was set back does not stop it for ever.
    fn due(&self, now: u64) -> bool {
        now < self.tried || now - self.tried >= DAY
    }
}
fn newer(found: &str, own: &str) -> bool {
    let read = |text: &str| semver::Version::parse(text).ok();
    matches!((read(found), read(own)), (Some(found), Some(own)) if found > own)
}
/// One question at a time. The last try is held in memory as well as in the file, so a note that
/// cannot be kept or is damaged does not make the app ask again and again.
async fn known(
    memo: &tokio::sync::Mutex<Option<Memo>>,
    file: &Path,
    manual: bool,
    now: u64,
    look: impl Future<Output = Outcome<Option<Found>>>,
) -> Outcome<Option<Found>> {
    let mut slot = memo.lock().await;
    let memo = slot.get_or_insert_with(|| Memo::read(file));
    if manual || memo.due(now) {
        // Written first, so that a question without an answer counts, too.
        memo.tried = now;
        memo.write(file);
        memo.found = look.await?;
        memo.write(file);
    }
    Ok(memo.found.clone())
}

/// The attempts to install an update. The page numbers them, and only the newest one that was not
/// cancelled may go on, until the replacing begins.
pub struct Attempts<T>(Mutex<Attempt<T>>);
struct Attempt<T> {
    current: u64,
    cancelled: u64,
    replacing: bool,
    task: Option<tokio::task::AbortHandle>,
    ready: Option<T>,
}
impl<T> Default for Attempts<T> {
    fn default() -> Self {
        Self(Mutex::new(Attempt {
            current: 0,
            cancelled: 0,
            replacing: false,
            task: None,
            ready: None,
        }))
    }
}
const CANCELLED: &str = "Cancelled";
impl<T> Attempt<T> {
    fn check(&self, n: u64) -> Outcome<()> {
        if self.current == n && self.cancelled != n {
            Ok(())
        } else {
            Err(CANCELLED.into())
        }
    }
    fn drop_work(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
        self.ready = None;
    }
}
impl<T> Attempts<T> {
    fn begin(&self, n: u64) -> Outcome<()> {
        let mut now = lock(&self.0);
        // The cancel can arrive before what it cancels.
        if now.cancelled == n || now.replacing {
            return Err(CANCELLED.into());
        }
        now.drop_work();
        now.current = n;
        Ok(())
    }
    fn check(&self, n: u64) -> Outcome<()> {
        lock(&self.0).check(n)
    }
    fn cancel(&self, n: u64) {
        let mut now = lock(&self.0);
        if now.replacing {
            return;
        }
        now.cancelled = n;
        if now.current == n {
            now.drop_work();
        }
    }
    /// Take the download for replacing the app with it. From here a cancel is too late.
    fn take(&self, n: u64) -> Outcome<T> {
        let mut now = lock(&self.0);
        now.check(n)?;
        let ready = now.ready.take().ok_or("Download the update first.")?;
        now.replacing = true;
        Ok(ready)
    }
    fn failed(&self) {
        lock(&self.0).replacing = false;
    }
}
/// The steps before the replacing, with a look after each whether the attempt still counts.
async fn fetch<U, T: Send + 'static, D>(
    attempts: &Attempts<T>,
    n: u64,
    ready: impl Future<Output = Outcome<()>>,
    look: impl Future<Output = Outcome<U>>,
    download: impl FnOnce(U) -> D,
) -> Outcome<()>
where
    D: Future<Output = Outcome<T>> + Send + 'static,
{
    attempts.begin(n)?;
    ready.await?;
    attempts.check(n)?;
    let found = look.await?;
    attempts.check(n)?;
    let task = tauri::async_runtime::spawn(download(found));
    {
        let mut now = lock(&attempts.0);
        if let Err(why) = now.check(n) {
            task.abort();
            return Err(why);
        }
        now.task = Some(task.inner().abort_handle());
    }
    let got = task.await.map_err(|_| CANCELLED)??;
    let mut now = lock(&attempts.0);
    now.check(n)?;
    now.ready = Some(got);
    Ok(())
}
/// The app is replaced first, which a running program does not notice. Only after that is anything
/// stopped, so a replacement that fails leaves everything as it was.
fn replace_then(replace: impl FnOnce() -> Outcome<()>, then: impl FnOnce()) -> Outcome<()> {
    replace()?;
    then();
    Ok(())
}

/// What the user is told. The first words of the updater are for developers.
fn words(error: Error) -> String {
    match error {
        Error::Reqwest(_) => "GitHub could not be reached.".into(),
        Error::ReleaseNotFound => "There is no published version to compare with yet.".into(),
        Error::Serialization(_)
        | Error::Semver(_)
        | Error::UrlParse(_)
        | Error::TargetNotFound(_)
        | Error::TargetsNotFound(_) => "GitHub did not answer as expected.".into(),
        Error::Network(_) => "The download failed. Try again.".into(),
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => {
            "The download is not signed as a release of Cutline is, so it was not installed.".into()
        }
        Error::PreviousAppNotRestored(kept) => format!(
            "The update failed and Cutline could not be put back. It is here: {}",
            kept.display()
        ),
        e => format!("The update could not be installed ({e}). Get it from Releases instead."),
    }
}
async fn look(app: &AppHandle) -> Result<Option<Update>, Error> {
    app.updater_builder()
        .timeout(PATIENCE)
        .configure_client(|client| client.read_timeout(STALL))
        .build()?
        .check()
        .await
}

#[derive(Default)]
pub struct Updates {
    memo: tokio::sync::Mutex<Option<Memo>>,
    attempts: Attempts<(Update, Vec<u8>)>,
}

/// Ask GitHub whether there is a newer version. On its own the app asks about once a day and
/// otherwise repeats the last answer. Nothing is downloaded.
#[tauri::command]
pub async fn update_check(app: AppHandle, manual: bool) -> Outcome<Value> {
    let desktop = app.state::<Desktop>();
    let file = desktop.root.join("update.json");
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let asked = async {
        let update = look(&app).await.map_err(words)?;
        Ok(update.map(|u| Found {
            version: u.version,
            notes: u.body.unwrap_or_default(),
        }))
    };
    let found = known(&desktop.updates.memo, &file, manual, now, asked).await?;
    let found = found.filter(|f| newer(&f.version, VERSION));
    Ok(json!({
        "Version": VERSION,
        "Newer": found.as_ref().map(|f| &f.version),
        "Notes": found.as_ref().map(|f| &f.notes),
        "Off": off(&app),
    }))
}

/// How long short work is waited for.
const WHILE: Duration = Duration::from_secs(5);
fn now(app: &AppHandle) -> Now {
    let desktop = app.state::<Desktop>();
    Now {
        recording: desktop.live.recording(),
        working: desktop.gate.idle(WHILE),
        engine: desktop.engine.now(app),
    }
}
fn ready(app: &AppHandle) -> Outcome<()> {
    match off(app).map(String::from).or_else(|| refusal(&now(app))) {
        Some(why) => Err(why),
        None => Ok(()),
    }
}

/// Fetch the version the user agreed to and check its signature. Nothing is replaced yet.
#[tauri::command]
pub async fn update_download(app: AppHandle, version: String, attempt: u64) -> Outcome<()> {
    let asked = app.clone();
    let page = app.clone();
    let desktop = app.state::<Desktop>();
    fetch(
        &desktop.updates.attempts,
        attempt,
        blocking(move || ready(&asked)),
        async {
            look(&app)
                .await
                .map_err(words)?
                .filter(|u| u.version == version)
                .ok_or_else(|| "That is not the newest version any more. Look again.".into())
        },
        |update: Update| async move {
            let (mut done, mut shown) = (0u64, u64::MAX);
            let bytes = update
                .download(
                    |chunk, total| {
                        done += chunk as u64;
                        let total = total.unwrap_or(0);
                        let step = match total {
                            0 => done >> 20,
                            _ => done * 100 / total,
                        };
                        if step != shown {
                            shown = step;
                            let _ = page.emit_to("main", "update-progress", [done, total]);
                        }
                    },
                    || {},
                )
                .await;
            bytes.map(|bytes| (update, bytes)).map_err(words)
        },
    )
    .await
}
#[tauri::command]
pub fn update_cancel(state: tauri::State<Desktop>, attempt: u64) {
    state.updates.attempts.cancel(attempt);
}

/// Replace the app with what was downloaded, and start it again. If replacing fails, this one goes
/// on as it was.
#[tauri::command]
pub async fn update_install(app: AppHandle, attempt: u64) -> Outcome<()> {
    blocking(move || {
        let desktop = app.state::<Desktop>();
        let attempts = &desktop.updates.attempts;
        attempts.check(attempt)?;
        // From here on nothing new starts. Dropping this opens the gate again.
        let shut = desktop.gate.shut(WHILE)?;
        ready(&app)?;
        let (update, bytes) = attempts.take(attempt)?;
        let _ = app.emit_to("main", "update-replacing", ());
        replace_then(
            || {
                update
                    .install(bytes)
                    .inspect_err(|_| attempts.failed())
                    .map_err(words)
            },
            || {
                // It was checked to have nothing unsaved, so one that stays is ended as at a
                // normal exit.
                desktop.engine.end(Duration::from_secs(20));
                super::agent::close(&app);
            },
        )?;
        // The gate stays shut until this program has ended.
        std::mem::forget(shut);
        app.request_restart();
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app would not start with a setting the updater cannot read, and what ships must not be
    /// weakened.
    #[test]
    fn the_shipped_settings_are_strict() {
        let file: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let settings = &file["plugins"]["updater"];
        let config: tauri_plugin_updater::Config =
            serde_json::from_value(settings.clone()).unwrap();
        assert!(config.require_signed_version);
        assert!(!config.allow_downgrades);
        assert!(!config.dangerous_insecure_transport_protocol);
        assert!(!config.dangerous_accept_invalid_certs);
        assert!(!config.dangerous_accept_invalid_hostnames);
        let ours = "https://github.com/harveybuan/Cutline/releases/latest/download/latest.json";
        assert_eq!(config.endpoints.len(), 1);
        assert_eq!(config.endpoints[0].as_str(), ours);
        assert_eq!(file["identifier"], "studio.cutline.desktop");
    }
    #[test]
    fn versions_are_compared_by_number() {
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("1.0.0", "1.0.0-beta.2"));
        assert!(!newer("0.2.0", "0.2.0"));
        assert!(!newer("0.1.9", "0.2.0"));
        assert!(!newer("latest", "0.2.0"));
    }
    #[test]
    fn github_is_asked_once_a_day() {
        let memo = |tried| Memo { tried, found: None };
        assert!(memo(0).due(DAY * 20_000));
        assert!(!memo(1000).due(1000));
        assert!(!memo(1000).due(999 + DAY));
        assert!(memo(1000).due(1000 + DAY));
        assert!(memo(1000).due(999));
    }
    #[test]
    fn the_last_answer_is_kept_and_a_damaged_one_is_not_believed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("update.json");
        assert!(Memo::read(&file).due(DAY));
        let found = Found {
            version: "9.0.0".into(),
            notes: "More.".into(),
        };
        let memo = Memo {
            tried: 5,
            found: Some(found.clone()),
        };
        memo.write(&file);
        let again = Memo::read(&file);
        assert_eq!((again.tried, again.found), (5, Some(found)));
        std::fs::write(&file, "{").unwrap();
        assert_eq!(Memo::read(&file).tried, 0);
    }
    #[test]
    fn only_a_release_build_with_a_key_updates_itself() {
        assert_eq!(not_this_build(IDENTIFIER, "key", false), None);
        for (identifier, key, debug) in [
            (IDENTIFIER, "", false),
            (IDENTIFIER, "key", true),
            ("studio.cutline.other", "key", false),
        ] {
            assert!(not_this_build(identifier, key, debug).is_some());
        }
    }
    #[test]
    fn a_translocated_or_read_only_app_is_not_replaced() {
        let writable = |_: &Path| false;
        let at = |p: &str| not_this_place(Path::new(p), writable);
        assert_eq!(at("/Applications/Cutline.app/Contents/MacOS/cutline"), None);
        let moved =
            "/private/var/folders/x/T/AppTranslocation/1-2/d/Cutline.app/Contents/MacOS/cutline";
        assert!(at(moved).unwrap().contains("Applications"));
        assert!(at("/Users/x/target/debug/cutline").is_some());
        let app = Path::new("/Volumes/Cutline/Cutline.app/Contents/MacOS/cutline");
        assert!(not_this_place(app, |_| true)
            .unwrap()
            .contains("Applications"));
        // The system's own volume is one that cannot be written to.
        assert!(read_only(Path::new("/System/Library")));
        assert!(!read_only(&std::env::temp_dir()));
    }
    const NOT_LONG: Duration = Duration::from_millis(20);
    const LONG: Duration = Duration::from_secs(10);
    #[test]
    fn the_gate_refuses_while_something_runs_and_lets_nothing_start_while_shut() {
        let gate = Gate::default();
        let job = gate.enter("Rendering").unwrap();
        assert!(gate.shut(NOT_LONG).err().unwrap().contains("Rendering"));
        assert_eq!(gate.idle(NOT_LONG), Some("Rendering"));
        // A refused try leaves it open.
        drop(gate.enter("Importing").unwrap());
        drop(job);
        let shut = gate.shut(NOT_LONG).unwrap();
        assert_eq!(gate.enter("Importing").err().unwrap(), SHUT);
        assert!(gate.shut(NOT_LONG).is_err());
        drop(shut);
        assert!(gate.enter("Importing").is_ok());
        assert_eq!(gate.idle(NOT_LONG), None);
    }
    #[test]
    fn the_gate_waits_for_short_work_and_lets_nothing_new_in_meanwhile() {
        let gate = Gate::default();
        let short = gate.enter("Saving a project").unwrap();
        std::thread::scope(|scope| {
            let shutting = scope.spawn(|| gate.shut(LONG).map(drop));
            while !lock(&gate.held).shut {
                std::thread::yield_now();
            }
            assert_eq!(gate.enter("An agent is working").err().unwrap(), SHUT);
            drop(short);
            assert_eq!(shutting.join().unwrap(), Ok(()));
        });
    }
    #[test]
    fn a_job_that_ends_while_the_engine_is_read_is_not_missed() {
        let edit = |dirty, working| Edit {
            dirty,
            working,
            ..Edit::default()
        };
        // Clean state with a finished job, then the change it left behind.
        let mut readings = [edit(false, false), edit(true, false), edit(true, false)].into_iter();
        assert_eq!(Edit::settled(|| readings.next()), Some(edit(true, false)));
        let mut changing = false;
        assert_eq!(
            Edit::settled(|| {
                changing = !changing;
                Some(edit(changing, false))
            }),
            None
        );
        assert_eq!(Edit::settled(|| None), None);
    }
    /// Cancels attempt 1 during one of the three steps and says what came of it.
    fn cancelled_during(step: usize) -> (Outcome<()>, Outcome<u8>) {
        let attempts = std::sync::Arc::new(Attempts::<u8>::default());
        let at = |now: usize| {
            if now == step {
                attempts.cancel(1);
            }
        };
        let last = attempts.clone();
        let done = tauri::async_runtime::block_on(fetch(
            &attempts,
            1,
            async {
                at(0);
                Ok(())
            },
            async {
                at(1);
                Ok(())
            },
            move |()| async move {
                // Right at the end of the download.
                if step == 2 {
                    last.cancel(1);
                }
                Ok(7)
            },
        ));
        (done, attempts.take(1))
    }
    #[test]
    fn a_cancel_counts_in_every_step_and_nothing_of_that_attempt_is_kept() {
        for step in 0..3 {
            let (done, kept) = cancelled_during(step);
            assert_eq!(done, Err(CANCELLED.into()), "step {step}");
            assert!(kept.is_err(), "step {step}");
        }
        let (done, kept) = cancelled_during(9);
        assert_eq!((done, kept), (Ok(()), Ok(7)));
    }
    #[test]
    fn only_the_newest_attempt_counts_until_the_replacing_begins() {
        let run = |attempts: &Attempts<u8>, n| {
            tauri::async_runtime::block_on(fetch(
                attempts,
                n,
                async { Ok(()) },
                async { Ok(()) },
                move |()| async move { Ok(n as u8) },
            ))
        };
        let attempts = Attempts::default();
        // The cancel arrived first.
        attempts.cancel(1);
        assert!(run(&attempts, 1).is_err());
        run(&attempts, 2).unwrap();
        run(&attempts, 3).unwrap();
        assert!(attempts.take(2).is_err());
        attempts.cancel(3);
        assert!(attempts.take(3).is_err(), "cancelled after the download");
        run(&attempts, 4).unwrap();
        assert_eq!(attempts.take(4), Ok(4));
        // Too late now, and nothing else starts until it has failed.
        attempts.cancel(4);
        assert_eq!(attempts.check(4), Ok(()));
        assert!(run(&attempts, 5).is_err());
        attempts.failed();
        assert!(run(&attempts, 6).is_ok());
    }
    #[test]
    fn nothing_is_stopped_when_the_app_could_not_be_replaced() {
        let mut stopped = false;
        let failed = replace_then(|| Err("full disk".into()), || stopped = true);
        assert!(failed.is_err() && !stopped);
        replace_then(|| Ok(()), || stopped = true).unwrap();
        assert!(stopped);
    }
    #[test]
    fn a_note_that_cannot_be_kept_does_not_lead_to_more_questions() {
        let dir = tempfile::tempdir().unwrap();
        // A folder where the file belongs, so it can be neither read nor written.
        let memo = tokio::sync::Mutex::new(None);
        let asked = std::sync::atomic::AtomicUsize::new(0);
        let ask = |manual, now| {
            known(&memo, dir.path(), manual, now, async {
                asked.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                Err("offline".to_string())
            })
        };
        let count = || asked.load(std::sync::atomic::Ordering::Relaxed);
        tauri::async_runtime::block_on(async {
            assert!(ask(false, DAY).await.is_err());
            // Without an answer the try still counts.
            assert_eq!(ask(false, DAY + 60).await, Ok(None));
            assert_eq!(count(), 1);
            assert!(ask(true, DAY + 60).await.is_err());
            assert_eq!(count(), 2);
        });
    }
    #[test]
    fn two_checks_at_once_ask_once() {
        let dir = tempfile::tempdir().unwrap();
        let memo = std::sync::Arc::new(tokio::sync::Mutex::new(None));
        let asked = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let both: Vec<_> = (0..2)
            .map(|_| {
                let (memo, asked) = (memo.clone(), asked.clone());
                let file = dir.path().join("update.json");
                tauri::async_runtime::spawn(async move {
                    known(&memo, &file, false, DAY, async {
                        asked.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        Ok(None)
                    })
                    .await
                })
            })
            .collect();
        for one in both {
            assert_eq!(tauri::async_runtime::block_on(one).unwrap(), Ok(None));
        }
        assert_eq!(asked.load(std::sync::atomic::Ordering::Relaxed), 1);
    }
    #[test]
    fn every_reason_to_wait_is_named() {
        let edit = |change: fn(&mut Edit)| {
            let mut edit = Edit::default();
            change(&mut edit);
            Now {
                engine: Some(Some(edit)),
                ..Now::default()
            }
        };
        assert_eq!(refusal(&Now::default()), None);
        assert_eq!(refusal(&edit(|_| {})), None);
        let cases = [
            (
                Now {
                    recording: true,
                    ..Now::default()
                },
                "recorded",
            ),
            (
                Now {
                    working: Some("Saving a clip"),
                    ..Now::default()
                },
                "Saving a clip",
            ),
            (
                Now {
                    engine: Some(None),
                    ..Now::default()
                },
                "did not say",
            ),
            (edit(|e| e.recording = true), "voice-over"),
            (edit(|e| e.exporting = true), "export"),
            (edit(|e| e.working = true), "working"),
            (edit(|e| e.dirty = true), "not saved"),
        ];
        for (now, said) in cases {
            let why = refusal(&now).unwrap();
            assert!(why.contains(said), "{why}");
        }
    }
    #[test]
    fn an_answer_of_the_engine_that_makes_no_sense_is_not_believed() {
        let state = json!({"recording": false, "dirty": true});
        let jobs = json!({"result": [{"finished": true}, {"finished": false}]});
        let read = Edit::read(&state, &jobs, false).unwrap();
        assert!(read.dirty && read.working && !read.recording);
        assert!(Edit::read(&json!({}), &jobs, false).is_none());
        assert!(Edit::read(&state, &json!({}), false).is_none());
        assert!(Edit::read(&state, &json!({"result": [{}]}), false).is_none());
    }
    /// Run by `tests/update.sh`, which packs and signs a newer app with a key of its own. The
    /// real plugin asks a server on this Mac, and replaces a copy of an older app.
    #[test]
    #[ignore = "needs what tests/update.sh prepares"]
    fn from_end_to_end() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            sync::Arc,
        };
        let work = std::path::PathBuf::from(std::env::var_os("UPDATE_TEST").unwrap());
        let read = |name: &str| std::fs::read(work.join(name)).unwrap();
        let text = |name: &str| String::from_utf8(read(name)).unwrap().trim().to_owned();
        let latest: Value = serde_json::from_slice(&read("out/latest.json")).unwrap();
        assert_eq!(latest["version"], "99.0.0");
        assert_eq!(latest["notes"], "- Newer.");
        let archive = read("out/Cutline_99.0.0_aarch64.app.tar.gz");

        // What the server answers, which each case changes.
        let served = Arc::new(Mutex::new((latest.clone(), archive.clone())));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let (answers, base) = (served.clone(), address.clone());
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                let asked = lines.next().unwrap().unwrap();
                while lines.next().is_some_and(|l| !l.unwrap().is_empty()) {}
                let (mut latest, archive) = lock(&answers).clone();
                latest["platforms"]["darwin-aarch64"]["url"] =
                    json!(format!("{base}/Cutline.app.tar.gz"));
                let body = match asked.contains("latest.json") {
                    true => latest.to_string().into_bytes(),
                    false => archive,
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });

        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.package_info_mut().version = semver::Version::new(1, 0, 0);
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({"pubkey": "", "requireSignedVersion": true,
                "endpoints": [format!("{address}/latest.json")],
                "dangerousInsecureTransportProtocol": true}),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let installed = work.join("old/Cutline.app");
        let replaced = || {
            let plist = std::fs::read_to_string(installed.join("Contents/Info.plist")).unwrap();
            plist.contains("<string>99.0.0</string>")
        };
        let updater = |key: &str| {
            app.handle()
                .updater_builder()
                .pubkey(text(key))
                .executable_path(installed.join("Contents/MacOS/cutline"))
                .timeout(PATIENCE)
                .no_proxy()
                .build()
                .unwrap()
        };
        let fetch = |key: &str| {
            tauri::async_runtime::block_on(async {
                let update = updater(key).check().await?.expect("a newer version");
                let bytes = update.download(|_, _| {}, || {}).await?;
                Ok::<_, Error>((update, bytes))
            })
        };
        let refused = |key: &str, why: &str| {
            let said = words(fetch(key).err().expect(why));
            assert!(said.contains("not signed"), "{why}: {said}");
            assert!(!replaced(), "{why}");
        };

        refused("other.pub", "another key");
        let mut changed = archive.clone();
        *changed.last_mut().unwrap() ^= 1;
        lock(&served).1 = changed;
        refused("key.pub", "a changed byte");
        lock(&served).1 = archive[..archive.len() / 2].to_vec();
        refused("key.pub", "half a download");
        lock(&served).1 = archive.clone();
        // An old release offered under a new number.
        lock(&served).0["version"] = json!("100.0.0");
        refused("key.pub", "another version than the signed one");
        lock(&served).0["version"] = json!("0.9.0");
        let older = tauri::async_runtime::block_on(updater("key.pub").check()).unwrap();
        assert!(older.is_none(), "an older version");
        lock(&served).0 = latest;

        let (update, bytes) = fetch("key.pub").unwrap();
        assert!(!replaced(), "downloading replaces nothing");
        // A helper of the old app, as the engine is, runs while the app is replaced.
        let mut helper =
            std::process::Command::new(installed.join("Contents/MacOS/cutline-engine"))
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
        let mut said = BufReader::new(helper.stdout.take().unwrap()).lines();
        let mut input = helper.stdin.take().unwrap();
        let mut answers = |word: &str| {
            writeln!(input, "{word}").unwrap();
            assert_eq!(said.next().unwrap().unwrap(), word);
        };
        answers("before");
        update.install(bytes).unwrap();
        assert!(replaced());
        answers("after");
        assert!(helper.try_wait().unwrap().is_none());
        helper.kill().unwrap();
        helper.wait().unwrap();
        for part in [
            "Contents/MacOS/cutline-engine",
            "Contents/Resources/Licenses/THIRD-PARTY.md",
        ] {
            assert!(installed.join(part).is_file(), "{part}");
        }
        let verified = std::process::Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&installed)
            .status()
            .unwrap();
        assert!(verified.success());
        println!("end to end: refused what is not ours, installed 99.0.0, signature intact");
    }
}
