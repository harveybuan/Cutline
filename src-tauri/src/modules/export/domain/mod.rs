use crate::modules::media::profile::Conversion;
use std::{path::Path, sync::atomic::AtomicBool};

pub trait Encoder {
    fn encode(
        &self,
        plan: &Plan<'_>,
        dest: &Path,
        cancel: &AtomicBool,
        progress: &dyn Fn(f64),
    ) -> Result<(), String>;
}

pub struct Plan<'a> {
    pub canvas: Option<(u32, u32)>,
    pub duration: f64,
    pub layers: Vec<Layer<'a>>,
}

pub struct Layer<'a> {
    pub source: Source<'a>,
    pub span: Span,
    pub fade_in: f64,
    pub fade_out: f64,
    pub volume: f64,
    pub motion: Motion<'a>,
}

/// Names of the clip's animations, and the point it grows from in output pixels.
#[derive(Clone, Copy)]
pub struct Motion<'a> {
    pub enter: &'a str,
    pub exit: &'a str,
    pub drift: &'a str,
    pub anchor: (f64, f64),
}
impl Motion<'_> {
    pub fn moves(&self) -> bool {
        !(self.enter.is_empty() && self.exit.is_empty() && self.drift.is_empty())
    }
}

pub enum Source<'a> {
    Media {
        path: &'a Path,
        offset: f64,
        picture: Option<Picture>,
        sound: bool,
        still: bool,
        /// What turns a camera's recording into a normal picture.
        conversion: Option<&'a Conversion>,
    },
    Title {
        text: &'a str,
        rgb: u32,
        size: u32,
        x: f64,
        y: f64,
    },
}

/// All times in seconds. A selection can begin in the middle of a fade.
pub struct Span {
    pub start: f64, // Relative to the exported file.
    pub end: f64,
    pub elapsed: f64,  // Relative to the original clip.
    pub duration: f64, // Original clip duration.
}

impl Span {
    pub fn intersect(start: f64, duration: f64, from: f64, to: f64) -> Option<Self> {
        let a = from.max(start);
        let b = to.min(start + duration);
        (b > a).then_some(Self {
            start: a - from,
            end: b - from,
            elapsed: a - start,
            duration,
        })
    }
}

pub struct Picture {
    pub x: Axis,
    pub y: Axis,
}

pub struct Axis {
    pub crop_at: u32,
    pub crop_size: u32,
    pub position: i32,
    pub size: u32,
}

impl Axis {
    /// Crop in source pixels first. A 10× zoom into a 4K frame must not
    /// allocate a full intermediate 40K bitmap. Keep chroma samples aligned.
    pub fn fit(input: u32, output: u32, center: f64, scale: f64) -> Self {
        let left = center * output as f64 - input as f64 * scale * 0.5;
        let first = ((-left / scale / 2.).floor() as u32) * 2;
        let last = (((output as f64 - left) / scale / 2.).ceil() as u32)
            .saturating_mul(2)
            .min(input);
        let crop_size = last - first;
        Self {
            crop_at: first,
            crop_size,
            position: (left + first as f64 * scale).round() as i32,
            size: ((crop_size as f64 * scale / 2.).round() as u32).max(1) * 2,
        }
    }
}
