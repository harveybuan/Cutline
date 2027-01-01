//! A picture as red, green and blue in the values its file has, and ways to make it larger.
//!
//! Everything works on the rows of one colour at a time, side by side on the threads it is called
//! from.
use filmcraft_color::{ColorInfo, Matrix, Primaries, Range, Transfer};
use filmcraft_frame::{Chroma, PixelData, VideoFrame};
use rayon::prelude::*;
use std::sync::Arc;

/// Red, green and blue from 0 to 1, row by row.
#[derive(Clone)]
pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub rgb: [Vec<f32>; 3],
    /// Only when the file has transparency. The colours are not multiplied by it.
    pub alpha: Option<Vec<f32>>,
}

/// As the file stores it: no transfer curve is applied, so that footage of any kind keeps its values.
pub fn read(frame: &VideoFrame) -> Result<Picture, String> {
    let (w, h) = (frame.width as usize, frame.height as usize);
    if w == 0 || h == 0 {
        return Err("This picture is empty.".into());
    }
    // What has no curve of its own comes as it would be drawn.
    let drawn = match &frame.data {
        PixelData::Nv12(_) => return read(&frame.cpu_pixels()?),
        PixelData::Rgba8(d) => Some(d.clone()),
        PixelData::RgbaF32(_) => Some(Arc::new(frame.to_rgba8())),
        PixelData::Yuv8 { .. } | PixelData::Yuv16 { .. } => None,
    };
    let (rgba, by) = if let Some(d) = drawn {
        (d.iter().map(|v| f32::from(*v) / 255.).collect(), false)
    } else {
        let mut plain = frame.clone();
        plain.color.transfer = Transfer::Linear;
        (plain.to_linear_f32(), true)
    };
    if rgba.len() != w * h * 4 {
        return Err("This picture is incomplete.".into());
    }
    let has = |d: &PixelData| {
        matches!(
            d,
            PixelData::Yuv8 { alpha: Some(_), .. } | PixelData::Yuv16 { alpha: Some(_), .. }
        )
    };
    let clear = has(&frame.data) || rgba.par_chunks_exact(4).any(|p: &[f32]| p[3] < 0.999);
    let one = |c: usize| {
        let value = |p: &[f32]| match p[3] {
            a if by && a > 0. => (p[c] / a).min(1.),
            _ => p[c],
        };
        rgba.par_chunks_exact(4).map(value).collect()
    };
    Ok(Picture {
        w,
        h,
        rgb: [one(0), one(1), one(2)],
        alpha: clear.then(|| rgba.par_chunks_exact(4).map(|p| p[3]).collect()),
    })
}

/// How much each of the four points around a place counts. This is the curve of Catmull and Rom.
fn weights(t: f32) -> [f32; 4] {
    let (t2, t3) = (t * t, t * t * t);
    [
        -0.5 * t3 + t2 - 0.5 * t,
        1.5 * t3 - 2.5 * t2 + 1.,
        -1.5 * t3 + 2. * t2 + 0.5 * t,
        0.5 * t3 - 0.5 * t2,
    ]
}
/// One colour `n` times as large.
pub fn enlarged(from: &[f32], w: usize, h: usize, n: usize) -> Vec<f32> {
    // Point x of the large picture lies at (x + 0.5) / n - 0.5 of the small one.
    let phases: Vec<(isize, [f32; 4])> = (0..n)
        .map(|i| {
            let at = (i as f32 + 0.5) / n as f32 - 0.5;
            (at.floor() as isize, weights(at - at.floor()))
        })
        .collect();
    let near = |v: isize, most: usize| v.clamp(0, most as isize - 1) as usize;
    let wide = w * n;
    let mut rows = vec![0f32; wide * h];
    rows.par_chunks_mut(wide)
        .zip(from.par_chunks(w))
        .for_each(|(to, row)| {
            for (x, to) in to.iter_mut().enumerate() {
                let (back, k) = &phases[x % n];
                let first = (x / n) as isize + back - 1;
                *to = if first >= 0 && first as usize + 3 < w {
                    let p = &row[first as usize..first as usize + 4];
                    p[0] * k[0] + p[1] * k[1] + p[2] * k[2] + p[3] * k[3]
                } else {
                    (0..4)
                        .map(|i| row[near(first + i as isize, w)] * k[i])
                        .sum()
                };
            }
        });
    let mut all = vec![0f32; wide * h * n];
    all.par_chunks_mut(wide).enumerate().for_each(|(y, to)| {
        let (back, k) = &phases[y % n];
        let first = (y / n) as isize + back - 1;
        let row = |i: isize| &rows[near(first + i, h) * wide..][..wide];
        let (a, b, c, d) = (row(0), row(1), row(2), row(3));
        for (x, to) in to.iter_mut().enumerate() {
            *to = (a[x] * k[0] + b[x] * k[1] + c[x] * k[2] + d[x] * k[3]).clamp(0., 1.);
        }
    });
    all
}

