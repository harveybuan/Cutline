use super::super::domain::{Layer, Plan, Source};
use super::{io_error, title, Result};
use crate::shared::MEDIA_FORMATS;
use std::{
    fs,
    path::Path,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
};

const FPS: u32 = 30;
const RATE: u32 = 48000;

fn samples(t: f64) -> u64 {
    (t * RATE as f64).round() as u64
}
fn frame(t: f64) -> u64 {
    (t * FPS as f64 - 1e-7).ceil() as u64
}

/// Compute both envelopes on the untrimmed clip clock. Seeking into a fade
/// must retain its phase and moving the clip must not change that envelope.
fn fades(layer: &Layer<'_>, audio: bool) -> String {
    let mut filters = String::new();
    for (kind, start, duration) in [
        ("in", 0., layer.fade_in),
        (
            "out",
            (layer.span.duration - layer.fade_out).max(0.),
            layer.fade_out,
        ),
    ] {
        if duration > 0. {
            if audio {
                filters.push_str(&format!(
                    ",afade=t={kind}:ss={}:ns={}",
                    samples(start),
                    samples(duration).max(1)
                ));
            } else {
                filters.push_str(&format!(
                    ",fade=t={kind}:st={start:.6}:d={duration:.6}:alpha=1"
                ));
            }
        }
    }
    filters
}

pub(super) fn compose(
    cmd: &mut Command,
    plan: &Plan<'_>,
    tmp: &Path,
    cancel: &AtomicBool,
) -> Result<()> {
    let duration = plan.duration;
    let mut graph = Vec::new();
    let mut video = String::from("[base]");
    if let Some((w, h)) = plan.canvas {
        graph.push(format!(
            "color=c=black:s={w}x{h}:r={FPS}:d={duration:.6}{video}"
        ));
    }
    let mut audio = vec!["[silence]".to_owned()];
    graph.push(format!(
        "anullsrc=r={RATE}:cl=stereo:d={duration:.6}[silence]"
    ));
    for (i, layer) in plan.layers.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Export cancelled.".into());
        }
        let span = &layer.span;
        let length = span.end - span.start;
        let start = frame(span.start);
        let end = frame(span.end);
        cmd.args(["-protocol_whitelist", "file", "-threads", "2"]);
        let (input, x, y) = match &layer.source {
            Source::Media {
                path,
                offset,
                picture,
                sound,
            } => {
                // Decode up to one second of preroll so a non-keyframe cut
                // retains its covering video frame and any delayed audio PTS.
                let seek = (offset - 1.).max(0.);
                let lead = offset - seek;
                cmd.args(["-format_whitelist", MEDIA_FORMATS]);
                // Even '-ss 0' can discard early audio in files whose first
                // video keyframe is later than the beginning of the sound.
                if seek > 0. {
                    cmd.args(["-ss", &format!("{seek:.6}")]);
                }
                cmd.args(["-t", &format!("{:.6}", lead + length + 0.1), "-i"])
                    .arg(path);
                if *sound {
                    let begin = samples(lead);
                    let stop = begin + samples(length);
                    let elapsed = samples(span.elapsed);
                    let delay = samples(span.start);
                    let gain = layer.volume;
                    let fx = fades(layer, true);
                    graph.push(format!(
                        "[{i}:a:0]aresample={RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,\
                        atrim=start_sample={begin}:end_sample={stop},asetpts=N+{elapsed},volume={gain:.8}{fx},\
                        asetpts=N,adelay={delay}S:all=1[a{i}]"
                    ));
                    audio.push(format!("[a{i}]"));
                }
                let Some(p) = picture else { continue };
                let trim = (lead * FPS as f64).round() as u64;
                let filter = format!(
                    "[{i}:V:0]fps=fps={FPS}:round=up,trim=start_pts={trim},setpts=PTS-{trim},\
                    crop={}:{}:{}:{}:exact=1,scale={}:{}:flags=lanczos,setsar=1",
                    p.x.crop_size, p.y.crop_size, p.x.crop_at, p.y.crop_at, p.x.size, p.y.size
                );
                (filter, p.x.position, p.y.position)
            }
            Source::Title {
                text,
                rgb,
                size,
                x,
                y,
            } => {
                let image = tmp.join(format!("title-{i}.png"));
                title::draw(
                    &image,
                    text,
                    *rgb,
                    *size,
                    plan.canvas.ok_or("No video canvas.")?,
                    (*x, *y),
                )?;
                cmd.args(["-framerate", &FPS.to_string(), "-i"]).arg(image);
                (format!("[{i}:v:0]loop=loop=-1:size=1:start=0"), 0, 0)
            }
        };
        let elapsed = (span.elapsed * FPS as f64).round() as u64;
        let fx = fades(layer, false);
        let frames = (end - start).max(1);
        graph.push(format!(
            "{input},trim=end_pts={frames},format=yuva420p,setpts=PTS+{elapsed}{fx},\
            setpts=PTS-{elapsed}+{start}[layer{i}]"
        ));
        graph.push(format!(
            "{video}[layer{i}]overlay=x={x}:y={y}:alpha=straight:enable='gte(n,{start})*lt(n,{end})'[v{i}]"
        ));
        video = format!("[v{i}]");
    }
    // A silent reference track keeps gaps and the tail intact. Disable
    // amix normalization so inserting a muted clip never changes the mix.
    graph.push(format!(
        "{}amix=inputs={}:duration=first:dropout_transition=0:normalize=0,\
        alimiter=limit=0.98:level=0:latency=1[mix]",
        audio.join(""),
        audio.len()
    ));
    let filters = tmp.join("render.ffgraph");
    fs::write(&filters, graph.join(";\n")).map_err(io_error)?;
    cmd.arg("-/filter_complex")
        .arg(filters)
        .args(["-map_metadata", "-1", "-map_chapters", "-1"]);
    if plan.canvas.is_some() {
        cmd.args([
            "-map",
            &video,
            "-map",
            "[mix]",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
        ]);
    } else {
        cmd.args(["-map", "[mix]", "-c:a", "libmp3lame", "-q:a", "2"]);
    }
    Ok(())
}
