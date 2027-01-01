//! Copies the page can show, for originals macOS cannot play by itself. They are only looked at:
//! exports always read the original.
use super::{
    infrastructure::{check, decode},
    profile::Conversion,
};
use crate::shared::{msg, tool, Outcome};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{atomic::AtomicBool, Mutex, PoisonError},
    thread,
    time::{Duration, SystemTime},
};

/// The longer side of a copy that had to be encoded again.
const SIZE: u32 = 1920;
/// What all copies may take together. The ones not used for longest go first.
const ROOM: u64 = 20_000_000_000;
/// Free space that is left alone.
const SPARE: u64 = 5_000_000_000;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    /// The same picture, only named in a way macOS knows.
    Relabelled,
    Encoded,
}

/// Copies the page was given since the app started. It may still show them, so they stay.
static SHOWN: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
fn shown(copy: &Path) {
    let mut all = SHOWN.lock().unwrap_or_else(PoisonError::into_inner);
    if !all.iter().any(|p| p == copy) {
        all.push(copy.into());
    }
}

pub fn folder(root: &Path) -> PathBuf {
    root.join("Previews")
}
/// What a copy is of: the original and, when its picture is converted, how.
pub fn name(digest: &str, profile: &str) -> String {
    if super::profile::converts(profile) {
        format!("{digest}-{}", profile.replace(':', "-"))
    } else {
        digest.into()
    }
}
fn place(root: &Path, digest: &str, kind: Kind) -> PathBuf {
    let end = match kind {
        Kind::Relabelled => "same.mp4",
        Kind::Encoded => "small.mp4",
    };
    folder(root).join(format!("{digest}.{end}"))
}
/// A finished copy. The encoded one comes first: it is only made when the other did not play.
pub fn kept(root: &Path, digest: &str) -> Option<PathBuf> {
    let found = [Kind::Encoded, Kind::Relabelled]
        .map(|kind| place(root, digest, kind))
        .into_iter()
        .find(|p| p.is_file())?;
    if let Ok(file) = File::options().append(true).open(&found) {
        let _ = file.set_modified(SystemTime::now());
    }
    shown(&found);
    Some(found)
}

/// Run until it ends, or stop it when the user cancels.
fn finish(mut cmd: Command, cancel: &AtomicBool, mut meanwhile: impl FnMut()) -> Outcome<String> {
    let mut errors = tempfile::tempfile().map_err(msg)?;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(errors.try_clone().map_err(msg)?)
        .spawn()
        .map_err(|e| format!("Cannot run FFmpeg: {e}"))?;
    let status = loop {
        if let Err(e) = check(cancel) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
        if let Some(status) = child.try_wait().map_err(msg)? {
            break status;
        }
        meanwhile();
        thread::sleep(Duration::from_millis(40));
    };
    use std::io::Seek;
    let mut text = String::new();
    let _ = errors.rewind();
    let _ = errors.take(1500).read_to_string(&mut text);
    if status.success() {
        Ok(text)
    } else {
        Err(text.trim().to_string())
    }
}

