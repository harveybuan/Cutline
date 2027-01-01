use super::{blocking, Desktop};
use crate::{
    modules::{
        discovery::domain::valid_id,
        editor::application::validate,
        media::{
            infrastructure::{download, examine, read_through},
            preview, profile,
            search::original,
        },
        projects::infrastructure::Store,
    },
    shared::{msg, Asset, Outcome, Project},
};
use serde_json::{json, Value};
use std::{
    cell::Cell,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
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
            // Nothing here reads the originals, which can take long. `check_originals` does.
            "open" => Ok(json!(db.read(&id)?)),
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

/// The files behind a project that are where they were and have not changed, each with the copy the
/// page shows when it cannot show the original.
#[tauri::command]
pub async fn check_originals(app: AppHandle, id: String) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let job = state.jobs.begin("Checking originals")?;
        let db = state.store()?;
        let (mut paths, mut previews) = (json!({}), json!({}));
        let project = db.read(&id)?;
        for (id, path, digest) in unchanged(&db, &project, &job.cancel, &|v| job.set(v))? {
            paths[&id] = json!(grant(&app, &path)?);
            let asset = project.assets.iter().find(|a| a.id == id);
            let name = preview::name(&digest, asset.map_or("", |a| &a.profile));
            if let Some(copy) = preview::kept(&state.root, &name) {
                previews[&id] = json!(grant(&app, &copy)?);
            }
        }
        Ok(json!({"Paths":paths,"Previews":previews}))
    })
    .await
}
fn unchanged(
    db: &Store,
    project: &Project,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Outcome<Vec<(String, PathBuf, String)>> {
    let files: Vec<_> = project
        .assets
        .iter()
        .filter(|a| a.exportable())
        .filter_map(|a| {
            let (path, digest) = db.source(&a.id).ok()?;
            let size = path.metadata().ok().filter(|m| m.is_file())?.len();
            Some((a.id.clone(), path, digest, size))
        })
        .collect();
    let total = files.iter().map(|f| f.3).sum::<u64>().max(1);
    let read = Cell::new(0);
    let mut good = vec![];
    for (id, path, digest, _) in files {
        let found = read_through(&path, cancel, &|n| {
            read.set(read.get() + n);
            progress(read.get() as f64 / total as f64);
        });
        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }
        if found.is_ok_and(|v| v == digest) {
            good.push((id, path, digest));
        }
    }
    Ok(good)
}
/// Make a copy of an original the page cannot show. `again` is for when the last one did not help.
#[tauri::command]
pub async fn make_preview(app: AppHandle, asset: Asset, again: bool) -> Outcome<String> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let job = state.jobs.begin("Making a preview")?;
        let (path, digest) = state.store()?.source(&asset.id)?;
        if !path.is_file() {
            return Err("The original is not there. Connect its drive or reconnect it.".into());
        }
        let conversion = profile::conversion(&state.root, &asset, &path)?;
        let name = preview::name(&digest, &asset.profile);
        if conversion.is_some() && !again {
            if let Some(copy) = preview::kept(&state.root, &name) {
                return grant(&app, &copy);
            }
        }
        let kind = if conversion.is_none() && !again && preview::relabels(&state.root, &path) {
            preview::Kind::Relabelled
        } else {
            preview::Kind::Encoded
        };
        let made = preview::make(
            &state.root,
            &path,
            &name,
            kind,
            conversion.as_ref(),
            asset.duration,
            &job.cancel,
            &|v| job.set(v),
        )?;
        grant(&app, &made)
    })
    .await
}

