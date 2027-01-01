//! Clips that took the place of another one: shapes of a picture, or one file instead of effects.
//! The clip that can be edited is put away in a sequence of its own, and comes back with one click.
use filmcraft_engine::{EngineError, Session};
use filmcraft_project::{BinEntry, ClipId, ItemId, Project, Track, TrackId, TrackItem, TrackKind};
use filmcraft_time::Tick;
use serde_json::{Value, json};
use std::hash::{DefaultHasher, Hash, Hasher};

/// A detail of the item that stands in for a clip, and of the sequence with that clip. Both have the
/// same text. Numbers change when a project is added to another one, and this does not.
pub const ORIGINAL: &str = "Cutline Original";
/// How the new clip was when it was made.
const MADE: &str = "Cutline Original Made";
pub const DETAILS: [&str; 2] = [ORIGINAL, MADE];
const BIN: &str = "Editable versions";
const GONE: &str = "That clip is gone.";

fn error(text: &str) -> EngineError {
    EngineError::Other(text.into())
}
/// A clip as it was made, to tell what was done with it since.
#[derive(Clone, Copy)]
struct Made {
    from: Tick,
    /// In the item, as far as the clip showed it.
    length: Tick,
    speed: f64,
    reverse: bool,
    hold: Option<Tick>,
    effects: u64,
}
impl Made {
    fn of(item: &TrackItem) -> Self {
        let mut hash = DefaultHasher::new();
        json!(item.effects).to_string().hash(&mut hash);
        Self {
            from: item.source_in,
            length: item.source_out() - item.source_in,
            speed: item.speed.abs().max(1e-9),
            reverse: item.reverse,
            hold: item.frame_hold,
            effects: hash.finish(),
        }
    }
    fn text(&self) -> String {
        let hold = self.hold.map(|t| t.0);
        json!([
            self.from.0,
            self.length.0,
            self.speed,
            self.reverse,
            hold,
            format!("{:016x}", self.effects)
        ])
        .to_string()
    }
    fn read(text: &str) -> Option<Self> {
        let all: Value = serde_json::from_str(text).ok()?;
        Some(Self {
            from: Tick(all[0].as_i64()?),
            length: Tick(all[1].as_i64()?),
            speed: all[2].as_f64().filter(|s| s.is_finite() && *s > 0.)?,
            reverse: all[3].as_bool()?,
            hold: all[4].as_i64().map(Tick),
            effects: u64::from_str_radix(all[5].as_str()?, 16).ok()?,
        })
    }
}
/// A text nothing else has.
fn token(project: &mut Project) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let now = now.map_or(0, |d| d.as_nanos());
    format!("{now:x}-{:x}-{:x}", std::process::id(), project.alloc_id())
}
/// Puts `now` in the place of a clip, which goes into a sequence of its own. `now` shows an item
/// nothing else uses, and keeps the clip's number, so transitions and links stay.
pub fn replace(
    project: &mut Project,
    sequence: ItemId,
    clip: ClipId,
    now: TrackItem,
) -> Result<(), EngineError> {
    let q = project.sequence(sequence).ok_or_else(|| error(GONE))?;
    let (track, was) = q.find_item(clip).ok_or_else(|| error(GONE))?;
    if q.track(track).is_some_and(|t| t.locked) {
        return Err(error("The track of this clip is locked."));
    }
    let (mut was, settings) = (was.clone(), q.settings.clone());
    let all = project.root.children.iter();
    let bin = all.filter_map(|e| match e {
        BinEntry::Bin(bin) if bin.name == BIN => Some(bin.id),
        _ => None,
    });
    let bin = bin.last();
    let bin = bin.unwrap_or_else(|| project.add_bin(BIN, None));
    let name = was.name.clone();
    let away = project.new_sequence(&name, settings, 0, 0, Some(bin));
    let track = TrackId(project.alloc_id());
    was.id = ClipId(project.alloc_id());
    (was.start, was.link, was.group) = (Tick::ZERO, None, None);
    let mut only = Track::new(track, TrackKind::Video, "Video 1".into());
    only.items.push(was);
    let kept = project.sequence_mut(away).ok_or_else(|| error(GONE))?;
    kept.video_tracks = vec![only];
    kept.audio_tracks.clear();
    let token = token(project);
    let made = Made::of(&now).text();
    let item = project.item_mut(now.item).ok_or_else(|| error(GONE))?;
    item.metadata.insert(ORIGINAL.into(), token.clone());
    item.metadata.insert(MADE.into(), made);
    let item = project.item_mut(away).ok_or_else(|| error(GONE))?;
    item.metadata.insert(ORIGINAL.into(), token);
    let q = project.sequence_mut(sequence).ok_or_else(|| error(GONE))?;
    let (_, place) = q.find_item_mut(clip).ok_or_else(|| error(GONE))?;
    *place = now;
    q.check().map_err(EngineError::Other)
}
/// The clip that was put away for this item, and the sequence it is in.
fn kept(project: &Project, item: ItemId) -> Option<(ItemId, &TrackItem)> {
    let token = project.item(item)?.metadata.get(ORIGINAL)?;
    let mut all = project.sequences().filter(|i| i.id != item);
    let away = all.find(|i| i.metadata.get(ORIGINAL) == Some(token))?;
    let track = project.sequence(away.id)?.video_tracks.first()?;
    Some((away.id, track.items.first()?))
}
/// The same part of the clip that was put away, in the place of the one that stands in for it.
fn back(now: &TrackItem, was: &TrackItem, made: &Made, most: Tick) -> TrackItem {
    // How much of the clip was cut off at its beginning, in time of the edit as it was then.
    let skipped = if made.reverse {
        made.from + made.length - now.source_out()
    } else {
        now.source_in - made.from
    };
    let shown = now.source_out() - now.source_in;
    let of_was = |t: Tick| Tick((t.0 as f64 / made.speed * was.speed.abs()).round() as i64);
    let from = if was.reverse {
        was.source_out() - of_was(skipped) - of_was(shown)
    } else {
        was.source_in + of_was(skipped)
    };
    let from = from.min(most - of_was(shown)).max(Tick::ZERO);
    TrackItem {
        id: now.id,
        start: now.start,
        duration: now.duration,
        link: now.link,
        group: now.group,
        name: now.name.clone(),
        label: now.label,
        custom_label_color: now.custom_label_color,
        enabled: now.enabled,
        markers: now.markers.clone(),
        source_in: from,
        speed: was.speed * (now.speed.abs() / made.speed),
        ..was.clone()
    }
}
/// Brings the clip back that was put away. With `anyway` also when the one in its place was
/// changed since, which is lost then.
pub fn restore(s: &mut Session, params: &Value) -> Result<Value, String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    let sequence = s.state.active_sequence.ok_or("There is no sequence yet.")?;
    let found = s.project.sequence(sequence).and_then(|q| q.find_item(clip));
    let (track, now) = found.ok_or(GONE)?;
    let of = s.project.sequence(sequence).and_then(|q| q.track(track));
    if of.is_some_and(|t| t.locked) {
        return Err("The track of this clip is locked.".into());
    }
    let known = |name: &str| s.project.item(now.item)?.metadata.get(name);
    if known(ORIGINAL).is_none() {
        return Err("This clip has no editable version.".into());
    }
    let Some((away, was)) = kept(&s.project, now.item) else {
        return Err("The editable version was deleted from the project.".into());
    };
    let inside = s.project.sequence(away);
    if inside.is_some_and(|q| q.all_tracks().map(|t| t.items.len()).sum::<usize>() > 1) {
        return Err(format!(
            "The editable version has more than this clip in it now. Open it in the bin “{BIN}” and copy what you need."
        ));
    }
    let made = known(MADE).and_then(|text| Made::read(text));
    let made = made.ok_or("The editable version cannot be read.")?;
    let changed = made.effects != Made::of(now).effects;
    if changed && params["anyway"] != true {
        return Ok(json!({"changed": true}));
    }
    if now.reverse != made.reverse || now.frame_hold != made.hold {
        return Err("This clip is reversed or held since. Undo that first.".into());
    }
    // Rounding may end a hair outside the file.
    let most = s.project.item(was.item).ok_or(GONE)?.duration();
    let most = most.max(was.source_out());
    let back = back(now, was, &made, most);
    let item = now.item;
    // What was copied may be pasted later.
    let copied = s
        .state
        .clipboard
        .iter()
        .any(|(_, _, i)| i.item == item || i.item == away);
    s.edit("Bring back editable version", |project, _| {
        let q = project.sequence_mut(sequence).ok_or_else(|| error(GONE))?;
        let (_, place) = q.find_item_mut(clip).ok_or_else(|| error(GONE))?;
        *place = back;
        q.check().map_err(EngineError::Other)?;
        // Another part or copy may still need them. The file itself always stays on the disk.
        let used = copied || {
            let sequences = project.sequences().filter_map(|i| i.as_sequence());
            let mut shown = sequences.flat_map(|q| q.all_tracks().flat_map(|t| &t.items));
            let token = project.item(away).and_then(|i| i.metadata.get(ORIGINAL));
            let mut others = project.items.values();
            shown.any(|i| i.item == item || i.item == away)
                || others
                    .any(|i| ![item, away].contains(&i.id) && i.metadata.get(ORIGINAL) == token)
        };
        if !used {
            for unused in [item, away] {
                project.items.remove(&unused);
                project.root.remove_item(unused);
            }
            let all = project.root.children.iter();
            let empty = all.filter_map(|e| match e {
                BinEntry::Bin(bin) if bin.name == BIN && bin.children.is_empty() => Some(bin.id),
                _ => None,
            });
            for bin in empty.collect::<Vec<_>>() {
                project.root.remove_bin(bin);
            }
        }
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    Ok(json!({"clip": clip.0}))
}
