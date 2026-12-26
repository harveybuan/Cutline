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
