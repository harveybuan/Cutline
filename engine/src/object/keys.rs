//! From what was found in each frame to keyframes on masks: few, and without trembling.
//!
//! The engine bends one shape into the next point by point, so the points of a shape have to go
//! along with the object. Where that is not possible the shape gets new points, and the keyframe
//! before holds still until then.
use super::model::GRID;
use super::outline::{
    CORNER, Shape, area, cell_size, corners, dot, nearest, smooth, tip, tolerance, unit,
};
use filmcraft_geom::Vec2;
use filmcraft_project::{Interpolation, Keyframe, MaskPath, MaskVertex, Param, ParamValue};
use filmcraft_time::Tick;

/// A frame after the one that was followed from, with nothing where the object is not seen.
#[derive(Clone)]
pub struct Frame {
    pub time: Tick,
    /// Which frame of the file it shows. Slow motion shows each several times.
    pub picture: i64,
    /// Another shot begins here, seen from the frame before.
    pub cut: bool,
    pub shapes: Vec<Shape>,
}
/// One of the masks of an object.
#[derive(Clone)]
pub struct Slot {
    pub hole: bool,
    /// Its shape in the frame that was followed from. Nothing for a mask that comes later.
    pub start: Option<MaskPath>,
}
/// A mask with nothing in it: a tiny shape far outside the picture, where no soft edge reaches it.
pub fn away(size: (f64, f64)) -> MaskPath {
    let (x, y) = (-2. * size.0 - 1000., -2. * size.1 - 1000.);
    MaskPath::polygon(&[Vec2::new(x, y), Vec2::new(x + 1., y), Vec2::new(x, y + 1.)])
}
pub fn is_away(path: &MaskPath, size: (f64, f64)) -> bool {
    path.vertices.iter().all(|v| v.p.x < -size.0)
}

/// How much of the grid each cell has of these shapes, 0 to 1. Holes are taken away.
pub fn drawn(paths: &[(MaskPath, bool)], size: (f64, f64)) -> Vec<f32> {
    const ROWS: usize = 4;
    let scale = (GRID as f64 / size.0, GRID as f64 / size.1);
    let mut all = vec![0f32; GRID * GRID];
    for (path, hole) in paths {
        let line = path.flatten(0.5);
        let line: Vec<Vec2> = line
            .iter()
            .map(|p| Vec2::new(p.x * scale.0, p.y * scale.1))
            .collect();
        let mut own = vec![0f32; GRID * GRID];
        for row in 0..GRID * ROWS {
            let y = (row as f64 + 0.5) / ROWS as f64;
            let pairs = line.iter().zip(line.iter().cycle().skip(1));
            let crossed = pairs.filter(|(a, b)| (a.y > y) != (b.y > y));
            let mut at: Vec<f64> = crossed
                .map(|(a, b)| a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x))
                .collect();
            at.sort_by(f64::total_cmp);
            for part in at.as_chunks::<2>().0 {
                let (from, to) = (
                    part[0].clamp(0., GRID as f64),
                    part[1].clamp(0., GRID as f64),
                );
                for x in from as usize..(to.ceil() as usize).min(GRID) {
                    let covered = (to.min(x as f64 + 1.) - from.max(x as f64)).max(0.);
                    own[row / ROWS * GRID + x] += covered as f32 / ROWS as f32;
                }
            }
        }
        for (whole, one) in all.iter_mut().zip(&own) {
            *whole = if *hole {
                *whole * (1. - one)
            } else {
                whole.max(*one)
            };
        }
    }
    all
}

