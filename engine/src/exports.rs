//! Exports are written beside their destination and moved there when they are complete, so a file
//! with the name the user chose is always a whole one.
use filmcraft_engine::Session;
use filmcraft_engine::export_tools::expand_home;
use filmcraft_media::MediaKind;
use filmcraft_project::{ItemId, ItemKind, MediaRef};
use filmcraft_render::offline::OfflineReason;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

/// Commands with a way of their own through Cutline: exports are staged and checked here, and the
/// microphone only runs with the record button.
const RESERVED: [(&str, &str); 9] = [
    ("file.exportMedia", "Use Cutline's export window."),
    ("export.quick", "Use Cutline's export window."),
    ("export.queue.add", "Use Cutline's export window."),
    ("export.queue.addBin", "Use Cutline's export window."),
    ("export.queue.start", "Use Cutline's export window."),
    (
        "export.queue.retry",
        "Start the export again in Cutline's export window.",
    ),
    ("audio.voiceover.start", "Use the record button."),
    ("audio.voiceover.sync", "Use the record button."),
    ("audio.voiceover.stop", "Use the record button."),
];
const WENT: &str = "A file went missing while this was exported. Find it and export again.";
/// Commands that write what the sequence looks or sounds like to a file.
const RENDERS: [&str; 9] = [
    "file.exportFrame",
    "file.exportAaf",
    "file.exportOmf",
    "file.exportInterchange",
    "file.projectManager",
    // Previews are files, too.
    "sequence.renderAudio",
    "sequence.renderEffectsInToOut",
    "sequence.renderInToOut",
    "sequence.renderSelection",
];
/// Commands whose `path` is a file to read.
const READS: [&str; 22] = [
    "file.open",
    "file.import",
    "file.importAaf",
    "file.importImageSequence",
    "captions.import",
    "graphics.newFromFile",
    "graphics.template.install",
    "labels.importPreset",
    "lumetri.setInputLut",
    "lumetri.setLook",
    "lut.import",
    "media.attachProxies",
    "media.reconnectFullRes",
    "media.relink",
    "media.replaceFootage",
    "mediaBrowser.list",
    "mediaBrowser.navigate",
    "mediaBrowser.favorite",
    "mediaBrowser.openInSource",
    "mediaBrowser.probe",
    "presets.import",
    "export.presets.import",
];

struct Staged {
    id: u64,
    folder: PathBuf,
    target: PathBuf,
    /// The file of that name the user agreed to replace.
    agreed: Option<Mark>,
    watch: crate::chroma::Watch,
}
/// Which file it is and when it was written.
pub type Mark = (u64, u64, i64, i64);
pub fn mark(path: &Path) -> Option<Mark> {
    let m = path.metadata().ok().filter(|m| m.is_file())?;
    Some((m.dev(), m.ino(), m.mtime(), m.mtime_nsec()))
}
#[derive(Default)]
pub struct Exports(Vec<Staged>);

