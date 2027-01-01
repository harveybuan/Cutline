//! Turns the picture of a clip into shapes: layers of a graphic that stay sharp at any size, or an
//! SVG file. The tracing is that of craft-trace, which needs no model.
mod flat;
mod layers;
mod outline;
mod sheer;
mod svg;

use crate::screen::View;
use craft_trace::{Method, Mode, Palette, Raster, TraceError, TraceParams};
use filmcraft_engine::{EngineError, Session};
use filmcraft_media::MediaKind;
use filmcraft_project::{
    ClipId, EffectInstance, ItemId, ItemKind, ParamValue, Project, Sequence, TrackItem, TrackKind,
};
use filmcraft_render::{Image, RenderOptions};
use filmcraft_time::Tick;
use kurbo::BezPath;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

pub const REQUESTS: [&str; 3] = ["shapes.trace", "shapes.make", "shapes.save"];
/// Whether a request has changed the edit when it answers.
pub fn changes(method: &str) -> bool {
    method == "shapes.make"
}
const GONE: &str = "That clip is gone.";
const PICTURE: &str = "This clip has no picture.";
/// Larger pictures are made smaller first. The shapes do not get better from there on.
const MOST_PIXELS: f64 = 4_000_000.;
/// Corners and ends of curves of all shapes together. More is a photograph nobody can edit.
const MOST_ANCHORS: usize = 60_000;
/// How long a frame of a moving clip stands as shapes.
const SECONDS: f64 = 5.;

/// One closed shape with its holes, in the clip's own pixels. Later ones lie above.
#[derive(Clone)]
pub struct Shape {
    color: [u8; 3],
    /// How much of it is there, 255 for all.
    there: u8,
    path: BezPath,
    /// Pixels it was made from.
    size: f64,
}
struct Traced {
    shapes: Vec<Shape>,
    /// Of the picture, in the pixels shapes are in.
    size: (u32, u32),
}

