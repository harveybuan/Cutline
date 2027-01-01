//! How a camera recorded its picture, where the file does not say so or says it wrongly. The user
//! chooses it for a source. It is turned into a normal picture once, before anything else, in the
//! preview and in the export alike. The original is never changed.
use crate::shared::{msg, tool, Asset, Outcome};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

/// DJI D-Log with D-Gamut.
const DLOG: &str = "dlog";
/// D-Log M has no published formula. This is followed by the digest of the user's own table.
const DLOG_M: &str = "dlogm:";
/// Already a normal picture, as is everything without a profile. It is only kept as a label.
const CINELIKE: &str = "dcinelike";
/// Tables larger than this are not for a camera.
const LARGEST: u64 = 40_000_000;

fn digest_of(profile: &str) -> Option<&str> {
    profile.strip_prefix(DLOG_M).filter(|d| {
        d.len() == 64
            && d.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
pub fn valid(profile: &str) -> bool {
    ["", CINELIKE, DLOG].contains(&profile) || digest_of(profile).is_some()
}
/// Whether the picture has to be converted.
pub fn converts(profile: &str) -> bool {
    profile == DLOG || profile.starts_with(DLOG_M)
}
pub fn tables(root: &Path) -> PathBuf {
    root.join("Tables")
}

/// What a `.cube` file must be to convert a picture: every entry of a three-dimensional table.
fn check(text: &str) -> Outcome<()> {
    const WRONG: &str = "This is not a 3D conversion table. Choose the .cube file from DJI.";
    let (mut size, mut entries) = (0usize, 0usize);
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(n) = line.strip_prefix("LUT_3D_SIZE") {
            size = n.trim().parse().map_err(|_| WRONG)?;
        } else if line.starts_with("LUT_1D") {
            return Err(WRONG.into());
        } else if !line.starts_with(|c: char| c.is_ascii_alphabetic()) {
            let numbers: Result<Vec<f64>, _> =
                line.split_whitespace().map(str::parse::<f64>).collect();
            let numbers = numbers.map_err(|_| WRONG)?;
            if numbers.len() != 3 || !numbers.iter().all(|n| n.is_finite()) {
                return Err(WRONG.into());
            }
            entries += 1;
        }
    }
    if !(2..=129).contains(&size) || entries != size.pow(3) {
        return Err(WRONG.into());
    }
    Ok(())
}
/// Keep the user's table on this Mac. Answers with the profile that uses it.
pub fn keep(root: &Path, table: &Path) -> Outcome<String> {
    if fs::metadata(table).map_err(msg)?.len() > LARGEST {
        return Err("This table is too large. Choose the .cube file from DJI.".into());
    }
    let bytes = fs::read(table).map_err(msg)?;
    let text = String::from_utf8_lossy(&bytes);
    check(&text)?;
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let dir = tables(root);
    fs::create_dir_all(&dir).map_err(msg)?;
    let part = tempfile::NamedTempFile::new_in(&dir).map_err(msg)?;
    fs::write(part.path(), &bytes).map_err(msg)?;
    part.persist(dir.join(format!("{digest}.cube")))
        .map_err(msg)?;
    Ok(format!("{DLOG_M}{digest}"))
}

/// A table and how to bring the file's picture to it.
pub struct Conversion {
    table: Cow<'static, [u8]>,
    wide: bool,
    /// The built-in table counts from the black of video. A file that uses every value does not.
    lift: bool,
    full: bool,
}
/// What the picture of this source needs. A table that is not there is never passed over.
pub fn conversion(root: &Path, asset: &Asset, source: &Path) -> Outcome<Option<Conversion>> {
    if !converts(&asset.profile) || asset.still || asset.width == 0 {
        return Ok(None);
    }
    let table = match digest_of(&asset.profile) {
        None if asset.profile == DLOG => Cow::Borrowed(&include_bytes!("dlog.cube")[..]),
        None => return Err("This recording profile is unknown.".into()),
        Some(digest) => {
            let found = fs::read(tables(root).join(format!("{digest}.cube"))).ok();
            let good = found.filter(|b| format!("{:x}", Sha256::digest(b)) == digest);
            Cow::Owned(good.ok_or_else(|| {
                format!(
                    "The conversion table for {} is not on this Mac. Choose it again under Recorded as.",
                    asset.name
                )
            })?)
        }
    };
    let output = Command::new(tool("ffprobe"))
        .args(["-v", "error", "-protocol_whitelist", "file,pipe"])
        .args([
            "-select_streams",
            "V:0",
            "-show_entries",
            "stream=color_range,color_space",
        ])
        .args(["-of", "json", "-i"])
        .arg(source)
        .output()
        .map_err(|e| format!("Cannot run ffprobe: {e}"))?;
    let data: Value = serde_json::from_slice(&output.stdout).map_err(msg)?;
    let stream = &data["streams"][0];
    let full = stream["color_range"] == "pc";
    Ok(Some(Conversion {
        table,
        wide: stream["color_space"]
            .as_str()
            .is_some_and(|s| s.starts_with("bt2020")),
        lift: full && asset.profile == DLOG,
        full,
    }))
}
impl Conversion {
    /// FFmpeg filters that do it. The table goes into `dir`, whose path must be a plain one.
    pub fn filters(&self, dir: &Path, name: &str) -> Outcome<String> {
        let path = dir.join(format!("{name}.cube"));
        fs::write(&path, &self.table).map_err(msg)?;
        let matrix = if self.wide { "bt2020" } else { "bt709" };
        let range = if self.full { "pc" } else { "tv" };
        let lift = if self.lift {
            let (black, white) = (64. / 1023., 940. / 1023.);
            format!(",colorlevels=rimin={black:.6}:gimin={black:.6}:bimin={black:.6}:rimax={white:.6}:gimax={white:.6}:bimax={white:.6}")
        } else {
            String::new()
        };
        Ok(format!(
            "scale=in_color_matrix={matrix}:in_range={range},format=gbrp16le{lift},\
            lut3d=file='{}':interp=tetrahedral,scale=out_color_matrix=bt709:out_range=tv,\
            format=yuv422p10le,setparams=color_primaries=bt709:color_trc=bt709",
            path.to_str().ok_or("Unsupported temporary folder")?
        ))
    }
}
