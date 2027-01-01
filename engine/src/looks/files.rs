//! Reads the files a look comes in: tables (`.cube`, `.3dl`), Adobe's `.look`, and the colour
//! decision lists of film sets (`.cdl`, `.cc`, `.ccc`). What is not a table already becomes one.
use filmcraft_color::{Lut, Lut1d, Lut3d, LutFormat};
use std::path::Path;
use std::sync::Arc;

pub const KINDS: [&str; 6] = ["cube", "3dl", "look", "cdl", "cc", "ccc"];
/// Also the most that a project keeps of one.
pub const LARGEST: u64 = filmcraft_project::MAX_LUT_TEXT_BYTES as u64;
/// More corrections than any day of filming has.
const MOST: usize = 500;

#[derive(Clone, Debug)]
pub struct Read {
    /// What a project keeps, as `format`.
    pub text: Arc<str>,
    pub format: &'static str,
}
impl Read {
    pub fn made(lut: &Lut) -> Result<Self, String> {
        let mut text = lut.to_cube();
        if text.len() as u64 > LARGEST {
            // A very fine table takes more room as text. At this size nobody sees the difference.
            text = Lut::from_cube(Lut3d::from_fn(65, |c| lut.apply(c))).to_cube();
        }
        if text.len() as u64 > LARGEST {
            return Err("This look is too large to keep in a project.".into());
        }
        Ok(Self {
            text: text.into(),
            format: "cube",
        })
    }
}

pub fn kind(path: &Path) -> Option<&'static str> {
    let end = path.extension()?.to_str()?.to_ascii_lowercase();
    KINDS.into_iter().find(|k| *k == end)
}

