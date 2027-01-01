use super::{blocking, Desktop};
use crate::{
    modules::{
        discovery::domain::valid_id,
        editor::application::validate,
        media::{
            infrastructure::{download, fingerprint, probe},
            search::original,
        },
    },
    shared::{msg, Asset, Outcome, Project},
};
use serde_json::{json, Value};
use std::{path::Path, sync::atomic::Ordering};
use tauri::{AppHandle, Manager};

pub fn grant(app: &AppHandle, path: &Path) -> Outcome<String> {
    app.asset_protocol_scope().allow_file(path).map_err(msg)?;
    path.to_str()
        .map(String::from)
        .ok_or("Unsupported file name".into())
}

#[tauri::command]
pub async fn projects(
    app: AppHandle,
    action: String,
    id: String,
    doc: Option<Project>,
) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let db = state.store()?;
        match action.as_str() {
            "save" => {
                let _pass = state.gate.enter("Saving a project")?;
                let doc = doc.ok_or("Nothing to save")?;
                validate(&doc, false)?;
                db.save(&doc)?;
                Ok(Value::Null)
            }
            "list" => Ok(json!(db.list()?)),
            "open" => {
                let project = db.read(&id)?;
                let mut paths = json!({});
                for asset in project.assets.iter().filter(|a| a.exportable()) {
                    if let Ok((path, digest)) = db.source(&asset.id) {
                        if path.is_file() && fingerprint(&path).is_ok_and(|v| v == digest) {
                            paths[&asset.id] = json!(grant(&app, &path)?)
                        }
                    }
                }
                Ok(json!({"Project":project,"Paths":paths}))
            }
            "renders" => {
                let mut entries = vec![];
                for (key, path) in db.renders(&id)? {
                    let p = Path::new(&path);
                    if p.is_file() {
                        entries.push(json!({"Id":key,"Path":grant(&app,p)?}))
                    }
                }
                Ok(json!(entries))
            }
            _ => Err("Unknown project action".into()),
        }
    })
    .await
}

const MEDIA: [&str; 16] = [
    "mp4", "mov", "m4v", "webm", "mkv", "mp3", "wav", "m4a", "aac", "flac", "aif", "aiff", "png",
    "jpg", "jpeg", "webp",
];
fn files(title: &str) -> rfd::FileDialog {
    rfd::FileDialog::new()
        .set_title(title)
        .add_filter("Video, audio and pictures", &MEDIA)
}
/// Let the user choose any number of files. Importing them is a separate step.
#[tauri::command]
pub async fn pick_media() -> Outcome<Vec<String>> {
    blocking(|| {
        Ok(files("Add media")
            .pick_files()
            .unwrap_or_default()
            .iter()
            .filter_map(|p| p.to_str().map(String::from))
            .collect())
    })
    .await
}
/// Look in the usual folders for the user's file of a YouTube video. macOS asks the
/// user before it lets Cutline see each folder; one it may not see counts as empty.
#[tauri::command]
pub async fn find_original(
    app: AppHandle,
    id: String,
    title: String,
    duration: f64,
) -> Outcome<Value> {
    blocking(move || {
        if !valid_id(&id) || !duration.is_finite() {
            return Err("Invalid YouTube clip".into());
        }
        let dirs = app.path();
        let movies = dirs.video_dir().map_err(msg)?;
        let exports = movies.join("Cutline");
        let folders: Vec<_> = [dirs.download_dir(), dirs.desktop_dir(), Ok(movies)]
            .into_iter()
            .flatten()
            .collect();
        Ok(match original(&folders, &exports, &id, &title, duration) {
            // The page shows it, so that the user can compare it with the video.
            Some(m) => json!({"Path":grant(&app, &m.path)?,"Certain":m.certain}),
            None => Value::Null,
        })
    })
    .await
}
/// Keep artwork that the page has drawn, so it can be imported like any other file.
#[tauri::command]
pub async fn save_graphic(app: AppHandle, data: String) -> Outcome<String> {
    use base64::Engine;
    blocking(move || {
        let desktop = app.state::<Desktop>();
        let _pass = desktop.gate.enter("Saving artwork")?;
        let png = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(msg)?;
        if !png.starts_with(b"\x89PNG\r\n\x1a\n") || png.len() > 40_000_000 {
            return Err("The artwork could not be drawn.".into());
        }
        let dir = app.state::<Desktop>().root.join("Graphics");
        std::fs::create_dir_all(&dir).map_err(msg)?;
        let path = dir.join(format!("{}.png", uuid::Uuid::new_v4()));
        std::fs::write(&path, png).map_err(msg)?;
        path.to_str()
            .map(String::from)
            .ok_or("Unsupported data folder".into())
    })
    .await
}

#[tauri::command]
pub async fn import_media(
    app: AppHandle,
    link: Option<String>,
    path: Option<String>,
    replace: Option<Asset>,
) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let job = state.jobs.begin("Importing")?;
        let db = state.store()?;
        let remote = link.is_some();
        let (path, name) = if let Some(u) = link {
            let (p, n) = download(&state.root, &u, &job.cancel, |v| job.set(v * 0.75))?;
            (p, Some(n))
        } else if let Some(p) = path {
            let p = Path::new(&p);
            if !p.is_absolute() || !p.is_file() {
                return Err("There is no file at that path.".into());
            }
            (p.canonicalize().map_err(msg)?, None)
        } else {
            let p = files("Choose your original")
                .pick_file()
                .ok_or("Cancelled")?;
            (p.canonicalize().map_err(msg)?, None)
        };
        let result = (|| {
            job.set(0.8);
            let digest = fingerprint(&path)?;
            let mut asset = if let Some(a) = replace {
                let known = db.source(&a.id);
                let same = known
                    .as_ref()
                    .is_ok_and(|(_, expected)| *expected == digest);
                // An abandoned attempt records the file but not its details, so read it again.
                if same && a.exportable() {
                    a
                } else if !a.youtube.is_empty() {
                    // The user says which file is behind a YouTube clip, and may correct it.
                    Asset {
                        id: a.id,
                        youtube: a.youtube,
                        ..probe(&path, &job.cancel)?
                    }
                } else {
                    known?;
                    return Err(
                        "This is a different file. Locate the original to preserve timing.".into(),
                    );
                }
            } else {
                probe(&path, &job.cancel)?
            };
            if job.cancel.load(Ordering::Relaxed) {
                return Err("Cancelled".into());
            }
            if let Some(n) = name {
                asset.name = n
            }
            let path_str = grant(&app, &path)?;
            db.link(&asset, &path, &digest)?;
            Ok(json!({"Asset":asset,"Path":path_str}))
        })();
        if remote && result.is_err() {
            let _ = std::fs::remove_file(path);
        }
        result
    })
    .await
}