/// Decode one picture. Reading what a file says about itself does not prove that it can be shown.
pub fn decodes(path: &Path, cancel: &AtomicBool) -> Outcome<()> {
    let dir = tempfile::tempdir().map_err(msg)?;
    let out = dir.path().join("picture");
    let mut cmd = decode();
    cmd.arg("-i")
        .arg(path)
        .args(["-map", "0:V:0", "-frames:v", "1", "-vf", "scale=16:16"])
        .args(["-pix_fmt", "gray", "-f", "rawvideo"])
        .arg(&out);
    let done = finish(cmd, cancel, || {});
    check(cancel)?;
    if done.is_ok() && fs::metadata(&out).is_ok_and(|m| m.len() > 0) {
        return Ok(());
    }
    let codec = video(path).map(|v| v.0).unwrap_or_default();
    Err(format!(
        "The picture of this file cannot be read{}. It may be damaged or incomplete.",
        if codec.is_empty() {
            String::new()
        } else {
            format!(" ({codec})")
        }
    ))
}
/// The names of the video codec and of the sound codec.
fn video(path: &Path) -> Outcome<(String, String)> {
    let output = Command::new(tool("ffprobe"))
        .args(["-v", "error", "-protocol_whitelist", "file,pipe"])
        .args(["-show_entries", "stream=codec_type,codec_name"])
        .args([
            "-show_entries",
            "stream_disposition=attached_pic",
            "-of",
            "json",
            "-i",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("Cannot run ffprobe: {e}"))?;
    let data: Value = serde_json::from_slice(&output.stdout).map_err(msg)?;
    let name = |kind: &str| {
        data["streams"]
            .as_array()
            .and_then(|all| {
                all.iter()
                    .find(|s| s["codec_type"] == kind && s["disposition"]["attached_pic"] != 1)
            })
            .and_then(|s| s["codec_name"].as_str())
            .unwrap_or_default()
            .to_string()
    };
    Ok((name("video"), name("audio")))
}
fn free(path: &Path) -> u64 {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return 0;
    };
    // SAFETY: a valid C string, and a struct of numbers that zeroes can fill.
    unsafe {
        let mut found: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(path.as_ptr(), &mut found) != 0 {
            return 0;
        }
        u64::from(found.f_bavail) * found.f_frsize
    }
}
/// Whether a copy of the same picture can help and there is room for one as large as the original.
pub fn relabels(root: &Path, source: &Path) -> bool {
    let size = fs::metadata(source).map_or(u64::MAX, |m| m.len());
    size < ROOM / 2
        && free(root) > size.saturating_add(SPARE)
        && video(source).is_ok_and(|(codec, _)| matches!(codec.as_str(), "hevc" | "h264"))
}

