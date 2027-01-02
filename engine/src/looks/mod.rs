//! The library of looks: tables from the user's other programs and folders, Cutline's own, the
//! engine's, and grades the user saved. It shows them on the user's own picture and puts them on
//! clips. Files of other programs are read where they are. A look that is used is kept in the
//! project, so the edit stays as it is when the file goes.
mod files;
mod grade;
mod own;

use crate::screen::View;
use files::Read;
use filmcraft_color::ColorSpace;
use filmcraft_engine::{EngineError, Session};
use filmcraft_project::{
    ClipId, EffectInstance, ItemId, ItemKind, ParamValue, Project, ProjectLut, Sequence,
    find_effect,
};
use filmcraft_render::Image;
use filmcraft_render::effects::{FxCtx, apply as draw_effect};
use filmcraft_time::Tick;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};

/// The engine's name for its colour effect.
pub const GRADING: &str = "lumetri";
const GONE: &str = "That clip is gone.";
const MOST_FILES: usize = 5_000;
const DEEPEST: usize = 6;
/// Files and folders of any kind in all places together, in case somebody adds a whole disk.
const MOST_SEEN: usize = 60_000;
const MOST_GRADES: usize = 500;
/// Pictures that fit on one page.
const PAGE: usize = 24;
/// Pixels between the pictures on a sheet, as on the sheet of the engine's own looks.
const GAP: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Slot {
    /// For the finished picture.
    Look,
    /// Turns what a camera records into a normal picture, before everything else.
    Camera,
}
impl Slot {
    fn name(self) -> &'static str {
        match self {
            Self::Look => "look",
            Self::Camera => "camera",
        }
    }
    fn of(value: &Value) -> Result<Option<Self>, String> {
        match value.as_str() {
            None if value.is_null() => Ok(None),
            Some("look") => Ok(Some(Self::Look)),
            Some("camera") => Ok(Some(Self::Camera)),
            _ => Err("slot must be look or camera.".into()),
        }
    }
    /// Where the effect keeps the table, its section, and the command that sets it.
    fn place(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Look => ("look_lut", "creative", "lumetri.setLook"),
            Self::Camera => ("input_lut", "basic", "lumetri.setInputLut"),
        }
    }
}
#[derive(Clone, Debug)]
enum Source {
    /// A file, and which of its looks.
    File(PathBuf, files::Which),
    Own(usize),
    Builtin(String),
    Grade(PathBuf),
}
#[derive(Clone, Debug)]
struct Look {
    id: String,
    name: String,
    folder: String,
    slot: Slot,
    source: Source,
}
/// A folder to look in.
#[derive(Clone, Debug)]
struct Root {
    label: String,
    path: PathBuf,
    /// The user added it.
    own: bool,
}
/// What is on the picture when a look is used.
enum Ready {
    Table(Read, String),
    Builtin(String),
    Grade(grade::Grade),
}

/// The same for the same place on every start, so favourites find their look again.
fn mark(text: &str) -> String {
    let all = text.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{all:016x}")
}

#[derive(Default)]
pub struct Library {
    /// Where the library keeps its own files. Without it nothing is remembered.
    home: Option<PathBuf>,
    folders: Vec<PathBuf>,
    favourites: Vec<String>,
    looks: BTreeMap<String, Look>,
    /// Counts the times the folders were looked through, and which of them the looks are from.
    /// One that took long must not bring back what a later one no longer found.
    asked: u64,
    newest: u64,
}
static LIBRARY: LazyLock<Mutex<Library>> = LazyLock::new(|| {
    let data = filmcraft_engine::autosave::data_dir_override();
    Mutex::new(Library::at(data.map(|d| d.join("Looks"))))
});
fn library() -> MutexGuard<'static, Library> {
    LIBRARY.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The folders other programs keep their looks in.
