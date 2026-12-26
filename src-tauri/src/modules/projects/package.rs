//! A project as one file the user can keep, move and open again. macOS shows the
//! folder as a single file. It holds `project.json` and a `Media` folder, so saving
//! again only adds what is new.
use super::infrastructure::Store;
use crate::{
    modules::editor::application::validate,
    shared::{msg, Outcome, Project},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    os::unix::ffi::OsStrExt,
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

pub const EXTENSION: &str = "cutline";
const EDIT: &str = "project.json";
const MEDIA: &str = "Media";
const FORMAT: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Package {
    format: u32,
    pub project: Project,
    media: Vec<Media>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Media {
    asset_id: String,
    file: String,
    digest: String,
}

fn trouble(e: std::io::Error) -> String {
    match e.raw_os_error() {
        Some(libc::ENOSPC) => {
            "There is not enough free space there. Choose another drive or free some up.".into()
        }
        _ => msg(e),
    }
}

pub fn read(path: &Path) -> Outcome<Package> {
    const DAMAGED: &str = "This is not a Cutline project, or it is damaged.";
    let file = fs::File::open(path.join(EDIT)).map_err(|_| DAMAGED)?;
    let mut text = String::new();
    file.take(64_000_000)
        .read_to_string(&mut text)
        .map_err(|_| DAMAGED)?;
    let package: Package = serde_json::from_str(&text).map_err(|_| DAMAGED)?;
    if package.format > FORMAT {
        return Err("This project was saved by a newer version of Cutline.".into());
    }
    validate(&package.project, false)?;
    Ok(package)
}

/// A media file inside the package. The name comes from a file someone may have
/// been sent, so it must not lead anywhere else.
fn inside(package: &Path, name: &str) -> Option<PathBuf> {
    let mut parts = Path::new(name).components();
    let plain = matches!(
        (parts.next(), parts.next()),
        (Some(Component::Normal(_)), None)
    );
    let path = package.join(MEDIA).join(name);
    let real = |p: &Path| fs::symlink_metadata(p).ok().map(|m| m.file_type());
    (plain
        && real(&package.join(MEDIA)).is_some_and(|t| t.is_dir())
        && real(&path).is_some_and(|t| t.is_file()))
    .then_some(path)
}

/// Copy a file and check that it is the one the project was made with. On one
/// drive macOS shares the contents, so this is quick and takes no extra space.
fn copy(
    from: &Path,
    to: &Path,
    digest: &str,
    cancel: &AtomicBool,
    moved: &mut dyn FnMut(u64),
) -> Outcome<bool> {
    let name = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(msg);
    let (source, target) = (name(from)?, name(to)?);
    // SAFETY: both are valid C strings for the length of the call.
    let shared = unsafe { libc::clonefile(source.as_ptr(), target.as_ptr(), 0) } == 0;
    let mut input = fs::File::open(from).map_err(trouble)?;
    let mut output = if shared {
        None
    } else {
        Some(fs::File::create_new(to).map_err(trouble)?)
    };
    let mut hash = Sha256::new();
    let mut block = vec![0; 1 << 20];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }
        let n = input.read(&mut block).map_err(trouble)?;
        if n == 0 {
            break;
        }
        hash.update(&block[..n]);
        if let Some(out) = &mut output {
            out.write_all(&block[..n]).map_err(trouble)?;
        }
        moved(n as u64);
    }
    if let Some(out) = output {
        out.sync_all().map_err(trouble)?;
    }
    Ok(format!("{:x}", hash.finalize()) == digest)
}

