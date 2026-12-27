//! What can be heard: how loud it is, where something hits, where it is quiet, and the beat when
//! there is one. It works on plain samples, so it needs no model and no connection.
use serde::Serialize;
/// Samples in a second. A step of 320 gives fifty looks a second.
pub const RATE: usize = super::yamnet::RATE;
const STEP: usize = 320;
const LOOKS: f64 = (RATE / STEP) as f64;
const WINDOW: usize = 1024;
/// Loudness is kept in quarters of a second.
pub const SLICE: f64 = 0.25;
pub const SILENCE: f64 = -70.;

pub fn samples(bytes: &[u8]) -> Vec<f32> {
    let value = |b: &[u8]| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.;
    bytes.chunks_exact(2).map(value).collect()
}
fn decibels(power: f64) -> f64 {
    (10. * power.max(1e-9).log10()).max(SILENCE)
}
/// Loudness of every quarter of a second.
pub fn levels(sound: &[f32]) -> Vec<f64> {
    sound
        .chunks((RATE as f64 * SLICE) as usize)
        .map(|c| decibels(c.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / c.len() as f64))
        .collect()
}
/// The value that a share of all values stays under.
pub fn share(values: &[f64], part: f64) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let at = (sorted.len() as f64 * part) as usize;
    sorted
        .get(at.min(sorted.len().saturating_sub(1)))
        .copied()
        .unwrap_or(SILENCE)
}
/// A Fourier transform in place. The length is a power of two.
pub fn transform(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut size = 2;
    while size <= n {
        let angle = -std::f32::consts::TAU / size as f32;
        for k in 0..size / 2 {
            let (s, c) = (angle * k as f32).sin_cos();
            for a in (k..n).step_by(size) {
                let b = a + size / 2;
                let (x, y) = (re[b] * c - im[b] * s, re[b] * s + im[b] * c);
                (re[b], im[b]) = (re[a] - x, im[a] - y);
                re[a] += x;
                im[a] += y;
            }
        }
        size *= 2;
    }
}
/// How much new sound begins at each look, against what is usual around it.
fn onsets(sound: &[f32]) -> Vec<f64> {
    let hann: Vec<f32> = (0..WINDOW)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos())
        .collect();
    let mut before = vec![0f32; WINDOW / 2];
    let mut rises = vec![];
    let half = WINDOW / 2;
    // Each look is centred on its own time.
    for look in 0..sound.len() / STEP {
        let at = |i: usize| {
            (look * STEP + i)
                .checked_sub(half)
                .and_then(|n| sound.get(n))
                .copied()
                .unwrap_or(0.)
        };
        let mut re: Vec<f32> = (0..WINDOW).map(|i| at(i) * hann[i]).collect();
        let mut im = vec![0f32; WINDOW];
        transform(&mut re, &mut im);
        let mut rise = 0f64;
        for (k, old) in before.iter_mut().enumerate() {
            // The root lets a loud hit count for more than a rustle in every pitch.
            let now = re[k].hypot(im[k]).sqrt();
            rise += f64::from((now - *old).max(0.));
            *old = now;
        }
        rises.push(if look == 0 { 0. } else { rise });
    }
    let around = (LOOKS / 2.) as usize;
    (0..rises.len())
        .map(|i| {
            let near = &rises[i.saturating_sub(around)..(i + around + 1).min(rises.len())];
            (rises[i] - near.iter().sum::<f64>() / near.len() as f64).max(0.)
        })
        .collect()
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Beat {
    pub bpm: f64,
    /// From 0 to 1: how regular it is.
    pub steady: f64,
    pub times: Vec<f64>,
}
/// The beat, when the sound has a regular one. Speech and noise have none.
fn beat(rises: &[f64]) -> Option<Beat> {
    if rises.len() < (LOOKS * 8.) as usize {
        return None;
    }
    // A beat can lie between two looks, so each one is spread over its neighbours.
    let rises: Vec<f64> = (0..rises.len())
        .map(|i| {
            [1., 2., 3., 2., 1.]
                .iter()
                .enumerate()
                .filter_map(|(n, w)| Some(w * rises.get((i + n).checked_sub(2)?)?))
                .sum::<f64>()
                / 9.
        })
        .collect();
    let mean = rises.iter().sum::<f64>() / rises.len() as f64;
    let flat: Vec<f64> = rises.iter().map(|v| v - mean).collect();
    let alike = |lag: usize| -> f64 {
        flat.iter()
            .zip(&flat[lag..])
            .map(|(a, b)| a * b)
            .sum::<f64>()
            / (flat.len() - lag) as f64
    };
    let whole = alike(0);
    if whole <= 1e-9 {
        return None;
    }
    // Four beats tell the pace more exactly than one, so the search is over quarters of a look.
    let regular = |lag: f64| {
        [1., 2., 4.]
            .map(|n| alike((lag * n).round() as usize))
            .iter()
            .sum::<f64>()
            / 3.
            / whole
    };
    // From 60 to 200 beats a minute, rather near 120 than at half or twice the pace.
    let (pace, _) = ((LOOKS * 1.2) as usize..=(LOOKS * 4.) as usize)
        .map(|quarters| {
            let lag = quarters as f64 / 4.;
            let far = (lag / LOOKS / 0.5).log2();
            (lag, regular(lag) * (-0.5 * (far / 0.9).powi(2)).exp())
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))?;
    let steady = regular(pace).clamp(0., 1.);
    if steady < 0.3 {
        return None;
    }
    let lag = pace.round() as usize;
    // The best chain of beats that keeps the pace (Ellis, 2007).
    let spread = (whole + mean * mean).sqrt();
    let mut best: Vec<f64> = vec![0.; rises.len()];
    let mut from: Vec<Option<usize>> = vec![None; rises.len()];
    for t in 0..rises.len() {
        let before = (t.saturating_sub(lag * 2)..t.saturating_sub(lag / 2))
            .map(|s| {
                let off = ((t - s) as f64 / pace).ln();
                (s, best[s] - 60. * off * off)
            })
            .max_by(|a, b| a.1.total_cmp(&b.1));
        best[t] = rises[t] / spread;
        if let Some((s, value)) = before.filter(|(_, v)| *v > 0.) {
            best[t] += value;
            from[t] = Some(s);
        }
    }
    let end = best.len().saturating_sub(lag * 2);
    let last = (end..best.len()).max_by(|a, b| best[*a].total_cmp(&best[*b]))?;
    let mut chain = vec![last];
    while let Some(s) = from[*chain.last()?] {
        chain.push(s);
    }
    chain.reverse();
    if chain.len() < 8 {
        return None;
    }
    let pace = (chain[chain.len() - 1] - chain[0]) as f64 / (chain.len() - 1) as f64;
    Some(Beat {
        bpm: (600. * LOOKS / pace).round() / 10.,
        steady: (steady * 100.).round() / 100.,
        times: chain.iter().map(|t| *t as f64 / LOOKS).collect(),
    })
}
/// The strongest sudden sounds: a shout, a hit, a drop. At most one in a quarter of a second.
fn hits(rises: &[f64], most: usize) -> Vec<f64> {
    // Most looks show how restless the sound is anyway. A few strong ones must not raise that.
    let restless = share(rises, 0.9).max(1e-6);
    let mut order: Vec<usize> = (0..rises.len())
        .filter(|i| rises[*i] > 2.5 * restless)
        .collect();
    order.sort_by(|a, b| rises[*b].total_cmp(&rises[*a]));
    let mut kept: Vec<usize> = vec![];
    for i in order {
        if kept.len() < most && kept.iter().all(|k| k.abs_diff(i) as f64 > LOOKS * SLICE) {
            kept.push(i);
        }
    }
    kept.sort_unstable();
    kept.iter().map(|i| *i as f64 / LOOKS).collect()
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Heard {
    /// Loudness of every second, in decibels.
    pub levels: Vec<f64>,
    /// The loudest second.
    pub loudest: f64,
    pub hits: Vec<f64>,
    /// Pauses, as a start and an end. Good places to cut.
    pub quiet: Vec<(f64, f64)>,
    pub beat: Option<Beat>,
}
/// Listen to a stretch that begins at `start`. All times that come back count like it.
pub fn listen(sound: &[f32], start: f64) -> Heard {
    let fine = levels(sound);
    let seconds: Vec<f64> = fine
        .chunks((1. / SLICE) as usize)
        .map(|c| (c.iter().sum::<f64>() / c.len() as f64).round())
        .collect();
    let loudest = (0..seconds.len())
        .max_by(|a, b| seconds[*a].total_cmp(&seconds[*b]))
        .unwrap_or(0);
    // A pause is clearly under what is usual here, for half a second or more.
    let limit = (share(&fine, 0.5) - 9.).max(SILENCE + 5.);
    let mut quiet: Vec<(f64, f64)> = vec![];
    for (i, db) in fine.iter().enumerate() {
        let at = start + i as f64 * SLICE;
        if *db > limit {
            continue;
        }
        match quiet.last_mut() {
            Some(q) if at - q.1 < 0.01 => q.1 = at + SLICE,
            _ => quiet.push((at, at + SLICE)),
        }
    }
    quiet.retain(|q| q.1 - q.0 >= 2. * SLICE - 0.01);
    let rises = onsets(sound);
    let shift = |v: Vec<f64>| -> Vec<f64> {
        v.iter()
            .map(|t| ((t + start) * 100.).round() / 100.)
            .collect()
    };
    Heard {
        levels: seconds,
        loudest: start + loudest as f64,
        hits: shift(hits(&rises, 20)),
        quiet,
        beat: beat(&rises).map(|b| Beat {
            times: shift(b.times),
            ..b
        }),
    }
}
/// The quietest place to cut near `wanted`, so that a clip does not begin or end inside a word.
/// `fine` are loudness slices that begin at `from`. A place far from the wanted one has to be
/// clearly quieter to be chosen.
pub fn pause_near(fine: &[f64], from: f64, wanted: f64, back: f64, on: f64) -> f64 {
    let slice = |t: f64| ((t - from) / SLICE).round();
    let (a, b) = (slice(wanted - back).max(0.), slice(wanted + on).max(0.));
    (a as usize..(b as usize + 1).min(fine.len()))
        .map(|i| {
            let time = from + (i as f64 + 0.5) * SLICE;
            (time, fine[i] + (time - wanted).abs() * 0.8)
        })
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map_or(wanted, |(time, _)| time)
}