/// Paths may begin with `~/`. Only some commands know that, so it is written out here, and the
/// checks and the command see the same file.
pub fn plain(mut input: Value) -> Value {
    if let Some(path) = input["path"].as_str() {
        input["path"] = json!(expand_home(path));
    }
    input
}
/// The same for a single path.
pub fn whole_path(path: &str) -> String {
    expand_home(path).to_string()
}
/// Refuses a place where one of the user's originals is, or a file they did not agree to replace.
pub fn free_to_write(s: &Session, path: &Path, agreed: &Value) -> Result<(), String> {
    if is_original(s, path) {
        return Err(ORIGINAL.into());
    }
    match mark(path) {
        Some(m) if *agreed != format!("{m:?}") => {
            Err("There is a file of that name already. Choose another name.".into())
        }
        _ => Ok(()),
    }
}
/// What every command goes through before it runs, whoever asked for it. Takes `plain` input.
pub fn check(s: &mut Session, command: &str, input: &Value) -> Result<(), String> {
    if let Some((_, why)) = RESERVED.iter().find(|(id, _)| *id == command) {
        return Err((*why).into());
    }
    if ["metadata.set", "clip.editMetadata"].contains(&command) && marks_video(input) {
        return Err("Cutline keeps this detail itself, to know what a clip was made from.".into());
    }
    // The new file would know nothing of the video, and nothing could play it any more.
    if command == "clip.editSubclip" && input["convertToMaster"] == true {
        let waiting: HashSet<ItemId> = crate::youtube::waiting(s).collect();
        // Without a name it is the first part that is selected in the project.
        let is_part = |id: &ItemId| {
            let item = s.project.item(*id);
            item.is_some_and(|i| matches!(i.kind, ItemKind::Subclip { .. }))
        };
        let selected = || s.state.project_selection.iter().copied().find(is_part);
        let part = input["item"]
            .as_f64()
            .map(|n| ItemId(n as u64))
            .or_else(selected);
        let parts: Vec<ItemId> = part.into_iter().collect();
        if !used(s, &parts, true).is_disjoint(&waiting) {
            return Err("This part of a YouTube video needs your own file first.".into());
        }
    }
    // It goes by the file alone, and what makes a clip one of YouTube would be lost.
    if command == "edit.consolidateDuplicates" {
        let file = |id: &ItemId| match s.project.item(*id).and_then(|i| i.as_media()) {
            Some(m) => Some(&m.media),
            None => None,
        };
        let ids: Vec<ItemId> = s.project.items.keys().copied().collect();
        let videos = ids.iter().filter(|id| crate::youtube::is_one(s, **id));
        let shared = videos
            .filter(|v| file(v).is_some())
            .any(|v| ids.iter().any(|id| id != v && file(id) == file(v)));
        if shared {
            return Err("A YouTube video shares its file with another clip. Remove one of the two in the project first.".into());
        }
    }
    if command == "lut.remove"
        && let Some(id) = input["id"].as_str()
        && crate::looks::in_use(&s.project, id)
    {
        return Err("Other clips still use this LUT.".into());
    }
    if command == "lumetri.setInputLut" {
        crate::looks::check_table(s, input)?;
    }
    if command == "effects.setParam" && input["param"] == "input_lut" {
        let table = json!({"clip": input["clip"], "lut": input["value"]});
        crate::looks::check_table(s, &table)?;
    }
    if command == "clip.interpretFootage" {
        crate::looks::check_reading(s, input)?;
    }
    // It would put the edit that is open away without saving it.
    if command.starts_with("file.import") && input["replace"] == true {
        return Err("Open projects from Cutline's own list.".into());
    }
    if RENDERS.contains(&command) {
        // Previews are always of the open sequence, whatever else is named.
        let key = match command {
            "file.projectManager" => "sequences",
            _ if command.starts_with("sequence.render") => "",
            _ => "sequence",
        };
        let mut roots = roots(s, input, key);
        if command.starts_with("sequence.render") {
            roots.extend(s.state.active_sequence);
        }
        if command == "file.projectManager" {
            if input["overwrite"] == true {
                return Err("Choose a folder where none of these files is yet.".into());
            }
            // Unless some are named, it takes every sequence there is.
            if input[key].as_array().is_none_or(Vec::is_empty) {
                let items = &s.project.items;
                let all = items.keys().filter(|id| s.project.sequence(**id).is_some());
                roots = all.copied().collect();
            }
            let copied = collected(s, input)?;
            whole(s, &copied)?;
            complete(s, &copied)?;
        }
        complete(s, &roots)?;
        let folders = ["file.exportAaf", "file.exportOmf"].contains(&command)
            || (command == "file.exportInterchange"
                && ["aaf", "omf"].iter().any(|f| input["format"] == *f));
        if folders {
            beside(input["path"].as_str().unwrap_or_default())?;
        }
    }
    // `effects.list` and others use `path` for something that is not a file.
    let target = input["path"].as_str().filter(|_| !READS.contains(&command));
    match target {
        Some(path) if is_original(s, Path::new(path)) => Err(ORIGINAL.into()),
        _ => Ok(()),
    }
}
/// These formats put sound and pictures into a folder of their own, and what is in it already would
/// be written over without a word.
fn beside(path: &str) -> Result<(), String> {
    let path = Path::new(path);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    for name in [format!("{stem} Media"), format!("{stem} Audio Files")] {
        let folder = path.with_file_name(&name);
        let empty = std::fs::read_dir(&folder).is_ok_and(|mut all| all.next().is_none());
        if folder.exists() && !empty {
            return Err(format!(
                "Choose another name: “{name}” is there already, and its files would be replaced."
            ));
        }
    }
    Ok(())
}
/// The files the engine would take along, which it knows best.
fn collected(s: &mut Session, input: &Value) -> Result<Vec<ItemId>, String> {
    let mut plan = input.clone();
    plan["dryRun"] = json!(true);
    let plan = s
        .execute("file.projectManager", plan)
        .map_err(|e| e.to_string())?;
    let files = plan["files"].as_array().into_iter().flatten();
    Ok(files
        .filter_map(|f| f["item"].as_u64().map(ItemId))
        .collect())
}
/// Copying takes one file for each item, which of a sequence of pictures is only the first.
fn whole(s: &Session, roots: &[ItemId]) -> Result<(), String> {
    let many = used(s, roots, false).into_iter().find_map(|id| {
        let item = s.project.item(id)?;
        (item.as_media()?.info.kind == MediaKind::ImageSequence).then_some(&item.name)
    });
    match many {
        Some(name) => Err(format!(
            "“{name}” is made of many pictures, which cannot be copied this way. Save the project as a file instead, which takes all of them along."
        )),
        None => Ok(()),
    }
}
/// What makes a clip one of YouTube is written among its details. Without it nobody would know that
/// the clip waits for the user's own file.
fn marks_video(input: &Value) -> bool {
    let own = [
        crate::youtube::VIDEO,
        crate::youtube::SHIFT,
        "Cutline Source",
        crate::upscale::MARKS[0],
    ];
    let named = input["field"].as_str().into_iter();
    let fields = input["fields"].as_object().into_iter().flatten();
    named
        .chain(fields.map(|(name, _)| name.as_str()))
        .any(|name| {
            // The engine takes a field with this in front as the same one.
            let name = name.trim();
            let bare = match name.split_once(':') {
                Some((kind, rest)) if kind.trim().eq_ignore_ascii_case("metadata") => rest.trim(),
                _ => name,
            };
            let kept = crate::kept_clip::DETAILS.iter();
            own.iter().chain(kept).any(|o| o.eq_ignore_ascii_case(bare))
        })
}
const ORIGINAL: &str = "Choose a name that is not one of your originals.";
fn is_original(s: &Session, target: &Path) -> bool {
    // The file itself is compared, because one file can be written as many different paths.
    let place = |p: &Path| p.metadata().ok().map(|m| (m.dev(), m.ino()));
    let real = place(target);
    let kind = |p: &Path| p.extension().map(|e| e.to_ascii_lowercase());
    let same = |p: &str| Path::new(p) == target || (real.is_some() && place(Path::new(p)) == real);
    s.project
        .items
        .values()
        .filter_map(|i| i.as_media())
        .any(|m| {
            // A sequence is its folder's pictures of that kind. They cannot be listed when the first
            // one is gone, so whatever picture is there already counts as one of them.
            if real.is_some()
                && m.info.kind == MediaKind::ImageSequence
                && let MediaRef::File { path } = &m.media
                && let (Some(a), Some(b)) = (Path::new(path).parent(), target.parent())
                && place(a).is_some()
                && place(a)
                    == place(if b.as_os_str().is_empty() {
                        Path::new(".")
                    } else {
                        b
                    })
                && kind(Path::new(path)) == kind(target)
            {
                return true;
            }
            // So does a proxy the user made elsewhere.
            [Some(&m.media), m.proxy.as_ref()]
                .into_iter()
                .flatten()
                .any(|file| matches!(file, MediaRef::File { path } if same(path)))
        })
}
/// The engine draws a placeholder for footage that is not there. That must never end up in a file,
/// least of all for a YouTube video, whose footage only the user can provide.
pub fn complete(s: &Session, roots: &[ItemId]) -> Result<(), String> {
    // A clip that is switched off is neither drawn nor heard, so its file may be away. But a video
    // that still plays from YouTube keeps its sequence from being exported without exception, and
    // it is known by being without one, or by its details once the user had given it one.
    let without = |id: &ItemId| {
        let item = s.project.item(*id).and_then(|i| i.as_media());
        item.is_some_and(|m| m.offline) || crate::youtube::is_one(s, *id)
    };
    let all = used(s, roots, true).into_iter().filter(without);
    let mut unreadable = vec![];
    let mut names: Vec<&str> = used(s, roots, false)
        .into_iter()
        .chain(all)
        .filter_map(|id| {
            let item = s.project.item(id)?;
            let media = item.as_media()?;
            // A file that went away since the project was opened is not known to be missing yet.
            let away =
                matches!(&media.media, MediaRef::File { path } if !Path::new(path).is_file());
            let status = s.media.offline_status(id);
            // It is there, and another file is not what it needs.
            if let Some(why) = &status
                && why.reason == OfflineReason::Unreadable
                && !media.offline
                && !away
            {
                unreadable.push(cannot_read(&item.name, &why.error));
                return None;
            }
            let gone = media.offline || away || status.is_some();
            gone.then_some(item.name.as_str())
        })
        .collect();
    names.sort_unstable();
    names.dedup();
    if !names.is_empty() {
        return Err(format!(
            "These still need your own file: {}.",
            names.join(", ")
        ));
    }
    unreadable.sort_unstable();
    unreadable.dedup();
    if unreadable.is_empty() {
        Ok(())
    } else {
        Err(unreadable.join(" "))
    }
}
fn cannot_read(name: &str, why: &str) -> String {
    format!("Cutline cannot read the picture of {name}, though the file is there: {why}.")
}
/// Why a file made from these would show a placeholder somewhere.
pub fn gap(offline: &Value, gone: &str) -> Option<String> {
    let list = offline.as_array()?;
    let first = list.first()?;
    if list.iter().any(|m| m["status"] != "unreadable") {
        return Some(gone.into());
    }
    let text = |key: &str| first[key].as_str().unwrap_or_default();
    Some(cannot_read(text("name"), text("error")))
}
/// What a command is about to write. It takes its sequence from `own` and ignores any other name,
/// so only that one, or the source monitor, stands in for the open sequence. Whatever else is named
/// counts as well. A name that is not an id could be anything, so then everything counts.
fn roots(s: &Session, input: &Value, own: &str) -> Vec<ItemId> {
    let mut named = vec![];
    let source = input["target"] == "source";
    let chosen = source
        || input[own].as_u64().is_some()
        || input[own].as_array().is_some_and(|l| !l.is_empty());
    if !chosen {
        named.extend(s.state.active_sequence);
    }
    for key in ["sequence", "sequences", "item", "items", "bin"] {
        let value = &input[key];
        let all = value
            .as_array()
            .map_or(std::slice::from_ref(value), Vec::as_slice);
        for one in all.iter().filter(|v| !v.is_null()) {
            match one.as_u64() {
                Some(id) if key != "bin" => named.push(ItemId(id)),
                _ => return s.project.items.keys().copied().collect(),
            }
        }
    }
    if source {
        named.extend(s.state.source_item);
    }
    named
}
/// Every item they show or play, through nested sequences, camera angles and
/// subclips down to the files.
/// `off` takes the clips that are switched off along.
fn used(s: &Session, roots: &[ItemId], off: bool) -> HashSet<ItemId> {
    let mut found = HashSet::new();
    let mut next = roots.to_vec();
    while let Some(id) = next.pop() {
        if !found.insert(id) {
            continue;
        }
        if let Some(q) = s.project.sequence(id) {
            next.extend(
                q.all_tracks()
                    .flat_map(|t| &t.items)
                    .filter(|i| i.enabled || off)
                    .map(|i| i.item),
            );
        } else if let Some(ItemKind::Subclip { parent, .. }) = s.project.item(id).map(|i| &i.kind) {
            next.push(*parent);
        }
    }
    found
}