/// A closed line with the way along it to each of its points.
struct Along<'a> {
    line: &'a [Vec2],
    at: Vec<f64>,
    long: f64,
}
impl<'a> Along<'a> {
    fn new(line: &'a [Vec2]) -> Self {
        let mut at = Vec::with_capacity(line.len());
        let mut long = 0.;
        for (i, p) in line.iter().enumerate() {
            at.push(long);
            long += (line[(i + 1) % line.len()] - *p).length();
        }
        Self { line, at, long }
    }
    fn place(&self, way: f64) -> Vec2 {
        let way = way.rem_euclid(self.long);
        let i = self.at.partition_point(|a| *a <= way).max(1) - 1;
        let (a, b) = (self.line[i], self.line[(i + 1) % self.line.len()]);
        let step = (b - a).length().max(1e-9);
        a + (b - a) * ((way - self.at[i]) / step)
    }
    /// The nearest place to a point, not further along than `reach` from `near`.
    fn nearest(&self, p: Vec2, near: f64, reach: f64) -> f64 {
        let mut best = (f64::MAX, near);
        for (i, a) in self.line.iter().enumerate() {
            let side = self.line[(i + 1) % self.line.len()] - *a;
            let step = side.length();
            if step < 1e-9 {
                continue;
            }
            let part = (dot(p - *a, side) / (step * step)).clamp(0., 1.);
            let way = self.at[i] + part * step;
            let gap = (way - near + self.long / 2.).rem_euclid(self.long) - self.long / 2.;
            let far = (*a + side * part - p).length();
            if gap.abs() <= reach && far < best.0 {
                best = (far, near + gap);
            }
        }
        best.1
    }
}
/// How the whole shape moved, turned and grew: from a line to the next one, and how far along the
/// next one its beginning is.
struct Moved {
    from: Vec2,
    to: Vec2,
    turn: Vec2,
    shift: f64,
}
impl Moved {
    fn between(a: &Along, b: &Along) -> Self {
        const MARKS: usize = 160;
        let marks = |l: &Along| -> (Vec2, Vec<Vec2>) {
            let all = (0..MARKS).map(|i| l.place(l.long * i as f64 / MARKS as f64));
            let all: Vec<Vec2> = all.collect();
            let sum = all.iter().fold(Vec2::ZERO, |s, p| s + *p);
            let middle = sum * (1. / MARKS as f64);
            (middle, all.iter().map(|p| *p - middle).collect())
        };
        let ((from, one), (to, two)) = (marks(a), marks(b));
        let power = |l: &[Vec2]| l.iter().map(|p| dot(*p, *p)).sum::<f64>().max(1e-9);
        let (first, second) = (power(&one), power(&two));
        let mut best = (f64::MIN, 0, Vec2::new(1., 0.));
        for shift in 0..MARKS {
            let mut fit = Vec2::ZERO;
            for (i, p) in one.iter().enumerate() {
                let q = two[(i + shift) % MARKS];
                fit = fit + Vec2::new(dot(*p, q), p.x * q.y - p.y * q.x);
            }
            // A round shape looks the same however it is turned. Then it was not turned.
            let angle = fit.y.atan2(fit.x).abs();
            let good = fit.length() / (first * second).sqrt() - angle * 0.05;
            if good > best.0 {
                best = (good, shift, fit * (1. / first));
            }
        }
        Self {
            from,
            to,
            turn: best.2,
            shift: best.1 as f64 / MARKS as f64,
        }
    }
    fn apply(&self, p: Vec2) -> Vec2 {
        let (v, t) = (p - self.from, self.turn);
        self.to + Vec2::new(v.x * t.x - v.y * t.y, v.x * t.y + v.y * t.x)
    }
}
fn is_corner(v: &MaskVertex) -> bool {
    dot(unit(v.t_in), unit(v.t_out)) > -0.9
}
/// The same points on the next line, or nothing when they do not describe it any more.
fn carried(path: &MaskPath, before: &[Vec2], line: &[Vec2], size: (f64, f64)) -> Option<MaskPath> {
    let n = path.vertices.len();
    if n < 3 || before.len() < 8 || line.len() < 8 || (area(before) > 0.) != (area(line) > 0.) {
        return None;
    }
    let (old, new) = (Along::new(before), Along::new(line));
    let moved = Moved::between(&old, &new);
    let cell = cell_size(size);
    let arm = (line.len() / 8).clamp(1, 7);
    let sharp: Vec<(f64, Vec2)> = corners(line, CORNER * 0.7)
        .into_iter()
        .map(|i| (new.at[i], tip(line, i, arm)))
        .collect();
    let around = |a: f64, b: f64| (a - b + new.long / 2.).rem_euclid(new.long) - new.long / 2.;
    // Where each point goes, along the line, and whether it is a corner there.
    let mut all: Vec<(f64, Vec2, bool)> = Vec::with_capacity(n);
    for v in &path.vertices {
        let was = old.nearest(v.p, 0., old.long);
        let guess = (was / old.long + moved.shift) * new.long;
        let goal = moved.apply(v.p);
        let way = new.nearest(goal, guess, new.long * 0.06);
        let close = sharp
            .iter()
            .filter(|(at, _)| around(*at, way).abs() < cell * 5.);
        let close = close.min_by(|a, b| {
            let far = |c: &(f64, Vec2)| around(c.0, way).abs();
            far(a).total_cmp(&far(b))
        });
        all.push(match close {
            Some((at, tip)) if is_corner(v) => (way + around(*at, way), *tip, true),
            _ => (way, new.place(way), false),
        });
    }
    // They must still come one after the other.
    let gap = |i: usize| (all[(i + 1) % n].0 - all[i].0).rem_euclid(new.long);
    let once = (0..n).map(gap).sum::<f64>();
    if (once - new.long).abs() > new.long * 0.01 || (0..n).any(|i| gap(i) < cell * 0.5) {
        return None;
    }
    let most = tolerance(size) * 1.25;
    let look = cell * 4.;
    let mut curves = Vec::with_capacity(n);
    for i in 0..n {
        let (here, next, long) = (all[i], all[(i + 1) % n], gap(i));
        // What lies close to a corner was rounded off and says nothing about its sides.
        let skip = |corner: bool| if corner { look.min(long / 4.) } else { 0. };
        let (first, last) = (skip(here.2), long - skip(next.2));
        let steps = (long / cell).ceil().max(4.) as usize;
        let ways = (1..steps).map(|k| long * k as f64 / steps as f64);
        let between = ways.filter(|w| *w > first && *w < last);
        let mut points = vec![here.1];
        points.extend(between.map(|w| new.place(here.0 + w)));
        points.push(next.1);
        let along = |way: f64| unit(new.place(way + look) - new.place(way - look));
        let near = look.min(long / 2.);
        let out = if here.2 {
            unit(new.place(here.0 + near) - here.1)
        } else {
            along(here.0)
        };
        let back = if next.2 {
            unit(new.place(here.0 + long - near) - next.1)
        } else {
            along(next.0) * -1.
        };
        let (curve, off, _) = nearest(&points, out, back, most * 0.5);
        if off > most {
            return None;
        }
        curves.push(curve);
    }
    let vertices = (0..n).map(|i| {
        let (before, now) = (&curves[(i + n - 1) % n], &curves[i]);
        MaskVertex {
            p: now[0],
            t_in: before[2] - before[3],
            t_out: now[1] - now[0],
        }
    });
    Some(MaskPath {
        vertices: vertices.collect(),
        closed: true,
    })
}