/// What is asked for, and the clip as it is now.
struct Asked {
    view: View,
    epoch: u64,
    clip: ClipId,
    at: Tick,
    item: TrackItem,
    params: TraceParams,
    /// Leave the colour around the picture's edge out.
    alone: bool,
    /// Few flat colours are expected.
    logo: bool,
}
fn lock<T>(what: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}
/// An effect that looks at another track, which a clip by itself does not have.
pub fn other_track(item: &TrackItem) -> Option<&'static str> {
    let on = item.effects.iter().filter(|e| e.enabled);
    let mut found = on.filter_map(|e| {
        // The first choice means none.
        let chosen = |id: &str| {
            let chosen = e.param(id).map(|p| &p.value);
            matches!(chosen, Some(ParamValue::Choice(n)) if *n > 0)
        };
        let looks = match e.effect.as_str() {
            "track_matte" => chosen("matte"),
            _ => chosen("layer"),
        };
        looks.then(|| e.def().map(|d| d.name)).flatten()
    });
    found.next()
}
fn options(params: &Value) -> Result<TraceParams, String> {
    let colors = params["colors"].as_u64();
    if colors.is_some_and(|n| !(2..=64).contains(&n)) {
        return Err("colors must be from 2 to 64.".into());
    }
    let detail = params["detail"].as_f64().unwrap_or(50.);
    if !(0. ..=100.).contains(&detail) {
        return Err("detail must be from 0 to 100.".into());
    }
    // From 400 pixels for the coarsest to 1 for the finest.
    let noise = (400f64.powf(1. - detail / 100.)).round() as u32;
    let all = TraceParams {
        paths: 40. + detail / 2.,
        noise,
        method: Method::Overlapping,
        ..TraceParams::default()
    };
    Ok(match params["kind"].as_str().unwrap_or("logo") {
        // Flat colours: as many as there are, unless a number is given. This is for a picture that
        // has more than `flat` can take.
        "logo" => TraceParams {
            mode: Mode::Color,
            palette: colors.map_or(Palette::Automatic, |_| Palette::Limited),
            colors: colors.unwrap_or(16) as u32,
            color_detail: 85.,
            corners: 75.,
            snap_curves_to_lines: true,
            shapes: true,
            ..all
        },
        "picture" => TraceParams {
            mode: Mode::Color,
            palette: Palette::Limited,
            colors: colors.unwrap_or(12) as u32,
            corners: 50.,
            noise: noise * 4,
            ..all
        },
        "ink" => TraceParams {
            mode: Mode::BlackAndWhite,
            ignore_white: true,
            ..all
        },
        _ => return Err("kind must be logo, picture or ink.".into()),
    })
}
impl Asked {
    fn of(session: &Mutex<Session>, params: &Value) -> Result<Self, String> {
        let (view, epoch) = {
            let s = lock(session);
            (View::of(&s), s.document_epoch)
        };
        let view = view.ok_or("There is no sequence yet.")?;
        let clip = ClipId(params["clip"].as_u64().ok_or("clip is required.")?);
        let q = view.project.sequence(view.sequence).ok_or(GONE)?;
        let (track, item) = q.find_item(clip).ok_or(GONE)?;
        let track = q.track(track).ok_or(GONE)?;
        if track.kind != TrackKind::Video {
            return Err(PICTURE.into());
        }
        let at = params["seconds"].as_f64().filter(|n| n.is_finite());
        let at = at.map_or(item.start, Tick::from_seconds_f64);
        let at = q.settings.frame_rate.snap(at);
        if at < item.start || at >= item.end() {
            return Err("The clip is not at this moment. Move the playhead onto it.".into());
        }
        if let Some(name) = other_track(item) {
            return Err(format!(
                "{name} needs another track. Turn it off for this clip first."
            ));
        }
        let logo = params["kind"].as_str().unwrap_or("logo") == "logo";
        crate::exports::complete(&lock(session), &[item.item])?;
        let (item, params, alone) = (item.clone(), options(params)?, params["alone"] == true);
        Ok(Self {
            view,
            epoch,
            clip,
            at,
            item,
            params,
            alone,
            logo,
        })
    }
    fn source(&self) -> Option<&ItemKind> {
        let mut item = self.view.project.item(self.item.item)?;
        for _ in 0..16 {
            match &item.kind {
                ItemKind::Subclip { parent, .. } => item = self.view.project.item(*parent)?,
                kind => return Some(kind),
            }
        }
        None
    }
    /// It looks the same for as long as it lasts, apart from where it is.
    fn still(&self) -> bool {
        match self.source() {
            Some(ItemKind::Media(m)) => m.info.kind == MediaKind::Still,
            Some(ItemKind::Graphic { .. }) => true,
            _ => false,
        }
    }
    /// Size of the clip's own picture, in square pixels of the edit.
    fn size(&self) -> Result<((u32, u32), f64), String> {
        let (project, item) = (&self.view.project, self.item.item);
        let (w, h) = project.source_size(item).ok_or(PICTURE)?;
        let q = project.sequence(self.view.sequence).ok_or(GONE)?;
        let ratio = filmcraft_project::par_ratio;
        let wide = project.source_par(item).map_or(1., |par| {
            ratio(par) / ratio(filmcraft_project::sane_par(q.settings.par))
        });
        let w = (f64::from(w) * wide).round().max(1.) as u32;
        Ok(((w, h), wide))
    }
    /// The clip's own picture with its effects and masks, but where it lies in itself.
    fn picture(&self, size: (u32, u32)) -> Result<Image, String> {
        if matches!(
            self.source(),
            None | Some(ItemKind::AdjustmentLayer { .. } | ItemKind::Script(_))
        ) {
            return Err(PICTURE.into());
        }
        let mut project = (*self.view.project).clone();
        let id = self.view.sequence;
        let q = project.sequence_mut(id).ok_or(GONE)?;
        (q.settings.width, q.settings.height) = size;
        // Shapes have the colours of an ordinary screen.
        q.settings.color = filmcraft_project::SequenceSettings::default().color;
        only(q, self.clip);
        let (_, item) = q.find_item_mut(self.clip).ok_or(GONE)?;
        item.scale_to_frame = false;
        let plain = filmcraft_project::effect::intrinsic_video();
        let plain = plain.into_iter().find(|e| e.effect == "motion");
        if let (Some(on), Some(plain)) = (item.effect_mut("motion"), plain) {
            *on = plain;
        }
        let pixels = f64::from(size.0) * f64::from(size.1);
        let options = RenderOptions {
            scale: (MOST_PIXELS / pixels).sqrt().min(1.) as f32,
            ..RenderOptions::default()
        };
        let project = Arc::new(project);
        let services = self.view.services.clone();
        let sources = self.view.media.full_res_provider(project.clone(), services);
        let sources = sources.recording();
        let made =
            filmcraft_render::render_clip(&project, id, self.clip, self.at, options, &sources);
        if !sources.offline_used().is_empty() {
            return Err("The file of this clip is not available.".into());
        }
        made.ok_or(PICTURE.into())
    }
}
/// Leaves one clip in a sequence.
pub fn only(q: &mut Sequence, clip: ClipId) {
    for track in q.all_tracks_mut() {
        track.items.retain(|i| i.id == clip);
        track.transitions.clear();
        track.enabled |= !track.items.is_empty();
    }
    q.caption_tracks.clear();
}
/// As files have it: ordinary colours, not multiplied with how much is there.
fn straight(image: &Image) -> Vec<u8> {
    let pixel = |p: &[f32]| {
        let there = p[3].clamp(0., 1.);
        let color = |v: f32| crate::media::srgb(if there > 0. { v / there } else { 0. });
        let there = (there * 255. + 0.5) as u8;
        [color(p[0]), color(p[1]), color(p[2]), there]
    };
    image.px.chunks_exact(4).flat_map(pixel).collect()
}
/// The colour most of the picture's edge has, if it is a colour around it at all.
fn around(picture: &Raster) -> Option<[u8; 3]> {
    let (w, h) = (picture.width, picture.height);
    let sides = (0..w).flat_map(|x| [(x, 0), (x, h - 1)]);
    let all = sides.chain((0..h).flat_map(|y| [(0, y), (w - 1, y)]));
    let mut counts = std::collections::HashMap::<[u8; 3], (usize, [u32; 3])>::new();
    let mut count = 0;
    for (x, y) in all {
        let [r, g, b, a] = picture.pixel(x, y);
        if a < 128 {
            continue;
        }
        count += 1;
        let (n, sum) = counts.entry([r >> 4, g >> 4, b >> 4]).or_default();
        *n += 1;
        for (sum, v) in sum.iter_mut().zip([r, g, b]) {
            *sum += u32::from(v);
        }
    }
    let (n, sum) = counts.into_values().max_by_key(|c| c.0)?;
    (n * 3 > count).then(|| sum.map(|v| (v / n as u32) as u8))
}
/// Shapes of a picture with any number of colours.
fn toned(
    picture: &Raster,
    wanted: &TraceParams,
    around: Option<[u8; 3]>,
) -> Result<Vec<Shape>, TraceError> {
    let mut params = wanted.clone();
    if let Some(color) = around {
        params.ignore_white = true;
        params.ignore_background = true;
        params.ignore_color = Some(svg::hex(color));
    }
    let found = craft_trace::trace_within(picture, &params, MOST_ANCHORS)?;
    let all = found.paths.into_iter().map(|p| Shape {
        color: p.color,
        there: 255,
        path: p.path.to_bezpath(),
        size: p.pixels as f64,
    });
    Ok(all.filter(|s| !s.path.elements().is_empty()).collect())
}
fn trace(asked: &Asked) -> Result<Traced, String> {
    let (size, _) = asked.size()?;
    let image = asked.picture(size)?;
    let text = |e: TraceError| match e {
        TraceError::TooComplex { .. } => {
            "This picture has too many details. Choose fewer colours or less detail.".to_owned()
        }
        other => other.to_string(),
    };
    let (w, h) = (image.w as u32, image.h as u32);
    let picture = Raster::new(w, h, straight(&image)).map_err(text)?;
    let seen = picture;
    let solid = sheer::solid(&seen);
    let picture = solid.as_ref().unwrap_or(&seen);
    let paper = around(picture).filter(|_| asked.alone);
    let found = match asked.logo {
        true => match flat::trace(picture, &asked.params, paper, MOST_ANCHORS) {
            // It has shades. The other way takes those too.
            Err(TraceError::NotFlat { .. }) => toned(picture, &asked.params, paper),
            done => done,
        },
        false => toned(picture, &asked.params, paper),
    };
    let mut found = found.map_err(text)?;
    if solid.is_some() {
        sheer::restore(&mut found, &seen);
    }
    let to_size = kurbo::Affine::scale_non_uniform(
        f64::from(size.0) / f64::from(w),
        f64::from(size.1) / f64::from(h),
    );
    let sized = |s: Shape| Shape {
        path: to_size * s.path,
        ..s
    };
    let shapes: Vec<Shape> = found.into_iter().map(sized).collect();
    if shapes.is_empty() {
        return Err("There is nothing to make shapes of in this picture.".into());
    }
    Ok(Traced { shapes, size })
}
/// The last answer, so what was looked at is not made a second time.
type Last = Option<(String, Arc<Traced>)>;
static LAST: Mutex<Last> = Mutex::new(None);
fn traced(asked: &Asked) -> Result<Arc<Traced>, String> {
    let key = format!(
        "{} {} {} {} {} {} {:?}",
        asked.epoch,
        asked.view.revision,
        asked.clip.0,
        asked.at.0,
        asked.alone,
        asked.logo,
        asked.params
    );
    if let Some((of, last)) = &*lock(&LAST)
        && *of == key
    {
        return Ok(last.clone());
    }
    let made = Arc::new(trace(asked)?);
    *lock(&LAST) = Some((key, made.clone()));
    Ok(made)
}