/// The mean of the `2 * r + 1` points around each, along the rows, turned on its side.
fn mean_turned(from: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let share = 1. / (2 * r + 1) as f32;
    let mut rows = vec![0f32; w * h];
    rows.par_chunks_mut(w)
        .zip(from.par_chunks(w))
        .for_each(|(to, row)| {
            let at = |x: isize| row[x.clamp(0, w as isize - 1) as usize];
            let mut sum: f32 = (-(r as isize)..=r as isize).map(at).sum();
            for (x, to) in to.iter_mut().enumerate() {
                *to = sum * share;
                let x = x as isize;
                sum += at(x + r as isize + 1) - at(x - r as isize);
            }
        });
    // Some rows at a time, so that neighbours are close in memory.
    let mut turned = vec![0f32; w * h];
    turned
        .par_chunks_mut(h * 16)
        .enumerate()
        .for_each(|(block, to)| {
            let first = block * 16;
            for (y, row) in rows.chunks_exact(w).enumerate() {
                for (i, column) in to.chunks_exact_mut(h).enumerate() {
                    column[y] = row[first + i];
                }
            }
        });
    turned
}
/// What is broad in one colour: nearly a Gaussian blur of `size` points, made of three means.
pub fn broad(from: &[f32], w: usize, h: usize, size: f32) -> Vec<f32> {
    let r = ((((4. * size * size + 1.).sqrt() - 1.) / 2.).round() as usize).max(1);
    let mut now = from.to_vec();
    for _ in 0..3 {
        now = mean_turned(&now, w, h, r);
        now = mean_turned(&now, h, w, r);
    }
    now
}

/// What `made` has more than `plain` in fine detail. Colour and brightness of larger places, which
/// a model shifts, stay out of it.
pub fn detail(made: &[f32], plain: &[f32], w: usize, h: usize, n: usize) -> Vec<f32> {
    let mut more: Vec<f32> = made.par_iter().zip(plain).map(|(m, p)| m - p).collect();
    let wide = broad(&more, w, h, 2. * n as f32);
    more.par_iter_mut().zip(&wide).for_each(|(m, b)| *m -= b);
    more
}
/// Detail found without a model: edges get steeper, and never go beyond the values around them, so
/// they get no halo.
pub fn sharper(plain: &[f32], w: usize, h: usize, n: usize) -> Vec<f32> {
    let soft = broad(plain, w, h, 0.6 * n as f32);
    let mut more = vec![0f32; w * h];
    more.par_chunks_mut(w).enumerate().for_each(|(y, to)| {
        let rows = [y.saturating_sub(n), y, (y + n).min(h - 1)].map(|y| &plain[y * w..][..w]);
        for (x, to) in to.iter_mut().enumerate() {
            let columns = [x.saturating_sub(n), x, (x + n).min(w - 1)];
            let (mut low, mut high) = (f32::MAX, f32::MIN);
            for row in rows {
                for column in columns {
                    low = low.min(row[column]);
                    high = high.max(row[column]);
                }
            }
            let now = plain[y * w + x];
            *to = (now + 1.2 * (now - soft[y * w + x])).clamp(low, high) - now;
        }
    });
    more
}