fn known() -> Vec<Root> {
    let mut all = Vec::new();
    let mut add = |label: &str, path: PathBuf| {
        all.push(Root {
            label: label.into(),
            path,
            own: false,
        });
    };
    let user = std::env::var_os("HOME").map(PathBuf::from);
    for base in [Some(PathBuf::from("/")), user].into_iter().flatten() {
        let support = base.join("Library/Application Support");
        add("Adobe", support.join("Adobe/Common/LUTs"));
        add(
            "DaVinci Resolve",
            support.join("Blackmagic Design/DaVinci Resolve/LUT"),
        );
        add("Final Cut Pro", support.join("ProApps/Camera LUTs"));
    }
    // Premiere brings most of its own inside the program, which has the year in its name.
    for outer in names_in(Path::new("/Applications")) {
        let name = outer.file_name().unwrap_or_default().to_string_lossy();
        if name.starts_with("Adobe Premiere Pro") {
            let inside = outer.join(format!("{name}.app/Contents/Lumetri/LUTs"));
            add("Premiere Pro", inside);
        }
    }
    all.retain(|root| root.path.is_dir());
    all
}
fn names_in(folder: &Path) -> Vec<PathBuf> {
    let Ok(all) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut all: Vec<PathBuf> = all.filter_map(|e| Some(e.ok()?.path())).collect();
    all.sort_by_key(|p| p.to_string_lossy().to_lowercase());
    all
}
/// Files with looks below a folder. Links are left alone: they may lead anywhere.
fn files_below(folder: &Path, deep: usize, seen: &mut usize, found: &mut Vec<PathBuf>) {
    for path in names_in(folder) {
        *seen += 1;
        if found.len() >= MOST_FILES || *seen > MOST_SEEN {
            return;
        }
        let hidden = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with('.'));
        let Ok(what) = path.symlink_metadata() else {
            continue;
        };
        if hidden {
            continue;
        }
        if what.is_dir() && deep < DEEPEST {
            files_below(&path, deep + 1, seen, found);
        } else if what.is_file() && files::kind(&path).is_some() {
            found.push(path);
        }
    }
}
/// Tables for cameras have the name of a recording curve, or lie in a folder for them.
fn slot_of(place: &str) -> Slot {
    let place = place.to_lowercase();
    // Film prints name the curve they expect, and still are looks.
    let print = place.contains("film look") || place.contains("creative");
    let joined: String = place.chars().filter(|c| !" -_.".contains(*c)).collect();
    let curves = [
        "slog", "logc", "clog", "dlog", "nlog", "flog", "log3g10", "redlog", "logto",
    ];
    let curve = curves.iter().any(|c| joined.contains(c));
    let named = place
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| ["log", "technical", "camera", "cameras"].contains(&w));
    if (curve || named) && !print {
        Slot::Camera
    } else {
        Slot::Look
    }
}

/// What to look through. It can take long on a slow drive, so nothing is locked meanwhile.
struct Places {
    roots: Vec<Root>,
    grades: Option<PathBuf>,
    turn: u64,
}
impl Places {
    fn scan(&self) -> Vec<Look> {
        let mut looks = Vec::new();
        for (i, own) in own::ALL.iter().enumerate() {
            looks.push(Look {
                id: format!("own-{}", own.id),
                name: own.name.into(),
                folder: format!("Cutline / {}", own.folder),
                slot: Slot::Look,
                source: Source::Own(i),
            });
        }
        for b in filmcraft_render::luts::builtins() {
            let camera = filmcraft_render::luts::input_builtins().any(|i| i.id == b.id);
            looks.push(Look {
                id: format!("builtin-{}", b.id),
                name: b.label.clone(),
                folder: if camera {
                    "Cutline / Cameras"
                } else {
                    "Cutline / Basics"
                }
                .into(),
                slot: if camera { Slot::Camera } else { Slot::Look },
                source: Source::Builtin(format!("builtin:{}", b.id)),
            });
        }
        let grades = self.grades.iter().flat_map(|g| names_in(g));
        for path in grades.take(MOST_GRADES) {
            if let Ok(name) = grade::name(&path) {
                looks.push(Look {
                    id: format!("grade-{}", mark(&path.to_string_lossy())),
                    name,
                    folder: "My grades".into(),
                    slot: Slot::Look,
                    source: Source::Grade(path),
                });
            }
        }
        let (mut files, mut seen) = (Vec::new(), 0);
        for root in &self.roots {
            let from = files.len();
            files_below(&root.path, 0, &mut seen, &mut files);
            for path in &files[from..] {
                // A collection can hold hundreds.
                if looks.len() < MOST_FILES {
                    looks.extend(of_file(root, path));
                }
            }
        }
        looks
    }
}

