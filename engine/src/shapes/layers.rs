//! Shapes as layers of a graphic, few enough to edit and to play.
use super::outline::{Line, bounds, joined, lines};
use super::{Shape, svg};
use filmcraft_geom::Vec2;
use filmcraft_project::graphic::SHAPE_LAYER;
use filmcraft_project::{EffectInstance, ParamValue, effect::find_effect};

/// The engine keeps 96 drawn layers. With more of them each would be drawn again for every frame.
const MOST: usize = 80;
/// Number of the free shape among the kinds of shapes.
const PATH: u32 = 3;

struct Group {
    /// Its colour, and how much of it is there.
    color: ([u8; 3], u8),
    lines: Vec<Line>,
    /// The box around each shape in it.
    boxes: Vec<[f64; 4]>,
}
fn meet(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
}
/// Shapes of one colour become one layer, where nothing between them in the stack would end up on
/// the wrong side.
fn grouped(shapes: &[(&Shape, Vec<Line>)]) -> Vec<Group> {
    let mut all: Vec<Group> = Vec::new();
    for (shape, lines) in shapes {
        let here = bounds(lines.iter().flatten());
        let mut to = None;
        for (i, group) in all.iter().enumerate().rev() {
            if group.color == (shape.color, shape.there) {
                to = Some(i);
                break;
            }
            if group.boxes.iter().any(|b| meet(b, &here)) {
                break;
            }
        }
        match to {
            Some(i) => {
                all[i].lines.extend(lines.iter().cloned());
                all[i].boxes.push(here);
            }
            None => all.push(Group {
                color: (shape.color, shape.there),
                lines: lines.clone(),
                boxes: vec![here],
            }),
        }
    }
    all
}
fn layer(number: usize, (color, there): ([u8; 3], u8), lines: Vec<Line>) -> Option<EffectInstance> {
    let [x0, y0, x1, y1] = bounds(lines.iter().flatten());
    let middle = Vec2::new((x0 + x1) / 2., (y0 + y1) / 2.);
    let points = joined(lines).into_iter();
    let points = points.map(|p| [(p[0] - middle.x) as f32, (p[1] - middle.y) as f32]);
    let mut made = find_effect(SHAPE_LAYER)?.instance();
    let part = |v: u8| f32::from(v) / 255.;
    let fill = [part(color[0]), part(color[1]), part(color[2]), part(there)];
    let name = format!("Shape {number} {}", svg::hex(color));
    let values = [
        ("name", ParamValue::Text(name)),
        ("shape", ParamValue::Choice(PATH)),
        ("points", ParamValue::Curve(points.collect())),
        ("size", ParamValue::Vec2(Vec2::new(x1 - x0, y1 - y0))),
        ("position", ParamValue::Vec2(middle)),
        ("fill_color", ParamValue::Color(fill)),
    ];
    for (id, value) in values {
        made.params.get_mut(id)?.value = value;
    }
    Some(made)
}
/// The layers, the first at the back, and how many small shapes there was no room for.
pub fn of(shapes: &[Shape]) -> (Vec<EffectInstance>, usize) {
    let all: Vec<(&Shape, Vec<Line>)> = shapes
        .iter()
        .map(|s| (s, lines(&s.path)))
        .filter(|(_, lines)| !lines.is_empty())
        .collect();
    let made = |groups: Vec<(([u8; 3], u8), Vec<Line>)>| {
        let all = groups.into_iter().enumerate();
        all.filter_map(|(i, (color, lines))| layer(i + 1, color, lines))
            .collect()
    };
    if all.len() <= MOST {
        let each = all
            .into_iter()
            .map(|(s, lines)| ((s.color, s.there), lines));
        return (made(each.collect()), 0);
    }
    // The largest that fit. More shapes never make fewer layers by much, so halving finds it.
    let mut sizes: Vec<f64> = all.iter().map(|(s, _)| s.size).collect();
    sizes.sort_by(|a, b| b.total_cmp(a));
    let with = |count: usize| {
        let least = sizes[count - 1];
        let large: Vec<(&Shape, Vec<Line>)> = all
            .iter()
            .filter(|(s, _)| s.size >= least)
            .cloned()
            .collect();
        (large.len(), grouped(&large))
    };
    let (mut fits, mut over) = (MOST, all.len() + 1);
    let mut best = with(fits);
    while over - fits > 1 {
        let middle = (fits + over) / 2;
        let tried = with(middle);
        if tried.1.len() <= MOST {
            (fits, best) = (middle, tried);
        } else {
            over = middle;
        }
    }
    let dropped = all.len() - best.0;
    let groups = best.1.into_iter().map(|g| (g.color, g.lines));
    let mut layers: Vec<EffectInstance> = made(groups.collect());
    // Shapes of the same size come together, which can be a few too many.
    layers.truncate(MOST);
    (layers, dropped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use kurbo::Shape as _;
    fn square(x: f64, y: f64, side: f64, color: u8) -> Shape {
        Shape {
            color: [color; 3],
            there: 255,
            path: kurbo::Rect::new(x, y, x + side, y + side).to_path(0.1),
            size: side * side,
        }
    }
    #[test]
    fn a_few_shapes_are_a_layer_each() {
        let (made, dropped) = of(&[square(0., 0., 100., 1), square(20., 30., 10., 2)]);
        assert_eq!((made.len(), dropped), (2, 0));
        let at = made[1].params["position"].value.as_vec2().unwrap();
        assert_eq!((at.x, at.y), (25., 35.));
        assert_eq!(made[1].params["points"].value.as_curve().unwrap().len(), 4);
    }
    #[test]
    fn many_shapes_of_a_colour_share_a_layer() {
        let mut all = vec![square(0., 0., 1000., 9)];
        all.extend((0..200).map(|i| {
            square(
                f64::from(i % 20) * 50.,
                f64::from(i / 20) * 50.,
                20.,
                1 + (i % 2) as u8,
            )
        }));
        let (made, dropped) = of(&all);
        assert_eq!((made.len(), dropped), (3, 0));
    }
    #[test]
    fn nothing_ends_up_on_the_wrong_side() {
        // Dark on light on dark, over and over in one place: no two can share a layer.
        let all: Vec<Shape> = (0..120)
            .map(|i| {
                square(
                    f64::from(i),
                    f64::from(i),
                    1000. - 2. * f64::from(i),
                    1 + (i % 2) as u8,
                )
            })
            .collect();
        let (made, dropped) = of(&all);
        assert_eq!((made.len(), dropped), (80, 40));
    }
}
