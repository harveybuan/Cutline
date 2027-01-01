//! Areas one can see through evenly, such as a pale shadow or glass. They are traced like solid ones
//! and get back how much is there afterwards. Soft edges are no such areas: shapes have sharp ones.
use super::Shape;
use super::flat::{cut, inside};
use craft_trace::Raster;

/// So far around a pixel it has to be the same, and so little may it differ.
const REACH: usize = 3;
const EVEN: u8 = 3;
/// More or less than this is as good as solid or nothing.
const SHEER: std::ops::RangeInclusive<u8> = 13..=242;

/// The picture with these areas solid, or nothing when it has none worth mentioning.
pub fn solid(picture: &Raster) -> Option<Raster> {
    let (w, h) = (picture.width as usize, picture.height as usize);
    let there = |x: usize, y: usize| picture.rgba[(y * w + x) * 4 + 3];
    let even = |x: usize, y: usize| {
        let here = there(x, y);
        let like = |v: u8| v.abs_diff(here) <= EVEN;
        SHEER.contains(&here)
            && x >= REACH
            && y >= REACH
            && x + REACH < w
            && y + REACH < h
            && like(there(x - REACH, y))
            && like(there(x + REACH, y))
            && like(there(x, y - REACH))
            && like(there(x, y + REACH))
    };
    let flags: Vec<bool> = (0..w * h).map(|i| even(i % w, i / w)).collect();
    let count = flags.iter().filter(|f| **f).count();
    let visible = picture.rgba.chunks_exact(4).filter(|p| p[3] > 0).count();
    if count * 500 <= visible {
        return None;
    }
    // The edge of such an area goes from nothing to what it has, and now from nothing to all.
    let mut rgba = picture.rgba.clone();
    for (i, pixel) in rgba.chunks_exact_mut(4).enumerate() {
        let (x, y) = (i % w, i / w);
        let (xs, ys) = (
            x.saturating_sub(REACH)..(x + REACH + 1).min(w),
            y.saturating_sub(REACH)..(y + REACH + 1).min(h),
        );
        let near = ys.flat_map(|y| xs.clone().map(move |x| y * w + x));
        let most = near
            .filter(|n| flags[*n])
            .map(|n| picture.rgba[n * 4 + 3])
            .max();
        if let Some(most) = most {
            pixel[3] = (u32::from(pixel[3]) * 255 / u32::from(most)).min(255) as u8;
        }
    }
    Raster::new(picture.width, picture.height, rgba).ok()
}
/// Looks up in the picture how much of each shape is there, and lets what is behind it be seen.
pub fn restore(all: &mut [Shape], picture: &Raster) {
    use kurbo::Shape as _;
    for i in 0..all.len() {
        let mut seen: Vec<u8> = Vec::new();
        for place in inside(&all[i].path) {
            let (x, y) = (place.x as u32, place.y as u32);
            let covered = all[i + 1..].iter().any(|s| s.path.winding(place) != 0);
            if !covered && place.x >= 0. && place.y >= 0. && x < picture.width && y < picture.height
            {
                seen.push(picture.pixel(x, y)[3]);
            }
        }
        if seen.is_empty() {
            continue;
        }
        seen.sort_unstable();
        let middle = seen[seen.len() / 2];
        if SHEER.contains(&middle) {
            all[i].there = middle;
            let (under, rest) = all.split_at_mut(i);
            cut(under, &rest[0].path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn picture(edge: bool) -> Raster {
        Raster::from_fn(200, 100, |x, _| {
            let there = match x {
                20..90 => 255,
                110..180 if !edge => 102,
                // A soft edge over forty pixels.
                90..130 if edge => 255 - ((x - 90) * 6) as u8,
                _ => 0,
            };
            [200, 30, 40, there]
        })
    }
    #[test]
    fn an_even_area_is_found_and_a_soft_edge_is_not() {
        let solid = solid(&picture(false)).unwrap();
        assert_eq!(solid.pixel(150, 50)[3], 255);
        assert_eq!(solid.pixel(100, 50)[3], 0);
        assert!(super::solid(&picture(true)).is_none());
    }
    #[test]
    fn it_gets_back_how_much_is_there() {
        let picture = picture(false);
        let solid = solid(&picture).unwrap();
        let wanted = craft_trace::TraceParams::default();
        let mut all = super::super::flat::trace(&solid, &wanted, None, 10_000).unwrap();
        restore(&mut all, &picture);
        let mut there: Vec<u8> = all.iter().map(|s| s.there).collect();
        there.sort_unstable();
        assert_eq!(there, [102, 255]);
    }
}
