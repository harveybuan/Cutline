//! Cutline's own looks, written as formulas on the picture's values as they are shown (0 to 1).
use filmcraft_color::{Lut, Lut3d};

type Rgb = [f32; 3];
pub struct Own {
    pub id: &'static str,
    pub name: &'static str,
    pub folder: &'static str,
    look: fn(Rgb) -> Rgb,
}
impl Own {
    pub fn lut(&self) -> Lut {
        let mut cube = Lut3d::from_fn(33, |c| (self.look)(c).map(|v| v.clamp(0., 1.)));
        cube.title = self.name.into();
        Lut::from_cube(cube)
    }
}

fn light(c: Rgb) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
fn soft(from: f32, to: f32, v: f32) -> f32 {
    let t = ((v - from) / (to - from)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
/// More contrast around the middle that leaves black and white where they are.
fn punch(c: Rgb, by: f32) -> Rgb {
    c.map(|v| mix(v, v * v * (3. - 2. * v), by))
}
fn saturate(c: Rgb, by: f32) -> Rgb {
    let l = light(c);
    c.map(|v| l + (v - l) * by)
}
/// Blacks no darker and whites no brighter than these, as on a print.
fn print(c: Rgb, black: f32, white: f32) -> Rgb {
    c.map(|v| black + v.clamp(0., 1.) * (white - black))
}
/// Colours added to the dark and to the bright parts.
fn tone(c: Rgb, dark: Rgb, bright: Rgb) -> Rgb {
    let l = light(c).clamp(0., 1.);
    let (d, b) = ((1. - l) * (1. - l) * l.sqrt(), l * (1. - l));
    std::array::from_fn(|k| c[k] + dark[k] * d + bright[k] * b * 2.)
}
/// How much a colour looks like skin, 0 to 1: between red and yellow, and not grey.
fn skin(c: Rgb) -> f32 {
    let (top, low) = (c[0].max(c[1]).max(c[2]), c[0].min(c[1]).min(c[2]));
    let much = top - low;
    if much < 1e-4 || c[0] < top {
        return 0.;
    }
    let hue = (c[1] - c[2]) / much;
    let near = soft(-0.1, 0.2, hue) * (1. - soft(0.75, 1., hue));
    near * soft(0.04, 0.2, much / top.max(1e-4))
}
/// The grey a film sees that takes more or less of each colour.
fn grey(c: Rgb, parts: Rgb) -> Rgb {
    let all: f32 = parts.iter().sum();
    [(c[0] * parts[0] + c[1] * parts[1] + c[2] * parts[2]) / all; 3]
}

pub const ALL: [Own; 12] = [
    Own {
        id: "clean-punch",
        name: "Clean punch",
        folder: "Everyday",
        look: |c| saturate(punch(c, 0.35), 1.08),
    },
    Own {
        id: "clean-skin",
        name: "Clean skin",
        folder: "Everyday",
        look: |c| {
            // Skin keeps its own colour while the rest gets more.
            let much = mix(1.14, 1., skin(c));
            tone(
                saturate(punch(c, 0.2), much),
                [0.; 3],
                [0.012, 0.004, -0.01],
            )
        },
    },
    Own {
        id: "soft-daylight",
        name: "Soft daylight",
        folder: "Everyday",
        look: |c| {
            print(
                tone(saturate(c, 0.96), [0.01, 0.01, 0.02], [0.02, 0.012, -0.012]),
                0.025,
                0.985,
            )
        },
    },
    Own {
        id: "teal-orange",
        name: "Teal and orange",
        folder: "Cinema",
        look: |c| {
            let s = skin(c);
            let cool = tone(punch(c, 0.35), [-0.06, 0.03, 0.06], [0.05, 0.01, -0.05]);
            let warm = tone(punch(c, 0.25), [0.; 3], [0.03, 0.008, -0.03]);
            std::array::from_fn(|k| mix(cool[k], warm[k], s))
        },
    },
    Own {
        id: "blockbuster",
        name: "Blockbuster",
        folder: "Cinema",
        look: |c| {
            saturate(
                tone(punch(c, 0.55), [-0.05, 0.015, 0.05], [0.04, 0.012, -0.03]),
                0.92,
            )
        },
    },
    Own {
        id: "golden-hour",
        name: "Golden hour",
        folder: "Cinema",
        look: |c| {
            tone(
                saturate(punch(c, 0.2), 1.06),
                [0.02, 0., -0.01],
                [0.07, 0.03, -0.06],
            )
        },
    },
    Own {
        id: "moonlight",
        name: "Moonlight",
        folder: "Night",
        look: |c| {
            let c = saturate(c, 0.6).map(|v| v.max(0.).powf(1.35));
            tone(c, [-0.03, 0.01, 0.09], [-0.03, 0.005, 0.05])
        },
    },
    Own {
        id: "neon-night",
        name: "Neon night",
        folder: "Night",
        look: |c| {
            tone(
                saturate(punch(c, 0.45), 1.25),
                [0.04, -0.03, 0.09],
                [0.02, -0.01, 0.03],
            )
        },
    },
    Own {
        id: "warm-print",
        name: "Warm print",
        folder: "Film",
        look: |c| {
            print(
                tone(
                    saturate(punch(c, 0.45), 0.94),
                    [-0.015, 0.012, 0.01],
                    [0.035, 0.015, -0.03],
                ),
                0.03,
                0.97,
            )
        },
    },
    Own {
        id: "faded-negative",
        name: "Faded negative",
        folder: "Film",
        look: |c| {
            print(
                tone(saturate(c, 0.78), [0.01, 0.02, 0.04], [0.03, 0.02, -0.01]),
                0.09,
                0.93,
            )
        },
    },
    Own {
        id: "silver",
        name: "Silver",
        folder: "Black and white",
        look: |c| punch(grey(c, [0.3, 0.59, 0.11]), 0.35),
    },
    Own {
        id: "red-filter",
        name: "Red filter",
        folder: "Black and white",
        look: |c| punch(grey(c, [0.68, 0.28, 0.04]), 0.6),
    },
];

#[cfg(test)]
mod tests {
    use super::*;
    fn steps() -> impl Iterator<Item = Rgb> {
        (0..1331).map(|i| [i % 11, i / 11 % 11, i / 121].map(|v| v as f32 / 10.))
    }
    #[test]
    fn every_look_has_its_own_name_and_does_something() {
        let mut names: Vec<_> = ALL.iter().flat_map(|o| [o.id, o.name]).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), ALL.len() * 2);
        for own in &ALL {
            let lut = own.lut();
            let most = steps().flat_map(|c| (0..3).map(move |k| (c, k)));
            let most = most
                .map(|(c, k)| (lut.apply(c)[k] - c[k]).abs())
                .fold(0., f32::max);
            assert!(most > 0.03, "{} changes {most}", own.name);
        }
    }
    #[test]
    fn brighter_grey_never_gets_darker() {
        for own in &ALL {
            let lut = own.lut();
            let greys: Vec<f32> = (0..=200)
                .map(|i| light(lut.apply([i as f32 / 200.; 3])))
                .collect();
            assert!(
                greys.windows(2).all(|w| w[1] >= w[0] - 1e-5),
                "{}",
                own.name
            );
            assert!(
                greys[0] < 0.12 && greys[200] > 0.85,
                "{} {} {}",
                own.name,
                greys[0],
                greys[200]
            );
        }
    }
    #[test]
    fn black_and_white_has_no_colour() {
        for own in ALL.iter().filter(|o| o.folder == "Black and white") {
            let lut = own.lut();
            for c in steps() {
                let v = lut.apply(c);
                assert!(
                    (v[0] - v[1]).abs() < 1e-4 && (v[1] - v[2]).abs() < 1e-4,
                    "{}",
                    own.name
                );
            }
        }
    }
}
