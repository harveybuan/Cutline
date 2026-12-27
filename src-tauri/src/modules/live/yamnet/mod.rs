//! YAMNet, a small network by Google that names what can be heard: laughter, cheering, shots,
//! music and some five hundred more. It runs here in plain Rust, on this Mac only, for about one
//! second of sound at a time. `scripts/yamnet.py` made the weights. Apache-2.0, see NOTICE.
use super::sound::transform;
use std::sync::OnceLock;
/// Samples in a second.
pub const RATE: usize = 16_000;
const FRAME: usize = 400;
const HOP: usize = 160;
const FFT: usize = 512;
const BANDS: usize = 64;
const FRAMES: usize = 96;
/// Seconds from one look to the next, and what one look needs.
pub const EVERY: f64 = 0.48;
const NEEDS: usize = (FRAMES - 1) * HOP + FRAME;
/// The stride and the outputs of the thirteen separable layers.
const LAYERS: [(usize, usize); 13] = [
    (1, 64),
    (2, 128),
    (1, 128),
    (2, 256),
    (1, 256),
    (2, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (2, 1024),
    (1, 1024),
];
const WEIGHTS: &[u8] = include_bytes!("weights.bin");

pub fn names() -> &'static [&'static str] {
    static NAMES: OnceLock<Vec<&str>> = OnceLock::new();
    NAMES.get_or_init(|| include_str!("names.txt").lines().collect())
}
/// Every input is multiplied with a row of outputs, which a compiler can do many at a time.
struct Matrix {
    weights: Vec<f32>,
    bias: Vec<f32>,
}
struct Layer {
    stride: usize,
    /// Three by three for each channel.
    around: Vec<f32>,
    around_bias: Vec<f32>,
    across: Matrix,
}
struct Net {
    first: Vec<f32>,
    first_bias: Vec<f32>,
    layers: Vec<Layer>,
    last: Matrix,
    hann: Vec<f32>,
    /// For each pitch of the transform: the first of its two bands, and its share in both.
    mel: Vec<(usize, f32, f32)>,
}
struct Reader(&'static [u8]);
impl Reader {
    fn take(&mut self, n: usize) -> &'static [u8] {
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        a
    }
    fn floats(&mut self, n: usize) -> Vec<f32> {
        let value = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        self.take(n * 4).chunks_exact(4).map(value).collect()
    }
    fn matrix(&mut self, inputs: usize, outputs: usize) -> Matrix {
        let scale = self.floats(outputs);
        let bias = self.floats(outputs);
        let small = self.take(inputs * outputs);
        let weights = small
            .chunks_exact(outputs)
            .flat_map(|row| row.iter().zip(&scale).map(|(w, s)| f32::from(*w as i8) * s))
            .collect();
        Matrix { weights, bias }
    }
}
impl Matrix {
    fn apply(&self, input: &[f32], output: &mut [f32]) {
        output.copy_from_slice(&self.bias);
        for (x, row) in input.iter().zip(self.weights.chunks_exact(output.len())) {
            // Many are zero after the layer before.
            if *x != 0. {
                for (o, w) in output.iter_mut().zip(row) {
                    *o += x * w;
                }
            }
        }
    }
}
fn net() -> &'static Net {
    static NET: OnceLock<Net> = OnceLock::new();
    NET.get_or_init(|| {
        let mut r = Reader(&WEIGHTS[4..]);
        let (first, first_bias) = (r.floats(9 * 32), r.floats(32));
        let mut inputs = 32;
        let layers = LAYERS
            .iter()
            .map(|&(stride, outputs)| {
                let layer = Layer {
                    stride,
                    around: r.floats(9 * inputs),
                    around_bias: r.floats(inputs),
                    across: r.matrix(inputs, outputs),
                };
                inputs = outputs;
                layer
            })
            .collect();
        let last = r.matrix(1024, names().len());
        let tau = std::f32::consts::TAU;
        let hann = (0..FRAME)
            .map(|i| 0.5 - 0.5 * (tau * i as f32 / FRAME as f32).cos())
            .collect();
        let mel_of = |hz: f64| 1127. * (1. + hz / 700.).ln();
        let (low, high) = (mel_of(125.), mel_of(7500.));
        let step = (high - low) / (BANDS + 1) as f64;
        let mel = (0..=FFT / 2)
            .map(|k| {
                // Where this pitch lies between the middles of the bands. The first pitch is none.
                let at = (mel_of(k as f64 * RATE as f64 / FFT as f64) - low) / step;
                if k == 0 || at <= 0. || at >= (BANDS + 1) as f64 {
                    return (0, 0., 0.);
                }
                let part = at.fract() as f32;
                (at as usize, 1. - part, part)
            })
            .collect();
        Net {
            first,
            first_bias,
            layers,
            last,
            hann,
            mel,
        }
    })
}
impl Net {
    fn spectrum(&self, sound: &[f32]) -> Vec<[f32; BANDS]> {
        let frames = (sound.len().saturating_sub(FRAME)) / HOP + 1;
        (0..frames)
            .map(|n| {
                let part = &sound[n * HOP..n * HOP + FRAME];
                let mut re = vec![0f32; FFT];
                let mut im = vec![0f32; FFT];
                for (to, (v, h)) in re.iter_mut().zip(part.iter().zip(&self.hann)) {
                    *to = v * h;
                }
                transform(&mut re, &mut im);
                let mut bands = [0f32; BANDS];
                for (k, &(band, below, above)) in self.mel.iter().enumerate() {
                    let loud = re[k].hypot(im[k]);
                    // Band n reaches from middle n to middle n + 2.
                    if band >= 1 {
                        bands[band - 1] += loud * below;
                    }
                    if band < BANDS {
                        bands[band] += loud * above;
                    }
                }
                bands.map(|b| (b + 0.001).ln())
            })
            .collect()
    }
    fn judge(&self, frames: &[[f32; BANDS]]) -> Vec<f32> {
        let mut size = (FRAMES, BANDS);
        let flat: Vec<f32> = frames.iter().flatten().copied().collect();
        // The first layer mixes one channel into 32.
        let half = (size.0 / 2, size.1 / 2);
        let mut now = vec![0f32; half.0 * half.1 * 32];
        for (at, out) in now.chunks_exact_mut(32).enumerate() {
            let (y, x) = (at / half.1 * 2, at % half.1 * 2);
            out.copy_from_slice(&self.first_bias);
            for (k, row) in self.first.chunks_exact(32).enumerate() {
                let (a, b) = (y + k / 3, x + k % 3);
                if a < size.0 && b < size.1 {
                    let v = flat[a * size.1 + b];
                    for (o, w) in out.iter_mut().zip(row) {
                        *o += v * w;
                    }
                }
            }
            out.iter_mut().for_each(|o| *o = o.max(0.));
        }
        size = half;
        let mut channels = 32;
        for layer in &self.layers {
            let to = (size.0.div_ceil(layer.stride), size.1.div_ceil(layer.stride));
            // With a stride of two the border is only at the end, as TensorFlow does it.
            let border = usize::from(layer.stride == 1 || size.0 % 2 == 1);
            let border_x = usize::from(layer.stride == 1 || size.1 % 2 == 1);
            let outputs = layer.across.bias.len();
            let mut next = vec![0f32; to.0 * to.1 * outputs];
            let mut mid = vec![0f32; channels];
            for (at, out) in next.chunks_exact_mut(outputs).enumerate() {
                let (y, x) = (at / to.1 * layer.stride, at % to.1 * layer.stride);
                mid.copy_from_slice(&layer.around_bias);
                for (k, row) in layer.around.chunks_exact(channels).enumerate() {
                    let (Some(a), Some(b)) = (
                        (y + k / 3).checked_sub(border),
                        (x + k % 3).checked_sub(border_x),
                    ) else {
                        continue;
                    };
                    if a < size.0 && b < size.1 {
                        let from = &now[(a * size.1 + b) * channels..][..channels];
                        for ((m, v), w) in mid.iter_mut().zip(from).zip(row) {
                            *m += v * w;
                        }
                    }
                }
                mid.iter_mut().for_each(|m| *m = m.max(0.));
                layer.across.apply(&mid, out);
                out.iter_mut().for_each(|o| *o = o.max(0.));
            }
            (now, size, channels) = (next, to, outputs);
        }
        let mut mean = vec![0f32; channels];
        for part in now.chunks_exact(channels) {
            for (m, v) in mean.iter_mut().zip(part) {
                *m += v / (size.0 * size.1) as f32;
            }
        }
        let mut out = vec![0f32; self.last.bias.len()];
        self.last.apply(&mean, &mut out);
        out.iter().map(|v| 1. / (1. + (-v).exp())).collect()
    }
}
/// How sure the network is of each sound in `names`, for looks that begin every `EVERY` seconds.
pub fn hear(sound: &[f32]) -> Vec<Vec<f32>> {
    if sound.len() < NEEDS {
        return vec![];
    }
    let net = net();
    let frames = net.spectrum(sound);
    (0..=(frames.len() - FRAMES) / (FRAMES / 2))
        .map(|n| net.judge(&frames[n * FRAMES / 2..][..FRAMES]))
        .collect()
}

