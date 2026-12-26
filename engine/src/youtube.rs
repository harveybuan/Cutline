//! YouTube videos in a full edit. A video is an item without a file until the user gives their own
//! original. Nothing here reads from YouTube.
use filmcraft_engine::Session;
use filmcraft_project::ItemId;
use filmcraft_time::Tick;
use serde_json::{Value, json};

pub const VIDEO: &str = "YouTube Video";
pub const SHIFT: &str = "YouTube Shift";

fn run(s: &mut Session, id: &str, input: Value) -> Result<Value, String> {
    s.execute(id, input).map_err(|e| e.to_string())
}
fn number(v: &Value, key: &str) -> Result<f64, String> {
    v[key]
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("{key} must be a number."))
}
/// Every YouTube video in the edit: its item, its id, how much later moments fall in the user's
/// file, and whether that file is there.
pub fn list(s: &Session) -> Vec<Value> {
    s.project
        .items
        .iter()
        .filter_map(|(id, item)| {
            let video = item.metadata.get(VIDEO)?;
            let shift = item.metadata.get(SHIFT).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.);
            // The engine draws a placeholder for a missing file, so having a picture proves nothing.
            let linked = item.as_media().is_some_and(|m| !m.offline) && s.media.offline_status(*id).is_none();
            Some(json!({"item": id.0, "video": video, "name": item.name, "shift": shift, "linked": linked}))
        })
        .collect()
}
/// The name of the file a video waits for. Each has its own, or two videos of the same length
/// would count as the same file twice.
pub fn placeholder(video: &str) -> String {
    format!("YouTube {video}.mov")
}
pub fn is_one(s: &Session, id: ItemId) -> bool {
    s.project
        .item(id)
        .is_some_and(|i| i.metadata.contains_key(VIDEO))
}
/// The videos that still play from YouTube, because the user's file of them is not there.
pub fn waiting(s: &Session) -> impl Iterator<Item = ItemId> {
    list(s)
        .into_iter()
        .filter(|v| v["linked"] == false)
        .filter_map(|v| v["item"].as_u64().map(ItemId))
}
/// Put a range of a video at the end of the edit.
pub fn add(s: &mut Session, p: &Value) -> Result<Value, String> {
    let video = p["video"]
        .as_str()
        .filter(|v| v.len() == 11)
        .ok_or("That is not a YouTube video.")?
        .to_owned();
    let (length, a, b) = (number(p, "duration")?, number(p, "from")?, number(p, "to")?);
    let name = p["title"]
        .as_str()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or("YouTube video")
        .to_owned();
    if s.state.active_sequence.is_none() {
        run(
            s,
            "file.newSequence",
            json!({"name": "Edit", "width": 1920, "height": 1080, "fps": 30, "video": 3, "audio": 3}),
        )?;
    }
    let known = list(s).into_iter().find(|v| v["video"] == video.as_str());
    let item = match &known {
        Some(v) => v["item"].as_u64(),
        None => {
            let input = json!({"name": name, "fileName": placeholder(&video), "video": true, "audio": true, "width": 1920, "height": 1080, "fps": 30, "seconds": length});
            let item = run(s, "file.newOfflineFile", input)?["item"].as_u64();
            run(
                s,
                "metadata.set",
                json!({"item": item, "fields": {VIDEO: video, SHIFT: "0"}}),
            )?;
            item
        }
    };
    let shift = known.and_then(|v| v["shift"].as_f64()).unwrap_or(0.);
    let from = (a.min(b) + shift).max(0.);
    let span = a.max(b) + shift - from;
    let end = s.active_sequence().map_or(Tick::ZERO, |q| q.duration());
    let place = json!({"item": item, "track": "V1", "audioTrack": "A1", "time": end.0, "sourceIn": Tick::from_seconds_f64(from).0, "duration": Tick::from_seconds_f64(span).0});
    run(s, "timeline.place", place)
}
/// Give a video the user's own file. Clips move inside it so that each keeps showing its moment.
pub fn original(s: &mut Session, p: &Value) -> Result<Value, String> {
    let item = p["item"].as_u64().ok_or("item is required.")?;
    let path = p["path"].as_str().ok_or("path is required.")?.to_owned();
    let shift = number(p, "shift")?;
    let old = list(s)
        .into_iter()
        .find(|v| v["item"] == item)
        .ok_or("This is not a YouTube video.")?;
    let by = shift - old["shift"].as_f64().unwrap_or(0.);
    run(
        s,
        "media.relink",
        json!({"item": item, "path": path, "force": true, "relinkOthers": false}),
    )?;
    run(
        s,
        "metadata.set",
        json!({"item": item, "fields": {SHIFT: shift.to_string()}}),
    )?;
    let sequences: Vec<ItemId> = s
        .project
        .items
        .keys()
        .copied()
        .filter(|id| s.project.sequence(*id).is_some())
        .collect();
    let mut left = 0;
    if by != 0. {
        let mut project = (*s.project).clone();
        for id in sequences {
            let Some(q) = project.sequence_mut(id) else {
                continue;
            };
            for clip in q
                .all_tracks_mut()
                .flat_map(|t| t.items.iter_mut())
                .filter(|c| c.item == ItemId(item))
            {
                let moved = clip.source_in + Tick::from_seconds_f64(by);
                left += usize::from(moved < Tick::ZERO);
                clip.source_in = moved.max(Tick::ZERO);
            }
        }
        s.edit("Line up original", |p, _| {
            *p = project;
            Ok(())
        })
        .map_err(|e| e.to_string())?;
    }
    Ok(json!({"before": left}))
}