fn bounds(line: &[Vec2]) -> [f64; 4] {
    line.iter()
        .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
            [b[0].min(p.x), b[1].min(p.y), b[2].max(p.x), b[3].max(p.y)]
        })
}
/// How much two boxes have in common, 0 to 1. Below zero for two that do not touch, the further the less.
fn alike(a: [f64; 4], b: [f64; 4], size: (f64, f64)) -> f64 {
    let (w, h) = (
        a[2].min(b[2]) - a[0].max(b[0]),
        a[3].min(b[3]) - a[1].max(b[1]),
    );
    let whole = |b: [f64; 4]| (b[2] - b[0]) * (b[3] - b[1]);
    if w > 0. && h > 0. {
        return w * h / (whole(a) + whole(b) - w * h).max(1e-9);
    }
    -((w.min(0.) / size.0).hypot(h.min(0.) / size.1))
}
/// A mask in one frame.
#[derive(Clone)]
struct Now {
    /// Nothing while the piece is not seen.
    path: Option<MaskPath>,
    /// Its points are those of the frame before, moved.
    linked: bool,
}
const NOTHING: Now = Now {
    path: None,
    linked: false,
};
/// One way from the frame an object is followed from. Takes the frames one after the other, and
/// keeps only what becomes of them.
pub struct Walk {
    /// The masks there were, and after them those for pieces there was no mask for.
    pub slots: Vec<Slot>,
    size: (f64, f64),
    /// Of the frame it began with and of every one since.
    times: Vec<Tick>,
    pictures: Vec<i64>,
    /// For each mask, as many.
    all: Vec<Vec<Now>>,
    /// The last line each mask had, and where it was even when it is gone.
    lines: Vec<Option<Vec<Vec2>>>,
    places: Vec<Option<[f64; 4]>>,
}
impl Walk {
    pub fn from(slots: Vec<Slot>, time: Tick, picture: i64, size: (f64, f64)) -> Self {
        let begin = |slot: &Slot| slot.start.clone().filter(|p| !is_away(p, size));
        let paths: Vec<Option<MaskPath>> = slots.iter().map(begin).collect();
        let line = |path: &Option<MaskPath>| path.as_ref().map(|p| dense(p, size));
        let lines: Vec<Option<Vec<Vec2>>> = paths.iter().map(line).collect();
        let first = |path| {
            vec![Now {
                path,
                linked: false,
            }]
        };
        Self {
            slots,
            size,
            times: vec![time],
            pictures: vec![picture],
            places: lines.iter().map(|l| l.as_deref().map(bounds)).collect(),
            lines,
            all: paths.into_iter().map(first).collect(),
        }
    }
    /// Which shape each mask gets. Adds masks when there are more pieces than before.
    fn give(&mut self, mut left: Vec<Shape>) -> Vec<Option<Shape>> {
        left.sort_by(|a, b| area(&b.line).abs().total_cmp(&area(&a.line).abs()));
        let mut given: Vec<Option<Shape>> = vec![None; self.slots.len()];
        // The best pairs first.
        loop {
            let mut best: Option<(f64, usize, usize)> = None;
            for (i, shape) in left.iter().enumerate() {
                for (j, slot) in self.slots.iter().enumerate() {
                    let Some(place) = self.places[j].filter(|_| given[j].is_none()) else {
                        continue;
                    };
                    // One that is there now goes before one that was there once.
                    let here = if self.lines[j].is_some() { 1. } else { 0. };
                    let good = alike(bounds(&shape.line), place, self.size) + here;
                    if slot.hole == shape.hole && best.is_none_or(|b| good > b.0) {
                        best = Some((good, i, j));
                    }
                }
            }
            let Some((_, i, j)) = best else { break };
            given[j] = Some(left.remove(i));
        }
        for shape in left {
            // A mask that was empty from the beginning is as good as a new one.
            let free =
                (0..given.len()).find(|j| given[*j].is_none() && self.slots[*j].hole == shape.hole);
            if let Some(j) = free {
                given[j] = Some(shape);
                continue;
            }
            self.slots.push(Slot {
                hole: shape.hole,
                start: None,
            });
            self.all.push(vec![NOTHING; self.times.len()]);
            self.lines.push(None);
            self.places.push(None);
            given.push(Some(shape));
        }
        given
    }
    pub fn step(&mut self, frame: Frame) {
        if self.pictures.last() == Some(&frame.picture) {
            for all in &mut self.all {
                let path = all.last().and_then(|now| now.path.clone());
                let linked = path.is_some();
                all.push(Now { path, linked });
            }
        } else {
            let given = self.give(frame.shapes);
            for (j, shape) in given.into_iter().enumerate() {
                let Some(shape) = shape else {
                    self.all[j].push(NOTHING);
                    self.lines[j] = None;
                    continue;
                };
                let place = bounds(&shape.line);
                // Something elsewhere is something else, however alike it looks.
                let near = self.places[j].is_some_and(|was| alike(was, place, self.size) > 0.);
                let last = self.all[j].last().and_then(|now| now.path.as_ref());
                let along = last
                    .zip(self.lines[j].as_ref())
                    .filter(|_| near && !frame.cut);
                let same =
                    along.and_then(|(path, line)| carried(path, line, &shape.line, self.size));
                let linked = same.is_some();
                let path = same.unwrap_or_else(|| smooth(&shape.line, tolerance(self.size)));
                self.all[j].push(Now {
                    path: Some(path),
                    linked,
                });
                self.places[j] = Some(place);
                self.lines[j] = Some(shape.line);
            }
        }
        self.times.push(frame.time);
        self.pictures.push(frame.picture);
    }
}
/// A shape as points about as close together as those of a line from the grid.
pub fn dense(path: &MaskPath, size: (f64, f64)) -> Vec<Vec2> {
    let line = path.flatten(0.25);
    let along = Along::new(&line);
    let count = (along.long / cell_size(size)).ceil().clamp(12., 4096.) as usize;
    let places = (0..count).map(|i| along.place(along.long * i as f64 / count as f64));
    places.collect()
}

