//! Choosing an object in a clip's picture with clicks or a box, and making an ordinary mask of it.
mod attach;
mod follow;
mod keys;
pub mod model;
mod outline;
mod subjects;

use crate::screen::View;
use filmcraft_engine::masks::path_to_json;
use filmcraft_engine::{EngineError, Session};
use filmcraft_geom::Vec2;
use filmcraft_project::{ClipId, TrackKind};
use filmcraft_time::Tick;
use image::imageops::{FilterType, resize};
use model::{AWAY, BELONGS, CORNERS, Click, Marked, Model, SIDE};
use outline::{Outline, outlines, share};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use subjects::Subject;

pub const REQUESTS: [&str; 6] = [
    "object.subjects",
    "object.find",
    "object.mask",
    "object.follow",
    "object.attach",
    "object.center",
];
/// Whether a request has changed the edit when it answers.
pub fn changes(method: &str) -> bool {
    !matches!(method, "object.find" | "object.follow" | "object.subjects")
}
const PICTURE: &str = "This clip has no picture.";
/// As many as the model takes, with room for the two corners of a box.
const MOST_CLICKS: usize = 16;
/// Answers that are remembered, so a click that is taken back shows the one before at once.
const KEPT: usize = 40;

/// A clip's picture as the model wants it.
#[derive(Clone)]
struct Picture {
    /// The edit, the file and the moment it was read for.
    from: (u64, u64, i64),
    /// Of its pixels.
    key: u64,
    rgba: Arc<Vec<u8>>,
    /// Of the clip, in its own pixels.
    size: (f64, f64),
}
/// The answer to the first clicks of a choice.
#[derive(Clone)]
struct Step {
    key: u64,
    clicks: Vec<Click>,
    part: Option<usize>,
    grid: Arc<Vec<f32>>,
    good: f32,
    /// Which of the ways to read a single click this is, from small to large.
    chosen: Option<usize>,
}
struct State {
    model: Model,
    picture: Option<Picture>,
    steps: Vec<Step>,
    /// What was found last, and in which picture.
    subjects: Option<((u64, u64, i64), Vec<Subject>)>,
}
/// Where the prepared model is.
pub fn folder() -> PathBuf {
    let data = filmcraft_engine::autosave::data_dir_override();
    let data = data.map_or_else(std::env::temp_dir, PathBuf::from);
    data.join("Models")
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| {
    Mutex::new(State {
        model: Model::new(folder()),
        picture: None,
        steps: Vec::new(),
        subjects: None,
    })
});

/// What somebody chose: the clip, its picture, and the clicks in parts of it.
struct Wish {
    clip: ClipId,
    /// The moment of the edit.
    at: Tick,
    picture: Picture,
    clicks: Vec<Click>,
    part: Option<usize>,
}
struct Found {
    outlines: Vec<Outline>,
    good: f32,
    chosen: Option<usize>,
}

