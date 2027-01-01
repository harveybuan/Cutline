//! What goes along with an object: a title beside it, or the clip itself, so the object stays in
//! the middle. Both read where the masks are, so they go with whatever moved those.
use super::PICTURE;
use super::follow::{Group, frames_of};
use super::keys::{area_and_middle, few, replace};
use crate::screen::View;
use filmcraft_engine::{EngineError, Session};
use filmcraft_geom::{Affine, Vec2};
use filmcraft_project::{
    ClipId, ItemId, Keyframe, Param, ParamValue, Sequence, TrackItem, TrackKind,
};
use filmcraft_time::Tick;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, PoisonError};

/// Seconds over which movement is evened out: a title keeps close, a camera is calm.
const CLOSE: f64 = 0.04;
const CALM: f64 = 0.35;
const GONE: &str = "That clip is gone.";

/// Where the object is in the picture of the edit, and how large.
#[derive(Clone, Copy)]
struct Place {
    middle: Vec2,
    wide: f64,
}
struct Asked {
    view: View,
    clip: ClipId,
    group: Group,
    at: Tick,
    epoch: u64,
}
impl Asked {
    /// In the open sequence, or in the one that is given: another may have been opened meanwhile.
    fn of(
        session: &Arc<Mutex<Session>>,
        params: &Value,
        sequence: Option<ItemId>,
    ) -> Result<Self, String> {
        let s = session.lock().unwrap_or_else(PoisonError::into_inner);
        let mut view = View::of(&s).ok_or("There is no sequence yet.")?;
        view.sequence = sequence.unwrap_or(view.sequence);
        let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
        let q = view.project.sequence(view.sequence);
        let (_, item) = q.and_then(|q| q.find_item(clip)).ok_or(GONE)?;
        let group = Group::of(item, params)?;
        let moves = item.effects.get(group.effect).is_some_and(|e| {
            let mut all = group.masks.iter().filter_map(|i| e.masks.get(*i));
            all.any(|m| m.path.is_animated())
        });
        if !moves {
            return Err("This mask does not move yet. Follow its object first.".into());
        }
        let at = params["seconds"].as_f64().filter(|n| n.is_finite());
        let at = at.map_or(item.start, Tick::from_seconds_f64);
        Ok(Self {
            view,
            clip,
            group,
            at,
            epoch: s.document_epoch,
        })
    }
    fn sequence(&self) -> Result<&Sequence, String> {
        let q = self.view.project.sequence(self.view.sequence);
        q.ok_or("There is no sequence yet.".into())
    }
    fn item(&self) -> Result<&TrackItem, String> {
        Ok(self.sequence()?.find_item(self.clip).ok_or(GONE)?.1)
    }
    /// Where the object is at a moment of the edit, or nothing when it is not seen. `placed` is the
    /// clip it is in, which may have been moved for this.
    fn place(&self, placed: &TrackItem, at: Tick) -> Result<Option<Place>, String> {
        let project = &self.view.project;
        let src = project.source_size(placed.item).ok_or(PICTURE)?;
        let time = placed.effect_time_at(at);
        let size = (f64::from(src.0), f64::from(src.1));
        let all = self.group.there(placed, time, size);
        let Some((area, middle)) = area_and_middle(&all) else {
            return Ok(None);
        };
        let par = project.source_par(placed.item);
        let m = filmcraft_render::layer_matrix(project, self.sequence()?, placed, src, par, time);
        let grown = (m.a * m.d - m.b * m.c).abs();
        Ok(Some(Place {
            middle: m.apply(middle),
            wide: (area * grown).sqrt(),
        }))
    }
}

/// Fills the time it was not seen: on a straight way between, and still at both ends.
fn filled(all: &[Option<Place>]) -> Option<Vec<Place>> {
    let places = all.iter().enumerate();
    let seen: Vec<(usize, Place)> = places.filter_map(|(i, p)| p.map(|p| (i, p))).collect();
    let (first, last) = (seen.first()?, seen.last()?);
    let at = |i: usize| {
        if i <= first.0 {
            return first.1;
        }
        if i >= last.0 {
            return last.1;
        }
        let next = seen.partition_point(|s| s.0 < i);
        let (a, b) = (seen[next - 1], seen[next]);
        let part = (i - a.0) as f64 / (b.0 - a.0) as f64;
        Place {
            middle: a.1.middle + (b.1.middle - a.1.middle) * part,
            wide: a.1.wide + (b.1.wide - a.1.wide) * part,
        }
    };
    Some((0..all.len()).map(at).collect())
}
/// Evens out over about `wide` frames to each side. Even movement stays as it is, also at the ends.
fn calm(all: &[f64], wide: f64) -> Vec<f64> {
    let reach = (wide * 3.).ceil() as i64;
    let last = all.len() as i64 - 1;
    // Past an end it goes on the way it came, turned round.
    let at = |i: i64| {
        if i < 0 {
            2. * all[0] - all[(-i).min(last) as usize]
        } else if i > last {
            2. * all[last as usize] - all[(2 * last - i).max(0) as usize]
        } else {
            all[i as usize]
        }
    };
    let weight = |d: i64| (-0.5 * (d as f64 / wide.max(1e-6)).powi(2)).exp();
    let whole: f64 = (-reach..=reach).map(weight).sum();
    let even = |i: i64| (-reach..=reach).map(|d| at(i + d) * weight(d)).sum::<f64>() / whole;
    (0..=last).map(even).collect()
}

