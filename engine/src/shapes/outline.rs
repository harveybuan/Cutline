//! Curves as the engine's shape layers can hold them: one closed line of points, without holes.
use kurbo::{BezPath, PathEl};

pub type Line = Vec<[f64; 2]>;
/// How far a straight piece may lie from its curve, in pixels of the picture. At four times the
/// size that is a fifth of a pixel.
const NEAR: f64 = 0.05;
/// As many pairs of points are looked at to find a short way to a hole.
const PAIRS: usize = 60_000;

/// Every closed line of a path, its curves as points.
pub fn lines(path: &BezPath) -> Vec<Line> {
    let mut all: Vec<Line> = Vec::new();
    kurbo::flatten(path, NEAR, |piece| match piece {
        PathEl::MoveTo(p) => all.push(vec![[p.x, p.y]]),
        PathEl::LineTo(p) => {
            if let Some(line) = all.last_mut()
                && line.last() != Some(&[p.x, p.y])
            {
                line.push([p.x, p.y]);
            }
        }
        _ => {}
    });
    for line in &mut all {
        if line.len() > 1 && line.first() == line.last() {
            line.pop();
        }
    }
    all.retain(|l| l.len() >= 3 && l.iter().flatten().all(|v| v.is_finite()));
    all
}
pub fn area(line: &[[f64; 2]]) -> f64 {
    let next = line.iter().cycle().skip(1);
    let twice = line
        .iter()
        .zip(next)
        .map(|(a, b)| a[0] * b[1] - b[0] * a[1]);
    twice.sum::<f64>() / 2.
}
/// The box around points: left, top, right, bottom.
pub fn bounds<'a>(points: impl IntoIterator<Item = &'a [f64; 2]>) -> [f64; 4] {
    let none = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    points.into_iter().fold(none, |b, p| {
        [
            b[0].min(p[0]),
            b[1].min(p[1]),
            b[2].max(p[0]),
            b[3].max(p[1]),
        ]
    })
}
/// A near pair of points of two lines. Of long lines only some are looked at.
fn near(a: &[[f64; 2]], b: &[[f64; 2]]) -> (usize, usize) {
    let step = ((a.len() * b.len()) as f64 / PAIRS as f64).sqrt().ceil();
    let step = (step as usize).max(1);
    let mut best = (f64::MAX, 0, 0);
    for (i, p) in a.iter().enumerate().step_by(step) {
        for (j, q) in b.iter().enumerate().step_by(step) {
            let far = (p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2);
            if far < best.0 {
                best = (far, i, j);
            }
        }
    }
    (best.1, best.2)
}
/// All lines as one: from the first it goes to the next and back on the same way. What such a way
/// adds on one side it takes off on the other, so it is not seen, and a hole, which runs the other
/// way round, stays a hole.
pub fn joined(mut all: Vec<Line>) -> Line {
    if all.is_empty() {
        return Line::new();
    }
    all.sort_by(|a, b| area(b).abs().total_cmp(&area(a).abs()));
    let mut all = all.into_iter();
    let mut whole = all.next().unwrap_or_default();
    for line in all {
        let (i, j) = near(&whole, &line);
        let back = whole[i];
        let mut way: Line = Vec::with_capacity(line.len() + 2);
        way.extend_from_slice(&line[j..]);
        way.extend_from_slice(&line[..=j]);
        way.push(back);
        whole.splice(i + 1..i + 1, way);
    }
    whole
}

#[cfg(test)]
mod tests {
    use super::*;
    use filmcraft_text::{Mask, Path, raster::fill_into};
    use kurbo::{Circle, Shape};

    fn drawn(line: &[[f64; 2]], side: usize, scale: f64) -> Vec<f32> {
        let points: Vec<(f32, f32)> = line
            .iter()
            .map(|p| ((p[0] * scale) as f32, (p[1] * scale) as f32))
            .collect();
        let mut mask = Mask::new(side, side);
        fill_into(&Path::polygon(&points), &mut mask, 0., 0.);
        mask.a.clone()
    }
    #[test]
    fn a_circle_stays_round() {
        let circle = Circle::new((100., 100.), 80.);
        let all = lines(&circle.to_path(0.001));
        assert_eq!(all.len(), 1);
        for pair in all[0].windows(2) {
            let middle = [
                (pair[0][0] + pair[1][0]) / 2.,
                (pair[0][1] + pair[1][1]) / 2.,
            ];
            let far = ((middle[0] - 100.).hypot(middle[1] - 100.) - 80.).abs();
            assert!(far < 0.06, "{far}");
        }
        assert!(all[0].len() < 120, "{}", all[0].len());
    }
    #[test]
    fn a_ring_has_its_hole_and_no_seam() {
        let outer = lines(&Circle::new((50., 50.), 40.).to_path(0.001));
        let mut inner = lines(&Circle::new((52., 47.), 20.).to_path(0.001));
        inner[0].reverse();
        let ring = joined([outer, inner].concat());
        let seen = drawn(&ring, 400, 4.);
        for y in 0..400 {
            for x in 0..400 {
                let (px, py) = ((x as f64 + 0.5) / 4., (y as f64 + 0.5) / 4.);
                let out = (px - 50.).hypot(py - 50.);
                let hole = (px - 52.).hypot(py - 47.);
                let here = seen[y * 400 + x];
                if out < 39.5 && hole > 20.5 {
                    assert!(here > 0.999, "seam at {x} {y}: {here}");
                } else if out > 40.5 || hole < 19.5 {
                    assert!(here < 0.001, "filled at {x} {y}: {here}");
                }
            }
        }
    }
    #[test]
    fn several_shapes_become_one_line() {
        let dots = (0..30).flat_map(|i| {
            let at = (20. + f64::from(i % 6) * 60., 20. + f64::from(i / 6) * 60.);
            lines(&Circle::new(at, 15.).to_path(0.001))
        });
        let seen = drawn(&joined(dots.collect()), 400, 1.);
        let covered: f32 = seen.iter().sum();
        let right = 30. * std::f32::consts::PI * 15. * 15.;
        assert!((covered - right).abs() < right * 0.005, "{covered} {right}");
        assert!(joined(Vec::new()).is_empty());
    }
}