fn numbers(path: &MaskPath) -> impl Iterator<Item = f64> {
    let all = path.vertices.iter();
    all.flat_map(|v| [v.p.x, v.p.y, v.t_in.x, v.t_in.y, v.t_out.x, v.t_out.y])
}
fn blend(paths: &[(&MaskPath, f64)]) -> MaskPath {
    let mut made = paths[0].0.clone();
    for (i, v) in made.vertices.iter_mut().enumerate() {
        let sum = |part: fn(&MaskVertex) -> Vec2| {
            let all = paths.iter().map(|(p, much)| part(&p.vertices[i]) * *much);
            all.fold(Vec2::ZERO, |a, b| a + b)
        };
        (v.p, v.t_in, v.t_out) = (sum(|v| v.p), sum(|v| v.t_in), sum(|v| v.t_out));
    }
    made
}
/// Hundredths of a pixel. More digits only make the project larger.
fn short(mut path: MaskPath) -> MaskPath {
    let short = |v: Vec2| Vec2::new((v.x * 100.).round() / 100., (v.y * 100.).round() / 100.);
    for v in &mut path.vertices {
        (v.p, v.t_in, v.t_out) = (short(v.p), short(v.t_in), short(v.t_out));
    }
    path
}
/// The time of each entry, the picture it shows, and which of them it was followed from.
struct Line {
    times: Vec<Tick>,
    pictures: Vec<i64>,
    fixed: usize,
}
/// Even movement stays as it is, trembling does not. The user's own shape stays too. Frames that
/// show the same picture keep the same shape.
fn calmed(run: &[&MaskPath], from: usize, line: &Line) -> Vec<MaskPath> {
    let picture = |i: usize| line.pictures[from + i];
    // The first entry of every picture.
    let firsts: Vec<usize> = (0..run.len())
        .filter(|i| *i == 0 || picture(*i) != picture(i - 1))
        .collect();
    let mut all = Vec::with_capacity(run.len());
    for (k, i) in firsts.iter().enumerate() {
        let until = firsts.get(k + 1).copied().unwrap_or(run.len());
        let own = (from + i..from + until).contains(&line.fixed);
        let path = if k == 0 || k + 1 == firsts.len() || own {
            run[*i].clone()
        } else {
            let (before, after) = (run[firsts[k - 1]], run[firsts[k + 1]]);
            blend(&[(before, 0.25), (run[*i], 0.5), (after, 0.25)])
        };
        all.extend(std::iter::repeat_n(path, until - i));
    }
    all
}
/// The keyframes of one mask. `linked` of an entry is about the one before it in time.
fn keyframes(line: &Line, all: &[Now], size: (f64, f64)) -> Vec<Keyframe> {
    let slack = cell_size(size) * 0.15;
    let made = |i: usize, path: MaskPath, hold: bool| {
        let mut made = Keyframe::new(line.times[i], ParamValue::Path(short(path)));
        if hold {
            made.interp = Interpolation::Hold;
        }
        made
    };
    let mut keys = Vec::new();
    let mut from = 0;
    while from < all.len() {
        let Some(first) = &all[from].path else {
            keys.push(made(from, away(size), true));
            from += 1;
            while from < all.len() && all[from].path.is_none() {
                from += 1;
            }
            continue;
        };
        // As long as the points belong together.
        let mut run = vec![first];
        while let Some(Now {
            path: Some(path),
            linked: true,
        }) = all.get(from + run.len())
        {
            run.push(path);
        }
        let calm = calmed(&run, from, line);
        let mut at = 0;
        while at + 1 < calm.len() {
            keys.push(made(from + at, calm[at].clone(), false));
            let mut to = at + 1;
            while to + 1 < calm.len() && to - at < 90 && from + to != line.fixed {
                let far = to + 1;
                let time = |i: usize| line.times[from + i].0 as f64;
                let fits = (at + 1..far).all(|i| {
                    let part = (time(i) - time(at)) / (time(far) - time(at));
                    let way = blend(&[(&calm[at], 1. - part), (&calm[far], part)]);
                    let mut pairs = numbers(&way).zip(numbers(&calm[i]));
                    pairs.all(|(a, b)| (a - b).abs() <= slack)
                });
                if !fits {
                    break;
                }
                to = far;
            }
            at = to;
        }
        keys.push(made(from + at, calm[at].clone(), true));
        from += run.len();
    }
    keys
}
/// A piece or a hole that is only there for so few frames in a row is left out. It would flicker.
const BRIEF: usize = 5;
fn longest(all: &[Now]) -> usize {
    let runs = all.split(|now| now.path.is_none());
    runs.map(<[Now]>::len).max().unwrap_or(0)
}
/// What becomes of two ways from the same frame: the masks, the new ones last, and the keyframes of
/// each in the order of time. `before` goes back in time. The way that was walked second began with
/// the masks of the first.
pub fn lay(before: Walk, after: Walk) -> (Vec<Slot>, Vec<Vec<Keyframe>>) {
    let size = before.size;
    let count = before.times.len() - 1;
    let back = |i: &usize| count - i;
    let line = Line {
        times: (0..count)
            .map(|i| before.times[back(&i)])
            .chain(after.times.iter().copied())
            .collect(),
        pictures: (0..count)
            .map(|i| before.pictures[back(&i)])
            .chain(after.pictures.iter().copied())
            .collect(),
        fixed: count,
    };
    let later = after.times.len();
    let slots = if after.slots.len() > before.slots.len() {
        after.slots
    } else {
        before.slots
    };
    let (mut early, mut late) = (before.all.into_iter(), after.all.into_iter());
    let mut kept = (Vec::new(), Vec::new());
    for slot in slots {
        let early = early.next().unwrap_or_else(|| vec![NOTHING; count + 1]);
        let mut late = late.next().unwrap_or_else(|| vec![NOTHING; later]);
        // Backwards in time a frame is linked to the one after it.
        late[0].linked = early.get(1).is_some_and(|now| now.linked);
        let mut all: Vec<Now> = Vec::with_capacity(count + later);
        let mut linked = false;
        for now in early.into_iter().skip(1).rev() {
            let next = now.linked;
            all.push(Now {
                path: now.path,
                linked,
            });
            linked = next;
        }
        all.extend(late);
        if slot.start.is_some() || longest(&all) >= BRIEF.min(line.times.len()) {
            kept.0.push(slot);
            kept.1.push(keyframes(&line, &all, size));
        }
    }
    kept
}