fn read_picture(state: &mut State, view: &View, clip: ClipId, at: Tick) -> Result<Picture, String> {
    let (item, time) = crate::media::moment_of(view, clip, at)?;
    let from = (view.revision, item.0, time.0);
    if let Some(same) = state.picture.as_ref().filter(|p| p.from == from) {
        return Ok(same.clone());
    }
    let frame = crate::media::frame_of(view, item, time)?;
    let size = view.project.source_size(item);
    let size = size.unwrap_or((frame.width, frame.height));
    let whole = image::RgbaImage::from_raw(frame.width, frame.height, frame.to_rgba8().to_vec());
    let whole = whole.ok_or("The picture is incomplete.")?;
    let side = SIDE as u32;
    let rgba = resize(&whole, side, side, FilterType::Triangle).into_raw();
    let key = rgba.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
    });
    let picture = Picture {
        from,
        key,
        rgba: rgba.into(),
        size: (f64::from(size.0), f64::from(size.1)),
    };
    state.picture = Some(picture.clone());
    Ok(picture)
}
/// The sound of a film is a clip of the same file, but shows nothing.
fn has_picture(view: &View, clip: ClipId) -> Result<(), String> {
    let q = view.project.sequence(view.sequence);
    let track = q.and_then(|q| q.track(q.find_item(clip)?.0));
    match track.ok_or("That clip is gone.")?.kind {
        TrackKind::Video => Ok(()),
        TrackKind::Audio => Err(PICTURE.into()),
    }
}
/// The people and things in the clip's picture: in its own pixels, or with `frame` in parts of the
/// edit's picture, as far as they are seen there.
fn subjects(state: &mut State, view: &View, params: &Value) -> Result<Value, String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    let at = params["seconds"].as_f64().filter(|n| n.is_finite());
    let at = Tick::from_seconds_f64(at.ok_or("seconds is required.")?);
    has_picture(view, clip)?;
    let (item, time) = crate::media::moment_of(view, clip, at)?;
    let from = (view.revision, item.0, time.0);
    let known = state.subjects.as_ref().filter(|(of, _)| *of == from);
    let found = match known {
        Some((_, found)) => found.clone(),
        None => {
            let frame = crate::media::frame_of(view, item, time)?;
            let (w, h) = (frame.width, frame.height);
            let whole = image::RgbaImage::from_raw(w, h, frame.to_rgba8().to_vec());
            let whole = whole.ok_or("The picture is incomplete.")?;
            let side = subjects::SIDE as u32;
            let scale = f64::from(side) / f64::from(w.max(h));
            let fit = |v: u32| ((f64::from(v) * scale).round() as u32).clamp(1, side);
            let small = resize(&whole, fit(w), fit(h), FilterType::Triangle);
            // The rest is grey, as the model was trained.
            let mut square =
                image::RgbaImage::from_pixel(side, side, image::Rgba([114, 114, 114, 255]));
            image::imageops::replace(&mut square, &small, 0, 0);
            let part = [fit(w), fit(h)].map(|v| v as f32 / side as f32);
            let found = state.model.subjects(square.as_raw(), part)?;
            state.subjects = Some((from, found.clone()));
            found
        }
    };
    let size = view.project.source_size(item).ok_or(PICTURE)?;
    let own = (f64::from(size.0), f64::from(size.1));
    let q = view.project.sequence(view.sequence);
    let q = q.ok_or("There is no sequence yet.")?;
    let in_edit = params["frame"].as_bool().unwrap_or(false);
    let (_, placed) = q.find_item(clip).ok_or("That clip is gone.")?;
    let par = view.project.source_par(item);
    let inner = placed.effect_time_at(at);
    let m = filmcraft_render::layer_matrix(&view.project, q, placed, size, par, inner);
    let whole = (f64::from(q.settings.width), f64::from(q.settings.height));
    let all = found.iter().enumerate().filter_map(|(number, s)| {
        let [x0, y0, x1, y1] = s.area.map(f64::from);
        let area = [x0 * own.0, y0 * own.1, x1 * own.0, y1 * own.1];
        let corners = [(0, 1), (2, 1), (2, 3), (0, 3)];
        let corners = corners.map(|(x, y)| m.apply(Vec2::new(area[x], area[y])));
        let seen = subjects::seen(&corners, whole)?;
        let sure = (f64::from(s.sure) * 100.).round() / 100.;
        // The number stays the same for this picture, whatever is seen of it.
        Some(
            json!({"number": number, "kind": s.kind, "sure": sure, "box": if in_edit { seen } else { area }}),
        )
    });
    Ok(json!({"subjects": all.collect::<Vec<_>>()}))
}
/// The clicks of a request in parts of the clip's picture, a box first.
fn read_clicks(
    view: &View,
    clip: ClipId,
    at: Tick,
    size: (f64, f64),
    params: &Value,
) -> Result<Vec<Click>, String> {
    let all: Vec<[f64; 3]> = serde_json::from_value(params["clicks"].clone())
        .map_err(|_| "clicks must be a list of [x, y, kind].")?;
    if all.iter().flatten().any(|v| !v.is_finite()) {
        return Err("clicks must be a list of [x, y, kind].".into());
    }
    let kind = |k: f32| all.iter().filter(move |c| c[2] as f32 == k);
    let corners = [kind(CORNERS[0]).count(), kind(CORNERS[1]).count()];
    let known = corners[0] + corners[1] + kind(AWAY).count() + kind(BELONGS).count();
    if known != all.len() || corners[0] > 1 || corners[0] != corners[1] {
        return Err("A click has the kind 0 or 1, and a box the corners 2 and 3.".into());
    }
    if all.len() > MOST_CLICKS {
        return Err("That is more clicks than the model can take. Start again.".into());
    }
    if corners[0] + kind(BELONGS).count() == 0 {
        return Err("Click the object first.".into());
    }
    // From the edit's picture back to the clip's own.
    let back = if params["frame"].as_bool().unwrap_or(false) {
        let q = view.project.sequence(view.sequence);
        let q = q.ok_or("There is no sequence yet.")?;
        let (_, item) = q.find_item(clip).ok_or("That clip is gone.")?;
        let src = (size.0 as u32, size.1 as u32);
        let par = view.project.source_par(item.item);
        let time = item.effect_time_at(at);
        let m = filmcraft_render::layer_matrix(&view.project, q, item, src, par, time);
        let back = m.inverse().ok_or("This clip is too small to see.")?;
        let (w, h) = (f64::from(q.settings.width), f64::from(q.settings.height));
        Some(move |x: f64, y: f64| back.apply(Vec2::new(x * w, y * h)))
    } else {
        None
    };
    let place = |x: f64, y: f64| -> [f64; 2] {
        let p = back.as_ref().map_or(Vec2::new(x, y), |b| b(x, y));
        [p.x / size.0, p.y / size.1]
    };
    let mut clicks = Vec::new();
    if let (Some(a), Some(b)) = (kind(CORNERS[0]).next(), kind(CORNERS[1]).next()) {
        // A box of a turned clip is the one around it.
        let all = [(a[0], a[1]), (b[0], a[1]), (b[0], b[1]), (a[0], b[1])];
        let all = all.map(|(x, y)| place(x, y));
        let end = |k: usize, far: fn(f64, f64) -> f64| {
            let first = all[0][k];
            all.iter().map(|p| p[k]).fold(first, far).clamp(0., 1.) as f32
        };
        let (low, high) = (
            [end(0, f64::min), end(1, f64::min)],
            [end(0, f64::max), end(1, f64::max)],
        );
        if high[0] - low[0] < 0.004 || high[1] - low[1] < 0.004 {
            return Err("This box is too small, or beside the clip.".into());
        }
        clicks.push([low[0], low[1], CORNERS[0]]);
        clicks.push([high[0], high[1], CORNERS[1]]);
    }
    for click in all.iter().filter(|c| c[2] < 2.) {
        let [x, y] = place(click[0], click[1]);
        if !(0. ..=1.).contains(&x) || !(0. ..=1.).contains(&y) {
            return Err("This click is beside the clip's picture.".into());
        }
        clicks.push([x as f32, y as f32, click[2] as f32]);
    }
    Ok(clicks)
}
fn wish(state: &mut State, view: &View, params: &Value) -> Result<Wish, String> {
    let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
    let at = params["seconds"].as_f64().filter(|n| n.is_finite());
    let at = Tick::from_seconds_f64(at.ok_or("seconds is required.")?);
    let picture = read_picture(state, view, clip, at)?;
    let clicks = read_clicks(view, clip, at, picture.size, params)?;
    let part = params["part"].as_u64().map(|p| p.min(2) as usize);
    Ok(Wish {
        clip,
        at,
        picture,
        clicks,
        part,
    })
}

