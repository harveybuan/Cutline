use super::infrastructure::*;
use std::{process::Command, sync::atomic::AtomicBool};
#[test]
fn real_waveform_and_identity() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("file with spaces.wav");
    assert!(Command::new(crate::shared::tool("ffmpeg"))
        .args([
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=500:duration=1"
        ])
        .arg(&p)
        .status()
        .unwrap()
        .success());
    let a = probe(&p, &AtomicBool::new(false)).unwrap();
    assert!(
        a.has_audio && a.width == 0 && a.peaks.len() >= 50 && a.peaks.iter().any(|x| *x > 0.05)
    );
    let h = fingerprint(&p).unwrap();
    std::fs::write(&p, b"wrong file").unwrap();
    assert_ne!(h, fingerprint(&p).unwrap());
}
#[test]
fn https_media_only() {
    for u in [
        "file:///etc/passwd",
        "https://127.0.0.1/foo",
        "https://youtube.com/watch?v=abcdefghijk",
        "http://example.com/video",
        "https://x.googlevideo.com/video",
    ] {
        assert!(source_url(u).is_err());
    }
    assert!(source_url("https://cdn.example.com/a.mp4").is_ok());
}

fn synthetic(dir: &std::path::Path, name: &str, args: &[&str]) -> std::path::PathBuf {
    let path = dir.join(name);
    let made = Command::new(crate::shared::tool("ffmpeg"))
        .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i"])
        .arg("testsrc2=size=2560x1440:rate=30:duration=1")
        .args(["-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac"])
        .args(args)
        .arg(&path)
        .status()
        .unwrap();
    assert!(made.success());
    path
}
fn streams(path: &std::path::Path) -> String {
    let out = Command::new(crate::shared::tool("ffprobe"))
        .args(["-v", "error", "-show_entries"])
        .arg("stream=codec_name,codec_tag_string,width,height")
        .args(["-of", "csv=p=0"])
        .arg(path)
        .output()
        .unwrap();
    String::from_utf8(out.stdout).unwrap()
}
#[test]
fn a_preview_is_the_same_picture_or_a_small_one_and_appears_when_it_is_complete() {
    use super::preview::{folder, kept, make, relabels, Kind};
    use std::{cell::Cell, sync::atomic::Ordering};
    let dir = tempfile::tempdir().unwrap();
    let source = synthetic(
        dir.path(),
        "drone.mp4",
        &["-c:v", "hevc_videotoolbox", "-tag:v", "hev1"],
    );
    let before = fingerprint(&source).unwrap();
    let go = AtomicBool::new(false);
    assert!(relabels(dir.path(), &source) && kept(dir.path(), "d").is_none());
    let same = make(dir.path(), &source, "d", Kind::Relabelled, 1., &go, &|_| {}).unwrap();
    assert!(
        streams(&same).starts_with("hevc,hvc1,2560,1440"),
        "{}",
        streams(&same)
    );
    assert_eq!(kept(dir.path(), "d").unwrap(), same);
    let small = make(dir.path(), &source, "d", Kind::Encoded, 1., &go, &|_| {}).unwrap();
    assert!(
        streams(&small).starts_with("h264,avc1,1920,1080"),
        "{}",
        streams(&small)
    );
    assert_eq!(kept(dir.path(), "d").unwrap(), small);
    // Cancelled before it is complete, it leaves nothing behind.
    let stop = AtomicBool::new(true);
    let told = Cell::new(0.);
    let cancelled = make(dir.path(), &source, "e", Kind::Encoded, 1., &stop, &|v| {
        told.set(v)
    });
    assert_eq!(cancelled.unwrap_err(), "Cancelled");
    assert!(stop.load(Ordering::Relaxed) && kept(dir.path(), "e").is_none());
    assert_eq!(std::fs::read_dir(folder(dir.path())).unwrap().count(), 2);
    assert_eq!(fingerprint(&source).unwrap(), before);
}
#[test]
fn a_file_whose_picture_cannot_be_read_is_refused() {
    use super::preview::decodes;
    let dir = tempfile::tempdir().unwrap();
    let go = AtomicBool::new(false);
    let good = synthetic(
        dir.path(),
        "good.mp4",
        &["-c:v", "libx264", "-movflags", "+faststart"],
    );
    decodes(&good, &go).unwrap();
    // What it says about itself is complete and its picture is not there.
    let mut bytes = std::fs::read(&good).unwrap();
    let at = bytes.windows(4).position(|w| w == b"mdat").unwrap() + 4;
    bytes[at..].fill(0);
    let bad = dir.path().join("bad.mp4");
    std::fs::write(&bad, bytes).unwrap();
    assert!(decodes(&bad, &go).unwrap_err().contains("h264"));
}
