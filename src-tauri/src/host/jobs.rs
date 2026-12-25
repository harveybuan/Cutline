use super::{blocking, config, library::grant, Desktop};
use crate::{
    modules::{
        editor::application::validate, export, media::infrastructure::fingerprint_unless,
        projects::infrastructure::Store, publishing,
    },
    shared::{msg, trouble, Outcome, Project, Sources, CANCELLED},
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

#[derive(Default)]
pub struct Jobs(Mutex<Option<Arc<Job>>>);
pub struct Job {
    stage: &'static str,
    pub(super) cancel: AtomicBool,
    percent: AtomicU32,
}
pub struct Lease<'a>(&'a Jobs, Arc<Job>);
impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.0 .0.lock() {
            *slot = None
        }
    }
}
impl std::ops::Deref for Lease<'_> {
    type Target = Job;
    fn deref(&self) -> &Self::Target {
        &self.1
    }
}
impl Jobs {
    pub fn begin(&self, stage: &'static str) -> Outcome<Lease<'_>> {
        let mut slot = self.0.lock().map_err(msg)?;
        if slot.is_some() {
            return Err("Wait for the current job to finish or cancel it first.".into());
        }
        let item = Arc::new(Job {
            stage,
            cancel: AtomicBool::new(false),
            percent: AtomicU32::new(0),
        });
        *slot = Some(item.clone());
        Ok(Lease(self, item))
    }
}
impl Job {
    pub fn set(&self, n: f64) {
        self.percent
            .store((100. * n.clamp(0., 1.)) as u32, Ordering::Relaxed)
    }
}
#[tauri::command]
pub fn cancel(state: tauri::State<Desktop>) -> Outcome<()> {
    if let Some(j) = state.jobs.0.lock().map_err(msg)?.as_ref() {
        j.cancel.store(true, Ordering::Relaxed)
    }
    Ok(())
}
#[tauri::command]
pub fn progress(state: tauri::State<Desktop>) -> Outcome<Value> {
    Ok(state
        .jobs
        .0
        .lock()
        .map_err(msg)?
        .as_ref()
        .map(|j| json!({"Stage":j.stage,"Percent":j.percent.load(Ordering::Relaxed)}))
        .unwrap_or(Value::Null))
}
#[tauri::command]
pub fn reveal(state: tauri::State<Desktop>, id: String) -> Outcome<()> {
    let (path, _) = state.store()?.receipt(&id)?;
    Command::new("/usr/bin/open")
        .arg("-R")
        .arg(path)
        .spawn()
        .map_err(msg)?;
    Ok(())
}
/// Agents export without a dialog, so they get a new file in one known folder.
fn unused(movies: &Path, name: &str, format: &str) -> Outcome<PathBuf> {
    let dir = movies.join("Cutline");
    std::fs::create_dir_all(&dir).map_err(trouble)?;
    let name: String = name.trim_start_matches('.').chars().take(80).collect();
    (1..1000)
        .map(|n| match n {
            1 => dir.join(format!("{name}.{format}")),
            n => dir.join(format!("{name} {n}.{format}")),
        })
        .find(|p| !p.exists())
        .ok_or("Clear out the Movies/Cutline folder first.".into())
}
/// Render beside the destination, and put the file there only once it is whole and
/// its receipt is kept, so that a failure never costs an earlier file.
fn deliver(
    db: &Store,
    id: &str,
    project: &Project,
    paths: &Sources,
    path: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Outcome<()> {
    let file = path.to_str().ok_or("Unsupported file name")?;
    let temp =
        tempfile::tempdir_in(path.parent().ok_or("Choose a destination")?).map_err(trouble)?;
    // The same ending, which tells the renderer what to make.
    let mut output = temp.path().join("cut");
    output.set_extension(path.extension().unwrap_or_default());
    export::render(project, paths, &output, cancel, progress)?;
    let digest = fingerprint_unless(&output, cancel)?;
    if cancel.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    db.finish(id, file, &digest, &project.id)?;
    if let Err(e) = std::fs::rename(&output, path) {
        let _ = db.forget(id);
        return Err(trouble(e));
    }
    Ok(())
}
#[tauri::command]
pub async fn export_media(
    app: AppHandle,
    project: Project,
    format: String,
    auto: bool,
) -> Outcome<Value> {
    blocking(move || {
        validate(&project, true)?;
        if !matches!(format.as_str(), "mp3" | "mp4") {
            return Err("Choose MP4 or MP3".into());
        }
        let state = app.state::<Desktop>();
        let job = state.jobs.begin("Rendering")?;
        let db = state.store()?;
        let mut paths = Sources::new();
        for clip in &project.clips {
            if clip.start + clip.duration <= project.start
                || (project.end > 0. && clip.start >= project.end)
            {
                continue;
            }
            if !clip.asset_id.is_empty() && !paths.contains_key(&clip.asset_id) {
                let (p, digest) = db.source(&clip.asset_id)?;
                if !p.is_file() || fingerprint_unless(&p, &job.cancel)? != digest {
                    return Err(
                        "A source changed or is missing. Reconnect the original file first.".into(),
                    );
                }
                paths.insert(clip.asset_id.clone(), p);
            }
        }
        // No dialog for an export the user has already given up on.
        if job.cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        let safe = project.name.replace(['/', ':', '\\'], "-");
        let path = if auto {
            unused(&app.path().video_dir().map_err(msg)?, &safe, &format)?
        } else {
            rfd::FileDialog::new()
                .set_title("Export from Cutline")
                .set_file_name(format!("{safe}.{format}"))
                .add_filter(format.to_uppercase(), &[&format])
                .save_file()
                .ok_or(CANCELLED)?
        };
        if path.extension().and_then(|s| s.to_str()) != Some(&format) {
            return Err(format!("Choose a .{format} filename."));
        }
        if path.exists() {
            let dest = path.canonicalize().map_err(msg)?;
            if paths.values().any(|v| v == &dest)
                || project
                    .assets
                    .iter()
                    .any(|a| db.source(&a.id).is_ok_and(|v| v.0 == dest))
            {
                return Err("Choose a destination different from the original.".into());
            }
        }
        let id = Uuid::new_v4().to_string();
        deliver(&db, &id, &project, &paths, &path, &job.cancel, |v| {
            job.set(v)
        })?;
        let file = grant(&app, &path)?;
        Ok(json!({"Id":id,"Path":file}))
    })
    .await
}
#[tauri::command]
pub async fn channel(action: String) -> Outcome<Value> {
    blocking(move || match action.as_str() {
        "current" => Ok(json!(publishing::current()?)),
        "connect" => {
            let cfg = config::read()?;
            Ok(json!(publishing::connect(&cfg.client, &cfg.secret)?))
        }
        "disconnect" => {
            publishing::disconnect()?;
            Ok(Value::Null)
        }
        _ => Err("Unknown channel action".into()),
    })
    .await
}
#[tauri::command]
pub async fn publish(
    app: AppHandle,
    id: String,
    settings: publishing::Settings,
) -> Outcome<String> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let job = state.jobs.begin("Uploading")?;
        let cfg = config::read()?;
        let (p, h) = state.store()?.receipt(&id)?;
        let path = Path::new(&p);
        if !p.ends_with(".mp4") {
            return Err("The selected MP4 changed. Review a fresh export before uploading.".into());
        }
        publishing::upload(
            &cfg.client,
            &cfg.secret,
            path,
            &h,
            &settings,
            &job.cancel,
            |v| job.set(v),
        )
    })
    .await
}
#[cfg(test)]
mod tests {
    use super::{deliver, unused, Store};
    use crate::{
        modules::media::infrastructure::fingerprint,
        shared::{testing::Volume, tool, Project, Sources, CANCELLED, MAC_FULL, NO_SPACE},
    };
    use std::{
        ffi::OsStr,
        fs,
        os::unix::ffi::OsStrExt,
        path::Path,
        process::Command,
        sync::atomic::{AtomicBool, Ordering},
    };