/// The best of the three ways to read one click, or the one that was asked for, by size.
fn single(marked: &Marked, part: Option<usize>) -> (usize, usize) {
    let covered = |i: usize| marked.grids[i].iter().filter(|v| **v > 0.).count();
    let mut by_size = [1, 2, 3];
    by_size.sort_by_key(|i| covered(*i));
    let best = (1..4).max_by(|a, b| marked.good[*a].total_cmp(&marked.good[*b]));
    let wanted = part.map_or(best.unwrap_or(1), |p| by_size[p]);
    let place = by_size.iter().position(|i| *i == wanted).unwrap_or(0);
    (wanted, place)
}
/// For a box or several clicks the first answer counts, unless the model was in doubt: then a
/// little more or less than zero would change it, and one of the others is better.
fn several(marked: &Marked) -> usize {
    let above = |v: f32| marked.grids[0].iter().filter(|g| **g > v).count() as f32;
    let (sure, maybe) = (above(0.05), above(-0.05));
    if maybe == 0. || sure / maybe >= 0.98 {
        0
    } else {
        single(marked, None).0
    }
}
/// A loose box can mislead the model, and it knows when it is not sure. Then boxes a little inside
/// this one are tried, and the answer it trusts most is taken. On 70 boxes drawn at random this
/// brought the right area from 77 to 88 percent.
fn tighter(
    state: &mut State,
    picture: &Picture,
    drawn: &[Click],
    first: Marked,
) -> Result<Marked, String> {
    let trust = |m: &Marked| m.good[several(m)];
    let mut best = first;
    if trust(&best) >= 0.93 {
        return Ok(best);
    }
    let ([x0, y0, _], [x1, y1, _]) = (drawn[0], drawn[1]);
    for part in [0.05, 0.1, 0.15] {
        let (w, h) = ((x1 - x0) * part, (y1 - y0) * part);
        let inside = [[x0 + w, y0 + h, CORNERS[0]], [x1 - w, y1 - h, CORNERS[1]]];
        let other = state
            .model
            .answer(picture.key, &picture.rgba, &inside, None)?;
        if trust(&other) > trust(&best) {
            best = other;
        }
    }
    Ok(best)
}
fn find(state: &mut State, wish: &Wish) -> Result<Found, String> {
    let Wish {
        picture, clicks, ..
    } = wish;
    let first = if clicks[0][2] == CORNERS[0] { 2 } else { 1 };
    // Another way to read the click is only asked for while there is one.
    let part = wish.part.filter(|_| first == 1);
    let mut last: Option<Step> = None;
    for count in first..=clicks.len() {
        let now = &clicks[..count];
        let same = |s: &&Step| s.key == picture.key && s.clicks == now && s.part == part;
        let kept = state.steps.iter().find(same);
        if let Some(kept) = kept {
            last = Some(kept.clone());
            continue;
        }
        let earlier = last.as_ref().map(|s| s.grid.as_slice());
        let mut marked = state
            .model
            .answer(picture.key, &picture.rgba, now, earlier)?;
        if count == 2 && first == 2 {
            marked = tighter(state, picture, now, marked)?;
        }
        let (which, chosen) = if count == 1 {
            let (which, place) = single(&marked, part);
            (which, Some(place))
        } else {
            (several(&marked), None)
        };
        let step = Step {
            key: picture.key,
            clicks: now.to_vec(),
            part,
            grid: marked.grids[which].clone().into(),
            good: marked.good[which],
            chosen,
        };
        if state.steps.len() >= KEPT {
            state.steps.remove(0);
        }
        state.steps.push(step.clone());
        last = Some(step);
    }
    let step = last.ok_or("Click the object first.")?;
    let outlines = outlines(&step.grid, clicks, picture.size);
    if outlines.is_empty() {
        return Err("Nothing was found there. Drag a box around the object instead.".into());
    }
    Ok(Found {
        outlines,
        good: step.good,
        chosen: step.chosen.filter(|_| clicks.len() == 1),
    })
}