impl Library {
    fn at(home: Option<PathBuf>) -> Self {
        let kept = home.as_ref().map(|h| h.join("library.json"));
        let text = kept.and_then(|p| std::fs::read_to_string(p).ok());
        let kept: Value = text
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let list = |name: &str| -> Vec<String> {
            let all = kept[name].as_array().into_iter().flatten();
            all.filter_map(|v| v.as_str().map(Into::into)).collect()
        };
        Self {
            folders: list("folders").into_iter().map(Into::into).collect(),
            favourites: list("favourites"),
            home,
            ..Self::default()
        }
    }
    fn keep(&self) -> Result<(), String> {
        let home = self
            .home
            .as_ref()
            .ok_or("There is no place to keep this.")?;
        let value = json!({"folders": self.folders, "favourites": self.favourites});
        write_whole(&home.join("library.json"), &value)
    }
    fn grades(&self) -> Option<PathBuf> {
        Some(self.home.as_ref()?.join("Grades"))
    }
    /// Where to look: these places, the user's folders, and the grades.
    fn places(&mut self, mut roots: Vec<Root>) -> Places {
        self.asked += 1;
        roots.extend(self.folders.iter().map(|path| {
            Root {
                label: path
                    .file_name()
                    .map_or("Folder".into(), |n| n.to_string_lossy().into()),
                path: path.clone(),
                own: true,
            }
        }));
        // Two folders with one name would look like one in the list.
        for i in 1..roots.len() {
            let twin = |r: &&Root| r.own && r.path.file_name() == roots[i].path.file_name();
            let before = roots[..i].iter().filter(twin).count();
            if roots[i].own && before > 0 {
                roots[i].label = format!("{} ({})", roots[i].label, before + 1);
            }
        }
        Places {
            roots,
            grades: self.grades(),
            turn: self.asked,
        }
    }
    fn take(&mut self, looks: Vec<Look>, turn: u64) {
        if turn > self.newest {
            self.looks = looks.into_iter().map(|l| (l.id.clone(), l)).collect();
            self.newest = turn;
        }
    }
    fn list(&self, roots: &[Root]) -> Value {
        let kind = |s: &Source| match s {
            Source::File(..) => "file",
            Source::Own(_) => "own",
            Source::Builtin(_) => "builtin",
            Source::Grade(_) => "grade",
        };
        let mut looks: Vec<&Look> = self.looks.values().collect();
        looks.sort_by_cached_key(|l| {
            let foreign = matches!(l.source, Source::File(..));
            (foreign, l.folder.to_lowercase(), l.name.to_lowercase())
        });
        let looks: Vec<Value> = looks
            .iter()
            .map(|l| {
                json!({"id": l.id, "name": l.name, "folder": l.folder, "kind": kind(&l.source),
                    "slot": l.slot.name(), "favourite": self.favourites.contains(&l.id)})
            })
            .collect();
        let folders: Vec<Value> = roots
            .iter()
            .map(|r| {
                json!({"id": mark(&r.path.to_string_lossy()), "label": r.label, "path": r.path,
                    "own": r.own, "missing": !r.path.is_dir()})
            })
            .collect();
        json!({"looks": looks, "folders": folders})
    }
    fn change_folder(&mut self, params: &Value) -> Result<(), String> {
        if let Some(path) = params["add"].as_str() {
            let path = PathBuf::from(path);
            if !path.is_absolute() || !path.is_dir() {
                return Err("This folder is not there.".into());
            }
            if !self.folders.contains(&path) {
                self.folders.push(path);
            }
        } else {
            let id = params["remove"]
                .as_str()
                .ok_or("add or remove is required.")?;
            self.folders.retain(|p| mark(&p.to_string_lossy()) != id);
        }
        self.keep()
    }
    fn favour(&mut self, params: &Value) -> Result<(), String> {
        let id = params["id"].as_str().ok_or("id is required.")?;
        self.favourites.retain(|f| f != id);
        if params["on"].as_bool().unwrap_or(true) {
            self.favourites.push(id.into());
        }
        self.keep()
    }
    fn find(&self, id: &str) -> Result<Look, String> {
        let found = self.looks.get(id).cloned();
        found.ok_or_else(|| "This look is not in the library any more.".into())
    }
}
/// Look through every folder again and list what is there.
fn listed() -> Value {
    let places = library().places(known());
    let looks = places.scan();
    let mut library = library();
    library.take(looks, places.turn);
    library.list(&places.roots)
}
/// A look by its id. The first time, the folders are looked through for it.
fn find(id: &str) -> Result<Look, String> {
    let (loaded, found) = {
        let library = library();
        (library.newest > 0, library.find(id))
    };
    if !loaded {
        listed();
        return library().find(id);
    }
    found
}
/// Written beside its place and moved there, so a full disk cannot leave half a file.
fn write_whole(path: &Path, value: &Value) -> Result<(), String> {
    let folder = path.parent().ok_or("There is no folder for this.")?;
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    // A name of its own, because two may be written at the same time.
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let turn = COUNT.fetch_add(1, Ordering::Relaxed);
    let beside = path.with_extension(format!("{}-{turn}.new", std::process::id()));
    let mut file = std::fs::File::create_new(&beside).map_err(|e| e.to_string())?;
    let done = std::io::Write::write_all(&mut file, value.to_string().as_bytes())
        .and_then(|()| std::fs::rename(&beside, path));
    if done.is_err() {
        let _ = std::fs::remove_file(&beside);
    }
    done.map_err(|e| e.to_string())
}
/// The looks in a file. Only collections are opened for it; the others hold one, named after them.
fn of_file(root: &Root, path: &Path) -> Vec<Look> {
    let inside = path.strip_prefix(&root.path).unwrap_or(path);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let mut folder = vec![root.label.clone()];
    let above = inside.parent().into_iter().flat_map(Path::components);
    folder.extend(above.map(|c| c.as_os_str().to_string_lossy().into_owned()));
    let folder = folder.join(" / ");
    let place = path.to_string_lossy();
    let one = |id: String, name: String, which: files::Which| Look {
        id: format!("file-{}", mark(&id)),
        name: name.chars().take(120).collect(),
        folder: folder.clone(),
        slot: slot_of(&format!("{}/{}", root.label, inside.to_string_lossy())),
        source: Source::File(path.into(), which),
    };
    let several = matches!(files::kind(path), Some("ccc" | "cdl"));
    match several.then(|| files::names(path)) {
        Some(Ok(all)) if all.len() > 1 => all
            .into_iter()
            .enumerate()
            .map(|(i, name)| {
                let shown = name.clone().unwrap_or_else(|| (i + 1).to_string());
                let id = format!("{place}#{shown}#{i}");
                one(id, format!("{stem}: {shown}"), (i, name))
            })
            .collect(),
        _ => vec![one(place.clone().into(), stem.into(), (0, None))],
    }
}

