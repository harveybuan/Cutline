//! Project files: Save, Save As and Open.
use super::{blocking, Desktop};
use crate::{
    modules::projects::{infrastructure::Store, package},
    shared::{msg, Outcome, Project},
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Emitter, Manager, Url};

fn is_project(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(package::EXTENSION))
}
fn dialog(title: &str) -> rfd::FileDialog {
    rfd::FileDialog::new()
        .set_title(title)
        .add_filter("Cutline project", &[package::EXTENSION])
}
fn choose(app: &AppHandle, name: &str) -> Outcome<PathBuf> {
    let folder = app.path().video_dir().map_err(msg)?.join("Cutline");
    std::fs::create_dir_all(&folder).map_err(msg)?;
    let name = name.replace(['/', ':'], "-");
    let name: String = name.trim_start_matches('.').chars().take(80).collect();
    let mut path = dialog("Save project")
        .set_directory(folder)
        .set_file_name(format!("{}.{}", name.trim(), package::EXTENSION))
        .save_file()
        .ok_or("Cancelled")?;
    if !is_project(&path) {
        path.as_mut_os_string()
            .push(format!(".{}", package::EXTENSION));
    }
    Ok(path)
}
/// Save to the project's file. The first time, or when asked to, the user picks where.
#[tauri::command]
pub async fn save_file(app: AppHandle, project: Project, ask: bool) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let db = state.store()?;
        let path = match db.file(&project.id) {
            Some(path) if !ask && path.is_dir() => path,
            _ => choose(&app, &project.name)?,
        };
        let job = state.jobs.begin("Saving project")?;
        let missing = package::write(&db, &project, &path, &job.cancel, &|v| job.set(v))?;
        db.set_file(&project.id, &path)?;
        Ok(json!({"Path":path,"Missing":missing}))
    })
    .await
}
/// Open a project file. When this Mac has a different version of the same project,
/// nothing changes until the user has said which one to open.
#[tauri::command]
pub async fn open_file(app: AppHandle, path: Option<String>, choice: String) -> Outcome<Value> {
    blocking(move || {
        let path = match path {
            Some(p) => PathBuf::from(p),
            None => dialog("Open project").pick_file().ok_or("Cancelled")?,
        };
        if !path.is_absolute() || !is_project(&path) {
            return Err("Choose a Cutline project file.".into());
        }
        let path = path.canonicalize().map_err(msg)?;
        let db = app.state::<Desktop>().store()?;
        open(&db, &path, &choice)
    })
    .await
}
fn open(db: &Store, path: &Path, choice: &str) -> Outcome<Value> {
    let file = package::read(path)?;
    let text = |p: &Project| serde_json::to_string(p).map_err(msg);
    let here = db.find(&file.project.id)?;
    if let Some((mine, updated)) = here {
        if choice == "here" {
            return Ok(json!({ "Id": mine.id }));
        }
        if choice != "copy" && text(&mine)? != text(&file.project)? {
            let saved = std::fs::metadata(path.join("project.json"))
                .and_then(|m| m.modified())
                .map_err(msg)?;
            let saved = saved.duration_since(UNIX_EPOCH).map_err(msg)?.as_secs();
            return Ok(json!({"Path":path,"Name":mine.name,"Updated":updated,"Saved":saved}));
        }
    }
    let project = package::adopt(db, path, file, choice == "copy")?;
    // A copy is a project of its own and gets its own file when it is saved.
    if choice != "copy" {
        db.set_file(&project.id, path)?;
    }
    Ok(json!({ "Id": project.id }))
}
/// A project file opened from the Finder, until the page takes it. It can arrive
/// before the page or even the rest of the app is ready, so the page asks for it.
#[derive(Default)]
pub struct Opened(Mutex<Option<String>>);
#[tauri::command]
pub fn opened_file(state: tauri::State<Opened>) -> Outcome<Option<String>> {
    Ok(state.0.lock().map_err(msg)?.take())
}
pub fn receive(app: &AppHandle, urls: &[Url]) {
    let path = urls
        .iter()
        .filter_map(|u| u.to_file_path().ok())
        .find(|p| is_project(p));
    let Some(path) = path.and_then(|p| p.to_str().map(String::from)) else {
        return;
    };
    if let Ok(mut slot) = app.state::<Opened>().0.lock() {
        *slot = Some(path);
    }
    let _ = app.emit_to("main", "file-command", "opened");
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;
    #[test]
    fn a_newer_version_here_is_never_replaced_without_asking() {
        let dir = tempfile::tempdir().unwrap();
        let db = Store::open(dir.path()).unwrap();
        let mut p: Project = serde_json::from_str(
            r#"{"Id":"p","Name":"Edit","Width":2,"Height":2,"In":0,"Out":0,"Clips":[],"Assets":[]}"#,
        )
        .unwrap();
        let file = dir.path().join("Edit.cutline");
        package::write(&db, &p, &file, &AtomicBool::new(false), &|_| {}).unwrap();
        // Not here yet, then here and the same.
        assert_eq!(open(&db, &file, "").unwrap()["Id"], "p");
        assert_eq!(open(&db, &file, "").unwrap()["Id"], "p");
        assert_eq!(db.file("p").unwrap(), file);
        p.name = "Newer".into();
        db.save(&p).unwrap();
        let ask = open(&db, &file, "").unwrap();
        assert!(ask["Id"].is_null() && ask["Name"] == "Newer");
        assert_eq!(open(&db, &file, "here").unwrap()["Id"], "p");
        let copy = open(&db, &file, "copy").unwrap()["Id"].clone();
        let copy = copy.as_str().unwrap();
        assert_eq!(db.read(copy).unwrap().name, "Edit copy");
        assert!(db.file(copy).is_none());
        assert_eq!(db.read("p").unwrap().name, "Newer");
    }
}