/// Writes places, and sizes where there are some, as few keyframes of Motion and one undo step.
fn write(
    session: &Arc<Mutex<Session>>,
    asked: &Asked,
    clip: ClipId,
    label: &str,
    moments: Vec<(Tick, Vec2, Option<f64>)>,
) -> Result<usize, String> {
    let mut all = moments;
    let count = all.len();
    all.sort_by_key(|m| m.0);
    all.dedup_by_key(|m| m.0);
    if all.len() < 2 && count > 1 {
        return Err("This clip is held together with its effects, so it cannot move.".into());
    }
    let times: Vec<Tick> = all.iter().map(|m| m.0).collect();
    let round = |v: f64| (v * 100.).round() / 100.;
    let places: Vec<Vec<f64>> = all.iter().map(|m| vec![m.1.x, m.1.y]).collect();
    let position = few(&times, &places, 0.4).into_iter().map(|i| {
        let to = Vec2::new(round(places[i][0]), round(places[i][1]));
        Keyframe::new(times[i], ParamValue::Vec2(to))
    });
    let position: Vec<Keyframe> = position.collect();
    let sizes: Option<Vec<Vec<f64>>> = all.iter().map(|m| m.2.map(|s| vec![s])).collect();
    let scale: Option<Vec<Keyframe>> = sizes.map(|sizes| {
        let needed = few(&times, &sizes, 0.1).into_iter();
        let key = |i: usize| Keyframe::new(times[i], ParamValue::Float(round(sizes[i][0])));
        needed.map(key).collect()
    });
    let count = position.len();
    let mut s = session.lock().unwrap_or_else(PoisonError::into_inner);
    // It was read a moment ago, and this thread is not the only one.
    if s.render_revision() != asked.view.revision || s.document_epoch != asked.epoch {
        return Err("The edit was changed meanwhile. Try again.".into());
    }
    let sequence = asked.view.sequence;
    s.edit(label, |project, _| {
        let gone = || EngineError::Other(GONE.into());
        let q = project.sequence_mut(sequence).ok_or_else(gone)?;
        let (track, _) = q.find_item(clip).ok_or_else(gone)?;
        let track = q.track(track).ok_or_else(gone)?;
        if track.locked {
            return Err(EngineError::Other(format!("{} is locked.", track.name)));
        }
        let (_, item) = q.find_item_mut(clip).ok_or_else(gone)?;
        let on = item.effect_mut("motion").ok_or_else(gone)?;
        on.enabled = true;
        let mut put = |id: &str, made: Vec<Keyframe>| {
            let first = made[0].value.clone();
            let param = on.params.entry(id.to_owned());
            let param = param.or_insert_with(|| Param::new(first));
            replace(param, made, None);
        };
        put("position", position);
        if let Some(scale) = scale {
            put("scale", scale);
        }
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    Ok(count)
}

/// Another clip keeps the place it has beside the object now.
pub fn attach(session: &Arc<Mutex<Session>>, params: &Value) -> Result<Value, String> {
    let asked = Asked::of(session, params, None)?;
    let to = ClipId(params["to"].as_u64().ok_or("to is required.")?);
    if to == asked.clip {
        return Err("A clip cannot go along with itself.".into());
    }
    let sizes = params["size"].as_bool().unwrap_or(false);
    let (q, object) = (asked.sequence()?, asked.item()?);
    let (track, title) = q.find_item(to).ok_or(GONE)?;
    if q.track(track).is_none_or(|t| t.kind != TrackKind::Video) {
        return Err("Only a title or a clip with a picture can go along.".into());
    }
    let (step, count) = frames_of(&asked.view, title)?;
    let both = |at: &Tick| *at >= object.start && *at < object.end();
    let moments = (0..count).map(|i| title.start + Tick(step.0 * i as i64));
    let moments: Vec<Tick> = moments.filter(both).collect();
    let Some(last) = moments.last() else {
        return Err("Both clips must be there at the same time.".into());
    };
    let places = moments.iter().map(|at| asked.place(object, *at));
    let places: Vec<Option<Place>> = places.collect::<Result<_, _>>()?;
    // Where the title is now counts, so the object has to be there now too.
    let now = moments.partition_point(|m| *m <= asked.at);
    let here = now > 0 && asked.at < *last + step;
    let now = now.saturating_sub(1);
    if !here || places[now].is_none() {
        return Err(
            "Move the playhead to where both the object and the title are in the picture.".into(),
        );
    }
    let places = filled(&places).ok_or("The object is nowhere in the picture.")?;
    let wide = CLOSE / step.seconds();
    let along = |part: fn(&Place) -> f64| calm(&places.iter().map(part).collect::<Vec<_>>(), wide);
    let (x, y) = (along(|p| p.middle.x), along(|p| p.middle.y));
    let size = along(|p| p.wide);
    let time = title.effect_time_at(moments[now]);
    let on = title.effect("motion");
    let middle = Vec2::new(
        f64::from(q.settings.width) / 2.,
        f64::from(q.settings.height) / 2.,
    );
    let position = on.map(|m| m.vec2_at("position", time));
    let position = position.filter(|p| p.x.is_finite()).unwrap_or(middle);
    let scale = on.map_or(100., |m| m.f64_at("scale", time));
    let from = position - Vec2::new(x[now], y[now]);
    let values = moments.iter().enumerate().map(|(i, at)| {
        let grown = if sizes {
            (size[i] / size[now].max(1e-6)).clamp(0.05, 20.)
        } else {
            1.
        };
        let place = Vec2::new(x[i], y[i]) + from * grown;
        (
            title.effect_time_at(*at),
            place,
            sizes.then_some(scale * grown),
        )
    });
    let keys = write(session, &asked, to, "Attach to object", values.collect())?;
    Ok(json!({"clip": to.0, "keyframes": keys}))
}

/// How close to go in. At 1 the clip just fills the picture.
pub fn zoom_of(value: &Value) -> Result<f64, String> {
    let zoom = value.as_f64().unwrap_or(1.4);
    let fits = (1. ..=8.).contains(&zoom);
    fits.then_some(zoom)
        .ok_or("zoom must be from 1 to 8.".into())
}
/// Two sizes at once cannot be worked with.
pub fn is_uniform(item: &TrackItem) -> Result<(), String> {
    let uniform = item.effect("motion").ok_or(GONE)?.param("uniform_scale");
    if uniform.and_then(|p| p.value.as_bool()) == Some(false) {
        return Err("Turn on uniform scale in Motion first.".into());
    }
    Ok(())
}
/// The clip moves so that its object stays in the middle.
pub fn center(session: &Arc<Mutex<Session>>, params: &Value) -> Result<Value, String> {
    center_in(session, params, None)
}
pub fn center_in(
    session: &Arc<Mutex<Session>>,
    params: &Value,
    sequence: Option<ItemId>,
) -> Result<Value, String> {
    let asked = Asked::of(session, params, sequence)?;
    let zoom = zoom_of(&params["zoom"])?;
    let (q, object) = (asked.sequence()?, asked.item()?);
    let frame = Vec2::new(f64::from(q.settings.width), f64::from(q.settings.height));
    let middle = frame * 0.5;
    let src = asked.view.project.source_size(object.item).ok_or(PICTURE)?;
    let own = Vec2::new(f64::from(src.0), f64::from(src.1));
    let par = asked.view.project.source_par(object.item);
    let project = &asked.view.project;
    // The same clip in the middle and without movement, at a size in percent.
    let placed = |scale: f64| {
        let mut still = object.clone();
        if let Some(on) = still.effect_mut("motion") {
            on.enabled = true;
            let middle = Param::new(ParamValue::Vec2(middle));
            on.params.insert("position".into(), middle);
            let scale = Param::new(ParamValue::Float(scale));
            on.params.insert("scale".into(), scale);
        }
        still
    };
    is_uniform(object)?;
    let (step, count) = frames_of(&asked.view, object)?;
    let moments = (0..count).map(|i| object.start + Tick(step.0 * i as i64));
    let moments: Vec<Tick> = moments.collect();
    let matrix = |item: &TrackItem, at: Tick| -> Affine {
        filmcraft_render::layer_matrix(project, q, item, src, par, item.effect_time_at(at))
    };
    // The frame of the edit in the clip's own pixels: the box around it, if the clip is turned. As
    // long as that lies in the clip's picture, no edge is seen.
    let frame_in = |m: &Affine| -> Result<[f64; 4], String> {
        let back = m.inverse().ok_or("This clip is too small to see.")?;
        let all = [(0., 0.), (frame.x, 0.), (frame.x, frame.y), (0., frame.y)];
        let all = all.map(|(x, y)| back.apply(Vec2::new(x, y)));
        let start = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
        Ok(all.iter().fold(start, |b, p| {
            [b[0].min(p.x), b[1].min(p.y), b[2].max(p.x), b[3].max(p.y)]
        }))
    };
    let plain = placed(100.);
    let mut fills: f64 = 0.;
    for at in &moments {
        let [x0, y0, x1, y1] = frame_in(&matrix(&plain, *at))?;
        fills = fills.max((x1 - x0) / own.x).max((y1 - y0) / own.y);
    }
    let scale = (100. * fills * zoom * 100.).ceil() / 100.;
    let large = placed(scale);
    let places = moments.iter().map(|at| asked.place(&large, *at));
    let places: Vec<Option<Place>> = places.collect::<Result<_, _>>()?;
    let places = filled(&places).ok_or("The object is nowhere in the picture.")?;
    let wide = CALM / step.seconds();
    let along = |part: fn(&Place) -> f64| calm(&places.iter().map(part).collect::<Vec<_>>(), wide);
    let (x, y) = (along(|p| p.middle.x), along(|p| p.middle.y));
    // Keyframes are left out where the way between is less than half a pixel off.
    let within = |to: f64, low: f64, high: f64, whole: f64| {
        let (least, most) = (high - whole + 0.5, low - 0.5);
        if least > most {
            (low + high - whole) / 2.
        } else {
            to.clamp(least, most)
        }
    };
    let mut values = Vec::with_capacity(moments.len());
    for (i, at) in moments.iter().enumerate() {
        let m = matrix(&large, *at);
        let [x0, y0, x1, y1] = frame_in(&m)?;
        // How far the clip should move, in its own pixels, where its edges are straight.
        let ways = Affine { e: 0., f: 0., ..m };
        let back = ways.inverse().ok_or("This clip is too small to see.")?;
        let wish = back.apply(Vec2::new(middle.x - x[i], middle.y - y[i]));
        let moved = Vec2::new(within(wish.x, x0, x1, own.x), within(wish.y, y0, y1, own.y));
        let place = middle + ways.apply(moved);
        values.push((object.effect_time_at(*at), place, Some(scale)));
    }
    let label = "Keep object in the middle";
    let keys = write(session, &asked, asked.clip, label, values)?;
    Ok(json!({"clip": asked.clip.0, "keyframes": keys, "scale": scale.round()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn place(x: f64) -> Option<Place> {
        Some(Place {
            middle: Vec2::new(x, 2. * x),
            wide: 10.,
        })
    }
    #[test]
    fn what_was_not_seen_is_filled() {
        let all = [None, place(10.), None, None, place(40.), None];
        let x: Vec<f64> = filled(&all).unwrap().iter().map(|p| p.middle.x).collect();
        assert_eq!(x, [10., 10., 20., 30., 40., 40.]);
        assert!(filled(&[None, None]).is_none());
    }
    #[test]
    fn even_movement_stays_and_trembling_goes() {
        let even: Vec<f64> = (0..50).map(|i| f64::from(i) * 3.).collect();
        for (a, b) in calm(&even, 5.).iter().zip(&even) {
            assert!((a - b).abs() < 1e-6, "{a} {b}");
        }
        let trembling: Vec<f64> = (0..50).map(|i| f64::from(i % 2)).collect();
        let less = calm(&trembling, 3.);
        assert!(less[10..40].iter().all(|v| (v - 0.5).abs() < 0.01));
        assert_eq!(calm(&[4.], 3.), [4.]);
    }
    #[test]
    fn few_keyframes_are_near_enough() {
        let times: Vec<Tick> = (0..100).map(|i| Tick(i * 10)).collect();
        let line: Vec<Vec<f64>> = (0..100i32).map(|i| vec![f64::from(i) * 2.]).collect();
        assert_eq!(few(&times, &line, 0.1), [0, 99]);
        let bent: Vec<Vec<f64>> = (0..100i32)
            .map(|i| vec![f64::from((i - 50).abs())])
            .collect();
        assert_eq!(few(&times, &bent, 0.1), [0, 50, 99]);
        assert_eq!(few(&times[..1], &line[..1], 0.1), [0]);
    }
}
