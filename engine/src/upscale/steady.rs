//! Carries fine detail on from frame to frame along the movement in the picture, so that it does not
//! flicker. The model sees one frame at a time and decides a little differently each time.
use rayon::prelude::*;

/// Side of a block that is looked for in the last frame, in points of the small picture, and how
/// far it can have moved.
const BLOCK: usize = 8;
const FAR: isize = 7;
/// The part of the last frame's detail that stays where the picture is alike.
const HOLD: f32 = 0.6;
/// How many steps of 255 a block may differ on average until little is held.
const ALIKE: f32 = 3.;

/// Brightness in 255 steps.
pub fn grey(rgb: &[Vec<f32>; 3]) -> Vec<u8> {
    let [r, g, b] = rgb;
    let all = r.par_iter().zip(g).zip(b);
    all.map(|((r, g), b)| ((0.2126 * r + 0.7152 * g + 0.0722 * b) * 255. + 0.5) as u8)
        .collect()
}

/// A picture of one byte a point, in which a place outside is the nearest one inside.
struct Grey<'a> {
    w: usize,
    h: usize,
    of: &'a [u8],
}
impl Grey<'_> {
    /// How much a block of `side` at `x`, `y` differs from that of `other` moved by `dx`, `dy`, in all.
    /// It stops counting beyond `most`.
    fn differs(
        &self,
        other: &Grey,
        at: (usize, usize),
        side: usize,
        by: (isize, isize),
        most: u32,
    ) -> u32 {
        let (x, y) = at;
        let (wide, tall) = (side.min(self.w - x), side.min(self.h - y));
        let (fx, fy) = (x as isize + by.0, y as isize + by.1);
        let inside = fx >= 0 && fx as usize + wide <= other.w;
        let mut sum = 0;
        for row in 0..tall {
            let a = &self.of[(y + row) * self.w + x..][..wide];
            let from = (fy + row as isize).clamp(0, other.h as isize - 1) as usize * other.w;
            sum += if inside {
                let b = &other.of[from + fx as usize..][..wide];
                a.iter()
                    .zip(b)
                    .map(|(a, b)| u32::from(a.abs_diff(*b)))
                    .sum::<u32>()
            } else {
                let b = |i: usize| (fx + i as isize).clamp(0, other.w as isize - 1) as usize;
                let b = |i: usize| other.of[from + b(i)];
                (0..wide).map(|i| u32::from(a[i].abs_diff(b(i)))).sum()
            };
            if sum > most {
                break;
            }
        }
        sum
    }
}

/// A block of the large picture: where it was in the last one, and the part of that which stays.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Move {
    by: (isize, isize),
    hold: f32,
}
struct Seen {
    small: Vec<u8>,
    large: Vec<u8>,
    detail: [Vec<f32>; 3],
}
/// Holds what was seen last.
#[derive(Default)]
pub struct Steady(Option<Seen>);

