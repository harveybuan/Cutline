use super::domain::{Axis, Encoder, Layer, Motion, Picture, Plan, Source, Span};
use crate::{modules::media::profile::Conversion, shared::Project};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

/// Project validation happens on the snapshot before dispatch. Resolve only
/// intersecting clips so an offline asset outside the selection cannot block it.
#[allow(clippy::too_many_arguments)]
pub(super) fn export(
    encoder: impl Encoder,
    project: &Project,
    paths: &HashMap<String, PathBuf>,
    conversions: &HashMap<String, Conversion>,
    dest: &Path,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Export cancelled.".into());
    }
    let canvas = match dest
        .extension()
        .and_then(|s| s.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("mp4") => Some((project.width, project.height)),
        Some("mp3") => None,
        _ => return Err("Choose MP4 or MP3 for export.".into()),
    };
    let last = project
        .clips
        .iter()
        .map(|c| c.start + c.duration)
        .fold(0., f64::max);
    let end = if project.end == 0. {
        last
    } else {
        project.end.min(last)
    };
    let duration = end - project.start;
    if !duration.is_finite() || duration <= 0. {
        return Err("Choose a non-empty range to export.".into());
    }
    let mut clips: Vec<_> = project.clips.iter().collect();
    // The preview uses the same stable order. Later clips win equal-track ties.
    clips.sort_by_key(|c| c.track);
    let mut layers = Vec::new();
    for clip in clips {
        let Some(span) = Span::intersect(clip.start, clip.duration, project.start, end) else {
            continue;
        };
        let source = if clip.asset_id.is_empty() {
            let Some((w, h)) = canvas else { continue };
            let rgb = clip
                .color
                .strip_prefix('#')
                .filter(|s| s.len() == 6)
                .and_then(|s| u32::from_str_radix(s, 16).ok())
                .ok_or("Invalid title color.")?;
            Source::Title {
                text: &clip.text,
                rgb,
                size: clip.font_size,
                x: clip.x * w as f64,
                y: clip.y * h as f64,
            }
        } else {
            let asset = project
                .assets
                .iter()
                .find(|a| a.id == clip.asset_id)
                .ok_or("This clip has no linked source.")?;
            let path = paths
                .get(&asset.id)
                .filter(|p| p.is_file())
                .ok_or_else(|| format!("Reconnect {} before exporting.", asset.name))?;
            let picture = canvas
                .filter(|_| asset.width > 0 && asset.height > 0 && clip.part != "audio")
                .map(|(w, h)| {
                    let scale = clip.scale
                        * (w as f64 / asset.width as f64).min(h as f64 / asset.height as f64);
                    Picture {
                        x: Axis::fit(asset.width, w, clip.x, scale),
                        y: Axis::fit(asset.height, h, clip.y, scale),
                    }
                });
            let sound = asset.has_audio && clip.volume > 0. && clip.part != "video";
            if !sound && picture.is_none() {
                continue;
            }
            Source::Media {
                path,
                offset: clip.offset + span.elapsed,
                picture,
                sound,
                still: asset.still,
                conversion: conversions.get(&asset.id),
            }
        };
        layers.push(Layer {
            source,
            span,
            fade_in: clip.fade_in,
            fade_out: clip.fade_out,
            volume: clip.volume,
            motion: Motion {
                enter: &clip.enter,
                exit: &clip.exit,
                drift: &clip.drift,
                anchor: canvas.map_or((0., 0.), |(w, h)| (clip.x * w as f64, clip.y * h as f64)),
            },
        });
    }
    let plan = Plan {
        canvas,
        duration,
        layers,
    };
    progress(0.);
    encoder.encode(&plan, dest, cancel, progress)?;
    if cancel.load(Ordering::Relaxed) {
        return Err("Export cancelled.".into());
    }
    progress(1.);
    Ok(())
}