impl Exports {
    /// Queue an export of the open sequence.
    pub fn begin(&mut self, s: &mut Session, input: &Value) -> Result<Value, String> {
        let roots = roots(s, input, "sequences");
        complete(s, &roots)?;
        let items = used(s, &roots, false);
        let media = items
            .iter()
            .filter_map(|id| s.project.item(*id)?.as_media());
        let watch = crate::chroma::Watch::new(media.map(|m| &m.media), false);
        let target = PathBuf::from(
            input["path"]
                .as_str()
                .ok_or("Choose where to save the export.")?,
        );
        let (Some(parent), Some(name)) =
            (target.parent().filter(|p| p.is_dir()), target.file_name())
        else {
            return Err("Choose a folder that exists.".into());
        };
        if is_original(s, &target) {
            return Err(ORIGINAL.into());
        }
        // The user may have chosen the place long ago. Only the file they saw there then is meant.
        let agreed = mark(&target).filter(|m| input["agreed"] == format!("{m:?}"));
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let folder = parent.join(format!(".cutline-export-{stamp}"));
        std::fs::create_dir(&folder)
            .map_err(|e| format!("Cutline cannot save in that folder: {e}"))?;
        let mut staged = input.clone();
        staged["path"] = json!(folder.join(name));
        staged["start"] = json!(true);
        if let Some(settings) = staged.as_object_mut() {
            settings.remove("agreed");
        }
        let added = s
            .execute("export.queue.add", staged)
            .map_err(|e| e.to_string())
            .and_then(|r| {
                r["added"][0]
                    .as_u64()
                    .ok_or_else(|| "The export did not start.".into())
            });
        match added {
            Ok(id) => {
                self.0.push(Staged {
                    id,
                    folder,
                    target,
                    agreed,
                    watch,
                });
                Ok(json!({"id": id}))
            }
            Err(e) => {
                let _ = std::fs::remove_dir_all(&folder);
                Err(e)
            }
        }
    }
    /// Deliver what is finished. Returns the events to send.
    pub fn settle(&mut self, s: &mut Session) -> Vec<Value> {
        if self.0.is_empty() {
            return vec![];
        }
        let Ok(list) = s.execute("export.queue.list", json!({})) else {
            return vec![];
        };
        let status = |id: u64| {
            list["items"]
                .as_array()
                .and_then(|l| l.iter().find(|i| i["id"] == id))
                .map(|i| {
                    (
                        i["status"].as_str().unwrap_or("").to_lowercase(),
                        i["error"].as_str().map(str::to_owned),
                        gap(&i["offlineMedia"], WENT),
                    )
                })
        };
        let mut events = vec![];
        self.0.retain(|e| {
            let event = match status(e.id) {
                Some((state, _, gap)) if state == "done" => {
                    // Files can have been imported while the export ran.
                    let done = if is_original(s, &e.target) {
                        Err(ORIGINAL.into())
                    } else if e.watch.damaged() {
                        Err(crate::chroma::DAMAGED.into())
                    } else if let Some(why) = gap {
                        Err(why)
                    } else {
                        deliver(&e.folder, &e.target, e.agreed)
                    };
                    match done {
                        Ok(path) => json!({"event": "exported", "export": e.id, "path": path}),
                        Err(why) => json!({"event": "exported", "export": e.id, "error": why}),
                    }
                }
                Some((state, error, _)) if state == "failed" || state == "cancelled" => {
                    json!({"event": "exported", "export": e.id, "error": error.unwrap_or(state)})
                }
                None => json!({"event": "exported", "export": e.id, "error": "cancelled"}),
                Some(_) => return true,
            };
            let _ = std::fs::remove_dir_all(&e.folder);
            events.push(event);
            false
        });
        events
    }
    /// Leave no half files behind.
    pub fn abandon(&mut self) {
        for e in self.0.drain(..) {
            let _ = std::fs::remove_dir_all(e.folder);
        }
    }
}
/// Bring an export and anything written with it, such as a caption file or the pictures of a
/// sequence, to its place. The user agreed to the name of the export and to no other, so when
/// another file is in the way everything goes to a new folder there. All arrive or none.
fn deliver(folder: &Path, target: &Path, agreed: Option<Mark>) -> Result<PathBuf, String> {
    let parent = target.parent().ok_or("The folder is gone.")?;
    let mut names: Vec<_> = std::fs::read_dir(folder)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|f| f.file_name())
        .collect();
    // The export goes last, so its name appears when everything is there.
    names.sort_by_key(|n| (Some(n.as_os_str()) == target.file_name(), n.clone()));
    let main = names.last().ok_or("The export wrote no file.")?.clone();
    // A sequence of pictures has no file with the chosen name. Its first picture stands for it.
    let main = if Some(main.as_os_str()) == target.file_name() {
        main
    } else {
        names[0].clone()
    };
    let mut place = parent.to_owned();
    if !bring(folder, &names, &place, target, agreed)? {
        place = new_folder(parent, target)?;
        match bring(folder, &names, &place, target, None) {
            Ok(true) => {}
            other => {
                let _ = std::fs::remove_dir(&place);
                other?;
                return Err("Another file is in the way. Export again.".into());
            }
        }
    }
    Ok(place.join(main))
}
/// Move all of them, or none when a name is taken by a file the user did not agree to replace.
fn bring(
    folder: &Path,
    names: &[std::ffi::OsString],
    place: &Path,
    target: &Path,
    agreed: Option<Mark>,
) -> Result<bool, String> {
    let mut moved: Vec<(&std::ffi::OsString, u32)> = vec![];
    let mut stopped = None;
    for name in names {
        let (from, to) = (folder.join(name), place.join(name));
        // Changing places instead of replacing shows which file it really was before it is gone.
        let meant = to == target && agreed.is_some() && mark(&to) == agreed;
        let how = if meant {
            libc::RENAME_SWAP
        } else {
            libc::RENAME_EXCL
        };
        match rename(&from, &to, how) {
            Ok(()) => moved.push((name, how)),
            Err(e) => stopped = Some(e),
        }
        if stopped.is_none() && meant && mark(&from) != agreed {
            stopped = Some(std::io::ErrorKind::AlreadyExists.into());
        }
        if stopped.is_some() {
            break;
        }
    }
    let Some(e) = stopped else {
        // What the user agreed to replace came back in its place.
        for (name, _) in moved.iter().filter(|(_, how)| *how == libc::RENAME_SWAP) {
            let _ = std::fs::remove_file(folder.join(name));
        }
        return Ok(true);
    };
    for (name, how) in moved.into_iter().rev() {
        let _ = rename(&place.join(name), &folder.join(name), how);
    }
    if e.kind() == std::io::ErrorKind::AlreadyExists {
        Ok(false)
    } else {
        Err(format!("The export could not be moved to its place: {e}"))
    }
}
/// The Mac's own way to rename without ever replacing a file, or to let two files change places.
/// Disks of other systems do not know it, and there it comes as close as it can.
fn rename(from: &Path, to: &Path, how: u32) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let name = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes());
    let (a, b) = (name(from)?, name(to)?);
    // SAFETY: both are strings that end with a zero and live until the call returns.
    if unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), how) } == 0 {
        return Ok(());
    }
    let e = std::io::Error::last_os_error();
    if e.raw_os_error() != Some(libc::ENOTSUP) {
        return Err(e);
    }
    if how == libc::RENAME_EXCL {
        if to.symlink_metadata().is_ok() {
            return Err(std::io::ErrorKind::AlreadyExists.into());
        }
        return std::fs::rename(from, to);
    }
    let aside = from.with_extension("aside");
    std::fs::rename(to, &aside)?;
    if let Err(e) = std::fs::rename(from, to) {
        let _ = std::fs::rename(&aside, to);
        return Err(e);
    }
    std::fs::rename(&aside, from)
}
fn new_folder(parent: &Path, target: &Path) -> Result<PathBuf, String> {
    let stem = target
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    for n in 1..1000 {
        let folder = parent.join(if n == 1 {
            stem.clone()
        } else {
            format!("{stem} {n}")
        });
        match std::fs::create_dir(&folder) {
            Ok(()) => return Ok(folder),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Choose another name for the export.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn staged(name: &str, files: &[&str]) -> (PathBuf, PathBuf) {
        let root =
            std::env::temp_dir().join(format!("cutline-engine-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let folder = root.join(".stage");
        std::fs::create_dir_all(&folder).expect("folder");
        for file in files {
            std::fs::write(folder.join(file), "new").expect("file");
        }
        (root, folder)
    }
    fn text(path: PathBuf) -> String {
        std::fs::read_to_string(path).expect("file")
    }
    #[test]
    fn a_file_written_after_the_user_agreed_is_kept() {
        let (root, folder) = staged("later", &["a.mp4"]);
        std::fs::write(root.join("a.mp4"), "another export").expect("file");
        let place = deliver(&folder, &root.join("a.mp4"), None).expect("delivered");
        assert_eq!(place, root.join("a").join("a.mp4"));
        assert_eq!(text(root.join("a.mp4")), "another export");
        assert_eq!(text(place), "new");
    }
    #[test]
    fn a_finished_export_arrives_with_its_caption_file() {
        let (root, folder) = staged("plain", &["a.mp4", "a.srt"]);
        std::fs::write(root.join("a.mp4"), "old").expect("file");
        // The user agreed to replace the file they named.
        assert_eq!(
            deliver(&folder, &root.join("a.mp4"), mark(&root.join("a.mp4"))),
            Ok(root.join("a.mp4"))
        );
        assert_eq!(
            (text(root.join("a.mp4")), text(root.join("a.srt"))),
            ("new".into(), "new".into())
        );
        assert!(
            deliver(&folder, &root.join("a.mp4"), mark(&root.join("a.mp4"))).is_err(),
            "nothing left to deliver"
        );
        std::fs::remove_dir_all(&root).expect("clean");
    }
    #[test]
    fn nothing_the_user_did_not_name_is_replaced() {
        let (root, folder) = staged("taken", &["a.mp4", "a.srt"]);
        std::fs::write(root.join("a.srt"), "mine").expect("file");
        assert_eq!(
            deliver(&folder, &root.join("a.mp4"), mark(&root.join("a.mp4"))),
            Ok(root.join("a").join("a.mp4"))
        );
        assert_eq!(text(root.join("a.srt")), "mine");
        assert_eq!(text(root.join("a").join("a.srt")), "new");
        std::fs::remove_dir_all(&root).expect("clean");
    }
    #[test]
    fn a_failed_delivery_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;
        let (root, folder) = staged("undone", &["a.mp4", "a.srt"]);
        let to = root.join("closed");
        std::fs::create_dir_all(&to).expect("folder");
        let allow = |mode| std::fs::set_permissions(&to, PermissionsExt::from_mode(mode));
        allow(0o500).expect("closed");
        assert!(deliver(&folder, &to.join("a.mp4"), None).is_err());
        allow(0o700).expect("open");
        assert!(!to.join("a.srt").exists() && folder.join("a.srt").exists());
        std::fs::remove_dir_all(&root).expect("clean");
    }
    #[test]
    fn a_folder_or_a_link_in_the_way_stays() {
        let (root, folder) = staged("inway", &["a.mp4"]);
        let target = root.join("a.mp4");
        std::fs::create_dir_all(target.join("full")).expect("folder");
        assert_eq!(
            deliver(&folder, &target, mark(&target)),
            Ok(root.join("a").join("a.mp4"))
        );
        assert!(target.join("full").is_dir());
        std::fs::write(folder.join("b.mp4"), "new").expect("file");
        std::os::unix::fs::symlink(root.join("nowhere"), root.join("b.mp4")).expect("link");
        assert_eq!(
            deliver(&folder, &root.join("b.mp4"), mark(&root.join("b.mp4"))),
            Ok(root.join("b").join("b.mp4"))
        );
        assert!(root.join("b.mp4").is_symlink());
        std::fs::remove_dir_all(&root).expect("clean");
    }
    #[test]
    fn a_picture_sequence_is_known_by_its_first_picture() {
        let (root, folder) = staged("pictures", &["a0002.png", "a0001.png"]);
        assert_eq!(
            deliver(&folder, &root.join("a.png"), mark(&root.join("a.png"))),
            Ok(root.join("a0001.png"))
        );
        std::fs::remove_dir_all(&root).expect("clean");
    }
}