/// Save a project with everything it uses. Answers with the names of originals
/// that could not be included.
pub fn write(
    db: &Store,
    project: &Project,
    dest: &Path,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Outcome<Vec<String>> {
    validate(project, false)?;
    let mut known = HashMap::new();
    let fresh = fs::symlink_metadata(dest).is_err();
    if !fresh {
        let old = read(dest).map_err(|_| "Something else has that name. Choose another one.")?;
        if old.project.id != project.id {
            return Err("That file holds a different project. Choose another name.".into());
        }
        known.extend(old.media.into_iter().map(|m| (m.digest.clone(), m)));
    }
    let result = fill(db, project, dest, &known, cancel, progress);
    if result.is_err() && fresh {
        // Only what this call has just made.
        let _ = fs::remove_dir_all(dest);
    }
    result
}

fn fill(
    db: &Store,
    project: &Project,
    dest: &Path,
    known: &HashMap<String, Media>,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Outcome<Vec<String>> {
    let folder = dest.join(MEDIA);
    fs::create_dir_all(&folder).map_err(trouble)?;
    let (mut media, mut missing, mut todo) = (vec![], vec![], vec![]);
    for asset in &project.assets {
        // YouTube clips play from YouTube until the user links an original.
        if !asset.exportable() {
            continue;
        }
        let Ok((path, digest)) = db.source(&asset.id) else {
            missing.push(asset.name.clone());
            continue;
        };
        if let Some(m) = known
            .get(&digest)
            .filter(|m| inside(dest, &m.file).is_some())
        {
            media.push(Media {
                asset_id: asset.id.clone(),
                ..m.clone()
            });
        } else if let Ok(info) = fs::metadata(&path).map(|m| (m.is_file(), m.len())) {
            if info.0 {
                todo.push((asset, path, digest, info.1));
            } else {
                missing.push(asset.name.clone());
            }
        } else {
            missing.push(asset.name.clone());
        }
    }
    let total = todo.iter().map(|t| t.3).sum::<u64>().max(1) as f64;
    let mut done = 0;
    for (asset, path, digest, _) in todo {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        // Two originals can share a name, so part of the contents' mark goes first.
        let file = format!("{}-{}", digest.get(..12).ok_or("Unknown original")?, name);
        let part = folder.join(format!(".{}", uuid::Uuid::new_v4()));
        let mut moved = |n| {
            done += n;
            progress(done as f64 / total);
        };
        let copied = copy(&path, &part, &digest, cancel, &mut moved);
        if !matches!(copied, Ok(true)) {
            let _ = fs::remove_file(&part);
        }
        if copied? {
            fs::rename(&part, folder.join(&file)).map_err(trouble)?;
            media.push(Media {
                asset_id: asset.id.clone(),
                file,
                digest,
            });
        } else {
            missing.push(asset.name.clone());
        }
    }
    let text = serde_json::to_vec_pretty(&Package {
        format: FORMAT,
        project: project.clone(),
        media,
    })
    .map_err(msg)?;
    // The old edit stays in place until the new one is safely written.
    let mut file = tempfile::NamedTempFile::new_in(dest).map_err(trouble)?;
    file.write_all(&text).map_err(trouble)?;
    file.as_file().sync_all().map_err(trouble)?;
    file.persist(dest.join(EDIT))
        .map_err(|e| trouble(e.error))?;
    Ok(missing)
}

/// Bring a project from a file into the app. Its media is used where it lies.
/// `copy` keeps the version that is already here and adds this one beside it.
pub fn adopt(db: &Store, path: &Path, package: Package, copy: bool) -> Outcome<Project> {
    let mut project = package.project;
    for m in package.media {
        let Some(asset) = project.assets.iter_mut().find(|a| a.id == m.asset_id) else {
            continue;
        };
        let here = db.source(&asset.id).ok();
        if here
            .as_ref()
            .is_some_and(|(p, d)| *d == m.digest && p.is_file())
        {
            continue;
        }
        let Some(file) = inside(path, &m.file) else {
            continue;
        };
        if here.is_some_and(|(_, d)| d != m.digest) {
            // Another project here uses a different file for this one. Leave it alone.
            asset.id = uuid::Uuid::new_v4().to_string();
            for clip in project
                .clips
                .iter_mut()
                .filter(|c| c.asset_id == m.asset_id)
            {
                clip.asset_id = asset.id.clone();
            }
        }
        db.link(asset, &file, &m.digest)?;
    }
    if copy {
        project.id = uuid::Uuid::new_v4().to_string();
        let short: String = project.name.chars().take(90).collect();
        project.name = format!("{short} copy");
    }
    db.save(&project)?;
    Ok(project)
}