impl Look {
    fn ready(&self) -> Result<Ready, String> {
        Ok(match &self.source {
            Source::File(path, which) => Ready::Table(files::read(path, which)?, self.name.clone()),
            Source::Own(i) => Ready::Table(Read::made(&own::ALL[*i].lut())?, self.name.clone()),
            Source::Builtin(id) => Ready::Builtin(id.clone()),
            Source::Grade(path) => Ready::Grade(grade::read(path)?),
        })
    }
}
/// Whether any clip still uses a table of the project. Clips share tables, so taking one away
/// because one clip is done with it would change the others.
pub fn in_use(p: &Project, id: &str) -> bool {
    let name = format!("lib:{}", id.trim_start_matches("lib:"));
    let uses = |v: &ParamValue| matches!(v, ParamValue::Text(t) if *t == name);
    p.items.values().any(|item| match &item.kind {
        ItemKind::Sequence(q) => {
            let clips = q.video_tracks.iter().flat_map(|t| &t.items);
            let values = clips
                .flat_map(|c| &c.effects)
                .flat_map(|e| e.params.values());
            values.into_iter().any(|v| uses(&v.value))
        }
        _ => false,
    })
}
/// Keep a table in the project, once. Gives the name the effect calls it by.
fn keep_table(p: &mut Project, name: &str, format: &str, text: &Arc<str>) -> String {
    if let Some(same) = p
        .luts
        .iter()
        .find(|l| *l.text == **text && l.format == format)
    {
        return format!("lib:{}", same.id);
    }
    let id = format!("lut{}", p.alloc_id());
    p.luts.push(ProjectLut {
        id: id.clone(),
        name: name.into(),
        source_path: None,
        format: format.into(),
        text: text.clone(),
    });
    format!("lib:{id}")
}
/// The grade of the whole picture. One with masks is for an object.
fn whole(effects: &[EffectInstance]) -> Option<usize> {
    let mut all = effects.iter();
    all.position(|e| e.effect == GRADING && e.masks.is_empty())
}
/// The grade that was asked for, which is there still.
fn asked(effects: &[EffectInstance], index: usize) -> Result<usize, String> {
    let there = effects.get(index).is_some_and(|e| e.effect == GRADING);
    there
        .then_some(index)
        .ok_or_else(|| "These colours are gone from the clip.".into())
}
/// Which grade a look goes on. A camera's table is always for the whole picture, and belongs where
/// one is already.
fn target(
    effects: &[EffectInstance],
    wanted: Option<usize>,
    table: bool,
) -> Result<Option<usize>, String> {
    let wanted = wanted.map(|i| asked(effects, i)).transpose()?;
    if table {
        let has = |e: &EffectInstance| e.effect == GRADING && e.masks.is_empty() && converts(e);
        return Ok(effects.iter().position(has).or_else(|| whole(effects)));
    }
    Ok(wanted.or_else(|| whole(effects)))
}
/// Whether a saved grade must leave its camera table behind: the file is read as log, or the
/// conversion is another effect's, or this one is for an object.
fn converted(effects: &[EffectInstance], at: Option<usize>, log: bool) -> bool {
    let own = at.and_then(|i| effects.get(i));
    if own.is_some_and(converts) {
        return log;
    }
    log || own.is_some_and(|e| !e.masks.is_empty()) || effects.iter().any(converts)
}
fn wanted(params: &Value) -> Result<Option<usize>, String> {
    match &params["effect"] {
        Value::Null => Ok(None),
        v => v
            .as_u64()
            .map(|i| Some(i as usize))
            .ok_or_else(|| "effect must be the number of an effect.".into()),
    }
}
/// Whether this command of the engine puts colours for the whole picture on the clip first. Then
/// both are one step back.
pub fn begins(s: &Session, command: &str, input: &Value) -> bool {
    let sets = ["setInputLut", "setLook", "setSection", "applyMatch"];
    let clip = input["clip"].as_u64().map(ClipId);
    command
        .strip_prefix("lumetri.")
        .is_some_and(|c| sets.contains(&c))
        && clip
            .and_then(|c| s.active_sequence()?.find_item(c))
            .is_some_and(|(_, i)| whole(&i.effects).is_none())
}
/// A camera's own colours, when the file of a clip is read as such, which converts them.
fn read_as(p: &Project, clip: ClipId, q: &Sequence) -> Option<ColorSpace> {
    let (_, media, _) = p.resolve_media(q.find_item(clip)?.1.item)?;
    media.interpret.color_space.filter(|c| c.is_log())
}
/// Refuses a camera's table on a clip whose file is converted without one.
fn convert_once(p: &Project, clip: ClipId, q: &Sequence) -> Result<(), String> {
    read_as(p, clip, q).map_or(Ok(()), |space| {
        Err(format!(
            "This clip is converted already: its file is read as {}. Set its colour space to “Read it from the file” first.",
            space.label()
        ))
    })
}
/// The same for a table chosen by hand. Taking one away is always allowed.
pub fn check_table(s: &Session, input: &Value) -> Result<(), String> {
    let table = input["lut"].as_str().is_some_and(|t| !t.is_empty());
    let Some(q) = s
        .active_sequence()
        .filter(|_| table || input["path"].is_string())
    else {
        return Ok(());
    };
    // Without a clip it is the first that is selected, and one with colour work before the others.
    let chosen = || {
        let selected = s.state.selection.iter().copied();
        let seen = selected.filter(|c| {
            let track = q.find_item(*c).and_then(|(t, _)| q.track(t));
            track.is_some_and(|t| t.kind == filmcraft_project::TrackKind::Video)
        });
        let seen: Vec<ClipId> = seen.collect();
        let graded = |c: &ClipId| {
            let item = q.find_item(*c);
            item.is_some_and(|(_, i)| i.effects.iter().any(|e| e.effect == GRADING))
        };
        seen.iter().copied().find(graded).or(seen.first().copied())
    };
    let clip = input["clip"].as_f64().map(|n| ClipId(n as u64));
    clip.or_else(chosen)
        .map_or(Ok(()), |clip| convert_once(&s.project, clip, q))
}
/// Refuses to read a file as a camera's log while a clip of it, in any sequence, has a camera's
/// table. What is there stays, and the user decides which of the two goes.
pub fn check_reading(s: &Session, input: &Value) -> Result<(), String> {
    let space = input["colorSpace"].as_str().and_then(ColorSpace::parse);
    let Some(space) = space.filter(|c| c.is_log()) else {
        return Ok(());
    };
    let p = &s.project;
    let file = |id: ItemId| p.resolve_media(id).map(|(media, ..)| media);
    // Without items it is what is selected in the project, and then in the sequence.
    let files: Vec<ItemId> = match input["items"].as_array() {
        Some(ids) => {
            let ids = ids.iter().filter_map(Value::as_u64).map(ItemId);
            ids.filter_map(file).collect()
        }
        None => {
            let selected = s.state.project_selection.iter().copied();
            let selected: Vec<ItemId> = selected.filter_map(file).collect();
            let q = s.active_sequence().filter(|_| selected.is_empty());
            let clips = q.into_iter().flat_map(|q| {
                let clips = s.state.selection.iter();
                clips.filter_map(|c| Some(q.find_item(*c)?.1.item))
            });
            selected.iter().copied().chain(clips).collect()
        }
    };
    for item in p.items.values() {
        let ItemKind::Sequence(q) = &item.kind else {
            continue;
        };
        let clips = q.video_tracks.iter().flat_map(|t| &t.items);
        let mut tabled = clips.filter(|c| c.effects.iter().any(converts));
        if let Some(clip) = tabled.find(|c| file(c.item).is_some_and(|f| files.contains(&f))) {
            return Err(format!(
                "“{}” in “{}” has a camera table already, and {} would convert it again. Set its Input LUT to none first.",
                clip.name,
                item.name,
                space.label()
            ));
        }
    }
    Ok(())
}
/// Whether this effect converts a camera's own colours.
pub fn converts(e: &EffectInstance) -> bool {
    let table = e.param("input_lut").map(|p| &p.value);
    matches!(table, Some(ParamValue::Text(t)) if !t.is_empty())
}
fn set(e: &mut EffectInstance, name: &str, value: ParamValue) {
    e.params
        .insert(name.into(), filmcraft_project::Param::new(value));
}

