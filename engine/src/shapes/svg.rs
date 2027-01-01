//! Shapes as an SVG file, with their curves.
use super::Shape;
use kurbo::PathEl;
use std::fmt::Write;

/// Two decimals are far finer than anyone sees, also enlarged.
fn number(v: f64) -> String {
    let short = format!("{v:.2}");
    let short = short.trim_end_matches('0').trim_end_matches('.');
    if short == "-0" {
        "0".into()
    } else {
        short.into()
    }
}
pub fn hex(color: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", color[0], color[1], color[2])
}
pub fn write(shapes: &[Shape], size: (u32, u32)) -> String {
    let (w, h) = size;
    let mut all = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">"#
    );
    for shape in shapes {
        let mut way = String::new();
        let mut put = |kind: char, points: &[kurbo::Point]| {
            way.push(kind);
            for (i, p) in points.iter().enumerate() {
                let gap = if i > 0 { " " } else { "" };
                let _ = write!(way, "{gap}{} {}", number(p.x), number(p.y));
            }
        };
        for piece in shape.path.elements() {
            match *piece {
                PathEl::MoveTo(p) => put('M', &[p]),
                PathEl::LineTo(p) => put('L', &[p]),
                PathEl::QuadTo(a, p) => put('Q', &[a, p]),
                PathEl::CurveTo(a, b, p) => put('C', &[a, b, p]),
                PathEl::ClosePath => put('Z', &[]),
            }
        }
        let sheer = match shape.there {
            255 => String::new(),
            there => format!(" fill-opacity=\"{}\"", number(f64::from(there) / 255.)),
        };
        let _ = write!(
            all,
            "\n<path fill=\"{}\"{sheer} d=\"{way}\"/>",
            hex(shape.color)
        );
    }
    all + "\n</svg>\n"
}

#[cfg(test)]
mod tests {
    use super::*;
    use kurbo::BezPath;
    #[test]
    fn curves_and_holes_are_kept() {
        let path = BezPath::from_svg("M0 0L10 0L10 10.126ZM2 2C3 2 4 3 4 -0.001Z").unwrap();
        let shape = Shape {
            color: [255, 0, 16],
            there: 255,
            path,
            size: 1.,
        };
        let text = write(&[shape], (20, 10));
        assert!(text.contains(r#"viewBox="0 0 20 10""#));
        let way = r##"<path fill="#ff0010" d="M0 0L10 0L10 10.13ZM2 2C3 2 4 3 4 0Z"/>"##;
        assert!(text.contains(way), "{text}");
    }
}