/// Sounds that tell of something worth a clip: how it is called here, its names in the network,
/// and how much it counts. Shots and explosions go on all the time in some games.
pub const KINDS: [(&str, &[&str], f64); 9] = [
    (
        "laughter",
        &[
            "Laughter",
            "Giggle",
            "Snicker",
            "Belly laugh",
            "Chuckle, chortle",
        ],
        0.6,
    ),
    ("cheering", &["Cheering", "Whoop"], 0.6),
    ("applause", &["Applause"], 0.5),
    ("clapping", &["Clapping"], 0.5),
    (
        "shouting",
        &["Shout", "Yell", "Bellow", "Children shouting"],
        0.6,
    ),
    ("screaming", &["Screaming"], 0.6),
    ("gasp", &["Gasp"], 0.5),
    ("explosion", &["Explosion", "Boom", "Eruption"], 0.25),
    (
        "gunfire",
        &[
            "Gunshot, gunfire",
            "Machine gun",
            "Fusillade",
            "Artillery fire",
        ],
        0.2,
    ),
];
pub type Reactions = [f32; KINDS.len()];
/// How sure the network is of each kind in one look.
pub fn reactions(look: &[f32]) -> Reactions {
    static PLACES: OnceLock<Vec<Vec<usize>>> = OnceLock::new();
    let places = PLACES.get_or_init(|| {
        let place = |name: &&str| names().iter().position(|n| n == name);
        KINDS
            .iter()
            .map(|(_, all, _)| all.iter().filter_map(place).collect())
            .collect()
    });
    let mut found = [0.; KINDS.len()];
    for (to, places) in found.iter_mut().zip(places) {
        *to = places.iter().map(|n| look[*n]).fold(0., f32::max);
    }
    found
}
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Named {
    pub name: &'static str,
    pub start: f64,
    pub end: f64,
    /// From 0 to 1.
    pub sure: f32,
}
/// What can be heard from when to when, in the order it begins. The clearest ones are kept.
pub fn named(looks: &[Vec<f32>], start: f64, most: usize) -> Vec<Named> {
    const SURE: f32 = 0.3;
    let mut all: Vec<Named> = vec![];
    for (place, name) in names().iter().enumerate() {
        let mut open: Option<(usize, Named)> = None;
        for (n, look) in looks.iter().enumerate().filter(|(_, l)| l[place] >= SURE) {
            let time = start + n as f64 * EVERY;
            match &mut open {
                // One look without it is no pause.
                Some((last, s)) if n - *last <= 2 => {
                    *last = n;
                    s.end = time + 2. * EVERY;
                    s.sure = s.sure.max(look[place]);
                }
                _ => {
                    let begun = Named {
                        name,
                        start: time,
                        end: time + 2. * EVERY,
                        sure: look[place],
                    };
                    all.extend(open.replace((n, begun)).map(|(_, s)| s));
                }
            }
        }
        all.extend(open.map(|(_, s)| s));
    }
    all.sort_by(|a, b| b.sure.total_cmp(&a.sure));
    all.truncate(most);
    all.sort_by(|a, b| a.start.total_cmp(&b.start));
    all
}
