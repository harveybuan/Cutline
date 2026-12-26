use super::{blocking, Desktop};
use crate::{
    modules::{
        editor::application::validate,
        media::infrastructure::{download, fingerprint, probe},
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
    marks: Option<String>,
) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let db = state.store()?;
        match action.as_str() {
            "save" => {
                let doc = doc.ok_or("Nothing to save")?;
                validate(&doc, false)?;
                db.save(&doc)?;
                Ok(Value::Null)
            }
            "list" => Ok(json!(db.list()?)),
            "marks" => {
                if let Some(m) = marks {
                    if m.len() > 65536 {
                        return Err("Marker too large".into());
                    }
                    db.save_marks(&id, &m)?
                }
                Ok(json!(db.marks(&id)?))
            }
            "open" => {
                let project = db.read(&id)?;
                let mut paths = json!({});
                for asset in &project.assets {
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

#[tauri::command]
pub async fn import_media(
    app: AppHandle,
    link: Option<String>,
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
        } else {
            let p = rfd::FileDialog::new()
                .set_title(if replace.is_some() {
                    "Locate original media"
                } else {
                    "Import original media"
                })
                .add_filter(
                    "Video and audio",
                    &[
                        "mp4", "mov", "m4v", "webm", "mkv", "mp3", "wav", "m4a", "aac", "flac",
                        "aif", "aiff",
                    ],
                )
                .pick_file()
                .ok_or("Cancelled")?;
            (p.canonicalize().map_err(msg)?, None)
        };
        let result = (|| {
            job.set(0.8);
            let digest = fingerprint(&path)?;
            let mut asset = if let Some(a) = replace {
                let (_, expected) = db.source(&a.id)?;
                if digest != expected {
                    return Err(
                        "This is a different file. Locate the original to preserve timing.".into(),
                    );
                }
                a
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