/// The area of shapes and their middle, without their holes. Nothing when they cover nothing.
pub fn area_and_middle(all: &[(MaskPath, bool)]) -> Option<(f64, Vec2)> {
    let (mut whole, mut sum) = (0., Vec2::ZERO);
    for (path, hole) in all {
        let line = path.flatten(0.5);
        let (mut own, mut at) = (0., Vec2::ZERO);
        // Seen from a point of its own, as numbers far from zero lose digits.
        let from = line.first().copied().unwrap_or_default();
        for (a, b) in line.iter().zip(line.iter().cycle().skip(1)) {
            let (a, b) = (*a - from, *b - from);
            let part = a.x * b.y - b.x * a.y;
            own += part / 2.;
            at = at + (a + b) * (part / 6.);
        }
        if own.abs() < 1e-9 {
            continue;
        }
        let much = if *hole { -own.abs() } else { own.abs() };
        whole += much;
        sum = sum + (from + at * (1. / own)) * much;
    }
    (whole > 1e-6).then(|| (whole, sum * (1. / whole)))
}
/// Which of these values are needed, so that on the straight way between them nothing is further
/// off than `slack`.
pub fn few(times: &[Tick], all: &[Vec<f64>], slack: f64) -> Vec<usize> {
    let mut kept = vec![0];
    let mut at = 0;
    while at + 1 < all.len() {
        let mut to = at + 1;
        while to + 1 < all.len() && to - at < 300 {
            let far = to + 1;
            let time = |i: usize| times[i].0 as f64;
            let fits = (at + 1..far).all(|i| {
                let part = (time(i) - time(at)) / (time(far) - time(at));
                let mut pairs = all[at].iter().zip(&all[far]).zip(&all[i]);
                pairs.all(|((a, b), now)| (a + (b - a) * part - now).abs() <= slack)
            });
            if !fits {
                break;
            }
            to = far;
        }
        kept.push(to);
        at = to;
    }
    kept
}
/// Puts these keyframes in the place of all there were in their time. `fixed` is where nothing
/// changed: what was between there and the keyframes on the other side stays as it was.
pub fn replace(param: &mut Param, mut made: Vec<Keyframe>, fixed: Option<Tick>) {
    let (Some(low), Some(high)) = (made.first().map(|k| k.time), made.last().map(|k| k.time))
    else {
        return;
    };
    let old = &mut param.keyframes;
    let goes_on = old.iter().any(|k| k.time > high);
    let was = old.iter().rfind(|k| k.time <= high).cloned();
    if let (true, true, Some(was), Some(last)) =
        (goes_on, fixed == Some(high), was, made.last_mut())
    {
        last.interp = was.interp;
        last.out_influence = was.out_influence;
    }
    old.retain(|k| k.time < low || k.time > high);
    if let (true, Some(last)) = (
        fixed.is_some_and(|f| f != low),
        old.iter_mut().rfind(|k| k.time < low),
    ) {
        // The next shape is another one now.
        last.interp = Interpolation::Hold;
    }
    old.extend(made);
    old.sort_by_key(|k| k.time);
}

