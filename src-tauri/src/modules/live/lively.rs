//! What makes a saved clip livelier than a plain cut: what is said as captions, a gentle zoom at
//! the peak, even loudness and a soft end. Only the filters are made here; `recording` runs them.
use crate::shared::Outcome;
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// A longer clip is saved plain: it is more of a recording than a moment.
pub const LONGEST: f64 = 120.;
/// Characters on one line, and the most lines of one clip.
const LINE: usize = 38;
const MOST: usize = 80;
/// The zoom comes and goes around the peak.
const ZOOM: f64 = 0.08;
const HOLD: f64 = 1.5;
const EASE: f64 = 0.6;
const FADE: f64 = 0.3;

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Caption {
    pub start: f64,
    pub end: f64,
    pub text: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Lively {
    /// What is said, in seconds of the recording.
    #[serde(default)]
    pub captions: Vec<Caption>,
    /// The second the clip is about.
    #[serde(default)]
    pub peak: Option<f64>,
}
/// What the first piece of a range holds.
pub struct Source {
    pub width: u32,
    pub height: u32,
    pub sound: bool,
}
/// Wide characters, such as Chinese ones, take the room of two.
fn room(c: char) -> usize {
    if c >= '\u{2E80}' {
        2
    } else {
        1
    }
}
fn wide(text: &str) -> usize {
    text.chars().map(room).sum()
}
/// Lines no wider than `LINE`, broken at a space where there is one.
fn wrap(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = vec![];
    for word in text.split_whitespace() {
        if let Some(line) = lines.last_mut() {
            if wide(line) + 1 + wide(word) <= LINE {
                line.push(' ');
                line.push_str(word);
                continue;
            }
        }
        let mut part = String::new();
        for c in word.chars() {
            if wide(&part) + room(c) > LINE {
                lines.push(std::mem::take(&mut part));
            }
            part.push(c);
        }
        lines.push(part);
    }
    lines
}
/// The captions of a clip from `start` to `end`, with times counted from its beginning. A long
/// line is shown in parts, which share its time by their length.
pub fn captions(said: &[Caption], start: f64, end: f64) -> Vec<Caption> {
    let mut shown = vec![];
    for line in said {
        if !(line.start.is_finite() && line.end.is_finite() && line.end > line.start) {
            continue;
        }
        let text: String = line
            .text
            .chars()
            .take(500)
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        let parts = wrap(&text);
        let whole: usize = parts.iter().map(|p| wide(p)).sum();
        let mut at = line.start;
        for part in parts {
            let next = at + (line.end - line.start) * wide(&part) as f64 / whole as f64;
            let (a, b) = (at.max(start), next.min(end));
            at = next;
            if b - a > 0.05 && shown.len() < MOST {
                shown.push(Caption {
                    start: a - start,
                    end: b - start,
                    text: part,
                });
            }
        }
    }
    shown
}
/// Draws every caption twice, in white and as its black shadow. One that cannot be drawn is left
/// out. Returns the pictures and when each is shown.
fn drawn(captions: &[Caption], source: &Source, dir: &Path) -> Vec<(PathBuf, PathBuf, f64, f64)> {
    let size = (source.height / 18).min(source.width / 24).max(8);
    let canvas = (source.width, size * 3 / 2);
    let center = (f64::from(canvas.0) / 2., f64::from(canvas.1) / 2.);
    captions
        .iter()
        .enumerate()
        .filter_map(|(n, c)| {
            let draw = |name: &str, rgb| {
                let path = dir.join(format!("{n}{name}.png"));
                crate::modules::export::draw_title(&path, &c.text, rgb, size, canvas, center)
                    .ok()
                    .map(|_| path)
            };
            Some((draw("b", 0)?, draw("w", 0xffffff)?, c.start, c.end))
        })
        .collect()
}
/// The filters of a lively clip that begins `from` seconds into the piped pieces and lasts
/// `duration`. Also returns the caption pictures, which are the inputs after the first. The
/// results are `[v]` and, when there is sound, `[a]`.
pub fn filters(
    lively: &Lively,
    source: &Source,
    (start, from, duration): (f64, f64, f64),
    dir: &Path,
) -> Outcome<(Vec<PathBuf>, String)> {
    let (width, height) = (source.width & !1, source.height & !1);
    if width < 16 || height < 16 {
        return Err("The picture is too small.".into());
    }
    // One size for all, though the stream may change it on the way.
    let mut video = format!(
        "[0:v:0]trim=start={from:.3}:duration={duration:.3},setpts=PTS-{from:.3}/TB,\
         scale={width}:{height},setsar=1"
    );
    let peak = lively.peak.map(|p| p - start);
    if let Some(peak) = peak.filter(|p| (0. ..=duration).contains(p)) {
        let (a, b) = (peak - HOLD, peak + HOLD);
        let u = format!("clip(min((t-({a:.3}))/{EASE},(({b:.3})-t)/{EASE}),0,1)");
        // It starts and stops softly.
        let z = format!("(1+{ZOOM}*{u}*{u}*(3-2*{u}))");
        let grown = |size: u32| format!("2*trunc({size}*{z}/2)");
        video.push_str(&format!(
            ",scale=w='{w}':h='{h}':eval=frame,crop={width}:{height}:'({w}-{width})/2':\
             '({h}-{height})/2'",
            w = grown(width),
            h = grown(height),
        ));
    }
    let pictures = drawn(
        &captions(&lively.captions, start, start + duration),
        source,
        dir,
    );
    let mut graph = format!("{video}[v0]");
    let mut inputs = vec![];
    let margin = height / 14;
    let shadow = (height / 360).max(1);
    let mut last = 0;
    for (black, white, a, b) in pictures {
        for (path, shift) in [(black, shadow), (white, 0)] {
            inputs.push(path);
            graph.push_str(&format!(
                ";[v{last}][{n}:v]overlay={shift}:main_h-overlay_h-{margin}+{shift}:\
                 enable='gte(t,{a:.3})*lt(t,{b:.3})'[v{next}]",
                n = inputs.len(),
                next = last + 1,
            ));
            last += 1;
        }
    }
    let fade = (duration - FADE).max(0.);
    graph.push_str(&format!(";[v{last}]fade=t=out:st={fade:.3}:d={FADE}[v]"));
    if source.sound {
        graph.push_str(&format!(
            ";[0:a:0]aresample=async=1:first_pts=0,atrim=start={from:.3}:duration={duration:.3},\
             asetpts=PTS-{from:.3}/TB,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,\
             afade=t=out:st={fade:.3}:d={FADE}[a]"
        ));
    }
    Ok((inputs, graph))
}
