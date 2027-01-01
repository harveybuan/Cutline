//! Pictures and sound graphs of single files, for the timeline, the bin and the source monitor.
use crate::screen::View;
use base64::Engine as _;
use filmcraft_frame::VideoFrame;
use filmcraft_media::{FrameRequest, SharedSource};
use filmcraft_project::{ClipId, ItemId};
use filmcraft_render::SourceProvider;
use filmcraft_time::Tick;
use image::{DynamicImage, RgbImage};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// Enough for a graph and a third of the work of the original rate.
const RATE: u32 = 16_000;
/// Graph columns per second of sound.
pub const COLUMNS: usize = 50;

/// Nothing for a file that is missing or still on YouTube. The engine would draw a red card there.
fn source(view: &View, item: u64) -> Result<SharedSource, String> {
    let media = view.project.item(ItemId(item)).and_then(|i| i.as_media());
    if media.is_some_and(|m| m.offline) || view.media.offline_status(ItemId(item)).is_some() {
        return Err("This file is not available.".into());
    }
    let main = view
        .media
        .source_for(&view.project, ItemId(item), &*view.services)
        .ok_or("This file is not available.")?;
    Ok(own(view, ItemId(item), main))
}
type Shelf = HashMap<ItemId, (SharedSource, SharedSource, Instant)>;
static SHELF: Mutex<Option<Shelf>> = Mutex::new(None);
/// Close the readers nobody asked for in the last minute.
pub fn tidy() {
    if let Some(shelf) = &mut *SHELF.lock().unwrap_or_else(PoisonError::into_inner) {
        shelf.retain(|_, (_, _, used)| used.elapsed() < Duration::from_secs(60));
    }
}
/// The reader the small pictures and graphs share, beside the one that plays. With one for both,
/// each small picture would send playback to another place in the file and back.
fn own(view: &View, item: ItemId, main: SharedSource) -> SharedSource {
    // Proxies are light enough to share.
    if view.media.use_proxies() {
        return main;
    }
    let mut shelf = SHELF.lock().unwrap_or_else(PoisonError::into_inner);
    let shelf = shelf.get_or_insert_default();
    if let Some((of, copy, used)) = shelf.get_mut(&item)
        && Arc::ptr_eq(of, &main)
    {
        *used = Instant::now();
        return copy.clone();
    }
    let copy = view
        .media
        .full_res_provider(view.project.clone(), view.services.clone())
        .own_sources()
        .source(item)
        .unwrap_or_else(|| main.clone());
    shelf.insert(item, (main, copy.clone(), Instant::now()));
    copy
}
/// The loudest sample of each column as a byte, over all channels.
pub fn graph(view: &View, item: u64) -> Result<Value, String> {
    let source = source(view, item)?;
    let seconds = source.info().duration.seconds();
    let step = RATE as usize / COLUMNS;
    let total = ((seconds * COLUMNS as f64).ceil() as usize).min(86_400 * COLUMNS);
    let mut columns = Vec::with_capacity(total);
    while columns.len() < total {
        let n = (total - columns.len()).min(COLUMNS * 10);
        let sound = source
            .audio((columns.len() * step) as i64, n * step, RATE)
            .map_err(|e| e.to_string())?;
        for i in 0..n {
            let loudest = sound
                .channels
                .iter()
                .flat_map(|c| c.iter().skip(i * step).take(step))
                .fold(0f32, |top, s| top.max(s.abs()));
            columns.push((loudest.min(1.) * 255.) as u8);
        }
    }
    Ok(
        json!({"perSecond": COLUMNS, "data": base64::engine::general_purpose::STANDARD.encode(columns)}),
    )
}
/// Where an item begins in its file. Only a subclip begins later than the file.
pub fn begins(view: &View, item: u64) -> Tick {
    let found = view.project.resolve_media(ItemId(item));
    found
        .and_then(|(_, _, range)| range)
        .map_or(Tick::ZERO, |range| range.start)
}
/// One picture of a file, at least `width` wide where the file has that much, as a data address.
pub fn picture(view: &View, item: u64, at: Tick, width: usize) -> Result<Value, String> {
    if view.project.sequence(ItemId(item)).is_some() {
        let view = View {
            sequence: ItemId(item),
            project: view.project.clone(),
            media: view.media.clone(),
            services: view.services.clone(),
            ..*view
        };
        return still(&view.without_waiting(), at, width);
    }
    shown(&source(view, item)?, at, width)
}
/// The same for a file that is not in the project, for looking through folders.
pub fn picture_of_file(view: &View, path: &str, at: Tick, width: usize) -> Result<Value, String> {
    let source = view
        .media
        .open_file(path, &*view.services)
        .map_err(|e| e.to_string())?;
    shown(&source, at, width)
}
fn shown(source: &SharedSource, at: Tick, width: usize) -> Result<Value, String> {
    // Asked for a frame, some sound files would count as damaged from then on.
    if source.info().video.is_none() {
        return Err("This file has no picture.".into());
    }
    // No decoder has to be kept warm for it.
    let read = || source.video_frame(FrameRequest::full(at));
    let frame = filmcraft_media::cancel::with_background(true, read).map_err(|e| e.to_string())?;
    let (full, _, _) = frame.to_linear_f32_decimated(64);
    let less = (full * 64 / width.max(16)).max(1);
    let (w, h, linear) = frame.to_linear_f32_decimated(less);
    // Alpha is premultiplied, so leaving it out shows the picture over black.
    jpeg(
        w,
        h,
        linear
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]].map(srgb))
            .collect(),
    )
}
fn sources_of(view: &View) -> impl SourceProvider + use<> {
    let view = view.clone();
    let pool = view
        .media
        .provider(view.project.clone(), view.services.clone());
    move |item: ItemId| -> Option<SharedSource> {
        let main = pool.source(item)?;
        let media = view.project.resolve_media(item).map(|m| m.0);
        Some(match media {
            Some(media) if !main.is_offline_slate() => own(&view, media, main),
            _ => main,
        })
    }
}
/// Which file a clip shows at a moment of the edit, and where in it. Nothing when it is not there
/// then.
pub fn moment_of(view: &View, clip: ClipId, at: Tick) -> Result<(ItemId, Tick), String> {
    let sequence = view.project.sequence(view.sequence);
    let found = sequence.and_then(|q| q.find_item(clip));
    let (_, item) = found.ok_or("That clip is gone.")?;
    if at < item.start || at >= item.end() {
        return Err("The clip is not at this moment. Move the playhead onto it.".into());
    }
    Ok((item.item, shown_at(view, item, at)))
}
/// The moment of the file a clip shows, as the renderer asks for it. A reversed clip's own time is
/// just before its frame ends, and some readers would take the next frame for it.
pub fn shown_at(view: &View, item: &filmcraft_project::TrackItem, at: Tick) -> Tick {
    let time = item.source_time_at(at);
    let rate = view.project.item_rate(item.item);
    if !item.reverse || item.frame_hold.is_some() || rate.frame_duration().0 <= 0 {
        return time;
    }
    let start = rate.tick_of(rate.frame_at(time));
    start.clamp(item.source_in.min(time), time)
}
/// A frame of a file as it is, without any effect.
pub fn frame_of(view: &View, item: ItemId, time: Tick) -> Result<Arc<VideoFrame>, String> {
    let pool = view
        .media
        .provider(view.project.clone(), view.services.clone());
    let source = pool.source(item).ok_or("This clip has no file.")?;
    if source.info().video.is_none() || source.is_offline_slate() {
        return Err("This clip has no picture.".into());
    }
    let read = || source.video_frame(FrameRequest::full(time));
    filmcraft_media::cancel::with_background(true, read).map_err(|e| e.to_string())
}
/// The edit itself at a time, for agents.
pub fn still(view: &View, at: Tick, width: usize) -> Result<Value, String> {
    let full = view
        .project
        .sequence(view.sequence)
        .ok_or("There is no sequence yet.")?
        .settings
        .width;
    let scale = (width as f32 / full.max(1) as f32).clamp(0.05, 1.);
    let (w, h, rgba) = crate::screen::draw(None, view, at, scale, false, &sources_of(view));
    jpeg(
        w,
        h,
        rgba.chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect(),
    )
}
pub fn jpeg(w: usize, h: usize, rgb: Vec<u8>) -> Result<Value, String> {
    let picture =
        RgbImage::from_raw(w as u32, h as u32, rgb).ok_or("The picture is incomplete.")?;
    let mut file = std::io::Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(picture)
        .write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(
            &mut file, 82,
        ))
        .map_err(|e| e.to_string())?;
    let data = base64::engine::general_purpose::STANDARD.encode(file.into_inner());
    Ok(json!({"width": w, "height": h, "url": format!("data:image/jpeg;base64,{data}")}))
}
pub fn srgb(x: f32) -> u8 {
    let x = x.clamp(0., 1.);
    let y = if x <= 0.003_130_8 {
        12.92 * x
    } else {
        1.055 * x.powf(1. / 2.4) - 0.055
    };
    (y * 255. + 0.5) as u8
}