/// Let the user choose the table DJI offers for a camera's D-Log M. Answers with the profile that
/// uses it, or nothing when none was chosen.
#[tauri::command]
pub async fn choose_table(app: AppHandle) -> Outcome<Option<String>> {
    blocking(move || {
        let chosen = rfd::FileDialog::new()
            .set_title("Choose DJI's conversion table")
            .add_filter("Conversion table", &["cube", "CUBE"])
            .pick_file();
        let state = app.state::<Desktop>();
        let _pass = state.gate.enter("Keeping a conversion table")?;
        chosen.map(|p| profile::keep(&state.root, &p)).transpose()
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
/// Let the user choose any number of files, or the one original of a clip. Importing them is a
/// separate step, so nothing is under way while the user looks for them.
#[tauri::command]
pub async fn pick_media(one: bool) -> Outcome<Vec<String>> {
    blocking(move || {
        let chosen = if one {
            files("Choose your original").pick_file().map(|p| vec![p])
        } else {
            files("Add media").pick_files()
        };
        Ok(chosen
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
            job.stage("Downloading");
            let (p, n) = download(&state.root, &u, &job.cancel, |v| job.set(v))?;
            (p, Some(n))
        } else if let Some(p) = path {
            let p = Path::new(&p);
            if !p.is_absolute() || !p.is_file() {
                return Err("There is no file at that path.".into());
            }
            let p = p.canonicalize().map_err(msg)?;
            let previews = preview::folder(&state.root).canonicalize();
            if previews.is_ok_and(|folder| p.starts_with(folder)) {
                return Err("This is a preview that Cutline made, and it is removed when room is needed. Choose the original file.".into());
            }
            (p, None)
        } else {
            return Err("Choose a file first.".into());
        };
        let result = (|| {
            let size = path.metadata().map_err(msg)?.len().max(1) as f64;
            let read = Cell::new(0);
            job.stage("Reading the file");
            let digest = read_through(&path, &job.cancel, &|n| {
                read.set(read.get() + n);
                job.set(read.get() as f64 / size);
            })?;
            let look = || -> Outcome<Asset> {
                job.stage("Reading the sound");
                let found = examine(&path, &job.cancel, &|v| job.set(v))?;
                if found.width > 0 && !found.still {
                    job.stage("Checking the picture");
                    preview::decodes(&path, &job.cancel)?;
                }
                Ok(found)
            };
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
                        ..look()?
                    }
                } else {
                    known?;
                    return Err(
                        "This is a different file. Locate the original to preserve timing.".into(),
                    );
                }
            } else {
                look()?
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
#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::media::infrastructure::fingerprint;
    #[test]
    fn only_originals_that_did_not_change_are_used_again() {
        let dir = tempfile::tempdir().unwrap();
        let db = Store::open(dir.path()).unwrap();
        let asset = |id: &str| json!({"Id":id,"Name":id,"Duration":1,"Width":2,"Height":2,"HasAudio":false,"Peaks":[]});
        let p: Project = serde_json::from_value(
            json!({"Id":"p","Name":"Edit","Width":2,"Height":2,"In":0,"Out":0,
            "Clips":[],"Assets":[asset("same"), asset("changed"), asset("gone")]}),
        )
        .unwrap();
        for a in &p.assets {
            let path = dir.path().join(&a.id);
            std::fs::write(&path, vec![7; 3_000_000]).unwrap();
            db.link(a, &path, &fingerprint(&path).unwrap()).unwrap();
        }
        std::fs::write(dir.path().join("changed"), vec![8; 3_000_000]).unwrap();
        std::fs::remove_file(dir.path().join("gone")).unwrap();
        let told = std::cell::RefCell::new(vec![]);
        let none = AtomicBool::new(false);
        let good = unchanged(&db, &p, &none, &|v| told.borrow_mut().push(v)).unwrap();
        assert_eq!(good.iter().map(|g| &g.0).collect::<Vec<_>>(), ["same"]);
        let told = told.into_inner();
        assert!(told.len() > 3 && told.is_sorted() && told.last() == Some(&1.));
        // Cancelling in the middle of a file is not the same as a file that changed.
        let stop = AtomicBool::new(false);
        let cancelled = unchanged(&db, &p, &stop, &|_| stop.store(true, Ordering::Relaxed));
        assert_eq!(cancelled.unwrap_err(), "Cancelled");
    }
}