/// A clip's own frame, small and without its effects, with the time in it.
fn small(view: &View, clip: ClipId, at: Tick, width: usize) -> Result<(Image, Tick), String> {
    let sequence = view.project.sequence(view.sequence);
    let found = sequence.and_then(|q| q.find_item(clip));
    let (_, item) = found.ok_or("That clip is gone.")?;
    let at = at.clamp(item.start, Tick(item.end().0 - 1));
    let (file, time) = crate::media::moment_of(view, clip, at)?;
    let frame = crate::media::frame_of(view, file, time)?;
    let less = (frame.width as usize / width.max(1)).max(1);
    // As the monitor shows it, with the colours of a camera converted.
    let pipe = filmcraft_color::ColorPipeline::REC709;
    let image = filmcraft_render::colorman::decode(&view.project, file, &frame, less, &pipe);
    // A held frame stays, and what is animated on it may go on.
    Ok((image, item.effect_time_at(at)))
}
fn context(project: &Project, t: Tick) -> FxCtx<'_> {
    FxCtx {
        t,
        px_scale: 1.,
        mask_scale: 1.,
        seconds: 0.,
        timecode: "",
        clip_name: "",
        project: Some(project),
        env: None,
        frame_rate: 25.,
        working: filmcraft_color::WorkingSpace::Rec709,
    }
}
/// The colour effect of a clip with this look in place of the one it has. `log` says that the
/// file of the clip is converted without it.
fn with_look(
    base: &EffectInstance,
    ready: &Ready,
    slot: Slot,
    log: bool,
    p: &mut Project,
) -> EffectInstance {
    let (param, section, _) = slot.place();
    let mut e = base.clone();
    let table = match ready {
        Ready::Table(read, name) => keep_table(p, name, read.format, &read.text),
        Ready::Builtin(id) => id.clone(),
        Ready::Grade(g) => {
            g.put_on(&mut e, p, log);
            return e;
        }
    };
    set(&mut e, &format!("{section}_on"), ParamValue::Bool(true));
    if slot == Slot::Look {
        set(&mut e, "look_intensity", ParamValue::Float(100.));
    }
    set(&mut e, param, ParamValue::Text(table));
    e
}

