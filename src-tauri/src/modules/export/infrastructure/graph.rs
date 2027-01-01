use super::super::domain::{Layer, Plan, Source};
use super::{io_error, title, Result};
use crate::shared::{MEDIA_FORMATS, PICTURE_FORMATS};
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

/// Seconds a clip takes to arrive or leave, unless it is too short for that.
const ARRIVAL: f64 = 0.6;
/// The clip's scale and offset over the output clock `t`, as FFmpeg expressions.
/// `editor-motion.ts` holds the same formulas for the preview.
fn pose(layer: &Layer<'_>, canvas: (u32, u32)) -> (String, String, String) {
    let m = layer.motion;
    let (w, h) = (canvas.0 as f64, canvas.1 as f64);
    let length = layer.span.duration;
    let ease = ARRIVAL.min(length / 2.);
    let begin = layer.span.start - layer.span.elapsed;
    let p = format!("clip((t-{begin:.6})/{ease:.6},0,1)");
    let q = format!("clip((t-{:.6})/{ease:.6},0,1)", begin + length - ease);
    let u = format!("clip((t-{begin:.6})/{length:.6},0,1)");
    let (mut s, mut x, mut y) = (vec![], vec![], vec![]);
    let arrive = format!("pow(1-{p},3)");
    match m.enter {
        "slide_up" => y.push(format!("{h}*{arrive}")),
        "slide_down" => y.push(format!("-{h}*{arrive}")),
        "slide_left" => x.push(format!("{w}*{arrive}")),
        "slide_right" => x.push(format!("-{w}*{arrive}")),
        "pop" => s.push(format!(
            "max(0.02,1+2.70158*pow({p}-1,3)+1.70158*pow({p}-1,2))"
        )),
        _ => {}
    }
    let leave = format!("pow({q},3)");
    match m.exit {
        "slide_up" => y.push(format!("-{h}*{leave}")),
        "slide_down" => y.push(format!("{h}*{leave}")),
        "slide_left" => x.push(format!("-{w}*{leave}")),
        "slide_right" => x.push(format!("{w}*{leave}")),
        "pop" => s.push(format!("max(0.02,1-{leave})")),
        _ => {}
    }
    match m.drift {
        "zoom_in" => s.push(format!("(1+0.15*{u})")),
        "zoom_out" => s.push(format!("(1.15-0.15*{u})")),
        // Panning needs spare picture on both sides.
        "pan_left" => {
            s.push("1.12".into());
            x.push(format!("{w}*0.05*(1-2*{u})"));
        }
        "pan_right" => {
            s.push("1.12".into());
            x.push(format!("{w}*0.05*(2*{u}-1)"));
        }
        _ => {}
    }
    let or = |parts: Vec<String>, join: &str, none: &str| {
        if parts.is_empty() {
            none.to_string()
        } else {
            parts.join(join)
        }
    };
    (or(s, "*", "1"), or(x, "+", "0"), or(y, "+", "0"))
}

/// A prepared picture and where it rests on the canvas.
struct Drawn {
    filter: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}
fn draw(
    graph: &mut Vec<String>,
    video: &mut String,
    i: usize,
    layer: &Layer<'_>,
    plan: &Plan<'_>,
    d: Drawn,
) {
    let Drawn { filter, x, y, w, h } = d;
    let span = &layer.span;
    let (start, end) = (frame(span.start), frame(span.end));
    let elapsed = (span.elapsed * FPS as f64).round() as u64;
    let fx = fades(layer, false);
    let frames = (end - start).max(1);
    let (mut grow, mut place) = (String::new(), format!("x={x}:y={y}"));
    if let Some(canvas) = plan.canvas.filter(|_| layer.motion.moves()) {
        let (s, dx, dy) = pose(layer, canvas);
        let (ax, ay) = layer.motion.anchor;
        if s != "1" {
            grow = format!(
                ",scale=w='max(2,round({w}*{s}))':h='max(2,round({h}*{s}))':eval=frame:flags=bilinear"
            );
        }
        // Whole pixels in full colour resolution, or slow moves would step by two.
        place = format!(
            "x='round({ax:.3}+({:.3})*{s}+{dx})':y='round({ay:.3}+({:.3})*{s}+{dy})':format=yuv444",
            x as f64 - ax,
            y as f64 - ay
        );
    }
    graph.push(format!(
        "{filter},trim=end_pts={frames},format=yuva420p,setpts=PTS+{elapsed}{fx},\
        setpts=PTS-{elapsed}+{start}{grow}[layer{i}]"
    ));
    graph.push(format!(
        "{video}[layer{i}]overlay={place}:alpha=straight:enable='gte(n,{start})*lt(n,{end})'[v{i}]"
    ));
    *video = format!("[v{i}]");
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
        cmd.args(["-protocol_whitelist", "file", "-threads", "2"]);
        let drawn = match &layer.source {
            Source::Media {
                path,
                offset,
                picture,
                sound,
                still,
                conversion,
            } => {
                if *still {
                    let Some(p) = picture else { continue };
                    cmd.args(["-format_whitelist", PICTURE_FORMATS])
                        .args(["-framerate", &FPS.to_string(), "-i"])
                        .arg(path);
                    let filter = format!(
                        "[{i}:v:0]format=rgba,crop={}:{}:{}:{}:exact=1,scale={}:{}:flags=lanczos,\
                        setsar=1,loop=loop=-1:size=1:start=0",
                        p.x.crop_size, p.y.crop_size, p.x.crop_at, p.y.crop_at, p.x.size, p.y.size
                    );
                    draw(
                        &mut graph,
                        &mut video,
                        i,
                        layer,
                        plan,
                        Drawn {
                            filter,
                            x: p.x.position,
                            y: p.y.position,
                            w: p.x.size,
                            h: p.y.size,
                        },
                    );
                    continue;
                }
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
                let convert = match conversion {
                    Some(c) => format!(",{}", c.filters(tmp, &format!("source-{i}"))?),
                    None => String::new(),
                };
                let filter = format!(
                    "[{i}:V:0]fps=fps={FPS}:round=up,trim=start_pts={trim},setpts=PTS-{trim},\
                    crop={}:{}:{}:{}:exact=1,scale={}:{}:flags=lanczos,setsar=1{convert}",
                    p.x.crop_size, p.y.crop_size, p.x.crop_at, p.y.crop_at, p.x.size, p.y.size
                );
                Drawn {
                    filter,
                    x: p.x.position,
                    y: p.y.position,
                    w: p.x.size,
                    h: p.y.size,
                }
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
                let (w, h) = plan.canvas.ok_or("No video canvas.")?;
                Drawn {
                    filter: format!("[{i}:v:0]loop=loop=-1:size=1:start=0"),
                    x: 0,
                    y: 0,
                    w,
                    h,
                }
            }
        };
        draw(&mut graph, &mut video, i, layer, plan, drawn);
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