#[cfg(test)]
mod tests {
    use super::super::outline::shapes;
    use super::*;
    const SIZE: (f64, f64) = (1920., 1080.);
    fn grid(f: impl Fn(f64, f64) -> f64) -> Vec<f32> {
        let at = |i: usize| ((i % GRID) as f64 + 0.5, (i / GRID) as f64 + 0.5);
        let all = (0..GRID * GRID).map(at);
        all.map(|(x, y)| f(x, y) as f32).collect()
    }
    /// A shape with two bumps and a corner, turned by `turn`.
    fn bean(x: f64, y: f64, r: f64, turn: f64) -> impl Fn(f64, f64) -> f64 {
        move |a, b| {
            let (a, b) = (a - x, b - y);
            let way = b.atan2(a) - turn;
            r * (1. + 0.2 * (way * 2.).cos() + 0.1 * (way * 3.).sin()) - a.hypot(b)
        }
    }
    /// Both ways, as a job walks them.
    fn lay(
        slots: &mut Vec<Slot>,
        start: Tick,
        before: &[Frame],
        after: &[Frame],
        size: (f64, f64),
    ) -> Vec<Vec<Keyframe>> {
        let walk = |slots: &[Slot], frames: &[Frame]| {
            let mut walk = Walk::from(slots.to_vec(), start, start.0 / 1000, size);
            frames.iter().cloned().for_each(|f| walk.step(f));
            walk
        };
        let after = walk(slots, after);
        let before = walk(&after.slots, before);
        let (made, keys) = super::lay(before, after);
        *slots = made;
        keys
    }
    fn frame(i: usize, f: impl Fn(f64, f64) -> f64) -> Frame {
        Frame {
            time: Tick(i as i64 * 1000),
            picture: i as i64,
            cut: false,
            shapes: shapes(&grid(f), &[], SIZE),
        }
    }
    fn start(f: impl Fn(f64, f64) -> f64) -> Vec<Slot> {
        let all = shapes(&grid(f), &[], SIZE);
        let slot = |s: &Shape| Slot {
            hole: s.hole,
            start: Some(smooth(&s.line, tolerance(SIZE))),
        };
        all.iter().map(slot).collect()
    }
    fn at(keys: &[Keyframe], i: f64) -> MaskPath {
        let mut param = Param::new(ParamValue::Path(MaskPath::default()));
        param.keyframes = keys.to_vec();
        match param.value_at(Tick((i * 1000.) as i64)) {
            ParamValue::Path(p) => p,
            _ => MaskPath::default(),
        }
    }
    /// The part that both have, of what either has, in the whole picture.
    fn same(keys: &[Vec<Keyframe>], slots: &[Slot], i: f64, f: impl Fn(f64, f64) -> f64) -> f64 {
        let now: Vec<(MaskPath, bool)> = keys
            .iter()
            .zip(slots)
            .map(|(k, s)| (at(k, i), s.hole))
            .collect();
        let (mut both, mut either) = (0., 0.);
        for (a, b) in drawn(&now, SIZE).iter().zip(grid(f)) {
            let (a, b) = (*a > 0.5, b > 0.);
            both += f64::from(u8::from(a && b));
            either += f64::from(u8::from(a || b));
        }
        both / f64::max(either, 1.)
    }