fn ids(value: &Value) -> Vec<&str> {
    let all = value.as_array().into_iter().flatten();
    all.filter_map(Value::as_str).take(PAGE).collect()
}
/// A page of looks, each on the clip's own picture, side by side on one sheet.
fn pictures(view: &View, params: &Value, at: Tick) -> Result<Value, String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    let width = params["width"].as_u64().unwrap_or(96).clamp(48, 320) as usize;
    let asked = Slot::of(&params["slot"])?;
    let (plain, t) = small(view, clip, at, width * 2)?;
    let sequence = view.project.sequence(view.sequence);
    let item = sequence.and_then(|q| q.find_item(clip)).ok_or(GONE)?.1;
    let fresh = find_effect(GRADING).ok_or("The colour tools are missing.")?;
    let wish = wanted(params)?;
    let log = sequence.is_some_and(|q| read_as(&view.project, clip, q).is_some());
    let height = (width * plain.h)
        .div_ceil(plain.w.max(1))
        .clamp(1, width * 4);
    let (mut drawn, mut failed) = (Vec::new(), serde_json::Map::new());
    for id in ids(&params["ids"]) {
        let cell = find(id).and_then(|look| {
            let ready = look.ready()?;
            let slot = asked.unwrap_or(look.slot);
            if slot == Slot::Camera && !matches!(ready, Ready::Grade(_)) {
                sequence.map_or(Ok(()), |q| convert_once(&view.project, clip, q))?;
            }
            let mut p = Project::new("");
            p.luts = view.project.luts.clone();
            p.next_id = view.project.next_id;
            let table = slot == Slot::Camera && !matches!(ready, Ready::Grade(_));
            let at = target(&item.effects, wish, table)?;
            let base = EffectInstance {
                masks: Vec::new(),
                enabled: true,
                ..at.map_or_else(|| fresh.instance(), |i| item.effects[i].clone())
            };
            let log = converted(&item.effects, at, log);
            let e = with_look(&base, &ready, slot, log, &mut p);
            let mut image = plain.clone();
            // An object's colours go on from those of the whole picture.
            let before = &item.effects[..at.unwrap_or(0)];
            for under in before.iter().filter(|e| e.enabled && e.effect == GRADING) {
                if under.masks.is_empty() {
                    draw_effect(&mut image, under, &context(&p, t));
                }
            }
            draw_effect(&mut image, &e, &context(&p, t));
            Ok(shrink(&image, width, height))
        });
        match cell {
            Ok(cell) => drawn.push((id, cell)),
            Err(why) => {
                failed.insert(id.into(), why.into());
            }
        }
    }
    let columns = params["columns"].as_u64().unwrap_or(3).clamp(1, 8) as usize;
    let rows = drawn.len().div_ceil(columns).max(1);
    let (w, h) = (GAP + columns * (width + GAP), GAP + rows * (height + GAP));
    let mut sheet = vec![0u8; w * h * 3];
    for (i, (_, cell)) in drawn.iter().enumerate() {
        let (x, y) = (
            GAP + i % columns * (width + GAP),
            GAP + i / columns * (height + GAP),
        );
        for (row, line) in cell.chunks_exact(width * 3).enumerate() {
            let to = ((y + row) * w + x) * 3;
            sheet[to..to + width * 3].copy_from_slice(line);
        }
    }
    let mut made = crate::media::jpeg(w, h, sheet)?;
    made["columns"] = json!(columns);
    made["cell"] = json!([width, height]);
    made["drawn"] = drawn.iter().map(|(id, _)| *id).collect();
    made["failed"] = failed.into();
    Ok(made)
}
fn shrink(image: &Image, width: usize, height: usize) -> Vec<u8> {
    let at = |x: usize, y: usize| {
        let x = (x * image.w / width).min(image.w - 1);
        let y = (y * image.h / height).min(image.h - 1);
        let i = (y * image.w + x) * 4;
        [image.px[i], image.px[i + 1], image.px[i + 2]].map(crate::media::srgb)
    };
    (0..height)
        .flat_map(|y| (0..width).flat_map(move |x| at(x, y)))
        .collect()
}

