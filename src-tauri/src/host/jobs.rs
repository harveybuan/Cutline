use super::{
    blocking, config,
    library::grant,
    update::{Gate, Pass},
    Desktop,
};
use crate::{
    modules::{
        editor::application::validate,
        export,
        media::{infrastructure::fingerprint, profile},
        publishing,
    },
    shared::{msg, Outcome, Project, Sources},
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex, PoisonError,
    },
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

/// One long job at a time, and none while the app is being replaced.
pub struct Jobs(Mutex<Option<Arc<Job>>>, Arc<Gate>);
pub struct Job {
    stage: Mutex<&'static str>,
    pub(super) cancel: AtomicBool,
    percent: AtomicU32,
}
pub struct Lease<'a>(&'a Jobs, Arc<Job>, #[allow(dead_code)] Pass<'a>);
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
    pub fn new(gate: Arc<Gate>) -> Self {
        Self(Mutex::new(None), gate)
    }
    pub fn begin(&self, stage: &'static str) -> Outcome<Lease<'_>> {
        let mut slot = self.0.lock().map_err(msg)?;
        if slot.is_some() {
            return Err("Wait for the current job to finish or cancel it first.".into());
        }
        let pass = self.1.enter(stage)?;
        let item = Arc::new(Job {
            stage: Mutex::new(stage),
            cancel: AtomicBool::new(false),
            percent: AtomicU32::new(UNKNOWN),
        });
        *slot = Some(item.clone());
        Ok(Lease(self, item, pass))
    }
}
/// How far a job is while nothing can be measured.
const UNKNOWN: u32 = u32::MAX;
impl Job {
    /// The next part of the job. How far it is stays unknown until it says so.
    pub fn stage(&self, stage: &'static str) {
        *self.stage.lock().unwrap_or_else(PoisonError::into_inner) = stage;
        self.percent.store(UNKNOWN, Ordering::Relaxed);
    }
    fn status(&self) -> Value {
        let percent = self.percent.load(Ordering::Relaxed);
        json!({
            "Stage": *self.stage.lock().unwrap_or_else(PoisonError::into_inner),
            "Percent": (percent != UNKNOWN).then_some(percent),
        })
    }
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
        .map(|j| j.status())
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
        let mut conversions = std::collections::HashMap::new();
        for clip in &project.clips {
            if clip.start + clip.duration <= project.start
                || (project.end > 0. && clip.start >= project.end)
            {
                continue;
            }
            if !clip.asset_id.is_empty() && !paths.contains_key(&clip.asset_id) {
                let (p, digest) = db.source(&clip.asset_id)?;
                if !p.is_file() || fingerprint(&p)? != digest {
                    return Err(
                        "A source changed or is missing. Reconnect the original file first.".into(),
                    );
                }
                let asset = project.assets.iter().find(|a| a.id == clip.asset_id);
                if let Some(c) = asset
                    .filter(|_| format == "mp4")
                    .map(|a| profile::conversion(&state.root, a, &p))
                    .transpose()?
                    .flatten()
                {
                    conversions.insert(clip.asset_id.clone(), c);
                }
                paths.insert(clip.asset_id.clone(), p);
            }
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
                .ok_or("Cancelled")?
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
        let temp =
            tempfile::tempdir_in(path.parent().ok_or("Choose a destination")?).map_err(msg)?;
        let output = temp.path().join(format!("cut.{format}"));
        export::render_converted(&project, &paths, &conversions, &output, &job.cancel, |v| {
            job.set(v)
        })?;
        let digest = fingerprint(&output)?;
        if job.cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }
        std::fs::rename(&output, &path).map_err(msg)?;
        let id = Uuid::new_v4().to_string();
        let file = grant(&app, &path)?;
        db.finish(&id, &file, &digest, &project.id)?;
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
    use super::{unused, Gate, Jobs};
    use std::sync::Arc;
    #[test]
    fn a_job_only_says_how_far_it_is_once_it_knows() {
        let gate = Arc::new(Gate::default());
        let jobs = Jobs::new(gate.clone());
        let job = jobs.begin("Importing").unwrap();
        assert!(job.status()["Percent"].is_null());
        job.stage("Reading the file");
        job.set(0.42);
        assert_eq!(job.status()["Percent"], 42);
        job.stage("Checking the picture");
        let now = job.status();
        assert!(now["Percent"].is_null() && now["Stage"] == "Checking the picture");
        // No update starts while it runs.
        assert!(gate.shut(std::time::Duration::ZERO).is_err());
        drop(job);
        assert!(gate.shut(std::time::Duration::ZERO).is_ok());
    }
    #[test]
    fn automatic_exports_never_replace_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let first = unused(dir.path(), "My edit", "mp4").unwrap();
        assert!(first.ends_with("Cutline/My edit.mp4"));
        std::fs::write(&first, "x").unwrap();
        let next = unused(dir.path(), "My edit", "mp4").unwrap();
        assert!(next.ends_with("Cutline/My edit 2.mp4"));
    }
}