/// Make a copy of `source` under its `name`. It only appears once it is complete.
#[allow(clippy::too_many_arguments)]
pub fn make(
    root: &Path,
    source: &Path,
    name: &str,
    kind: Kind,
    conversion: Option<&Conversion>,
    duration: f64,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Outcome<PathBuf> {
    let dir = folder(root);
    fs::create_dir_all(&dir).map_err(msg)?;
    if free(&dir) < SPARE {
        return Err(
            "There is not enough free space for a preview of this file. Free some up.".into(),
        );
    }
    let (codec, sound) = video(source)?;
    let part = tempfile::Builder::new()
        .prefix(".part-")
        .suffix(".mp4")
        .tempfile_in(&dir)
        .map_err(msg)?
        .into_temp_path();
    let tables = tempfile::tempdir().map_err(msg)?;
    let mut cmd = decode();
    cmd.args(["-y", "-nostats", "-stats_period", "0.2"]);
    if kind == Kind::Encoded {
        cmd.args(["-hwaccel", "videotoolbox"]);
    }
    cmd.arg("-i").arg(source);
    cmd.args(["-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1"]);
    match kind {
        Kind::Relabelled => {
            cmd.args(["-c:v", "copy"]);
            if codec == "hevc" {
                cmd.args(["-tag:v", "hvc1"]);
            }
        }
        Kind::Encoded => {
            let convert = match conversion {
                Some(c) => format!(",{}", c.filters(tables.path(), "source")?),
                None => String::new(),
            };
            let size = format!(
                "scale=w='min({SIZE},iw)':h='min({SIZE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2{convert},format=yuv420p"
            );
            cmd.args(["-vf", &size, "-c:v", "h264_videotoolbox"]).args([
                "-allow_sw",
                "1",
                "-b:v",
                "12M",
                "-g",
                "30",
            ]);
        }
    }
    if kind == Kind::Relabelled && sound == "aac" {
        cmd.args(["-c:a", "copy"]);
    } else {
        cmd.args(["-c:a", "aac", "-b:a", "192k"]);
    }
    // Where it is goes into a small file, so that a full pipe can never hold it up.
    let told = tempfile::NamedTempFile::new().map_err(msg)?;
    cmd.arg("-progress").arg(told.path());
    cmd.args(["-movflags", "+faststart"]).arg(&part);
    let mut reader = BufReader::new(told.reopen().map_err(msg)?);
    finish(cmd, cancel, || {
        let mut line = String::new();
        while reader.read_line(&mut line).is_ok_and(|n| n > 0) {
            let at = line.trim().strip_prefix("out_time_us=");
            if let Some(us) = at.and_then(|s| s.parse::<f64>().ok()) {
                progress((us / 1e6 / duration).min(0.99));
            }
            line.clear();
        }
    })
    .map_err(|e| match e.as_str() {
        "Cancelled" => e,
        _ => format!("No preview could be made of this file. {e}"),
    })?;
    decodes(&part, cancel)?;
    let done = place(root, name, kind);
    part.persist(&done).map_err(msg)?;
    shown(&done);
    tidy(&dir, ROOM);
    Ok(done)
}
/// Whether a file has a name that only a copy made here has. Nothing else is ever removed.
fn ours(name: &str) -> bool {
    let named = |of: &str| {
        let digest = of.split('-').next().unwrap_or_default();
        digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit())
    };
    (name.starts_with(".part-") && name.ends_with(".mp4"))
        || [".same.mp4", ".small.mp4"]
            .iter()
            .any(|end| name.strip_suffix(end).is_some_and(named))
}
/// Remove what was left behind and the oldest copies once they take too much room.
fn tidy(dir: &Path, room: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut all: Vec<_> = entries
        .flatten()
        .filter(|e| ours(&e.file_name().to_string_lossy()))
        .filter_map(|e| {
            let about = e.metadata().ok().filter(|m| m.is_file())?;
            Some((about.modified().ok()?, about.len(), e.path()))
        })
        .collect();
    all.sort();
    let in_use = SHOWN.lock().unwrap_or_else(PoisonError::into_inner);
    let mut total: u64 = all.iter().map(|f| f.1).sum();
    for (_, size, path) in all {
        let part = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with(".part-"));
        if !in_use.contains(&path) && (part || total > room) && fs::remove_file(&path).is_ok() {
            total -= size;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_copy_that_is_shown_stays_and_others_make_room() {
        let root = tempfile::tempdir().unwrap();
        let dir = folder(root.path());
        fs::create_dir_all(&dir).unwrap();
        let digests = ["a", "b", "c"].map(|d| d.repeat(64));
        let copies = digests
            .each_ref()
            .map(|d| place(root.path(), d, Kind::Encoded));
        for copy in &copies {
            fs::write(copy, [0; 100]).unwrap();
        }
        fs::write(dir.join("Holiday.mp4"), [0; 100]).unwrap();
        // The oldest one is on the screen.
        let long_ago = SystemTime::now() - Duration::from_secs(9000);
        assert_eq!(kept(root.path(), &digests[0]), Some(copies[0].clone()));
        let file = File::options().append(true).open(&copies[0]).unwrap();
        file.set_modified(long_ago).unwrap();
        tidy(&dir, 150);
        assert!(copies[0].exists() && dir.join("Holiday.mp4").exists());
        assert!(!copies[1].exists() && !copies[2].exists());
    }
    #[test]
    fn only_copies_made_here_are_ever_removed() {
        let digest = "0123456789abcdef".repeat(4);
        for name in [
            format!("{digest}.same.mp4"),
            format!("{digest}.small.mp4"),
            format!("{digest}-dlogm-{digest}.small.mp4"),
            ".part-x1Y2z3.mp4".into(),
        ] {
            assert!(ours(&name), "{name}");
        }
        for name in [
            "Holiday.mp4",
            "Holiday.small.mp4",
            ".part-notes.txt",
            ".DS_Store",
        ] {
            assert!(!ours(name), "{name}");
        }
    }
}
