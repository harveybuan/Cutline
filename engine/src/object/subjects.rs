//! The people and things in a picture, found by YOLOX, so that a click on one of them is enough.
use filmcraft_geom::Vec2;
use serde_json::{Value, json};

/// The detector takes pictures of this many points each way, the larger side filling it.
pub const SIDE: usize = 640;
/// Places it looks at, each with a box, and how sure it is of every kind of thing there.
pub const PLACES: usize = 8400;
const KINDS: [&str; 80] = [
    "person",
    "bicycle",
    "car",
    "motorcycle",
    "airplane",
    "bus",
    "train",
    "truck",
    "boat",
    "traffic light",
    "fire hydrant",
    "stop sign",
    "parking meter",
    "bench",
    "bird",
    "cat",
    "dog",
    "horse",
    "sheep",
    "cow",
    "elephant",
    "bear",
    "zebra",
    "giraffe",
    "backpack",
    "umbrella",
    "handbag",
    "tie",
    "suitcase",
    "frisbee",
    "skis",
    "snowboard",
    "sports ball",
    "kite",
    "baseball bat",
    "baseball glove",
    "skateboard",
    "surfboard",
    "tennis racket",
    "bottle",
    "wine glass",
    "cup",
    "fork",
    "knife",
    "spoon",
    "bowl",
    "banana",
    "apple",
    "sandwich",
    "orange",
    "broccoli",
    "carrot",
    "hot dog",
    "pizza",
    "donut",
    "cake",
    "chair",
    "couch",
    "potted plant",
    "bed",
    "dining table",
    "toilet",
    "tv",
    "laptop",
    "mouse",
    "remote",
    "keyboard",
    "cell phone",
    "microwave",
    "oven",
    "toaster",
    "sink",
    "refrigerator",
    "book",
    "clock",
    "vase",
    "scissors",
    "teddy bear",
    "hair drier",
    "toothbrush",
];
/// Less sure than this it is wrong too often.
const SURE: f32 = 0.45;
/// Boxes that share this part of both together mean the same thing, whatever it is called.
const SAME: f32 = 0.55;
/// Smaller parts of the picture are hardly what somebody wants to follow.
const SMALL: f32 = 0.002;
/// More names than this would hide the picture.
const MOST: usize = 8;

#[derive(Clone, Debug, PartialEq)]
pub struct Subject {
    pub kind: &'static str,
    pub sure: f32,
    /// Left, top, right and bottom, in parts of the picture.
    pub area: [f32; 4],
}
impl Subject {
    pub fn json(&self) -> Value {
        json!({"kind": self.kind, "sure": self.sure, "box": self.area})
    }
    pub fn read(value: &Value) -> Option<Self> {
        let kind = value["kind"].as_str()?;
        Some(Self {
            kind: KINDS.iter().find(|k| **k == kind)?,
            sure: value["sure"].as_f64()? as f32,
            area: serde_json::from_value(value["box"].clone()).ok()?,
        })
    }
}
fn size(a: &[f32; 4]) -> f32 {
    (a[2] - a[0]).max(0.) * (a[3] - a[1]).max(0.)
}
fn shared(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let both = [
        a[0].max(b[0]),
        a[1].max(b[1]),
        a[2].min(b[2]),
        a[3].min(b[3]),
    ];
    let both = size(&both);
    both / (size(a) + size(b) - both).max(1e-9)
}
/// Chooses among the answers for all places: `boxes` has a middle and a size for each, in points,
/// and `sure` a number for each kind. `part` is what of the square the picture fills each way.
pub fn chosen(boxes: &[f32], sure: &[f32], part: [f32; 2]) -> Vec<Subject> {
    let mut all: Vec<Subject> = Vec::new();
    for (place, sure) in boxes
        .as_chunks::<4>()
        .0
        .iter()
        .zip(sure.chunks_exact(KINDS.len()))
    {
        let best = sure.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1));
        let Some((kind, sure)) = best.filter(|b| *b.1 >= SURE) else {
            continue;
        };
        let [x, y, w, h] = place.map(|v| v / SIDE as f32);
        let area = [
            (x - w / 2.) / part[0],
            (y - h / 2.) / part[1],
            (x + w / 2.) / part[0],
            (y + h / 2.) / part[1],
        ];
        if area.iter().any(|v| !v.is_finite()) {
            continue;
        }
        let area = area.map(|v| v.clamp(0., 1.));
        if size(&area) >= SMALL {
            all.push(Subject {
                kind: KINDS[kind],
                sure: *sure,
                area,
            });
        }
    }
    all.sort_by(|a, b| b.sure.total_cmp(&a.sure));
    let mut kept: Vec<Subject> = Vec::new();
    for one in all {
        if kept.iter().all(|k| shared(&k.area, &one.area) < SAME) {
            kept.push(one);
        }
        if kept.len() == MOST {
            break;
        }
    }
    kept
}