    #[test]
    fn automatic_exports_never_replace_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let first = unused(dir.path(), "My edit", "mp4").unwrap();
        assert!(first.ends_with("Cutline/My edit.mp4"));
        std::fs::write(&first, "x").unwrap();
        let next = unused(dir.path(), "My edit", "mp4").unwrap();
        assert!(next.ends_with("Cutline/My edit 2.mp4"));
    }

    /// Two seconds of moving picture, far more than the room left in these tests.
    fn edit(dir: &Path) -> (Project, Sources) {
        let source = dir.join("source.mp4");
        let made = Command::new(tool("ffmpeg"))
            .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i"])
            .arg("testsrc2=s=640x360:r=30:d=2")
            .args(["-c:v", "libx264", "-preset", "ultrafast"])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());
        let project = serde_json::from_value(serde_json::json!({
            "Id": "p", "Name": "Full", "Width": 640, "Height": 360, "In": 0, "Out": 0,
            "Assets": [{"Id": "a", "Name": "a", "Duration": 2, "Width": 640, "Height": 360,
                "HasAudio": false, "Peaks": []}],
            "Clips": [{"Id": "c", "AssetId": "a", "Track": 0, "Start": 0, "Offset": 0,
                "Duration": 2, "Volume": 1, "FadeIn": 0, "FadeOut": 0, "X": 0.5, "Y": 0.5,
                "Scale": 1, "Text": "", "Color": "#ffffff", "FontSize": 28}],
        }))
        .unwrap();
        (project, Sources::from([("a".into(), source)]))
    }

    fn names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn a_full_drive_is_named_and_left_as_it_was() {
        let local = tempfile::tempdir().unwrap();
        let (project, paths) = edit(local.path());
        let drive = Volume::new();
        let out = drive.path().join("Exports");
        fs::create_dir(&out).unwrap();
        // No room even to start, then room to start but not to finish.
        for room in [0, 200_000] {
            drive.fill(room);
            let off = AtomicBool::new(false);
            let dest = out.join("cut.mp4");
            let db = Store::open(local.path()).unwrap();
            let result = deliver(&db, "r", &project, &paths, &dest, &off, |_| {});
            assert_eq!(result.unwrap_err(), NO_SPACE, "{room}");
            assert_eq!(names(&out), Vec::<String>::new(), "{room}");
        }
    }

    #[test]
    fn a_cancelled_export_leaves_the_destination_alone() {
        let local = tempfile::tempdir().unwrap();
        let (project, paths) = edit(local.path());
        let drive = Volume::new();
        let out = drive.path().join("Exports");
        fs::create_dir(&out).unwrap();
        let dest = out.join("cut.mp4");
        fs::write(&dest, b"An earlier export.").unwrap();
        // As the render begins, then just as it finishes, too late to stop FFmpeg.
        for stop in [0., 1.] {
            let flag = AtomicBool::new(false);
            let db = Store::open(local.path()).unwrap();
            let result = deliver(&db, "r", &project, &paths, &dest, &flag, |n| {
                if n == stop {
                    flag.store(true, Ordering::Relaxed);
                }
            });
            assert_eq!(result.unwrap_err(), CANCELLED, "{stop}");
            assert_eq!(names(&out), ["cut.mp4"]);
            assert_eq!(fs::read(&dest).unwrap(), b"An earlier export.");
        }
    }

    #[test]
    fn a_full_database_costs_no_earlier_export() {
        let local = tempfile::tempdir().unwrap();
        let (project, paths) = edit(local.path());
        let out = local.path().join("Exports");
        fs::create_dir(&out).unwrap();
        let dest = out.join("cut.mp4");
        fs::write(&dest, b"An earlier export.").unwrap();
        let drive = Volume::new();
        let db = Store::open(drive.path()).unwrap();
        drive.fill(0);
        let off = AtomicBool::new(false);
        let result = deliver(&db, "r", &project, &paths, &dest, &off, |_| {});
        assert_eq!(result.unwrap_err(), MAC_FULL);
        assert_eq!(names(&out), ["cut.mp4"]);
        assert_eq!(fs::read(&dest).unwrap(), b"An earlier export.");
    }

    #[test]
    fn only_an_export_in_its_place_has_a_receipt() {
        let local = tempfile::tempdir().unwrap();
        let (project, paths) = edit(local.path());
        let db = Store::open(local.path()).unwrap();
        let off = AtomicBool::new(false);
        // A folder with something in it cannot be replaced by a file.
        let taken = local.path().join("taken.mp4");
        fs::create_dir(&taken).unwrap();
        fs::write(taken.join("kept"), "x").unwrap();
        assert!(deliver(&db, "no", &project, &paths, &taken, &off, |_| {}).is_err());
        assert!(db.renders(&project.id).unwrap().is_empty());
        assert_eq!(names(&taken), ["kept"]);
        // A name that cannot be recorded is refused before anything is written.
        let odd = local.path().join(OsStr::from_bytes(b"\xff.mp4"));
        let result = deliver(&db, "no", &project, &paths, &odd, &off, |_| {
            panic!("nothing to render")
        });
        assert_eq!(result.unwrap_err(), "Unsupported file name");
        let dest = local.path().join("cut.mp4");
        deliver(&db, "yes", &project, &paths, &dest, &off, |_| {}).unwrap();
        let file = dest.to_str().unwrap().to_string();
        assert_eq!(
            db.renders(&project.id).unwrap(),
            [("yes".to_string(), file.clone())]
        );
        assert_eq!(
            db.receipt("yes").unwrap(),
            (file, fingerprint(&dest).unwrap())
        );
    }
}