/// Twelve bits are finer than anything a film is written with.
const BITS: u32 = 12;
/// What the frames that are made here say of themselves.
pub fn film_color() -> ColorInfo {
    ColorInfo {
        primaries: Primaries::Bt709,
        transfer: Transfer::Bt709,
        matrix: Matrix::Bt709,
        range: Range::Limited,
    }
}
/// As a frame that is read back as the same values, whatever they stood for in the file.
pub fn frame(p: &Picture) -> VideoFrame {
    let (w, h) = (p.w, p.h);
    let unit = f32::from(1u16 << (BITS - 8));
    let (kr, kb) = Matrix::Bt709.kr_kb();
    let kg = 1. - kr - kb;
    let [r, g, b] = &p.rgb;
    let bright = |i: usize| kr * r[i] + kg * g[i] + kb * b[i];
    let y = (0..w * h).into_par_iter();
    let y: Vec<u16> = y
        .map(|i| ((16. + 219. * bright(i)) * unit + 0.5) as u16)
        .collect();
    // Two points side by side share their colour, as they will in the film.
    let half = w.div_ceil(2);
    let colour = |from: &Vec<f32>, k: f32| -> Vec<u16> {
        let mut all = vec![0u16; half * h];
        all.par_chunks_mut(half).enumerate().for_each(|(row, to)| {
            for (x, to) in to.iter_mut().enumerate() {
                let (a, b) = (row * w + 2 * x, row * w + (2 * x + 1).min(w - 1));
                let more = (from[a] - bright(a) + from[b] - bright(b)) / 2. / (2. * (1. - k));
                *to = ((128. + 224. * more) * unit + 0.5) as u16;
            }
        });
        all
    };
    let (cb, cr) = (colour(b, kb), colour(r, kr));
    let whole = f32::from((1u16 << BITS) - 1);
    let alpha = p.alpha.as_ref();
    let alpha = alpha.map(|a| a.par_iter().map(|v| (v * whole + 0.5) as u16).collect());
    VideoFrame {
        width: w as u32,
        height: h as u32,
        data: PixelData::Yuv16 {
            planes: [Arc::new(y), Arc::new(cb), Arc::new(cr)],
            chroma: Chroma::C422,
            bits: BITS,
            alpha: alpha.map(Arc::new),
        },
        color: film_color(),
        par: (1, 1),
        pts: filmcraft_time::Tick::ZERO,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(w: usize, h: usize, at: impl Fn(usize, usize) -> [f32; 3]) -> Picture {
        let one = |c: usize| {
            (0..w * h)
                .map(|i| at(i % w, i / w)[c])
                .collect::<Vec<f32>>()
        };
        Picture {
            w,
            h,
            rgb: [one(0), one(1), one(2)],
            alpha: None,
        }
    }
    fn most(a: &[f32], b: &[f32]) -> f32 {
        a.iter().zip(b).fold(0f32, |m, (a, b)| m.max((a - b).abs()))
    }

    #[test]
    fn a_frame_keeps_the_values_of_a_picture() {
        // Pairs of points share their colour, so they have the same one here.
        let p = picture(8, 6, |x, y| {
            [
                (x / 2) as f32 / 4.,
                y as f32 / 6.,
                0.9 - (x / 2) as f32 / 5.,
            ]
        });
        let back = read(&frame(&p)).unwrap();
        assert_eq!((back.w, back.h, back.alpha.is_none()), (8, 6, true));
        for c in 0..3 {
            assert!(most(&back.rgb[c], &p.rgb[c]) < 0.002, "colour {c}");
        }
    }
    #[test]
    fn a_log_or_hdr_file_keeps_its_values_too() {
        let p = picture(8, 4, |x, _| [(x / 2) as f32 / 4.; 3]);
        let mut pq = frame(&p);
        pq.color.transfer = Transfer::Pq;
        assert!(most(&read(&pq).unwrap().rgb[1], &p.rgb[1]) < 0.002);
    }
    #[test]
    fn transparency_does_not_darken_the_colours() {
        let bytes = [[200u8, 100, 50, 128], [200, 100, 50, 255]].concat();
        let p = read(&VideoFrame::rgba8(2, 1, bytes)).unwrap();
        assert!(
            (p.rgb[0][0] - 200. / 255.).abs() < 1e-4 && (p.rgb[0][1] - 200. / 255.).abs() < 1e-4
        );
        assert!((p.alpha.as_ref().unwrap()[0] - 128. / 255.).abs() < 1e-4);
        let back = read(&frame(&p)).unwrap();
        assert!((back.rgb[0][0] - 200. / 255.).abs() < 0.003 && back.alpha.is_some());
    }
    #[test]
    fn a_plain_enlargement_keeps_slopes_and_places() {
        for n in [2, 4] {
            let (w, h) = (16, 12);
            let p = picture(w, h, |x, y| {
                [0.2 + x as f32 / 40., 0.1 + y as f32 / 30., 0.5]
            });
            let large = enlarged(&p.rgb[0], w, h, n);
            let (x, y) = (5 * n + 1, 4 * n);
            let wanted = 0.2 + ((x as f32 + 0.5) / n as f32 - 0.5) / 40.;
            assert!((large[y * w * n + x] - wanted).abs() < 1e-4, "{n} times");
            let tall = enlarged(&p.rgb[1], w, h, n);
            let wanted = 0.1 + ((y as f32 + 0.5) / n as f32 - 0.5) / 30.;
            assert!((tall[y * w * n + x] - wanted).abs() < 1e-4);
        }
    }
    #[test]
    fn what_is_broad_is_the_same_along_both_sides() {
        let (w, h) = (40, 23);
        let mut dot = vec![0f32; w * h];
        dot[11 * w + 20] = 1.;
        // Three means of five points are as wide as a Gaussian of the root of six.
        let soft = broad(&dot, w, h, 6f32.sqrt());
        assert!((soft.iter().sum::<f32>() - 1.).abs() < 0.01);
        assert!((soft[11 * w + 23] - soft[14 * w + 20]).abs() < 1e-5);
        // Each way 19 of 125 stay in the middle.
        assert!((soft[11 * w + 20] - 0.0231).abs() < 1e-3);
    }
    #[test]
    fn a_shift_of_colour_is_no_detail() {
        let (w, h) = (64, 64);
        let plain: Vec<f32> = (0..w * h).map(|i| (i % w) as f32 / 128.).collect();
        let made: Vec<f32> = plain.iter().map(|v| v + 0.1).collect();
        assert!(most(&detail(&made, &plain, w, h, 2), &vec![0.; w * h]) < 1e-4);
        let mut dotted = made.clone();
        dotted[32 * w + 32] += 0.3;
        let more = detail(&dotted, &plain, w, h, 2);
        assert!(more[32 * w + 32] > 0.28);
    }
    #[test]
    fn sharper_edges_get_no_halo() {
        let (w, h, n) = (64, 16, 2);
        let small: Vec<f32> = (0..w / 2 * 8)
            .map(|i| if i % 32 < 16 { 0.2 } else { 0.8 })
            .collect();
        let plain = enlarged(&small, w / 2, 8, n);
        let more = sharper(&plain, w, h, n);
        let (low, high) = plain
            .iter()
            .fold((1f32, 0f32), |(l, t), v| (l.min(*v), t.max(*v)));
        let made: Vec<f32> = plain.iter().zip(&more).map(|(p, m)| p + m).collect();
        assert!(made.iter().all(|v| (low - 1e-5..=high + 1e-5).contains(v)));
        let steep = |v: &[f32]| v[8 * w + 32] - v[8 * w + 31];
        assert!(
            steep(&made) > steep(&plain) * 1.1,
            "{} {}",
            steep(&made),
            steep(&plain)
        );
    }
}