/// The text of a file. A link is not followed: it may have been put there after the folder was
/// looked through.
fn text_of(path: &Path) -> Result<String, String> {
    let what = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !what.is_file() {
        return Err("This is not a file.".into());
    }
    if what.len() > LARGEST {
        return Err("This file is larger than 8 MB.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    // Older programs write names in other encodings. The numbers are the same in all of them.
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
/// Which look of a collection: its place, and its name when it had one.
pub type Which = (usize, Option<String>);
/// One of the looks in a file. All but collections hold one.
pub fn read(path: &Path, (place, name): &Which) -> Result<Read, String> {
    let kind = kind(path).ok_or("Cutline does not know this kind of file.")?;
    let text = text_of(path)?;
    // Somebody may have put them in another order since.
    if name.is_some() && decisions(&text)?.get(*place).map(|(n, _)| n) != Some(name) {
        return Err("This file was changed. Open the library again.".into());
    }
    parse(kind, &text, *place)
}
/// The names of the looks in a collection. Makes none of their tables.
pub fn names(path: &Path) -> Result<Vec<Option<String>>, String> {
    let all = decisions(&text_of(path)?)?;
    Ok(all.into_iter().map(|(name, _)| name).collect())
}

pub fn parse(kind: &str, text: &str, which: usize) -> Result<Read, String> {
    match kind {
        "cube" | "3dl" => {
            let (format, name) = match kind {
                "cube" => (LutFormat::Cube, "cube"),
                _ => (LutFormat::ThreeDl, "3dl"),
            };
            sound(&Lut::parse(text, Some(format))?)?;
            Ok(Read {
                text: text.into(),
                format: name,
            })
        }
        "look" => Read::made(&adobe(text)?),
        _ => {
            let all = decisions(text)?;
            let one = all.get(which);
            let (_, decision) = one.ok_or("This look is not in its file any more.")?;
            Read::made(&decision.lut())
        }
    }
}

/// Numbers that are not numbers would spread over the whole picture.
fn sound(lut: &Lut) -> Result<(), String> {
    let line = lut.shaper.iter().flat_map(|s| &s.data);
    let mut all = line.chain(lut.cube.iter().flat_map(|c| &c.data)).flatten();
    if all.any(|v| !v.is_finite()) {
        return Err("The table holds values that are not numbers.".into());
    }
    Ok(())
}
fn xml(text: &str) -> Result<roxmltree::Document<'_>, String> {
    let text = text.trim_start_matches('\u{feff}').trim_start();
    roxmltree::Document::parse(text).map_err(|e| format!("The file cannot be read: {e}"))
}

/// A `.look` file: the steps it was made with, and the table they give together, which is what
/// counts here. The table is 32-bit numbers in hexadecimal, the lowest byte and red first.
fn adobe(text: &str) -> Result<Lut, String> {
    let doc = xml(text)?;
    let named = |name: &'static str| {
        doc.descendants()
            .filter(move |n| n.tag_name().name().eq_ignore_ascii_case(name))
    };
    let filled = |n: roxmltree::Node| n.descendants().any(|n| n.text().is_some_and(written));
    if named("mask").any(filled) {
        return Err("This look has a mask, which a table cannot hold.".into());
    }
    let table = named("LUT")
        .next()
        .ok_or("There is no table in this look.")?;
    let inside = |name: &str| {
        let found = table
            .descendants()
            .find(|n| n.tag_name().name().eq_ignore_ascii_case(name));
        found.and_then(|n| n.text()).unwrap_or_default()
    };
    let bare = |text: &str| -> String {
        text.chars()
            .filter(|c| !c.is_whitespace() && !"\"'".contains(*c))
            .collect()
    };
    let size: usize = bare(inside("size"))
        .parse()
        .ok()
        .filter(|n| (2..=129).contains(n))
        .ok_or("The size of the table makes no sense.")?;
    let data = bare(inside("data"));
    let wanted = size * size * size * 3;
    if data.len() != wanted * 8 || !data.is_ascii() {
        return Err(format!(
            "The table should hold {wanted} numbers and holds {}.",
            data.len() / 8
        ));
    }
    let numbers = data.as_bytes().chunks_exact(8).map(|eight| {
        let text = std::str::from_utf8(eight).ok()?;
        Some(f32::from_bits(
            u32::from_str_radix(text, 16).ok()?.swap_bytes(),
        ))
    });
    let numbers: Option<Vec<f32>> = numbers.collect();
    let numbers = numbers.ok_or("The table holds something else than numbers.")?;
    let mut cube = Lut3d::identity(size);
    for (to, from) in cube.data.iter_mut().zip(numbers.chunks_exact(3)) {
        to.copy_from_slice(from);
    }
    let lut = Lut::from_cube(cube);
    sound(&lut)?;
    Ok(lut)
}
fn written(text: &str) -> bool {
    !text
        .trim_matches(|c: char| c.is_whitespace() || "\"'".contains(c))
        .is_empty()
}

/// The correction of the American Society of Cinematographers: slope, offset and power for every
/// colour, then saturation around the brightness of Rec. 709.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Decision {
    slope: [f32; 3],
    offset: [f32; 3],
    power: [f32; 3],
    saturation: f32,
}
impl Decision {
    /// Every colour goes through a fine line of its own, because `power` bends most near black.
    /// Only saturation needs a cube, and a small one: it is straight but for its ends.
    fn lut(&self) -> Lut {
        let line = (0..=4096).map(|i| {
            std::array::from_fn(|k| {
                (i as f32 / 4096. * self.slope[k] + self.offset[k])
                    .clamp(0., 1.)
                    .powf(self.power[k])
            })
        });
        let cube = (self.saturation != 1.).then(|| {
            Lut3d::from_fn(17, |v| {
                let light = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
                v.map(|c| (light + (c - light) * self.saturation).clamp(0., 1.))
            })
        });
        Lut {
            title: String::new(),
            shaper: Some(Lut1d {
                domain_min: [0.; 3],
                domain_max: [1.; 3],
                data: line.collect(),
            }),
            cube,
        }
    }
}
fn decisions(text: &str) -> Result<Vec<(Option<String>, Decision)>, String> {
    let doc = xml(text)?;
    let all = doc
        .descendants()
        .filter(|n| n.tag_name().name() == "ColorCorrection");
    let mut found = Vec::new();
    for one in all {
        let value = |name: &str| {
            let node = one.descendants().find(|n| n.tag_name().name() == name);
            node.and_then(|n| n.text())
        };
        let numbers = |name: &str, count: usize, without: f32| -> Result<Vec<f32>, String> {
            let Some(text) = value(name) else {
                return Ok(vec![without; count]);
            };
            let read: Result<Vec<f32>, _> = text.split_whitespace().map(str::parse).collect();
            read.ok()
                .filter(|v| v.len() == count && v.iter().all(|n| n.is_finite()))
                .ok_or(format!("{name} should be {count} numbers."))
        };
        let three = |name: &str, without: f32| -> Result<[f32; 3], String> {
            let v = numbers(name, 3, without)?;
            Ok([v[0], v[1], v[2]])
        };
        let decision = Decision {
            slope: three("Slope", 1.)?,
            offset: three("Offset", 0.)?,
            power: three("Power", 1.)?,
            saturation: numbers("Saturation", 1, 1.)?[0],
        };
        if decision.slope.iter().any(|v| *v < 0.)
            || decision.power.iter().any(|v| *v <= 0.)
            || decision.saturation < 0.
        {
            return Err(
                "Slope and saturation cannot be below zero, and power must be above.".into(),
            );
        }
        let name = one.attribute("id").filter(|id| !id.trim().is_empty());
        found.push((name.map(Into::into), decision));
        if found.len() == MOST {
            break;
        }
    }
    if found.is_empty() {
        return Err("There is no colour correction in this file.".into());
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn near(a: [f32; 3], b: [f32; 3]) {
        assert!((0..3).all(|k| (a[k] - b[k]).abs() < 2e-3), "{a:?} {b:?}");
    }
    /// As the project will read it.
    fn table(read: &Read) -> Lut {
        Lut::parse(
            &read.text,
            LutFormat::from_path(&format!("x.{}", read.format)),
        )
        .unwrap()
    }
    fn look(size: &str, numbers: &[f32], more: &str) -> String {
        let hex: String = numbers
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .map(|b| format!("{b:02X}"))
            .collect();
        let (a, b) = hex.split_at(hex.len() / 2);
        format!(
            "<?xml version=\"1.0\" ?>\n<look><shaders><base><x>\"7\"</x></base></shaders>{more}<LUT><size>\"{size}\"</size><data>\"\n {a}\n {b}\"</data></LUT></look>"
        )
    }
    /// Corners of a 2³ table, red first, that swaps red and blue.
    fn swapped() -> Vec<f32> {
        let bit = |i: usize, at: usize| ((i >> at) & 1) as f32;
        (0..8)
            .flat_map(|i| [bit(i, 2), bit(i, 1), bit(i, 0)])
            .collect()
    }

    #[test]
    fn an_adobe_look_is_read_red_first() {
        let read = table(&parse("look", &look("2", &swapped(), ""), 0).unwrap());
        near(read.apply([1., 0.5, 0.]), [0., 0.5, 1.]);
        near(read.apply([0.2, 0.4, 0.9]), [0.9, 0.4, 0.2]);
    }
    #[test]
    fn a_damaged_adobe_look_is_refused_with_its_reason() {
        let refused = |text: &str| parse("look", text, 0).unwrap_err();
        let mut short = swapped();
        short.pop();
        assert!(refused(&look("2", &short, "")).contains("24 numbers"));
        let mut odd = swapped();
        odd[3] = f32::NAN;
        refused(&look("2", &odd, ""));
        refused(&look("9999", &swapped(), ""));
        refused("<look/>");
        refused("not a look");
        // An empty one is in every file that Adobe writes, and a full one may follow it.
        let (empty, full) = ("<mask></mask>", "<mask><name>\"Sky\"</name></mask>");
        assert!(parse("look", &look("2", &swapped(), empty), 0).is_ok());
        let both = format!("{empty}{full}");
        assert!(refused(&look("2", &swapped(), &both)).contains("mask"));
    }
    #[test]
    fn a_look_too_fine_to_keep_is_made_coarser_and_not_lost() {
        let fine = Lut::from_cube(Lut3d::from_fn(80, |c| [c[2] * 0.9, c[1], c[0]]));
        assert!(fine.to_cube().len() as u64 > LARGEST);
        let read = Read::made(&fine).unwrap();
        assert!(read.text.len() as u64 <= LARGEST);
        near(table(&read).apply([0.3, 0.6, 0.5]), [0.45, 0.6, 0.3]);
    }
    const SET: &str = r#"<ColorCorrectionCollection xmlns="urn:ASC:CDL:v1.01">
        <ColorCorrection id="day"><SOPNode><Slope>2 1 1</Slope><Offset>0 0.1 0</Offset><Power>1 1 2</Power></SOPNode></ColorCorrection>
        <ColorCorrection id="grey"><SATNode><Saturation>0</Saturation></SATNode></ColorCorrection>
      </ColorCorrectionCollection>"#;
    #[test]
    fn a_collection_gives_every_correction_with_its_name() {
        let names: Vec<_> = decisions(SET)
            .unwrap()
            .into_iter()
            .map(|d| d.0.unwrap())
            .collect();
        assert_eq!(names, ["day", "grey"]);
        let day = table(&parse("ccc", SET, 0).unwrap());
        near(day.apply([0.25, 0.5, 0.5]), [0.5, 0.6, 0.25]);
        near(day.apply([0.75, 0.95, 0.5]), [1., 1., 0.25]);
        let grey = parse("ccc", SET, 1).unwrap();
        near(table(&grey).apply([1., 0., 0.]), [0.2126; 3]);
        // Hundreds of them must fit in a project.
        assert!(grey.text.len() < 400_000, "{}", grey.text.len());
        assert!(parse("ccc", SET, 2).is_err());
    }
    #[test]
    fn a_correction_is_right_in_the_darkest_parts_too() {
        let bright = "<ColorCorrection><Power>0.45 0.45 0.45</Power></ColorCorrection>";
        let lut = table(&parse("cc", bright, 0).unwrap());
        for v in [0.004f32, 0.012, 0.05] {
            assert!((lut.apply([v; 3])[0] - v.powf(0.45)).abs() < 2e-3, "{v}");
        }
    }
    #[test]
    fn a_single_correction_and_an_old_list_are_read_too() {
        let one = "<ColorCorrection><SOPNode><Slope>1 1 1</Slope><Offset>0.1 0.1 0.1</Offset><Power>1 1 1</Power></SOPNode></ColorCorrection>";
        near(
            table(&parse("cc", one, 0).unwrap()).apply([0.5; 3]),
            [0.6; 3],
        );
        let list =
            format!("<ColorDecisionList><ColorDecision>{one}</ColorDecision></ColorDecisionList>");
        assert_eq!(decisions(&list).unwrap().len(), 1);
    }
    #[test]
    fn a_correction_that_makes_no_sense_is_refused() {
        let with =
            |slope: &str| format!("<ColorCorrection><Slope>{slope}</Slope></ColorCorrection>");
        for slope in ["1 1", "1 1 x", "1 1 NaN", "-1 1 1"] {
            assert!(parse("cc", &with(slope), 0).is_err(), "{slope}");
        }
        assert!(parse("cdl", "<ColorDecisionList/>", 0).is_err());
        // Names inside a document type could be made to fill the memory.
        let bomb = "<!DOCTYPE a [<!ENTITY b \"c\">]><ColorCorrection>&b;</ColorCorrection>";
        assert!(parse("cc", bomb, 0).is_err());
    }
    #[test]
    fn tables_keep_their_own_text() {
        let text = "\u{feff}TITLE \"Warm\"\r\nLUT_1D_SIZE 2\r\n0 0 0\r\n1 0.5 1\r\n";
        let read = parse("cube", text, 0).unwrap();
        assert_eq!((&*read.text, read.format), (text, "cube"));
        near(table(&read).apply([1., 1., 0.5]), [1., 0.5, 0.5]);
        assert!(parse("cube", "LUT_1D_SIZE 2\n0 0 0\n1 nan 1\n", 0).is_err());
        assert!(parse("cube", "LUT_3D_SIZE 2\n0 0 0\n", 0).is_err());
    }
    #[test]
    fn a_link_is_not_followed() {
        let at = std::env::temp_dir().join(format!("cutline-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&at);
        std::fs::create_dir_all(&at).unwrap();
        std::fs::write(at.join("real.cube"), "LUT_1D_SIZE 2\n0 0 0\n1 1 1\n").unwrap();
        std::os::unix::fs::symlink(at.join("real.cube"), at.join("link.cube")).unwrap();
        assert!(read(&at.join("real.cube"), &(0, None)).is_ok());
        assert!(read(&at.join("link.cube"), &(0, None)).is_err());
    }
    #[test]
    fn only_files_with_looks_are_taken() {
        assert_eq!(kind(Path::new("/a/Warm.CUBE")), Some("cube"));
        assert_eq!(kind(Path::new("/a/b.dctl")), None);
        assert_eq!(kind(Path::new("/a/cube")), None);
    }
}