    #[test]
    fn a_shape_that_moves_turns_and_grows_keeps_its_points() {
        let way = |i: f64| bean(70. + i * 3., 120., 30. + i * 0.5, i * 0.05);
        let frames: Vec<Frame> = (1..40).map(|i| frame(i, way(i as f64))).collect();
        let mut slots = start(way(0.));
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        assert_eq!(keys.len(), 1);
        for i in 0..40 {
            let same = same(&keys, &slots, i as f64, way(i as f64));
            assert!(same > 0.965, "{i}: {same}");
        }
        let holds = keys[0].iter().filter(|k| k.interp == Interpolation::Hold);
        assert!(holds.count() <= 4, "the points were made anew too often");
        // Half way between two frames too.
        assert!(same(&keys, &slots, 20.5, way(20.5)) > 0.96);
    }
    #[test]
    fn what_moves_evenly_needs_few_keyframes() {
        let way = |i: f64| bean(70. + i * 2., 120., 40., 0.);
        let frames: Vec<Frame> = (1..60).map(|i| frame(i, way(i as f64))).collect();
        let keys = lay(&mut start(way(0.)), Tick(0), &[], &frames, SIZE);
        assert!(keys[0].len() < 20, "{}", keys[0].len());
    }
    #[test]
    fn trembling_gets_less() {
        let still = bean(128., 128., 50., 0.);
        let noise = |i: usize, x: f64, y: f64| {
            let seed = (i * 7919) as f64 + (x / 9.).floor() * 37. + (y / 9.).floor() * 101.;
            ((seed.sin() * 43758.5453).fract()) * 1.2
        };
        let frames: Vec<Frame> = (1..30)
            .map(|i| frame(i, |x, y| still(x, y) + noise(i, x, y)))
            .collect();
        let keys = lay(&mut start(&still), Tick(0), &[], &frames, SIZE);
        let change = |a: &MaskPath, b: &MaskPath| {
            let (a, b) = (
                drawn(&[(a.clone(), false)], SIZE),
                drawn(&[(b.clone(), false)], SIZE),
            );
            a.iter().zip(&b).map(|(a, b)| (a - b).abs()).sum::<f32>()
        };
        let most = tolerance(SIZE);
        let plain = |f: &Frame| smooth(&f.shapes[0].line, most);
        let before: f32 = frames
            .windows(2)
            .map(|w| change(&plain(&w[0]), &plain(&w[1])))
            .sum();
        let after: f32 = (1..29)
            .map(|i| change(&at(&keys[0], i as f64), &at(&keys[0], i as f64 + 1.)))
            .sum();
        assert!(after < before * 0.7, "{after} of {before}");
    }
    #[test]
    fn a_piece_goes_and_comes_back_to_its_own_mask() {
        let body = |x: f64, y: f64| bean(80., 128., 45., 0.)(x, y);
        let arm = |x: f64, y: f64| bean(190., 128., 22., 0.)(x, y);
        let seen = |i: usize| !(5..10).contains(&i);
        let way = move |i: usize| {
            move |x: f64, y: f64| {
                let arm = if seen(i) { arm(x, y) } else { -9. };
                body(x, y).max(arm)
            }
        };
        let frames: Vec<Frame> = (1..15).map(|i| frame(i, way(i))).collect();
        let mut slots = start(way(0));
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        assert_eq!(keys.len(), 2);
        for i in 0..15 {
            let same = same(&keys, &slots, i as f64, way(i));
            assert!(same > 0.97, "{i}: {same}");
        }
        assert!(is_away(&at(&keys[1], 7.4), SIZE) && !is_away(&at(&keys[0], 7.4), SIZE));
    }
    #[test]
    fn a_new_piece_and_a_new_hole_get_masks_that_are_empty_before() {
        let way = |i: usize| {
            move |x: f64, y: f64| {
                let ring = bean(90., 128., 50., 0.)(x, y);
                let hole = if i > 3 {
                    14. - (x - 90.).hypot(y - 128.)
                } else {
                    -9.
                };
                let other = if i > 6 {
                    bean(200., 60., 20., 0.)(x, y)
                } else {
                    -9.
                };
                ring.min(-hole).max(other)
            }
        };
        let frames: Vec<Frame> = (1..15).map(|i| frame(i, way(i))).collect();
        let mut slots = start(way(0));
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        let holes: Vec<bool> = slots.iter().map(|s| s.hole).collect();
        assert_eq!(holes, [false, true, false]);
        for i in 0..10 {
            let same = same(&keys, &slots, i as f64, way(i));
            assert!(same > 0.96, "{i}: {same}");
        }
    }
    #[test]
    fn what_is_there_for_a_moment_gets_no_mask() {
        let way = |i: usize| {
            move |x: f64, y: f64| {
                let speck = if (4..7).contains(&i) { 15. } else { -9. };
                bean(90., 128., 50., 0.)(x, y).max(speck - (x - 200.).hypot(y - 60.))
            }
        };
        let frames: Vec<Frame> = (1..12).map(|i| frame(i, way(i))).collect();
        let mut slots = start(way(0));
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        assert_eq!((keys.len(), slots.len()), (1, 1));
    }
    #[test]
    fn both_ways_from_the_middle_and_out_of_sight() {
        let way = |i: f64| bean(40. + i * 4., 128., 30., 0.);
        let later: Vec<Frame> = (21..40)
            .map(|i| {
                let gone = (28..32).contains(&i);
                frame(i, move |x, y| if gone { -5. } else { way(i as f64)(x, y) })
            })
            .collect();
        let sooner: Vec<Frame> = (0..20).rev().map(|i| frame(i, way(i as f64))).collect();
        let mut slots = start(way(20.));
        let own = slots[0].start.clone().unwrap();
        let keys = lay(&mut slots, Tick(20_000), &sooner, &later, SIZE);
        assert!(keys[0].windows(2).all(|w| w[0].time < w[1].time));
        assert_eq!(at(&keys[0], 20.), short(own));
        for i in (0..28).chain(32..40) {
            let same = same(&keys, &slots, i as f64, way(i as f64));
            assert!(same > 0.965, "{i}: {same}");
        }
        for i in [28., 30.5, 31.9] {
            assert!(is_away(&at(&keys[0], i), SIZE), "{i}");
        }
        assert!(!is_away(&at(&keys[0], 27.9), SIZE));
    }
    #[test]
    fn other_points_are_never_bent_into_each_other() {
        // A square becomes a star at once.
        let square = |x: f64, y: f64| 50. - (x - 128.).abs().max((y - 128.).abs());
        let star = |x: f64, y: f64| {
            let way = (y - 128.).atan2(x - 128.);
            55. + 22. * (way * 5.).cos() - (x - 128.).hypot(y - 128.)
        };
        let frames = [frame(1, square), frame(2, star), frame(3, star)];
        let mut slots = start(square);
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        assert!(same(&keys, &slots, 1.9, square) > 0.97);
        assert!(same(&keys, &slots, 2., star) > 0.96);
    }
    #[test]
    fn a_drawing_covers_what_it_should() {
        let circle = MaskPath::ellipse(Vec2::new(960., 540.), Vec2::new(300., 200.));
        let inner = MaskPath::rect(900., 500., 1020., 580.);
        let all = drawn(&[(circle.clone(), false), (inner, true)], SIZE);
        let area: f32 = all.iter().sum::<f32>() / (GRID * GRID) as f32;
        let right = (std::f64::consts::PI * 300. * 200. - 120. * 80.) / (1920. * 1080.);
        assert!((f64::from(area) - right).abs() < 0.001, "{area} {right}");
        assert!(drawn(&[(away(SIZE), false)], SIZE).iter().all(|v| *v == 0.));
    }