/// Log footage is grey and flat: nothing near black or white, and hardly any colour.
fn is_flat(image: &Image) -> bool {
    let shown = |v: f32| filmcraft_color::linear_to_srgb(v.clamp(0., 1.));
    let mut light = Vec::with_capacity(image.w * image.h);
    let mut colour = 0.;
    for p in image.px.chunks_exact(4) {
        let c = [shown(p[0]), shown(p[1]), shown(p[2])];
        light.push(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
        colour += c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2]);
    }
    if light.is_empty() {
        return false;
    }
    light.sort_by(f32::total_cmp);
    let part = |p: usize| light[(light.len() - 1) * p / 100];
    let (low, high) = (part(2), part(98));
    // One even colour, such as a title card, is flat in another way.
    low > 0.12 && high < 0.8 && high - low > 0.1 && colour / (light.len() as f32) < 0.14
}
fn flat(view: &View, params: &Value, at: Tick) -> Result<Value, String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    // The engine turns a file that says what it is into a normal picture by itself.
    let item = view.project.sequence(view.sequence);
    let placed = item.and_then(|q| q.find_item(clip)).map(|(_, i)| i);
    if placed.is_some_and(|i| i.effects.iter().any(converts)) {
        return Ok(json!({"flat": false}));
    }
    let item = placed.map(|i| i.item);
    let media = item
        .and_then(|i| view.project.resolve_media(i))
        .map(|m| m.0);
    let media = media
        .and_then(|m| view.project.item(m))
        .and_then(|i| i.as_media());
    let space = media.and_then(|m| {
        let found = m
            .info
            .video
            .as_ref()
            .map(|v| ColorSpace::from_info(&v.color));
        m.interpret.color_space.or(found)
    });
    if space.is_some_and(|s| s.is_log() || s.is_hdr()) {
        return Ok(json!({"flat": false}));
    }
    Ok(json!({"flat": is_flat(&small(view, clip, at, 64)?.0)}))
}

