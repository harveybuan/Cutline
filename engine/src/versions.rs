//! Going back to an older version of the full edit, or to work a crash left behind, without ever
//! putting the present one at stake.
use filmcraft_engine::{EngineError, Session};
use serde_json::{Value, json};
use std::fs::OpenOptions;
use std::path::{Path, PathBuf};

fn text(e: EngineError) -> String {
    e.to_string()
}
/// Makes `version` the edit in the file that is open. What was there becomes a version called
/// `name` itself. Until the last step the file is not touched, and when something fails the edit
/// from before is open again.
pub fn restore(s: &mut Session, version: &str, name: &str) -> Result<Value, String> {
    let file = opened(s)?;
    let kept = keep(s, &file, name)?;
    s.execute("file.open", json!({"path": version, "force": true}))
        .map_err(text)?;
    // From here on the older version is open under a name of its own, which must not last.
    let put =
        reserve(file.parent().unwrap_or(Path::new("/")), "restoring.fcproj").and_then(|beside| {
            let done = s
                .execute("file.saveAs", json!({"path": beside}))
                .map_err(text)
                .and_then(|_| std::fs::rename(&beside, &file).map_err(|e| e.to_string()));
            if done.is_err() {
                let _ = std::fs::remove_file(&beside);
            }
            done
        });
    reopen(s, &file, &kept)?;
    put.map_err(|e| format!("The older version could not be put back, so nothing changed: {e}"))?;
    Ok(json!({"kept": kept}))
}
/// Brings back what was not saved when the app ended. The saved edit is kept as a version first.
pub fn recover(s: &mut Session, id: &str, name: &str) -> Result<Value, String> {
    let file = opened(s)?;
    let kept = keep(s, &file, name)?;
    let done = s.execute("file.recover", json!({"id": id})).map_err(text);
    if s.path.as_deref().map(Path::new) != Some(file.as_path()) {
        reopen(s, &file, &kept)?;
        return Err("That work belongs to another project.".into());
    }
    // The work stays open and unsaved when it cannot be saved, and Cutline tries again.
    done?;
    s.execute("file.save", json!({})).map_err(text)?;
    Ok(json!({"kept": kept}))
}
/// The file of the edit, with everything saved in it.
fn opened(s: &mut Session) -> Result<PathBuf, String> {
    let file = PathBuf::from(s.path.clone().ok_or("Save this project first.")?);
    if s.is_dirty() {
        s.execute("file.save", json!({})).map_err(text)?;
    }
    Ok(file)
}
fn reopen(s: &mut Session, file: &Path, kept: &Path) -> Result<(), String> {
    if let Err(e) = s.execute("file.open", json!({"path": file, "force": true})) {
        // Without a path nothing can be saved into the wrong file.
        let _ = s.execute("file.newProject", json!({"force": true}));
        return Err(format!(
            "The edit could not be opened again: {e}. It is kept in {}.",
            kept.display()
        ));
    }
    Ok(())
}
/// A copy of the open edit among the versions. It never takes the place of another one. The engine
/// writes it, because the edit names its files by where they are from its own folder.
fn keep(s: &mut Session, file: &Path, name: &str) -> Result<PathBuf, String> {
    let told = |e: String| format!("The edit you have now could not be kept: {e}");
    if name.contains('/') || !name.ends_with(".fcproj") {
        return Err("That is no name for a version.".into());
    }
    let project = file.file_stem().unwrap_or_default().to_string_lossy();
    let list = s
        .execute("file.listAutoSaves", json!({"name": project}))
        .map_err(text)?;
    let folder = Path::new(
        list["dir"]
            .as_str()
            .ok_or("There is no place for versions.")?,
    );
    std::fs::create_dir_all(folder).map_err(|e| told(e.to_string()))?;
    let path = reserve(folder, name).map_err(told)?;
    match s.execute("file.saveCopy", json!({"path": path})) {
        Ok(_) => Ok(path),
        Err(e) => {
            let _ = std::fs::remove_file(&path);
            Err(told(e.to_string()))
        }
    }
}
/// An empty file of this name, or of the next free one. Making it first ensures that no other file
/// is ever written over.
fn reserve(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let stem = name.trim_end_matches(".fcproj");
    for n in 0..1000 {
        let path = folder.join(match n {
            0 => name.to_owned(),
            n => format!("{stem}-collision-{n}.fcproj"),
        });
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("There are too many versions of this second.".into())
}