/// The box around what is seen of a four-cornered area in a frame, in parts of the frame. Nothing
/// when that is less than a tenth of it, or too little to point at.
pub fn seen(corners: &[Vec2; 4], frame: (f64, f64)) -> Option<[f64; 4]> {
    let mut left: Vec<Vec2> = corners.to_vec();
    // Cut off what is beyond each side: how far inside a point is, for one side after the other.
    let sides: [fn(&Vec2, (f64, f64)) -> f64; 4] =
        [|p, _| p.x, |p, _| p.y, |p, f| f.0 - p.x, |p, f| f.1 - p.y];
    for side in sides {
        let mut next = Vec::with_capacity(left.len() + 1);
        for (i, a) in left.iter().enumerate() {
            let b = &left[(i + 1) % left.len()];
            let (here, there) = (side(a, frame), side(b, frame));
            if here >= 0. {
                next.push(*a);
            }
            if (here >= 0.) != (there >= 0.) {
                next.push(*a + (*b - *a) * (here / (here - there)));
            }
        }
        left = next;
    }
    let area = |all: &[Vec2]| -> f64 {
        let pairs = all.iter().zip(all.iter().cycle().skip(1));
        pairs.map(|(a, b)| a.x * b.y - b.x * a.y).sum::<f64>().abs() / 2.
    };
    if left.len() < 3 || area(&left) < area(corners) * 0.1 {
        return None;
    }
    let end = |far: fn(f64, f64) -> f64, of: fn(&Vec2) -> f64, whole: f64| {
        let end = left.iter().map(of).reduce(far).unwrap_or(0.) / whole;
        (end.clamp(0., 1.) * 1000.).round() / 1000.
    };
    let all = [
        end(f64::min, |p| p.x, frame.0),
        end(f64::min, |p| p.y, frame.1),
        end(f64::max, |p| p.x, frame.0),
        end(f64::max, |p| p.y, frame.1),
    ];
    (all[2] - all[0] > 0.004 && all[3] - all[1] > 0.004).then_some(all)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn answer(all: &[([f32; 4], usize, f32)]) -> (Vec<f32>, Vec<f32>) {
        let boxes = all.iter().flat_map(|a| a.0).collect();
        let sure = all.iter().flat_map(|a| {
            let mut row = vec![0.01; 80];
            row[a.1] = a.2;
            row
        });
        (boxes, sure.collect())
    }
    #[test]
    fn the_same_thing_is_told_once() {
        let (boxes, sure) = answer(&[
            ([320., 160., 100., 200.], 0, 0.9),
            ([324., 162., 104., 196.], 0, 0.8),
            ([322., 160., 100., 200.], 16, 0.5),
            ([100., 100., 80., 80.], 2, 0.6),
            ([500., 200., 80., 80.], 2, 0.3),
            ([500., 200., 8., 8.], 2, 0.9),
        ]);
        let all = chosen(&boxes, &sure, [1., 0.5625]);
        let told: Vec<&str> = all.iter().map(|s| s.kind).collect();
        assert_eq!(told, ["person", "car"]);
        // The picture fills the square's upper part only.
        let [x0, y0, x1, y1] = all[0].area;
        assert!((x0 - 270. / 640.).abs() < 1e-5 && (x1 - 370. / 640.).abs() < 1e-5);
        assert!((y0 - 60. / 360.).abs() < 1e-5 && (y1 - 260. / 360.).abs() < 1e-5);
        assert_eq!(Subject::read(&all[0].json()), Some(all[0].clone()));
    }
    #[test]
    fn only_what_is_seen_counts() {
        let at = |all: [(f64, f64); 4]| all.map(|(x, y)| Vec2::new(x, y));
        let frame = (1000., 500.);
        let inside = at([(100., 100.), (300., 100.), (300., 200.), (100., 200.)]);
        assert_eq!(seen(&inside, frame), Some([0.1, 0.2, 0.3, 0.4]));
        let half = at([(900., 100.), (1100., 100.), (1100., 200.), (900., 200.)]);
        assert_eq!(seen(&half, frame), Some([0.9, 0.2, 1., 0.4]));
        // Turned, it lies beyond the corner, though the box around it does not.
        let corner = at([(-80., 50.), (50., -80.), (-60., -190.), (-190., -60.)]);
        assert_eq!(seen(&corner, frame), None);
        let away = at([(2000., 0.), (2100., 0.), (2100., 90.), (2000., 90.)]);
        assert_eq!(seen(&away, frame), None);
    }
    #[test]
    fn numbers_that_make_no_sense_are_left_out() {
        let (boxes, sure) = answer(&[
            ([f32::NAN, 1., 2., 3.], 0, 0.9),
            ([5000., 5000., 9., 9.], 1, 0.9),
        ]);
        assert!(chosen(&boxes, &sure, [1., 1.]).is_empty());
    }
}