/// What can be answered without holding up the edit. `view` is the edit at this moment.
pub fn look(method: &str, view: Option<&View>, params: &Value) -> Result<Value, String> {
    let at = || {
        let n = params["seconds"].as_f64().filter(|n| n.is_finite());
        n.map(Tick::from_seconds_f64).ok_or("seconds is required.")
    };
    let view = || view.ok_or("There is no sequence yet.");
    match method {
        "library.pictures" => return pictures(view()?, params, at()?),
        "grade.save" => save(view()?, params, at()?)?,
        "grade.flat" => return flat(view()?, params, at()?),
        _ => {}
    }
    match method {
        "library" | "grade.save" => {}
        "library.folder" => library().change_folder(params)?,
        "library.favourite" => library().favour(params)?,
        "grade.remove" => {
            let id = params["id"].as_str().ok_or("id is required.")?;
            let Source::Grade(path) = find(id)?.source else {
                return Err("Only your own grades can be removed.".into());
            };
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        _ => return Err(format!("Unknown request {method}.")),
    }
    Ok(listed())
}
pub const LOOKS: [&str; 7] = [
    "library",
    "library.folder",
    "library.favourite",
    "library.pictures",
    "grade.flat",
    "grade.save",
    "grade.remove",
];

/// A look that was read and is ready to go on clips.
pub struct Chosen {
    name: String,
    ready: Ready,
    slot: Slot,
    strength: Option<f64>,
    clips: Vec<ClipId>,
    /// The grade of the first clip it goes on. Others get it on their whole picture.
    effect: Option<usize>,
}
/// Everything that reads files, so the edit need not be held for it.
pub fn choose(params: &Value) -> Result<Chosen, String> {
    let id = params["id"].as_str().ok_or("id is required.")?;
    let look = find(id)?;
    let ready = look.ready()?;
    let slot = Slot::of(&params["slot"])?.unwrap_or(look.slot);
    let strength = match &params["strength"] {
        Value::Null => None,
        v => Some(
            v.as_f64()
                .filter(|n| (0. ..=200.).contains(n))
                .ok_or("strength must be 0 to 200.")?,
        ),
    };
    if strength.is_some() && (slot == Slot::Camera || matches!(ready, Ready::Grade(_))) {
        return Err("Only a look has a strength.".into());
    }
    let clips = params["clips"].as_array().into_iter().flatten();
    // One that is no clip stops all of it, or the rest would be changed without a word.
    let clips: Option<Vec<ClipId>> = clips.map(|v| v.as_u64().map(ClipId)).collect();
    let clips = clips.ok_or("clips must be clip ids.")?;
    if clips.is_empty() {
        return Err("Choose a video clip first.".into());
    }
    Ok(Chosen {
        name: look.name,
        ready,
        slot,
        strength,
        clips,
        effect: wanted(params)?,
    })
}
/// Put a look or a saved grade on clips, as one undo step.
pub fn apply(s: &mut Session, chosen: &Chosen) -> Result<Value, String> {
    let Chosen {
        name, ready, clips, ..
    } = chosen;
    let (slot, strength) = (chosen.slot, chosen.strength);
    let table = slot == Slot::Camera && !matches!(ready, Ready::Grade(_));
    let wish = |clip: ClipId| chosen.effect.filter(|_| clips.first() == Some(&clip));
    for clip in clips {
        let q = s.active_sequence().ok_or("There is no sequence yet.")?;
        let (track, _) = q.find_item(*clip).ok_or("That clip is gone.")?;
        let track = q.track(track).ok_or("That clip is gone.")?;
        if track.kind != filmcraft_project::TrackKind::Video {
            return Err("A look needs a clip with a picture.".into());
        }
        if track.locked {
            return Err(format!("{} is locked.", track.name));
        }
        if table {
            convert_once(&s.project, *clip, q)?;
        }
        let item = q.find_item(*clip).ok_or(GONE)?.1;
        target(&item.effects, wish(*clip), table)?;
    }
    let label = match ready {
        Ready::Grade(_) => "Apply grade",
        _ => "Apply look",
    };
    s.edit_group(label, |s| {
        let sequence = s.state.active_sequence.ok_or(EngineError::NoSequence)?;
        for clip in clips {
            let on = |s: &Session| {
                let item = s.active_sequence().and_then(|q| q.find_item(*clip));
                let item = item.ok_or(EngineError::Other(GONE.into()))?.1;
                target(&item.effects, wish(*clip), table).map_err(EngineError::Other)
            };
            let at = match on(s)? {
                Some(at) => at,
                // Below an object's own colours, if it has some.
                None => {
                    let at = json!({"clip": clip.0});
                    filmcraft_engine::color::lumetri_clip(s, &at, "library.apply")?.1
                }
            };
            s.edit(label, |p, _| {
                let gone = || EngineError::Other(GONE.into());
                let q = p.sequence(sequence).ok_or_else(gone)?;
                let effects = &q.find_item(*clip).ok_or_else(gone)?.1.effects;
                let base = effects.get(at).cloned().ok_or_else(gone)?;
                let log = converted(effects, Some(at), read_as(p, *clip, q).is_some());
                let mut e = with_look(&base, ready, slot, log, p);
                if let Some(strength) = strength {
                    set(&mut e, "look_intensity", ParamValue::Float(strength));
                }
                let (_, item) = p
                    .sequence_mut(sequence)
                    .and_then(|q| q.find_item_mut(*clip))
                    .ok_or_else(gone)?;
                *item.effects.get_mut(at).ok_or_else(gone)? = e;
                Ok(())
            })?;
        }
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    Ok(json!({"name": name, "slot": slot.name(), "clips": clips.len()}))
}
/// Keep the colours of a clip, as they are at a moment, under a name.
fn save(view: &View, params: &Value, at: Tick) -> Result<(), String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    let name = params["name"].as_str().unwrap_or_default().trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err("Give the grade a name of up to 80 letters.".into());
    }
    let sequence = view.project.sequence(view.sequence);
    let found = sequence.and_then(|q| q.find_item(clip));
    let (_, item) = found.ok_or("That clip is gone.")?;
    let any = || item.effects.iter().position(|e| e.effect == GRADING);
    let index = target(&item.effects, wanted(params)?, false)?.or_else(any);
    let e = &item.effects[index.ok_or("This clip has no colour work to keep.")?];
    let value = grade::write(name, e, &view.project, item.effect_time_at(at));
    let folder = library()
        .grades()
        .ok_or("There is no place to keep this.")?;
    // The same name is the same grade, brought up to date.
    let file = format!("{}.json", mark(&name.to_lowercase()));
    write_whole(&folder.join(file), &value)
}

#[cfg(test)]
mod tests;
