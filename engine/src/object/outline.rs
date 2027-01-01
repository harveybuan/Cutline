//! From the model's answer, a grid of numbers that are above zero on the object, to outlines with
//! few points that can be edited by hand.
use super::model::{AWAY, BELONGS, Click, GRID};
use filmcraft_geom::Vec2;
use filmcraft_project::{MaskPath, MaskVertex};

/// An outline of the object, or of a hole in it, in the pixels of the clip.
#[derive(Clone, Debug)]
pub struct Outline {
    pub path: MaskPath,
    pub hole: bool,
}
/// The same as points close together, in the pixels of the clip.
#[derive(Clone, Debug)]
pub struct Shape {
    pub line: Vec<Vec2>,
    pub hole: bool,
}
const PIECES: usize = 6;
const HOLES: usize = 6;
const MOST_POINTS: usize = 90;
/// A piece this much smaller than the largest one is a speck, unless it was clicked.
const SPECK: f32 = 0.08;
/// So is a hole, compared with the whole object.
const PINHOLE: f32 = 0.004;
/// Cells around the picture, so what touches its edge goes on past it.
const PAST: usize = 3;
const WIDE: usize = GRID + 2 * PAST;
/// Turns sharper than this stay corners: 50 degrees.
pub const CORNER: f64 = 0.873;

/// A little blur: the model's answers can look like a weave where it was not sure.
fn soften(grid: &[f32]) -> Vec<f32> {
    let across = |from: &[f32], step: usize, side: fn(usize) -> usize| -> Vec<f32> {
        (0..from.len())
            .map(|i| {
                let at = side(i);
                let before = if at > 0 { from[i - step] } else { from[i] };
                let after = if at + 1 < GRID {
                    from[i + step]
                } else {
                    from[i]
                };
                (before + 2. * from[i] + after) / 4.
            })
            .collect()
    };
    let calm: Vec<f32> = grid.iter().map(|v| v.clamp(-10., 10.)).collect();
    across(&across(&calm, 1, |i| i % GRID), GRID, |i| i / GRID)
}
/// Cells that hang together, side by side, and are on the same side of zero.
fn pieces(grid: &[f32], inside: bool) -> Vec<Vec<usize>> {
    let mut left: Vec<bool> = grid.iter().map(|v| (*v > 0.) == inside).collect();
    let mut all = Vec::new();
    for start in 0..grid.len() {
        if !std::mem::take(&mut left[start]) {
            continue;
        }
        let (mut piece, mut next) = (vec![start], 0);
        while let Some(&at) = piece.get(next) {
            next += 1;
            let (x, y) = (at % GRID, at / GRID);
            let around = [
                (x > 0).then(|| at - 1),
                (x + 1 < GRID).then(|| at + 1),
                (y > 0).then(|| at - GRID),
                (y + 1 < GRID).then(|| at + GRID),
            ];
            for to in around.into_iter().flatten() {
                if std::mem::take(&mut left[to]) {
                    piece.push(to);
                }
            }
        }
        all.push(piece);
    }
    all
}
fn cell(click: &Click) -> usize {
    let at = |v: f32| ((v * GRID as f32) as usize).min(GRID - 1);
    at(click[1]) * GRID + at(click[0])
}
/// Leaves out specks and closes pinholes.
fn tidy(grid: &mut [f32], clicks: &[Click]) {
    let clicked = |kind: f32| -> Vec<usize> {
        let those = clicks.iter().filter(|c| c[2] == kind);
        those.map(cell).collect()
    };
    let (belongs, away) = (clicked(BELONGS), clicked(AWAY));
    let has = |piece: &[usize], those: &[usize]| those.iter().any(|c| piece.contains(c));
    let mut found = pieces(grid, true);
    found.sort_by_key(|p| (!has(p, &belongs), std::cmp::Reverse(p.len())));
    let largest = found.iter().map(Vec::len).max().unwrap_or(0) as f32;
    let (mut kept, mut whole) = (0, 0.);
    for piece in &found {
        let large = piece.len() >= 6 && piece.len() as f32 >= largest * SPECK;
        if kept < PIECES && (large || has(piece, &belongs)) {
            kept += 1;
            whole += piece.len() as f32;
        } else {
            piece.iter().for_each(|i| grid[*i] = grid[*i].min(-1.));
        }
    }
    let edge = |i: &usize| {
        [i % GRID, i / GRID]
            .iter()
            .any(|v| *v == 0 || *v == GRID - 1)
    };
    let mut holes = pieces(grid, false);
    holes.retain(|p| !p.iter().any(edge));
    holes.sort_by_key(|p| (!has(p, &away), std::cmp::Reverse(p.len())));
    let mut open = 0;
    for hole in &holes {
        let large = hole.len() as f32 >= (whole * PINHOLE).max(6.);
        if open < HOLES && (large || has(hole, &away)) {
            open += 1;
        } else {
            hole.iter().for_each(|i| grid[*i] = grid[*i].max(1.));
        }
    }
}

