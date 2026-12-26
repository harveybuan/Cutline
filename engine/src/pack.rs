//! Puts a full edit and every file it uses into one folder, for a Cutline project file. The edit
//! refers to its files by their place in that folder, so it opens anywhere.
use filmcraft_engine::media_pool::image_sequence_frames;
use filmcraft_engine::{FsServices, Session};
use filmcraft_media::MediaKind;
use filmcraft_project::MediaRef;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const NAME: &str = "Edit.fcproj";

/// Makes the edit inside a project file the full edit at `path`, its files staying where they are.
/// A session of its own does it, so the edit on screen is never at stake.
pub fn unpack(inside: &str, path: &str) -> Result<Value, String> {
    let mut s = Session::new(Arc::new(FsServices));
    s.execute("file.open", json!({"path": inside}))
        .and_then(|_| s.execute("file.saveAs", json!({"path": path})))
        .map_err(|e| e.to_string())
}

/// Fills a folder that must not exist yet. Returns the names of files that could not be included.
pub fn pack(s: &mut Session, folder: &Path) -> Result<Value, String> {
    std::fs::create_dir(folder)
        .map_err(|e| format!("The project file could not be written: {e}"))?;
    let done = fill(s, folder);
    if done.is_err() {
        // Only what this call has just made.
        let _ = std::fs::remove_dir_all(folder);
    }
    done
}
fn fill(s: &mut Session, folder: &Path) -> Result<Value, String> {
    let mut project = (*s.project).clone();
    let (mut copies, mut names, mut missing) = (
        HashMap::<(PathBuf, bool), PathBuf>::new(),
        HashSet::new(),
        vec![],
    );
    // What the app and this program add to the folder.
    names.extend([NAME, COPIES, "stamp"].map(str::to_lowercase));
    // An edit opened from a project file uses the files inside it. They keep their names, because
    // the open edit goes on using them where they are.
    let inside = folder.with_file_name("Edit");
    let kept = |path: &Path| path.parent() == Some(&inside);
    let before = Copies::read(&inside);
    let mut made = Copies(before.0.clone());
    // Names that files of this edit have taken in the new folder.
    let mut claimed = HashSet::new();
    for item in project.items.values() {
        if let Some(MediaRef::File { path }) = item.as_media().map(|m| &m.media) {
            let place = Path::new(path).strip_prefix(&inside).ok();
            let first = place.and_then(|p| p.components().next());
            claimed.extend(first.map(|n| n.as_os_str().to_string_lossy().to_lowercase()));
        }
    }
    // Undo and copies of the project can still need any file that lies there, also one this edit no
    // longer shows. Nothing new may take its name. The disk is asked, because it decides which
    // names are the same: capitals and accents can be written in more than one way.
    let places = [inside.as_path(), folder];
    for item in project.items.values_mut() {
        let name = item.name.clone();
        let Some(media) = item.as_media_mut() else {
            continue;
        };
        let MediaRef::File { path } = &mut media.media else {
            continue;
        };
        // A YouTube video that still waits for its file.
        if media.offline {
            continue;
        }
        let from = PathBuf::from(&path);
        if !from.is_file() {
            missing.push(name);
            continue;
        }
        // The first picture of a sequence can be in the edit as a still, too.
        let many = media.info.kind == MediaKind::ImageSequence;
        let to = match copies.get(&(from.clone(), many)) {
            Some(to) => to.clone(),
            None => {
                let to = if many {
                    pictures(&from, folder, &inside, &mut names, &mut claimed, &mut made)?
                } else {
                    let own = from
                        .file_name()
                        .filter(|_| kept(&from))
                        .map(|n| n.to_string_lossy().into_owned());
                    let to = folder.join(own.unwrap_or_else(|| {
                        free_name(&from, places, &mut names, &mut claimed, |name| {
                            before.hold(&inside, name, &from)
                        })
                    }));
                    copy(&from, &to, folder, &mut made)?;
                    to
                };
                copies.insert((from, many), to.clone());
                to
            }
        };
        *path = to.to_string_lossy().into_owned();
    }
    std::fs::write(folder.join(COPIES), Value::from(made.0).to_string())
        .map_err(|e| format!("The project file could not be written: {e}"))?;
    // The engine writes files beside a project by their place, which is what makes it movable.
    let open = std::mem::replace(&mut s.project, Arc::new(project));
    let saved = s.execute("file.saveCopy", json!({"path": folder.join(NAME)}));
    s.project = open;
    s.previews.live.publish_project(s.project.clone());
    saved.map_err(|e| e.to_string())?;
    Ok(json!({"missing": missing, "files": copies.len()}))
}
fn copy(from: &Path, to: &Path, folder: &Path, made: &mut Copies) -> Result<(), String> {
    let name = from.file_name().unwrap_or_default().to_string_lossy();
    let mark = Copies::mark(from);
    // On the same disk macOS shares the space until one of the two changes.
    let written =
        std::fs::copy(from, to).map_err(|e| format!("{name} could not be copied: {e}"))?;
    // The copy can be read a moment later than the mark, so the two have to frame it.
    if mark.is_none()
        || mark != Copies::mark(from)
        || mark.as_ref().map(|m| &m[2]) != Some(&json!(written))
    {
        return Err(format!("{name} changed while it was copied. Save again."));
    }
    let key = to.strip_prefix(folder).unwrap_or(to).to_string_lossy();
    made.0.insert(key.into_owned(), mark.unwrap_or_default());
    Ok(())
}
/// Which file each copy was made from, so that a save finds the copies of the one before it.
const COPIES: &str = "copies.json";
#[derive(Default)]
struct Copies(serde_json::Map<String, Value>);
impl Copies {
    fn read(folder: &Path) -> Self {
        let text = std::fs::read(folder.join(COPIES)).unwrap_or_default();
        Self(serde_json::from_slice(&text).unwrap_or_default())
    }
    /// The file on its disk and its last change, to the nanosecond. It says nothing about folders.
    fn mark(file: &Path) -> Option<Value> {
        let m = file.metadata().ok().filter(|m| m.is_file())?;
        Some(json!([
            m.dev(),
            m.ino(),
            m.len(),
            m.mtime(),
            m.mtime_nsec(),
            m.ctime(),
            m.ctime_nsec()
        ]))
    }
    /// Whether the copy called `name` in `folder` holds what `from` holds now. Undo can still need
    /// a copy, so likely is not enough: a file that is not the known one is compared as a whole.
    fn hold(&self, folder: &Path, name: &str, from: &Path) -> bool {
        let copy = folder.join(name);
        let (Some(now), Ok(there)) = (Self::mark(from), copy.metadata()) else {
            return false;
        };
        there.is_file()
            && json!(there.len()) == now[2]
            && (self.0.get(name) == Some(&now) || equal(from, &copy).unwrap_or(false))
    }
}
fn equal(a: &Path, b: &Path) -> std::io::Result<bool> {
    let (mut a, mut b) = (std::fs::File::open(a)?, std::fs::File::open(b)?);
    let (mut x, mut y) = (vec![], vec![]);
    loop {
        x.clear();
        y.clear();
        (&mut a).take(1 << 20).read_to_end(&mut x)?;
        (&mut b).take(1 << 20).read_to_end(&mut y)?;
        if x != y || x.is_empty() {
            return Ok(x == y);
        }
    }
}
/// A sequence of numbered pictures is named by its first one. The others lie beside it, so they
/// get a folder of their own where no other numbers can join them.
fn pictures(
    first: &Path,
    folder: &Path,
    inside: &Path,
    names: &mut HashSet<String>,
    claimed: &mut HashSet<String>,
    made: &mut Copies,
) -> Result<PathBuf, String> {
    let frames =
        image_sequence_frames(&first.to_string_lossy(), &FsServices).map_err(|e| e.to_string())?;
    let own = first
        .parent()
        .filter(|p| p.parent() == Some(inside))
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned());
    let stem = first.with_extension("");
    let frames: Vec<String> = frames.into_iter().flatten().collect();
    let same = |name: &str| {
        std::fs::read_dir(inside.join(name)).is_ok_and(|all| all.count() == frames.len())
            && frames.iter().all(|f| {
                let picture = Path::new(f).file_name().unwrap_or_default();
                let key = format!("{name}/{}", picture.to_string_lossy());
                made.hold(inside, &key, Path::new(f))
            })
    };
    let place = folder
        .join(own.unwrap_or_else(|| free_name(&stem, [inside, folder], names, claimed, same)));
    std::fs::create_dir(&place).map_err(|e| format!("The pictures could not be saved: {e}"))?;
    for frame in &frames {
        let from = Path::new(frame);
        copy(
            from,
            &place.join(from.file_name().ok_or("A picture has no name.")?),
            folder,
            made,
        )?;
    }
    Ok(place.join(first.file_name().ok_or("A picture has no name.")?))
}
/// A name nothing else has, or the one an earlier save gave to the same file. Without the second,
/// every save would add another copy.
fn free_name(
    from: &Path,
    places: [&Path; 2],
    taken: &mut HashSet<String>,
    claimed: &mut HashSet<String>,
    same: impl Fn(&str) -> bool,
) -> String {
    let part = |p: Option<&std::ffi::OsStr>| {
        p.map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    let (stem, end) = (part(from.file_stem()), part(from.extension()));
    let mut n = 1;
    loop {
        let stem = if n == 1 {
            stem.clone()
        } else {
            format!("{stem} {n}")
        };
        let name = if end.is_empty() {
            stem
        } else {
            format!("{stem}.{end}")
        };
        // Mac disks usually treat A and a as the same name.
        let key = name.to_lowercase();
        let free = !places.iter().any(|p| p.join(&name).exists());
        if (free && taken.insert(key.clone())) || (!claimed.contains(&key) && same(&name)) {
            claimed.insert(key);
            return name;
        }
        n += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_with_the_same_name_do_not_replace_each_other() {
        let (mut taken, mut claimed) = (HashSet::new(), HashSet::new());
        let mut name = |p: &str| {
            free_name(
                Path::new(p),
                [Path::new("/none"); 2],
                &mut taken,
                &mut claimed,
                |_| false,
            )
        };
        assert_eq!(
            [
                name("/a/x.mp4"),
                name("/b/X.mp4"),
                name("/c/x.mov"),
                name("/d/x")
            ],
            ["x.mp4", "X 2.mp4", "x.mov", "x"]
        );
    }
}