    /// A mask that is there from the start with the same shape somewhere else, one frame later.
    fn jump(cut: bool, far: f64) -> Vec<Keyframe> {
        let mut next = frame(1, bean(60. + far, 128., 30., 0.));
        next.cut = cut;
        let frames = [next, frame(2, bean(60. + far, 128., 30., 0.))];
        lay(
            &mut start(bean(60., 128., 30., 0.)),
            Tick(0),
            &[],
            &frames,
            SIZE,
        )
        .remove(0)
    }
    #[test]
    fn nothing_is_linked_across_a_cut_or_a_leap() {
        // How far the shape has gone half-way to the next frame, in cells.
        let gone = |keys: &[Keyframe]| {
            let to = at(keys, 0.5).centroid() - at(keys, 0.).centroid();
            to.x / SIZE.0 * 256.
        };
        assert!(gone(&jump(false, 10.)) > 2.);
        assert!(gone(&jump(true, 10.)).abs() < 0.1);
        assert!(gone(&jump(false, 120.)).abs() < 0.1);
    }
    #[test]
    fn a_picture_that_stays_keeps_its_shape() {
        // Slow motion: every picture twice.
        let way = |i: usize| bean(60. + (i / 2) as f64 * 8., 128., 30., 0.);
        let frames: Vec<Frame> = (1..20)
            .map(|i| Frame {
                picture: (i / 2) as i64,
                ..frame(i, way(i))
            })
            .collect();
        let mut slots = start(way(0));
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        for i in 0..20 {
            let same = same(&keys, &slots, i as f64, way(i));
            assert!(same > 0.965, "{i}: {same}");
        }
        for i in (2..18).step_by(2) {
            let (a, b) = (at(&keys[0], i as f64), at(&keys[0], i as f64 + 1.));
            assert!((a.centroid() - b.centroid()).length() < 1., "{i}");
        }
    }
    #[test]
    fn a_mask_that_is_empty_at_first_is_used_again() {
        let way = |i: usize| {
            move |x: f64, y: f64| {
                let other = if i > 3 { 20. } else { -9. };
                bean(80., 128., 45., 0.)(x, y).max(other - (x - 200.).hypot(y - 128.))
            }
        };
        let frames: Vec<Frame> = (1..12).map(|i| frame(i, way(i))).collect();
        let mut slots = start(way(0));
        slots.push(Slot {
            hole: false,
            start: Some(away(SIZE)),
        });
        let keys = lay(&mut slots, Tick(0), &[], &frames, SIZE);
        assert_eq!(keys.len(), 2);
        assert!(is_away(&at(&keys[1], 2.), SIZE) && !is_away(&at(&keys[1], 6.), SIZE));
    }
    #[test]
    fn what_was_on_the_other_side_stays() {
        let path = |x: f64| ParamValue::Path(MaskPath::rect(x, 0., x + 10., 10.));
        let set = |times: &[i64]| {
            let mut param = Param::new(path(0.));
            let keys = times
                .iter()
                .map(|t| Keyframe::new(Tick(*t), path(*t as f64)));
            param.keyframes = keys.collect();
            param
        };
        let x = |param: &Param, t: i64| match param.value_at(Tick(t)) {
            ParamValue::Path(p) => p.vertices[0].p.x,
            _ => f64::NAN,
        };
        let held = |t: i64, at: f64| Keyframe {
            interp: Interpolation::Hold,
            ..Keyframe::new(Tick(t), path(at))
        };
        // Backward from 10, with a movement from 0 to 20 that goes on after it.
        let mut param = set(&[0, 20]);
        replace(
            &mut param,
            vec![held(0, 500.), held(10, 10.)],
            Some(Tick(10)),
        );
        assert_eq!([5, 10, 15, 20].map(|t| x(&param, t)), [500., 10., 15., 20.]);
        // Forward from 10.
        let mut param = set(&[0, 20]);
        replace(
            &mut param,
            vec![held(10, 10.), held(20, 700.)],
            Some(Tick(10)),
        );
        assert_eq!([5, 10, 15, 20].map(|t| x(&param, t)), [5., 10., 10., 700.]);
        // Stopped on the way back: the shape before does not bend into the new one.
        let mut param = set(&[0, 20]);
        replace(
            &mut param,
            vec![held(6, 900.), held(10, 10.)],
            Some(Tick(10)),
        );
        assert_eq!([3, 6, 15].map(|t| x(&param, t)), [0., 900., 15.]);
    }
}