/// Lines between the cells where the value goes through zero, closed, in cells from the corner of
/// the picture. All run the same way round the object, so those round a hole turn the other way.
fn lines(grid: &[f32]) -> Vec<Vec<Vec2>> {
    let value = |x: usize, y: usize| -> f32 {
        if x == 0 || y == 0 || x == WIDE - 1 || y == WIDE - 1 {
            return -1.;
        }
        let near = |v: usize| v.saturating_sub(PAST).min(GRID - 1);
        grid[near(y) * GRID + near(x)]
    };
    // Every line between two neighbouring cells has a number: to the right of a cell, or below it.
    let (right, below) = (
        |x: usize, y: usize| 2 * (y * WIDE + x),
        |x: usize, y: usize| 2 * (y * WIDE + x) + 1,
    );
    let mut next = vec![usize::MAX; 2 * WIDE * WIDE];
    for y in 0..WIDE - 1 {
        for x in 0..WIDE - 1 {
            // Round the square of four cells.
            let corners = [
                value(x, y),
                value(x + 1, y),
                value(x + 1, y + 1),
                value(x, y + 1),
            ];
            let sides = [right(x, y), below(x + 1, y), right(x, y + 1), below(x, y)];
            let (mut into, mut out) = (Vec::new(), Vec::new());
            for i in 0..4 {
                match (corners[i] > 0., corners[(i + 1) % 4] > 0.) {
                    (false, true) => into.push((i, sides[i])),
                    (true, false) => out.push((i, sides[i])),
                    _ => {}
                }
            }
            if into.len() == 2 && corners.iter().sum::<f32>() > 0. {
                // Two corners of the object that meet in the middle.
                for (i, from) in &into {
                    let before = out.iter().min_by_key(|(o, _)| (i + 4 - o) % 4);
                    next[*from] = before.map_or(usize::MAX, |o| o.1);
                }
            } else {
                for (i, from) in &into {
                    let after = out.iter().min_by_key(|(o, _)| (o + 4 - i) % 4);
                    next[*from] = after.map_or(usize::MAX, |o| o.1);
                }
            }
        }
    }
    let place = |line: usize| {
        let (x, y) = (line / 2 % WIDE, line / 2 / WIDE);
        let (to_x, to_y) = if line % 2 == 0 {
            (x + 1, y)
        } else {
            (x, y + 1)
        };
        let (a, b) = (value(x, y), value(to_x, to_y));
        let part = f64::from(a / (a - b));
        let past = PAST as f64 - 0.5;
        Vec2::new(
            x as f64 + part * (to_x - x) as f64 - past,
            y as f64 + part * (to_y - y) as f64 - past,
        )
    };
    let mut all = Vec::new();
    for start in 0..next.len() {
        let mut at = start;
        let mut line = Vec::new();
        while next[at] != usize::MAX {
            line.push(place(at));
            at = std::mem::replace(&mut next[at], usize::MAX);
        }
        if line.len() >= 3 {
            all.push(line);
        }
    }
    all
}
/// Its sign says which way round the line goes.
pub fn area(line: &[Vec2]) -> f64 {
    let pairs = line.iter().zip(line.iter().cycle().skip(1));
    pairs.map(|(a, b)| a.x * b.y - b.x * a.y).sum::<f64>() / 2.
}