/// What the mask is for.
enum Use {
    Cutout,
    Blur,
    Pixelate,
    Colour,
    /// Nothing in the picture. It is there to be followed.
    Track,
    Effect(usize),
}
impl Use {
    fn of(value: &Value) -> Result<Self, String> {
        Ok(match value.as_str() {
            Some("cutout") => Self::Cutout,
            Some("blur") => Self::Blur,
            Some("pixelate") => Self::Pixelate,
            Some("colour" | "color") => Self::Colour,
            Some("track") => Self::Track,
            _ => Self::Effect(value.as_u64().ok_or(
                "use must be cutout, blur, pixelate, colour, track or the number of an effect.",
            )? as usize),
        })
    }
    /// The effect that gets the mask, put on the clip when it has to be.
    fn effect(
        &self,
        s: &mut Session,
        clip: ClipId,
        size: (f64, f64),
    ) -> filmcraft_engine::Result<usize> {
        let gone = || EngineError::Other("That clip is gone.".into());
        let place = |s: &Session, id: &str| {
            let (_, item) = s.active_sequence()?.find_item(clip)?;
            item.effects.iter().rposition(|e| e.effect == id)
        };
        let add = |s: &mut Session, id: &str, values: &[(&str, Value)]| {
            s.execute("effects.apply", json!({"clips": [clip.0], "effect": id}))?;
            let index = place(s, id).ok_or_else(gone)?;
            for (param, value) in values {
                let set = json!({"clip": clip.0, "effect": index, "param": param, "value": value});
                s.execute("effects.setParam", set)?;
            }
            Ok(index)
        };
        // As strong on a small picture as on a large one.
        let across = (size.0 / size.1 * 32.).round().max(4.);
        match self {
            Self::Cutout | Self::Track => place(s, "opacity").ok_or_else(gone),
            Self::Blur => {
                let strong = (size.1 / 30.).round().max(4.);
                let values = [("blurriness", json!(strong)), ("repeat_edge", json!(true))];
                add(s, "gaussian_blur", &values)
            }
            Self::Pixelate => add(
                s,
                "mosaic",
                &[("horizontal", json!(across)), ("vertical", json!(32))],
            ),
            Self::Colour => {
                // Colours without a mask, a camera's conversion among them, are for the whole
                // picture and stay. Another object joins the colours of the one before it.
                let on = s.active_sequence().and_then(|q| q.find_item(clip));
                let objects = on.and_then(|(_, item)| {
                    item.effects.iter().rposition(|e| {
                        e.effect == crate::looks::GRADING
                            && !e.masks.is_empty()
                            && !crate::looks::converts(e)
                    })
                });
                match objects {
                    Some(index) => Ok(index),
                    None => add(s, crate::looks::GRADING, &[]),
                }
            }
            Self::Effect(index) => Ok(*index),
        }
    }
    /// How soft the edge is, in pixels of a picture 1080 high.
    fn soft(&self) -> f64 {
        match self {
            Self::Cutout => 2.,
            Self::Track => 0.,
            Self::Colour => 8.,
            _ => 12.,
        }
    }
}
/// How each outline joins the ones before it, and whether it is turned round. Outside the object
/// is outside every piece, or in a hole.
fn joined(hole: bool, first: bool, outside: bool) -> (&'static str, bool) {
    match (outside, hole) {
        (false, false) => ("add", false),
        (false, true) => ("subtract", false),
        (true, false) if first => ("add", true),
        (true, false) => ("intersect", true),
        (true, true) => ("add", false),
    }
}
fn mask(
    s: &mut Session,
    view: &View,
    wish: &Wish,
    found: &Found,
    params: &Value,
) -> Result<Value, String> {
    let (clip, size) = (wish.clip, wish.picture.size);
    let what = Use::of(&params["use"])?;
    let outside = params["outside"].as_bool().unwrap_or(false);
    let fine = params["fine"].as_f64().unwrap_or(0.);
    if !(0. ..=200.).contains(&fine) {
        return Err("fine must be from 0 to 200.".into());
    }
    // While the model was working the clip may have been trimmed, or another edit opened in which
    // something else has its number.
    let now = View::of(s).ok_or("There is no sequence yet.")?;
    let shows = |v: &View| {
        let (item, time) = crate::media::moment_of(v, clip, wish.at).ok()?;
        let file = v.project.item(item)?.as_media().map(|m| m.media.clone());
        Some((v.sequence, item, time, file))
    };
    if now.sequence == view.sequence && shows(&now).is_none() {
        crate::media::moment_of(&now, clip, wish.at)?;
    }
    if shows(&now) != shows(view) {
        return Err("The edit was changed meanwhile. Try again.".into());
    }
    let q = s.active_sequence().ok_or("There is no sequence yet.")?;
    let (track, _) = q.find_item(clip).ok_or("That clip is gone.")?;
    let track = q.track(track).ok_or("That clip is gone.")?;
    if track.kind != TrackKind::Video {
        return Err("A mask needs a clip with a picture.".into());
    }
    if track.locked {
        return Err(format!("{} is locked.", track.name));
    }
    let (effect, first) = s
        .edit_group("Mask object", |s| {
            let effect = what.effect(s, clip, size)?;
            let on = s.active_sequence().and_then(|q| q.find_item(clip));
            let on = on.and_then(|(_, item)| item.effects.get(effect));
            let whole = follow::free_name(on.map_or(&[], |e| &e.masks));
            let mut first = None;
            for (i, one) in found.outlines.iter().enumerate() {
                let path = path_to_json(&one.path);
                let made = json!({"clip": clip.0, "effect": effect, "shape": "bezier", "path": path});
                let made = s.execute("masks.add", made)?;
                first = first.or_else(|| made["mask"].as_u64());
                let (mode, inverted) = joined(one.hole, i == 0, outside);
                let mode = match what {
                    Use::Track => "none",
                    _ => mode,
                };
                let end = if one.hole { follow::HOLE } else { "" };
                let name = format!("{whole}{end}");
                let set = json!({"clip": clip.0, "effect": effect, "mask": made["mask"], "mode": mode, "name": name,
                    "inverted": inverted, "feather": what.soft() * size.1 / 1080., "fine": fine});
                s.execute("masks.set", set)?;
            }
            Ok((effect, first))
        })
        .map_err(|e| e.to_string())?;
    Ok(
        json!({"clip": clip.0, "effect": effect, "mask": first, "masks": found.outlines.len(),
        "share": share(&found.outlines, size)}),
    )
}