/// The clip's own movement and opacity, for a graphic that lies exactly where its picture does.
fn moved(item: &TrackItem, wide: f64) -> Vec<EffectInstance> {
    let own = |e: &&EffectInstance| e.def().is_some_and(|d| d.intrinsic);
    let mut all: Vec<EffectInstance> = item.effects.iter().filter(own).cloned().collect();
    for e in &mut all {
        // The masks are in the shapes.
        e.masks.clear();
        let Some(anchor) = e.params.get_mut("anchor") else {
            continue;
        };
        let keys = anchor.keyframes.iter_mut().map(|k| &mut k.value);
        for value in keys.chain([&mut anchor.value]) {
            if let ParamValue::Vec2(v) = value {
                v.x *= wide;
            }
        }
    }
    all
}
/// Puts the shapes in the edit, as one undo step: a still gives its place to them, and a frame of
/// a moving clip gets them above it.
fn make(session: &Mutex<Session>, asked: &Asked, traced: &Traced) -> Result<Value, String> {
    let (_, wide) = asked.size()?;
    let (effects, dropped) = layers::of(&traced.shapes);
    let (count, still) = (effects.len(), asked.still());
    let name = format!("{} shapes", asked.item.name);
    let mut s = lock(session);
    // It took a while, and this thread is not the only one.
    let now = s.project.sequence(asked.view.sequence);
    let now = now.and_then(|q| q.find_item(asked.clip)).map(|f| f.1);
    if s.document_epoch != asked.epoch || now != Some(&asked.item) {
        return Err("The clip was changed meanwhile. Try again.".into());
    }
    let (id, size) = (asked.view.sequence, traced.size);
    let place = |project: &mut Project| -> Result<ClipId, EngineError> {
        let gone = || EngineError::Other(GONE.into());
        let rate = project.sequence(id).ok_or_else(gone)?.settings.frame_rate;
        let label = asked.item.label;
        let kind = ItemKind::Graphic {
            width: size.0,
            height: size.1,
            rate,
        };
        let item = project.add_item(&name, label, kind, None);
        let mut shown = TrackItem {
            item,
            // In its place it stays what the user called it.
            name: if still {
                asked.item.name.clone()
            } else {
                name.clone()
            },
            effects: moved(&asked.item, wide),
            graphic: None,
            multicam: None,
            field_options: None,
            time_interpolation: Default::default(),
            ..asked.item.clone()
        };
        shown.effects.extend(effects);
        filmcraft_project::graphic::ensure_layer_uids(&mut shown.effects);
        if still {
            crate::kept_clip::replace(project, id, asked.clip, shown)?;
            return Ok(asked.clip);
        }
        // The rest of the clip from this moment on, as if it was cut there. So it goes on moving.
        let length = Tick::from_seconds_f64(SECONDS).min(asked.item.end() - asked.at);
        let of_file = |t: Tick| Tick((t.0 as f64 * shown.speed.abs()).round() as i64);
        let skipped = asked.at - asked.item.start;
        let skipped = if shown.reverse {
            asked.item.duration - skipped - length
        } else {
            skipped
        };
        let from = shown.source_in + of_file(skipped);
        (shown.start, shown.duration) = (asked.at, length);
        // A graphic is an hour long, and a file can be longer.
        shown.source_in = Tick::ZERO;
        shown.frame_hold = shown.frame_hold.map(|t| t - from);
        for param in shown.effects.iter_mut().flat_map(|e| e.params.values_mut()) {
            for key in &mut param.keyframes {
                key.time = key.time - from;
            }
        }
        (shown.link, shown.group) = (None, None);
        shown.markers.clear();
        above(project, id, asked.clip, shown)
    };
    let clip = s
        .edit("Vectorize", |project, state| {
            let clip = place(project)?;
            state.selection = vec![clip];
            Ok(clip)
        })
        .map_err(|e| e.to_string())?;
    Ok(json!({"clip": clip.0, "layers": count, "dropped": dropped, "replaced": still}))
}
/// Puts a clip on the first free track above another one, or on a new one.
fn above(
    project: &mut Project,
    sequence: ItemId,
    under: ClipId,
    mut clip: TrackItem,
) -> Result<ClipId, EngineError> {
    let gone = || EngineError::Other(GONE.into());
    clip.id = ClipId(project.alloc_id());
    let track = filmcraft_project::TrackId(project.alloc_id());
    let q = project.sequence_mut(sequence).ok_or_else(gone)?;
    let holds = |t: &filmcraft_project::Track| t.item(under).is_some();
    let first = q.video_tracks.iter().position(holds).ok_or_else(gone)? + 1;
    // Above whatever else is there then, as it would be hidden otherwise.
    let taken = |t: &filmcraft_project::Track| {
        t.locked || t.items.iter().any(|i| i.range().overlaps(&clip.range()))
    };
    let top = q
        .video_tracks
        .iter()
        .rposition(|t| t.items.iter().any(|i| i.range().overlaps(&clip.range())));
    let first = first.max(top.map_or(0, |t| t + 1));
    let free = (first..q.video_tracks.len()).find(|i| !taken(&q.video_tracks[*i]));
    let index = free.unwrap_or_else(|| {
        let name = format!("Video {}", q.video_tracks.len() + 1);
        let new = filmcraft_project::Track::new(track, TrackKind::Video, name);
        q.video_tracks.push(new);
        q.video_tracks.len() - 1
    });
    let id = clip.id;
    q.video_tracks[index].items.push(clip);
    q.video_tracks[index].sort();
    q.check().map_err(EngineError::Other)?;
    Ok(id)
}
/// Written beside its place first, so a file of that name is always a whole one.
fn save(path: &Path, text: &str, free: impl Fn() -> Result<(), String>) -> Result<(), String> {
    use std::io::Write;
    let why = |e: std::io::Error| format!("The file could not be written: {e}");
    let name = path.file_name().ok_or("Choose where to save the file.")?;
    let part = path.with_file_name(format!(
        ".{}.{}",
        name.to_string_lossy(),
        std::process::id()
    ));
    // Never into something that is there, or through a link.
    let mut new = std::fs::File::create_new(&part).map_err(why)?;
    let done = new.write_all(text.as_bytes()).map_err(why);
    // Making the shapes took a while.
    let done = done.and_then(|()| free());
    let done = done.and_then(|()| std::fs::rename(&part, path).map_err(why));
    if done.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    done
}