pub fn unit(v: Vec2) -> Vec2 {
    let long = v.length();
    if long < 1e-9 { v } else { v * (1. / long) }
}
pub fn dot(a: Vec2, b: Vec2) -> f64 {
    a.x * b.x + a.y * b.y
}
/// How far the line turns at a point, seen from `arm` points before and after it.
fn turn(line: &[Vec2], i: usize, arm: usize) -> f64 {
    let n = line.len();
    let before = line[i] - line[(i + n - arm) % n];
    let after = line[(i + arm) % n] - line[i];
    (before.x * after.y - before.y * after.x)
        .atan2(dot(before, after))
        .abs()
}
/// Where the line has a corner: it turns much, and does most of it close by.
pub fn corners(line: &[Vec2], least: f64) -> Vec<usize> {
    let n = line.len();
    let arm = (n / 8).min(7);
    if arm < 2 {
        return Vec::new();
    }
    let turns: Vec<f64> = (0..n).map(|i| turn(line, i, arm)).collect();
    let sharp = |i: usize| turns[i] > least && turn(line, i, arm.div_ceil(2)) > least * 0.7;
    let top = |i: usize| {
        (1..=arm).all(|d| turns[i] >= turns[(i + d) % n] && turns[i] > turns[(i + n - d) % n])
    };
    (0..n).filter(|i| sharp(*i) && top(*i)).collect()
}
pub type Curve = [Vec2; 4];
fn on(c: &Curve, t: f64) -> Vec2 {
    let u = 1. - t;
    c[0] * (u * u * u) + c[1] * (3. * u * u * t) + c[2] * (3. * u * t * t) + c[3] * (t * t * t)
}
/// The curve that leaves and arrives the given ways and passes nearest to the points.
fn through(points: &[Vec2], at: &[f64], out: Vec2, back: Vec2) -> Curve {
    let (a, d) = (points[0], points[points.len() - 1]);
    let span = (d - a).length();
    let (mut c, mut x) = ([0f64; 3], [0f64; 2]);
    for (p, t) in points.iter().zip(at) {
        let u = 1. - t;
        let (b1, b2) = (3. * u * u * t, 3. * u * t * t);
        let (v1, v2) = (out * b1, back * b2);
        let rest = *p - a * (u * u * u + b1) - d * (t * t * t + b2);
        c[0] += dot(v1, v1);
        c[1] += dot(v1, v2);
        c[2] += dot(v2, v2);
        x[0] += dot(rest, v1);
        x[1] += dot(rest, v2);
    }
    let det = c[0] * c[2] - c[1] * c[1];
    let found = (
        (x[0] * c[2] - x[1] * c[1]) / det,
        (c[0] * x[1] - c[1] * x[0]) / det,
    );
    // Handles that turn back or reach far make loops.
    let fine = |v: f64| v.is_finite() && v > span * 0.05 && v < span * 1.5;
    let (p, q) = if det.abs() > 1e-12 && fine(found.0) && fine(found.1) {
        found
    } else {
        (span / 3., span / 3.)
    };
    [a, a + out * p, d + back * q, d]
}
/// One curve along the points, how far off it is at most, and where.
pub fn nearest(points: &[Vec2], out: Vec2, back: Vec2, most: f64) -> (Curve, f64, usize) {
    let n = points.len();
    let mut at = vec![0.];
    for pair in points.windows(2) {
        at.push(at[at.len() - 1] + (pair[1] - pair[0]).length());
    }
    let long = at[n - 1].max(1e-9);
    at.iter_mut().for_each(|t| *t /= long);
    let mut curve = through(points, &at, out, back);
    let mut worst = (0., n / 2);
    for round in 0..4 {
        worst = (0., n / 2);
        for (i, p) in points.iter().enumerate().take(n - 1).skip(1) {
            let off = (on(&curve, at[i]) - *p).length();
            if off > worst.0 {
                worst = (off, i);
            }
        }
        if worst.0 <= most || round == 3 {
            break;
        }
        // Each point asks for the nearest place on the curve, and the curve is made again.
        for (i, p) in points.iter().enumerate().take(n - 1).skip(1) {
            let t = at[i];
            let u = 1. - t;
            let c = &curve;
            let first =
                ((c[1] - c[0]) * (u * u) + (c[2] - c[1]) * (2. * u * t) + (c[3] - c[2]) * (t * t))
                    * 3.;
            let second = ((c[2] - c[1] * 2. + c[0]) * u + (c[3] - c[2] * 2. + c[1]) * t) * 6.;
            let gap = on(c, t) - *p;
            let slope = dot(first, first) + dot(gap, second);
            if slope.abs() > 1e-12 {
                at[i] = (t - dot(gap, first) / slope).clamp(0., 1.);
            }
        }
        curve = through(points, &at, out, back);
    }
    (curve, worst.0, worst.1)
}
/// Curves along the points from the first to the last, none of them further off than `most`.
fn fit(points: &[Vec2], out: Vec2, back: Vec2, most: f64, all: &mut Vec<Curve>) {
    let n = points.len();
    let (curve, off, worst) = nearest(points, out, back, most);
    if off <= most || n < 5 {
        all.push(curve);
        return;
    }
    let middle = worst.clamp(2, n - 3);
    let arm = middle.min(n - 1 - middle).min(4);
    let way = unit(points[middle + arm] - points[middle - arm]);
    fit(&points[..=middle], out, way * -1., most, all);
    fit(&points[middle..], way, back, most, all);
}
/// Where the two sides of a corner would meet. The grid rounds it off, and so does the blur.
pub fn tip(line: &[Vec2], i: usize, arm: usize) -> Vec2 {
    let n = line.len();
    let near = (arm / 2).max(1);
    let (a, b) = (line[(i + n - arm) % n], line[(i + n - near) % n]);
    let (c, d) = (line[(i + arm) % n], line[(i + near) % n]);
    let (one, two) = (b - a, d - c);
    let cross = one.x * two.y - one.y * two.x;
    let gap = c - a;
    let met = a + one * ((gap.x * two.y - gap.y * two.x) / cross);
    let far = (met - line[i]).length();
    // Sides that are nearly in line meet far away.
    let step = (line[(i + 1) % n] - line[i])
        .length()
        .max((b - a).length() / near as f64);
    if far.is_finite() && far < step * 4. {
        met
    } else {
        line[i]
    }
}
/// A closed line as few curves. Real corners stay corners, unless there are so many that the line
/// has more points than anybody could edit.
pub fn smooth(line: &[Vec2], most: f64) -> MaskPath {
    for round in 0..24 {
        let easier = 1.25f64.powi(round);
        let path = fitted(line, most * easier, CORNER * easier);
        if path.vertices.len() <= MOST_POINTS {
            return path;
        }
    }
    // Nothing seen so far comes here. Points at even steps are always few enough.
    let count = MOST_POINTS.min(line.len());
    let even = (0..count).map(|i| MaskVertex::corner(line[i * line.len() / count]));
    MaskPath {
        vertices: even.collect(),
        closed: true,
    }
}
fn fitted(line: &[Vec2], most: f64, corner: f64) -> MaskPath {
    let n = line.len();
    let sharp = corners(line, corner);
    let mut ends = sharp.clone();
    // A mask has at least three points, so a round shape gets some that are no corners.
    while ends.len() < 4.min(n) {
        let count = ends.len();
        if count == 0 {
            ends.push(0);
            continue;
        }
        let gap = |k: usize| match (ends[(k + 1) % count] + n - ends[k]) % n {
            0 => n,
            gap => gap,
        };
        let widest = (0..count).max_by_key(|k| gap(*k)).unwrap_or(0);
        ends.push((ends[widest] + gap(widest) / 2) % n);
        ends.sort_unstable();
        ends.dedup();
        if ends.len() == count {
            break;
        }
    }
    let arm = (n / 8).clamp(1, 7);
    let look = arm.min(4);
    let place = |i: usize| {
        if sharp.contains(&i) {
            tip(line, i, arm)
        } else {
            line[i]
        }
    };
    let mut all = Vec::new();
    for (k, from) in ends.iter().enumerate() {
        let to = ends[(k + 1) % ends.len()];
        let steps = match (to + n - from) % n {
            0 => n,
            steps => steps,
        };
        // What lies close to a corner was rounded off and says nothing about its sides.
        let skip = |i: usize| {
            if sharp.contains(&i) {
                look.min(steps / 4)
            } else {
                0
            }
        };
        let (first, last) = (skip(*from), steps - skip(to));
        let mut part = vec![place(*from)];
        part.extend((first.max(1)..last.max(1)).map(|s| line[(from + s) % n]));
        part.push(place(to));
        let along = |i: usize| unit(line[(i + look) % n] - line[(i + n - look) % n]);
        let near = look.min(part.len() - 1);
        let out = if sharp.contains(from) {
            unit(part[near] - part[0])
        } else {
            along(*from)
        };
        let back = if sharp.contains(&to) {
            unit(part[part.len() - 1 - near] - part[part.len() - 1])
        } else {
            along(to) * -1.
        };
        fit(&part, out, back, most, &mut all);
    }

    let count = all.len();
    let vertices = (0..count).map(|i| {
        let (before, now) = (&all[(i + count - 1) % count], &all[i]);
        MaskVertex {
            p: now[0],
            t_in: before[2] - before[3],
            t_out: now[1] - now[0],
        }
    });
    MaskPath {
        vertices: vertices.collect(),
        closed: true,
    }
}