/// Sizes of the small picture, and how many times larger the other one is.
#[derive(Clone, Copy)]
pub struct Sizes {
    pub w: usize,
    pub h: usize,
    pub n: usize,
}
fn moves(now: (&[u8], &[u8]), was: &Seen, s: Sizes) -> Vec<Move> {
    let Sizes { w, h, n } = s;
    let small = |of| Grey { w, h, of };
    let large = |of| Grey {
        w: w * n,
        h: h * n,
        of,
    };
    let (small, small_was) = (small(now.0), small(&was.small));
    let (large, large_was) = (large(now.1), large(&was.large));
    let across = w.div_ceil(BLOCK);
    let one = |i: usize| {
        let at = (i % across * BLOCK, i / across * BLOCK);
        // Staying counts a little in its favour, or noise would make still places wander.
        let begin = small
            .differs(&small_was, at, BLOCK, (0, 0), u32::MAX)
            .saturating_sub(BLOCK as u32 * 4);
        let (mut best, mut by) = (begin, (0, 0));
        for dy in -FAR..=FAR {
            for dx in -FAR..=FAR {
                let all = small.differs(&small_was, at, BLOCK, (dx, dy), best);
                if all < best {
                    (best, by) = (all, (dx, dy));
                }
            }
        }
        let n = n as isize;
        let at = (at.0 * s.n, at.1 * s.n);
        let side = BLOCK * s.n;
        let rough = (by.0 * n, by.1 * n);
        let mut best = large.differs(&large_was, at, side, rough, u32::MAX);
        let mut by = rough;
        for dy in -n / 2..=n / 2 {
            for dx in -n / 2..=n / 2 {
                let to = (rough.0 + dx, rough.1 + dy);
                let all = large.differs(&large_was, at, side, to, best);
                if all < best {
                    (best, by) = (all, to);
                }
            }
        }
        let points = side.min(large.w - at.0) * side.min(large.h - at.1);
        let off = best as f32 / points as f32 / ALIKE;
        Move {
            by,
            hold: HOLD * (-off * off).exp(),
        }
    };
    (0..across * h.div_ceil(BLOCK))
        .into_par_iter()
        .map(one)
        .collect()
}
impl Steady {
    /// Mixes what the last frame had into `detail`, and keeps it for the next one. `small` and
    /// `large` are the brightness of the picture before and after the plain enlargement.
    pub fn hold(
        &mut self,
        small: Vec<u8>,
        large: Vec<u8>,
        mut detail: [Vec<f32>; 3],
        s: Sizes,
    ) -> &[Vec<f32>; 3] {
        let wide = s.w * s.n;
        if let Some(was) = self.0.take().filter(|w| w.small.len() == small.len()) {
            let moves = moves((&small, &large), &was, s);
            let across = s.w.div_ceil(BLOCK);
            let side = BLOCK * s.n;
            for (now, was) in detail.iter_mut().zip(&was.detail) {
                now.par_chunks_mut(wide).enumerate().for_each(|(y, row)| {
                    let blocks = &moves[y / side * across..][..across];
                    for (row, (i, m)) in row.chunks_mut(side).zip(blocks.iter().enumerate()) {
                        if m.hold < 0.01 {
                            continue;
                        }
                        let from = (y as isize + m.by.1).clamp(0, (s.h * s.n) as isize - 1);
                        let from = &was[from as usize * wide..][..wide];
                        let x = (i * side) as isize + m.by.0;
                        for (i, now) in row.iter_mut().enumerate() {
                            let x = (x + i as isize).clamp(0, wide as isize - 1) as usize;
                            *now += (from[x] - *now) * m.hold;
                        }
                    }
                });
            }
        }
        &self
            .0
            .insert(Seen {
                small,
                large,
                detail,
            })
            .detail
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: Sizes = Sizes { w: 64, h: 48, n: 2 };

    /// Something with enough in it to be found again, that is nowhere the same.
    fn scene(x: isize, y: isize) -> u8 {
        let wave = |v: f32| (v.sin() + 1.) / 2.;
        let (x, y) = (x as f32, y as f32);
        let all = wave(x * 0.31 + y * 0.17) + wave(y * 0.23 - x * 0.13) + wave(x * y * 0.0021);
        (30. + 65. * all) as u8
    }
    /// The scene moved by points of the large picture.
    fn seen(dx: isize, dy: isize) -> (Vec<u8>, Vec<u8>) {
        let (w, h) = ((S.w * 2) as isize, (S.h * 2) as isize);
        let large: Vec<u8> = (0..w * h).map(|i| scene(i % w + dx, i / w + dy)).collect();
        let at = |x: isize, y: isize| u32::from(large[(y * w + x) as usize]);
        let small = (0..w / 2 * (h / 2)).map(|i| {
            let (x, y) = (i % (w / 2) * 2, i / (w / 2) * 2);
            ((at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1) + 2) / 4) as u8
        });
        (small.collect(), large)
    }
    fn flat(v: f32) -> [Vec<f32>; 3] {
        [(); 3].map(|()| vec![v; S.w * S.h * 4])
    }
    #[test]
    fn a_still_picture_keeps_most_of_its_detail() {
        let mut steady = Steady::default();
        let (small, large) = seen(0, 0);
        assert_eq!(
            steady.hold(small.clone(), large.clone(), flat(0.1), S)[0][500],
            0.1
        );
        let now = steady.hold(small, large, flat(0.), S);
        assert!(now[1].iter().all(|v| (v - 0.06).abs() < 1e-5));
    }
    #[test]
    fn detail_goes_along_with_what_moves() {
        // Seven points of the large picture are three and a half of the small one.
        let (one, two) = (seen(0, 0), seen(7, -4));
        let was = Seen {
            small: one.0,
            large: one.1,
            detail: flat(0.),
        };
        let found = moves((&two.0, &two.1), &was, S);
        let across = S.w / BLOCK;
        let inner = (0..found.len()).filter(|i| {
            let (x, y) = (i % across, i / across);
            (1..across - 1).contains(&x) && (1..S.h / BLOCK - 1).contains(&y)
        });
        for i in inner {
            assert_eq!(found[i].by, (7, -4), "block {i}");
            assert!(found[i].hold > 0.59);
        }
    }
    #[test]
    fn a_cut_begins_anew() {
        let mut steady = Steady::default();
        let (small, large) = seen(0, 0);
        steady.hold(small.clone(), large.clone(), flat(0.1), S);
        let other = |v: Vec<u8>| v.iter().map(|v| 255 - v / 3).collect::<Vec<u8>>();
        let now = steady.hold(other(small), other(large), flat(0.), S);
        assert!(now[0].iter().all(|v| v.abs() < 1e-3));
    }
    #[test]
    fn sizes_that_are_no_whole_blocks_are_fine() {
        let s = Sizes { w: 13, h: 9, n: 4 };
        let (small, large) = (vec![90; 13 * 9], vec![90; 13 * 9 * 16]);
        let detail = || [(); 3].map(|()| vec![0.2; 13 * 9 * 16]);
        let mut steady = Steady::default();
        steady.hold(small.clone(), large.clone(), detail(), s);
        let now = steady.hold(small, large, detail(), s);
        assert!(now[2].iter().all(|v| (v - 0.2).abs() < 1e-5));
    }
}
