//! Logos: the tracer's own mode for flat colours gives the cleanest lines, but it knows no holes
//! that show what is behind. So these get a colour nothing else has, and are cut out afterwards.
use super::Shape;
use craft_trace::{Raster, TraceError, TraceParams, preset};
use kurbo::{BezPath, PathEl, Point, Rect, Shape as _};

/// How near a colour of the answer is to the one that was given.
const SAME: i32 = 40;

fn apart(a: [u8; 3], b: [u8; 3]) -> i32 {
    let parts = a.iter().zip(b);
    let all = parts.map(|(a, b)| (i32::from(*a) - i32::from(b)).pow(2));
    f64::from(all.sum::<i32>()).sqrt() as i32
}
/// The strong colour that is farthest from every colour in the picture.
fn unused(picture: &Raster) -> [u8; 3] {
    let mut there = std::collections::HashSet::new();
    for p in picture.rgba.chunks_exact(4).filter(|p| p[3] > 127) {
        there.insert([p[0] >> 3, p[1] >> 3, p[2] >> 3]);
    }
    let there: Vec<[u8; 3]> = there.into_iter().map(|c| c.map(|v| v << 3 | 4)).collect();
    let strong = (0..27).map(|n| [n % 3, n / 3 % 3, n / 9].map(|v: u8| [0, 128, 255][v as usize]));
    // White is special to the tracer.
    let strong = strong.filter(|c| *c != [255; 3]);
    let free = |c: &[u8; 3]| there.iter().map(|t| apart(*t, *c)).min();
    strong.max_by_key(free).unwrap_or([255, 0, 255])
}
/// The picture over a colour, or nothing when it has no hole anywhere.
fn over(picture: &Raster, color: [u8; 3]) -> Option<Raster> {
    if picture.rgba.chunks_exact(4).all(|p| p[3] == 255) {
        return None;
    }
    let pixel = |p: &[u8]| {
        let there = u32::from(p[3]);
        let part = |i: usize| {
            let sum = u32::from(p[i]) * there + u32::from(color[i]) * (255 - there);
            ((sum + 127) / 255) as u8
        };
        [part(0), part(1), part(2), 255]
    };
    let rgba = picture.rgba.chunks_exact(4).flat_map(pixel).collect();
    Raster::new(picture.width, picture.height, rgba).ok()
}
fn reversed(path: &BezPath) -> BezPath {
    path.reverse_subpaths()
}
/// Places inside a path, for asking what covers it.
pub fn inside(path: &BezPath) -> Vec<Point> {
    const SIDE: usize = 24;
    let b = path.bounding_box();
    let at = |i: usize, from: f64, size: f64| from + (i as f64 + 0.5) / SIDE as f64 * size;
    let all = (0..SIDE * SIDE).map(|n| {
        Point::new(
            at(n % SIDE, b.x0, b.width()),
            at(n / SIDE, b.y0, b.height()),
        )
    });
    all.filter(|p| path.winding(*p) != 0).collect()
}
/// Cuts `hole` out of what lies under it. The tracer fills a shape whole and lays what it encloses
/// above it, so a hole is either entirely in a shape or beside it.
pub fn cut(under: &mut [Shape], hole: &BezPath) {
    let places = inside(hole);
    if places.is_empty() {
        return;
    }
    for shape in under {
        let covered = places.iter().filter(|p| shape.path.winding(**p) != 0);
        if covered.count() * 20 < places.len() * 19 {
            continue;
        }
        let same_way = shape.path.area() * hole.area() > 0.;
        let way = if same_way {
            reversed(hole)
        } else {
            hole.clone()
        };
        let first = way
            .elements()
            .iter()
            .filter(|e| matches!(e, PathEl::MoveTo(_)));
        debug_assert!(first.count() > 0);
        shape.path.extend(way.iter());
    }
}
/// Shapes of a picture with few flat colours. `around` is a colour to leave out where it reaches the
/// picture's edge.
pub fn trace(
    picture: &Raster,
    wanted: &TraceParams,
    around: Option<[u8; 3]>,
    most: usize,
) -> Result<Vec<Shape>, TraceError> {
    let logo = preset("Flat Logo").unwrap_or_default();
    let params = TraceParams {
        colors: wanted.colors.min(9) + 1,
        paths: wanted.paths,
        noise: wanted.noise,
        ..logo
    };
    let nothing = unused(picture);
    let solid = over(picture, nothing);
    let found = craft_trace::trace_within(solid.as_ref().unwrap_or(picture), &params, most)?;
    let (w, h) = (f64::from(picture.width), f64::from(picture.height));
    let middle = Rect::new(1., 1., w - 1., h - 1.);
    let mut all: Vec<Shape> = Vec::with_capacity(found.paths.len());
    for one in found.paths {
        let path = one.path.to_bezpath();
        if solid.is_some() && apart(one.color, nothing) < SAME {
            cut(&mut all, &path);
            continue;
        }
        let b = path.bounding_box();
        let at_edge = b.x0 < middle.x0 || b.y0 < middle.y0 || b.x1 > middle.x1 || b.y1 > middle.y1;
        if at_edge && around.is_some_and(|c| apart(one.color, c) < SAME) {
            cut(&mut all, &path);
            continue;
        }
        all.push(Shape {
            color: one.color,
            there: 255,
            path,
            size: one.pixels as f64,
        });
    }
    all.retain(|s| s.path.area().abs() > 0.01);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A dark square with a round hole, in which a white dot lies.
    fn picture(behind: [u8; 4]) -> Raster {
        Raster::from_fn(120, 120, |x, y| {
            let far = (f64::from(x) - 59.5).hypot(f64::from(y) - 59.5);
            let within = (10..110).contains(&x) && (10..110).contains(&y);
            match far {
                f if f < 12. => [255; 4],
                f if f < 35. => behind,
                _ if within => [20, 40, 80, 255],
                _ => behind,
            }
        })
    }
    fn there(all: &[Shape], x: f64, y: f64) -> Option<[u8; 3]> {
        let on = all.iter().rev();
        let mut on = on.filter(|s| s.path.winding(Point::new(x, y)) != 0);
        on.next().map(|s| s.color)
    }
    #[test]
    fn what_is_transparent_stays_so() {
        let all = trace(&picture([0; 4]), &TraceParams::default(), None, 10_000).unwrap();
        assert!(there(&all, 60., 60.).unwrap().iter().all(|v| *v > 240));
        assert_eq!(there(&all, 60., 38.), None);
        assert_eq!(there(&all, 3., 3.), None);
        assert!(there(&all, 15., 15.).is_some());
        assert_eq!(all.len(), 2);
    }
    #[test]
    fn paper_goes_only_where_it_reaches_the_edge() {
        let paper = [250, 230, 200];
        let sheet = picture([250, 230, 200, 255]);
        let whole = trace(&sheet, &TraceParams::default(), None, 10_000).unwrap();
        assert!(there(&whole, 3., 3.).is_some());
        let alone = trace(&sheet, &TraceParams::default(), Some(paper), 10_000).unwrap();
        assert_eq!(there(&alone, 3., 3.), None);
        assert!(there(&alone, 60., 38.).is_some());
        assert!(there(&alone, 15., 15.).is_some());
    }
    #[test]
    fn the_colour_for_nothing_is_a_free_one() {
        let used = unused(&picture([255, 0, 255, 255]));
        assert!(apart(used, [255, 0, 255]) > 100 && apart(used, [20, 40, 80]) > 100);
    }
}