/// How wide a cell of the grid is in the clip's picture.
pub fn cell_size(size: (f64, f64)) -> f64 {
    (size.0 * size.1).sqrt() / GRID as f64
}
/// How far a curve may be off. Measured on real objects: 99 % of the same area, with a third fewer
/// points than at half of it.
pub fn tolerance(size: (f64, f64)) -> f64 {
    cell_size(size) * 0.85
}
/// The lines round what was found. `size` is that of the clip's picture.
pub fn shapes(grid: &[f32], clicks: &[Click], size: (f64, f64)) -> Vec<Shape> {
    let mut grid = soften(grid);
    tidy(&mut grid, clicks);
    let scale = Vec2::new(size.0 / GRID as f64, size.1 / GRID as f64);
    let whole = |p: &Vec2| Vec2::new(p.x * scale.x, p.y * scale.y);
    let large = lines(&grid)
        .into_iter()
        .filter(|line| area(line).abs() >= 3.);
    let shape = |line: Vec<Vec2>| Shape {
        hole: area(&line) > 0.,
        line: line.iter().map(whole).collect(),
    };
    large.map(shape).collect()
}
/// The outlines of what was chosen, each after the one it lies in.
pub fn outlines(grid: &[f32], clicks: &[Click], size: (f64, f64)) -> Vec<Outline> {
    let most = tolerance(size);
    let mut all: Vec<Outline> = shapes(grid, clicks, size)
        .into_iter()
        .map(|shape| Outline {
            path: smooth(&shape.line, most),
            hole: shape.hole,
        })
        .filter(|o| o.path.vertices.len() >= 3)
        .collect();
    // The largest first, so a hole comes after what it is in, and an island in a hole after that.
    all.sort_by(|a, b| {
        let size = |o: &Outline| area(&o.path.flatten(1.)).abs();
        size(b).total_cmp(&size(a))
    });
    all
}
/// How much of the picture the outlines cover, 0 to 1.
pub fn share(all: &[Outline], size: (f64, f64)) -> f64 {
    let covered: f64 = all
        .iter()
        .map(|o| area(&o.path.flatten(1.)).abs() * if o.hole { -1. } else { 1. })
        .sum();
    (covered / (size.0 * size.1)).clamp(0., 1.)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn made(f: impl Fn(f64, f64) -> f64) -> Vec<f32> {
        let at = |i: usize| ((i % GRID) as f64 + 0.5, (i / GRID) as f64 + 0.5);
        let all = (0..GRID * GRID).map(at);
        all.map(|(x, y)| f(x, y) as f32).collect()
    }
    fn round(x: f64, y: f64, r: f64) -> impl Fn(f64, f64) -> f64 {
        move |a, b| r - (a - x).hypot(b - y)
    }
    fn inside(all: &[Outline], p: Vec2) -> bool {
        let odd = all.iter().filter(|o| {
            let line = o.path.flatten(0.1);
            let pairs = line.iter().zip(line.iter().cycle().skip(1));
            let crossed = pairs.filter(|(a, b)| {
                (a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x)
            });
            crossed.count() % 2 == 1
        });
        odd.count() % 2 == 1
    }
    /// The part that both have, of what either has.
    fn alike(all: &[Outline], grid: &[f32], size: (f64, f64)) -> f64 {
        let (mut both, mut either) = (0., 0.);
        for (i, v) in grid.iter().enumerate() {
            let p = Vec2::new(
                ((i % GRID) as f64 + 0.5) * size.0 / GRID as f64,
                ((i / GRID) as f64 + 0.5) * size.1 / GRID as f64,
            );
            let (a, b) = (inside(all, p), *v > 0.);
            both += f64::from(a && b);
            either += f64::from(a || b);
        }
        both / either
    }
    const SIZE: (f64, f64) = (1920., 1080.);

    #[test]
    fn a_circle_becomes_a_few_smooth_points() {
        let grid = made(round(128., 120., 60.));
        let all = outlines(&grid, &[], SIZE);
        assert_eq!(all.len(), 1);
        let path = &all[0].path;
        assert!(
            !all[0].hole && (3..=10).contains(&path.len()),
            "{}",
            path.len()
        );
        assert!(path.vertices.iter().all(|v| v.t_in.length() > 0.));
        assert!(alike(&all, &grid, SIZE) > 0.985);
        let covered = share(&all, SIZE);
        assert!(
            (covered - 60f64.powi(2) * std::f64::consts::PI / 65536.).abs() < 0.003,
            "{covered}"
        );
    }
    #[test]
    fn corners_stay_corners_and_the_shape_stays() {
        // Turned by 20 degrees.
        let (s, c) = 20f64.to_radians().sin_cos();
        let grid = made(|x, y| {
            let (x, y) = (x - 128., y - 128.);
            70. - (x * c + y * s).abs().max((y * c - x * s).abs())
        });
        let all = outlines(&grid, &[], (1000., 1000.));
        let sharp = all[0].path.vertices.iter().filter(|v| {
            let (a, b) = (unit(v.t_in), unit(v.t_out));
            dot(a, b) > -0.8
        });
        assert_eq!(sharp.count(), 4);
        assert!(all[0].path.len() <= 8, "{}", all[0].path.len());
        assert!(alike(&all, &grid, (1000., 1000.)) > 0.985);
    }
    #[test]
    fn a_ring_has_a_hole_and_pinholes_are_closed() {
        let ring = made(|x, y| {
            let far = (x - 128.).hypot(y - 128.);
            let pin = (x - 128.).hypot(y - 80.);
            (70. - far).min(far - 30.).min(pin - 1.5)
        });
        let all = outlines(&ring, &[], SIZE);
        let holes: Vec<bool> = all.iter().map(|o| o.hole).collect();
        assert_eq!(holes, [false, true]);
        // The same pinhole, clicked away, is wanted.
        let click = [128. / 256., 80. / 256., AWAY];
        let asked =
            made(|x, y| (70. - (x - 128.).hypot(y - 128.)).min((x - 128.).hypot(y - 80.) - 3.));
        assert_eq!(outlines(&asked, &[click], SIZE).len(), 2);
        assert_eq!(outlines(&asked, &[], SIZE).len(), 1);
    }
    #[test]
    fn specks_go_unless_they_were_clicked() {
        let grid = made(|x, y| round(100., 100., 50.)(x, y).max(round(220., 220., 5.)(x, y)));
        assert_eq!(outlines(&grid, &[], SIZE).len(), 1);
        let click = [220. / 256., 220. / 256., BELONGS];
        assert_eq!(outlines(&grid, &[click], SIZE).len(), 2);
        let two = made(|x, y| round(70., 100., 40.)(x, y).max(round(190., 100., 30.)(x, y)));
        assert_eq!(outlines(&two, &[], SIZE).len(), 2);
    }
    #[test]
    fn what_touches_the_edge_goes_past_it() {
        let grid = made(round(0., 128., 80.));
        let all = outlines(&grid, &[], SIZE);
        let (low, high) = all[0].path.bounds();
        assert!(low.x < -7. && high.x > 500., "{low:?} {high:?}");
        // Everything.
        let all = outlines(&made(|_, _| 5.), &[], SIZE);
        let (low, high) = all[0].path.bounds();
        assert!(low.x < 0. && low.y < 0. && high.x > SIZE.0 && high.y > SIZE.1);
        assert!(share(&all, SIZE) > 0.999);
    }
    #[test]
    fn a_ragged_shape_is_followed_with_a_bounded_number_of_points() {
        let grid = made(|x, y| {
            let (dx, dy) = (x - 128., y - 128.);
            let turn = dy.atan2(dx);
            70. + 14. * (turn * 9.).sin() + 6. * (turn * 31.).sin() - dx.hypot(dy)
        });
        let all = outlines(&grid, &[], SIZE);
        assert!(all[0].path.len() <= MOST_POINTS, "{}", all[0].path.len());
        let alike = alike(&all, &grid, SIZE);
        assert!(alike > 0.97, "{alike}");
    }
    #[test]
    fn nothing_gives_nothing() {
        assert!(outlines(&made(|_, _| -3.), &[], SIZE).is_empty());
        assert!(outlines(&vec![0.; GRID * GRID], &[], SIZE).is_empty());
    }
    #[test]
    fn an_island_in_a_hole_is_kept() {
        let grid = made(|x, y| {
            let far = (x - 128.).hypot(y - 128.);
            (100. - far).min(far - 60.).max(30. - far)
        });
        let all = outlines(&grid, &[], SIZE);
        let holes: Vec<bool> = all.iter().map(|o| o.hole).collect();
        assert_eq!(holes, [false, true, false]);
        assert!(alike(&all, &grid, SIZE) > 0.97);
    }
    #[test]
    fn a_comb_with_hundreds_of_corners_comes_to_an_end() {
        // Teeth all round, and teeth on the teeth.
        let grid = made(|x, y| {
            let tooth = |v: f64, n: f64| if (v / n) as i64 % 2 == 0 { 1. } else { -1. };
            let inner = 60. - (x - 128.).abs().max((y - 128.).abs());
            let outer = 110. - (x - 128.).abs().max((y - 128.).abs());
            inner.max(outer.min(8. * tooth(x, 5.)).min(8. * tooth(y + 2., 40.)))
        });
        for outline in outlines(&grid, &[], SIZE) {
            assert!(outline.path.len() <= MOST_POINTS);
        }
        let noise = made(|x, y| ((x * 12.9898 + y * 78.233).sin() * 43758.5453).fract() - 0.1);
        for outline in outlines(&noise, &[], SIZE) {
            assert!(outline.path.len() <= MOST_POINTS);
        }
    }
}
