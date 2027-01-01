//! Rebuilds an edit made in Cutline's simple editor as a full project. The simple edit is only
//! read, so it can always be opened again as it was.
use filmcraft_engine::Session;
use filmcraft_time::Tick;
use serde_json::{Value, json};
use std::collections::HashMap;

/// How long a clip takes to arrive or leave. The simple editor's preview and export use the same.
const ARRIVAL: f64 = 0.6;

fn num(v: &Value, key: &str) -> f64 {
    v[key].as_f64().unwrap_or(0.)
}
fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}
fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map_or(&[], Vec::as_slice)
}
/// What belongs together: linked clips, or the picture and sound of one clip that has both.
fn bond(clip: &Value) -> &str {
    let link = text(clip, "Link");
    if link.is_empty() {
        text(clip, "Id")
    } else {
        link
    }
}
fn ticks(seconds: f64) -> i64 {
    Tick::from_seconds_f64(seconds).0
}
fn run(s: &mut Session, id: &str, input: Value) -> Result<Value, String> {
    s.execute(id, input).map_err(|e| format!("{id}: {e}"))
}

/// Clips that dissolve overlap on one track. A full project keeps one clip at a time on each, so
/// every simple track becomes as many as its overlaps need, later clips above.
fn lanes(clips: &[&Value]) -> (Vec<usize>, usize) {
    let mut order: Vec<usize> = (0..clips.len()).collect();
    order.sort_by(|&a, &b| {
        let key = |i: usize| (num(clips[i], "Track"), num(clips[i], "Start"));
        key(a)
            .partial_cmp(&key(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let (mut of, mut base, mut track) = (vec![0; clips.len()], 0, None);
    let mut ends: Vec<f64> = vec![];
    for i in order {
        let (own, start) = (num(clips[i], "Track"), num(clips[i], "Start"));
        if track != Some(own) {
            base += ends.len();
            ends.clear();
            track = Some(own);
        }
        // Above every clip that is still showing, or on the lowest free lane.
        let lane = ends
            .iter()
            .rposition(|e| *e > start + 1e-6)
            .map_or(0, |top| top + 1);
        if lane == ends.len() {
            ends.push(0.);
        }
        ends[lane] = start + num(clips[i], "Duration");
        of[i] = base + lane;
    }
    (of, base + ends.len())
}

/// Scale and offset in canvas sizes at `t` seconds into the clip, as in `editor-motion.ts`.
fn pose(clip: &Value, t: f64) -> (f64, f64, f64) {
    let length = num(clip, "Duration");
    let ease = ARRIVAL.min(length / 2.);
    let p = (t / ease).clamp(0., 1.);
    let q = ((t - length + ease) / ease).clamp(0., 1.);
    let u = (t / length).clamp(0., 1.);
    let (arrive, leave) = ((1. - p).powi(3), q.powi(3));
    let (mut s, mut x, mut y) = (1f64, 0., 0.);
    let side = |name: &str| match name {
        "slide_left" => (-1., 0.),
        "slide_right" => (1., 0.),
        "slide_up" => (0., -1.),
        "slide_down" => (0., 1.),
        _ => (0., 0.),
    };
    let (from, to) = (side(text(clip, "Enter")), side(text(clip, "Exit")));
    x += to.0 * leave - from.0 * arrive;
    y += to.1 * leave - from.1 * arrive;
    if text(clip, "Enter") == "pop" {
        s *= (1. + 2.70158 * (p - 1.).powi(3) + 1.70158 * (p - 1.).powi(2)).max(0.02);
    }
    if text(clip, "Exit") == "pop" {
        s *= (1. - leave).max(0.02);
    }
    match text(clip, "Drift") {
        "zoom_in" => s *= 1. + 0.15 * u,
        "zoom_out" => s *= 1.15 - 0.15 * u,
        "pan_left" => (s, x) = (s * 1.12, x + 0.05 * (1. - 2. * u)),
        "pan_right" => (s, x) = (s * 1.12, x - 0.05 * (1. - 2. * u)),
        _ => {}
    }
    (s, x, y)
}
/// When a moving clip needs a keyframe: often while it eases, and at both ends.
fn moments(clip: &Value) -> Vec<f64> {
    let length = num(clip, "Duration");
    let ease = ARRIVAL.min(length / 2.);
    let mut at = vec![0., length];
    let steps = (1..=9).map(|n| ease * f64::from(n) / 9.);
    if !text(clip, "Enter").is_empty() {
        at.extend(steps.clone());
    }
    if !text(clip, "Exit").is_empty() {
        at.extend(steps.map(|t| length - t));
    }
    at.sort_by(f64::total_cmp);
    at.dedup_by(|a, b| (*a - *b).abs() < 1e-4);
    at
}
fn set(s: &mut Session, clip: u64, effect: &str, param: &str, value: Value) -> Result<(), String> {
    run(
        s,
        "effects.setParam",
        json!({"clip": clip, "effect": effect, "param": param, "value": value}),
    )
    .map(drop)
}
fn key(
    s: &mut Session,
    clip: u64,
    effect: &str,
    param: &str,
    at: f64,
    value: Value,
) -> Result<(), String> {
    let input = json!({"clip": clip, "effect": effect, "param": param, "value": value, "time": ticks(at), "keyframe": true, "interp": "linear"});
    run(s, "effects.setParam", input).map(drop)
}
/// The place, size, movement and fades of something that is seen.
fn dress(
    s: &mut Session,
    id: u64,
    clip: &Value,
    canvas: (f64, f64),
    rest: ([f64; 2], f64),
) -> Result<(), String> {
    let (start, length) = (num(clip, "Start"), num(clip, "Duration"));
    let (place, scale) = rest;
    let moving = ["Enter", "Exit", "Drift"]
        .iter()
        .any(|k| !text(clip, k).is_empty());
    if moving {
        for t in moments(clip) {
            let (grow, dx, dy) = pose(clip, t);
            key(
                s,
                id,
                "motion",
                "position",
                start + t,
                json!([place[0] + dx * canvas.0, place[1] + dy * canvas.1]),
            )?;
            key(s, id, "motion", "scale", start + t, json!(scale * grow))?;
        }
    } else {
        set(s, id, "motion", "position", json!(place))?;
        set(s, id, "motion", "scale", json!(scale))?;
    }
    let (fade_in, fade_out) = (num(clip, "FadeIn"), num(clip, "FadeOut"));
    let mut levels = vec![];
    if fade_in > 0. {
        levels.extend([(0., 0.), (fade_in, 100.)]);
    }
    if fade_out > 0. {
        levels.extend([(length - fade_out, 100.), (length, 0.)]);
    }
    for (t, level) in levels {
        key(s, id, "opacity", "opacity", start + t, json!(level))?;
    }
    Ok(())
}

/// `paths` holds the file of each source by its id. Sources without one stay in the project as
/// offline items, which is how a YouTube video waits for its original.
///
/// What a camera recorded in a profile of its own is converted once. D-Log is how its file is read.
/// For D-Log M the user's table, in the folder `tables`, takes the one place for camera tables that a
/// clip has, so that choosing another there replaces it. Grades come after both and stay free.
pub fn adopt(
    s: &mut Session,
    project: &Value,
    paths: &Value,
    tables: &Value,
) -> Result<Value, String> {
    let (w, h) = (num(project, "Width"), num(project, "Height"));
    run(
        s,
        "file.newProject",
        json!({"name": text(project, "Name"), "force": true}),
    )?;
    let assets: HashMap<&str, &Value> = list(project, "Assets")
        .iter()
        .map(|a| (text(a, "Id"), a))
        .collect();
    let mut items = HashMap::new();
    let mut notes: Vec<String> = vec![];
    for asset in list(project, "Assets") {
        let id = text(asset, "Id");
        let mut item = None;
        if let Some(path) = paths[id].as_str() {
            let got = run(s, "file.import", json!({"paths": [path]}))?;
            item = got["items"][0].as_u64();
            notes.extend(
                list(&got, "errors")
                    .iter()
                    .filter_map(|e| e.as_str().map(str::to_owned)),
            );
        }
        let item = match item {
            Some(item) => item,
            None => {
                let waits = match asset["YouTube"].as_str().filter(|v| !v.is_empty()) {
                    Some(video) => crate::youtube::placeholder(video),
                    None => format!("Missing {id}.mov"),
                };
                let input = json!({"name": text(asset, "Name"), "fileName": waits, "video": num(asset, "Width") > 0., "audio": asset["HasAudio"],
                    "width": num(asset, "Width").max(16.) as u32, "height": num(asset, "Height").max(16.) as u32, "fps": 30, "seconds": num(asset, "Duration")});
                run(s, "file.newOfflineFile", input)?["item"]
                    .as_u64()
                    .ok_or("The missing file could not be kept.")?
            }
        };
        if let Some(video) = asset["YouTube"].as_str().filter(|v| !v.is_empty()) {
            let fields = json!({"YouTube Video": video, "YouTube Shift": num(asset, "Shift").to_string(), "Cutline Source": id});
            run(s, "metadata.set", json!({"item": item, "fields": fields}))?;
        }
        // Also while the original is away, so that it is right once it is back.
        if text(asset, "Profile") == "dlog" {
            let input = json!({"items": [item], "colorSpace": "dlog-dgamut"});
            run(s, "clip.interpretFootage", input)?;
        }
        items.insert(id, item);
    }
    let clips = list(project, "Clips");
    let seen = |c: &&Value| {
        text(c, "AssetId").is_empty()
            || (assets
                .get(text(c, "AssetId"))
                .is_some_and(|a| num(a, "Width") > 0.)
                && text(c, "Part") != "audio")
    };
    let heard = |c: &&Value| {
        text(c, "Part") != "video"
            && assets
                .get(text(c, "AssetId"))
                .is_some_and(|a| a["HasAudio"] == true)
    };
    let pictures: Vec<&Value> = clips.iter().filter(seen).collect();
    let sounds: Vec<&Value> = clips.iter().filter(heard).collect();
    let ((over, video), (under, audio)) = (lanes(&pictures), lanes(&sounds));
    let sequence = json!({"name": text(project, "Name"), "width": w as u32, "height": h as u32, "fps": 30, "video": video.max(3), "audio": audio.max(3)});
    run(s, "file.newSequence", sequence)?;
    let mut luts: HashMap<&str, Value> = HashMap::new();
    let mut links: HashMap<&str, Vec<u64>> = HashMap::new();
    for (clip, lane) in pictures.iter().zip(&over) {
        let track = format!("V{}", lane + 1);
        let (start, length) = (num(clip, "Start"), num(clip, "Duration"));
        let (x, y) = (num(clip, "X") * w, num(clip, "Y") * h);
        let id;
        let rest;
        if text(clip, "AssetId").is_empty() {
            let (size, lines) = (
                num(clip, "FontSize"),
                text(clip, "Text").lines().count().max(1) as f64,
            );
            // A title is placed by its middle there and by its first line of writing here.
            let baseline = y - (lines - 1.) * size * 0.6 + size * 0.37;
            let made = run(
                s,
                "graphics.newText",
                json!({"text": text(clip, "Text"), "position": [x, baseline], "size": size, "font": "Helvetica Neue",
                "fontStyle": "Bold", "seconds": length, "track": lane, "time": ticks(start), "newClip": true}),
            )?;
            id = made["clip"].as_u64().ok_or("A title could not be made.")?;
            run(
                s,
                "graphics.set",
                json!({"clip": id, "layer": 0, "props": {"align": "center", "fill_color": text(clip, "Color"), "position": [x, baseline]}}),
            )?;
            // Movement and scale are around the title, so that is where its anchor goes.
            set(s, id, "motion", "anchor", json!([x, y]))?;
            rest = ([x, y], 100.);
        } else {
            let asset = assets
                .get(text(clip, "AssetId"))
                .ok_or("A clip has no source.")?;
            let placed = run(
                s,
                "timeline.place",
                json!({"item": items[text(clip, "AssetId")], "track": track, "time": ticks(start), "sourceIn": ticks(num(clip, "Offset")),
                "duration": ticks(length), "audio": false}),
            )?;
            id = placed["clips"][0]
                .as_u64()
                .ok_or("A clip could not be placed.")?;
            rest = (
                [x, y],
                100. * num(clip, "Scale")
                    * (w / num(asset, "Width").max(1.)).min(h / num(asset, "Height").max(1.)),
            );
        }
        dress(s, id, clip, (w, h), rest)?;
        let source = text(clip, "AssetId");
        let digest = assets
            .get(source)
            .and_then(|a| text(a, "Profile").strip_prefix("dlogm:"));
        if let Some(digest) = digest {
            let table = match luts.get(digest) {
                Some(known) => json!({"clip": id, "lut": known}),
                None => {
                    let folder = tables.as_str().unwrap_or_default();
                    json!({"clip": id, "path": format!("{folder}/{digest}.cube")})
                }
            };
            match run(s, "lumetri.setInputLut", table) {
                Ok(set) => {
                    luts.insert(digest, set["lut"].clone());
                }
                Err(_) => {
                    let note = format!(
                        "{}: its D-Log M conversion table is missing, so it is not converted.",
                        text(assets[source], "Name")
                    );
                    if !notes.contains(&note) {
                        notes.push(note);
                    }
                }
            }
        }
        links.entry(bond(clip)).or_default().push(id);
    }
    for (clip, lane) in sounds.iter().zip(&under) {
        let placed = run(
            s,
            "timeline.place",
            json!({"item": items[text(clip, "AssetId")], "track": format!("A{}", lane + 1), "time": ticks(num(clip, "Start")),
            "sourceIn": ticks(num(clip, "Offset")), "duration": ticks(num(clip, "Duration")), "video": false}),
        )?;
        let id = placed["clips"][0]
            .as_u64()
            .ok_or("A sound could not be placed.")?;
        let volume = num(clip, "Volume");
        let level = if volume > 0. {
            (20. * volume.log10()).clamp(-96., 15.)
        } else {
            -96.
        };
        set(s, id, "volume", "level", json!(level))?;
        for (edge, name) in [("in", "FadeIn"), ("out", "FadeOut")] {
            let frames = (num(clip, name) * 30.).round() as i64;
            if frames > 0 {
                run(
                    s,
                    "sequence.applyAudioTransition",
                    json!({"clip": id, "effect": "constant_gain", "frames": frames, "edge": edge}),
                )?;
            }
        }
        links.entry(bond(clip)).or_default().push(id);
    }
    for (_, clips) in links.into_iter().filter(|(_, clips)| clips.len() > 1) {
        run(s, "clip.link", json!({"clips": clips}))?;
    }
    let (from, to) = (num(project, "In"), num(project, "Out"));
    if from > 0. || to > 0. {
        run(s, "markers.markIn", json!({"seconds": from}))?;
        if to > 0. {
            // The last frame inside the range.
            run(s, "markers.markOut", json!({"seconds": to - 1. / 30.}))?;
        }
    }
    run(s, "edit.deselectAll", json!({}))?;
    run(s, "history.clear", json!({}))?;
    Ok(json!({"notes": notes, "clips": pictures.len() + sounds.len()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(track: u32, start: f64, duration: f64) -> Value {
        json!({"Track": track, "Start": start, "Duration": duration})
    }
    #[test]
    fn overlapping_clips_get_lanes_of_their_own_and_tracks_keep_their_order() {
        let clips = [
            at(4, 0., 9.),
            at(1, 0., 5.),
            at(1, 4., 5.),
            at(1, 8.5, 3.),
            at(1, 20., 3.),
        ];
        let (of, count) = lanes(&clips.iter().collect::<Vec<_>>());
        assert_eq!((of, count), (vec![3, 0, 1, 2, 0], 4));
    }
    #[test]
    fn movement_matches_the_positions_the_simple_editor_is_held_to() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../../tests/motion.json")).expect("fixture");
        assert_eq!(cases.len(), 40);
        for case in &cases {
            let (scale, x, y) = pose(case, num(case, "Frame") / 30.);
            let near = |a: f64, key: &str| (a - num(case, key)).abs() < 1e-5;
            assert!(
                near(scale, "Scale") && near(x, "X") && near(y, "Y"),
                "{case}: {scale} {x} {y}"
            );
        }
    }
}