/// Called now and then. Does nothing while the model works.
pub fn tidy() {
    if let Ok(mut state) = STATE.try_lock() {
        state.model.tidy();
    }
}
/// All requests. The model can take a second, so this runs on a thread of its own, and holds the
/// edit only to change it.
pub fn ask(
    method: &str,
    session: &Arc<Mutex<Session>>,
    rolling: &Arc<AtomicUsize>,
    params: &Value,
) -> Result<Value, String> {
    match method {
        "object.follow" => return follow::start(session, rolling, folder(), params),
        "object.attach" => return attach::attach(session, params),
        "object.center" => return attach::center(session, params),
        _ => {}
    }
    let hold = || session.lock().unwrap_or_else(PoisonError::into_inner);
    let view = View::of(&hold()).ok_or("There is no sequence yet.")?;
    if method == "object.subjects" {
        let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
        return subjects(&mut state, &view, params);
    }
    let (wish, found) = {
        let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
        let wish = wish(&mut state, &view, params)?;
        let found = find(&mut state, &wish)?;
        (wish, found)
    };
    if method == "object.mask" {
        return mask(&mut hold(), &view, &wish, &found, params);
    }
    let shown: Vec<Value> = found
        .outlines
        .iter()
        .map(|o| json!({"path": path_to_json(&o.path), "hole": o.hole}))
        .collect();
    Ok(
        json!({"outlines": shown, "good": found.good, "part": found.chosen,
        "share": share(&found.outlines, wish.picture.size)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use filmcraft_project::MaskMode;

    fn marked(sizes: [usize; 4], good: [f32; 4]) -> Marked {
        let grid = |n: usize| (0..100).map(|i| if i < n { 1. } else { -1. }).collect();
        Marked {
            grids: sizes.map(grid).to_vec(),
            good: good.to_vec(),
        }
    }
    #[test]
    fn a_single_click_has_three_answers_by_size() {
        let m = marked([50, 60, 10, 90], [0.9, 0.3, 0.8, 0.5]);
        assert_eq!(single(&m, None), (2, 0));
        assert_eq!(single(&m, Some(0)), (2, 0));
        assert_eq!(single(&m, Some(1)), (1, 1));
        assert_eq!(single(&m, Some(2)), (3, 2));
    }
    #[test]
    fn a_doubtful_answer_gives_way_to_the_best_other_one() {
        let mut m = marked([50, 60, 10, 90], [0.9, 0.3, 0.8, 0.5]);
        assert_eq!(several(&m), 0);
        m.grids[0][50..60].fill(0.01);
        assert_eq!(several(&m), 2);
    }
    #[test]
    fn outside_is_the_rest_with_pieces_and_holes() {
        // Two pieces, the first with a hole. What the masks give where each of them covers or not.
        let all = [false, false, true];
        let covers = |piece: [f32; 3], outside: bool| {
            let modes = all
                .iter()
                .enumerate()
                .map(|(i, hole)| joined(*hole, i == 0, outside));
            modes
                .zip(piece)
                .enumerate()
                .fold(0f32, |a, (i, ((mode, inverted), m))| {
                    let m = if inverted { 1. - m } else { m };
                    let mode = MaskMode::from_name(mode).unwrap();
                    if i == 0 { m } else { mode.combine(a, m) }
                })
        };
        let places = [
            ([0., 0., 0.], 0.),
            ([1., 0., 0.], 1.),
            ([0., 1., 0.], 1.),
            ([1., 0., 1.], 0.),
        ];
        for (piece, inside) in places {
            assert_eq!(covers(piece, false), inside, "{piece:?}");
            assert_eq!(covers(piece, true), 1. - inside, "{piece:?}");
        }
    }
}