pub fn ask(method: &str, session: &Mutex<Session>, params: &Value) -> Result<Value, String> {
    let asked = Asked::of(session, params)?;
    if method == "shapes.make" {
        let q = asked.view.project.sequence(asked.view.sequence);
        let track = q.and_then(|q| q.track(q.find_item(asked.clip)?.0));
        if asked.still() && track.is_some_and(|t| t.locked) {
            return Err("The track of this clip is locked.".into());
        }
    }
    let target = params["path"].as_str().map(crate::exports::whole_path);
    let free = || {
        let path = Path::new(target.as_deref().ok_or("Choose where to save the file.")?);
        let svg = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("svg"));
        if !svg {
            return Err("The name must end in .svg.".into());
        }
        crate::exports::free_to_write(&lock(session), path, &params["agreed"])
    };
    if method == "shapes.save" {
        free()?;
    }
    let traced = traced(&asked)?;
    match method {
        "shapes.make" => make(session, &asked, &traced),
        "shapes.save" => {
            let path = target.as_deref().unwrap_or_default();
            let text = svg::write(&traced.shapes, traced.size);
            save(Path::new(path), &text, free)?;
            Ok(json!({"path": path, "shapes": traced.shapes.len()}))
        }
        _ => {
            let mut colors: Vec<[u8; 3]> = traced.shapes.iter().map(|s| s.color).collect();
            colors.sort_unstable();
            colors.dedup();
            let (effects, dropped) = layers::of(&traced.shapes);
            Ok(json!({
                "svg": svg::write(&traced.shapes, traced.size),
                "width": traced.size.0, "height": traced.size.1,
                "shapes": traced.shapes.len(), "layers": effects.len(), "dropped": dropped,
                "colors": colors.into_iter().map(svg::hex).collect::<Vec<_>>(),
                "still": asked.still(),
            }))
        }
    }
}
