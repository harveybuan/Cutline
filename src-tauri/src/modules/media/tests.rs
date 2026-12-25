use super::infrastructure::*;
use crate::shared::{testing::Volume, MAC_FULL};
use std::{
    cell::Cell,
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver},
    },
    time::{Duration, Instant},
};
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
#[test]
fn a_cancelled_check_of_a_source_stops_reading_it() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("file");
    std::fs::write(&p, b"original").unwrap();
    let flag = AtomicBool::new(false);
    assert_eq!(fingerprint_unless(&p, &flag), fingerprint(&p));
    flag.store(true, Ordering::Relaxed);
    assert_eq!(fingerprint_unless(&p, &flag).unwrap_err(), "Cancelled");
    // One that never ends can only be stopped part way through.
    flag.store(false, Ordering::Relaxed);
    std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            flag.store(true, Ordering::Relaxed);
        });
        let endless = fingerprint_unless(std::path::Path::new("/dev/zero"), &flag);
        assert_eq!(endless.unwrap_err(), "Cancelled");
    });
}

/// A source on this Mac. It reads one request, sends each piece after its pause,
/// then either hangs up or stays silent for a few seconds first. The receiver hears
/// when everything has been sent.
fn source(pieces: Vec<(u64, Vec<u8>)>, hold: u64) -> (String, Receiver<()>) {
    let (sent, all_sent) = mpsc::channel();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/a%20clip.bin", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0; 4096]);
        for (pause, piece) in pieces {
            std::thread::sleep(Duration::from_millis(pause));
            if stream.write_all(&piece).is_err() {
                return;
            }
        }
        let _ = sent.send(());
        std::thread::sleep(Duration::from_millis(hold));
    });
    (url, all_sent)
}

fn head(status: &str, mime: &str, length: usize) -> Vec<u8> {
    format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {length}\r\nLocation: /elsewhere.mp4\r\nConnection: close\r\n\r\n").into_bytes()
}

fn fetch(
    url: &str,
    root: &Path,
    silence: u64,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<(PathBuf, String), String> {
    let request = client().build().unwrap().get(url);
    receive(
        request,
        root,
        Duration::from_millis(silence),
        cancel,
        progress,
    )
}

fn kept(root: &Path) -> usize {
    std::fs::read_dir(root.join("Originals")).map_or(0, |d| d.count())
}

const INTERRUPTED: &str = "Download interrupted. Check your connection and retry.";

#[test]
fn a_download_arrives_whole_with_its_name_and_kind() {
    let dir = tempfile::tempdir().unwrap();
    let body: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    let (url, _) = source(
        vec![
            (0, head("200 OK", "video/quicktime", body.len())),
            (0, body.clone()),
        ],
        0,
    );
    let last = Cell::new(0.);
    let off = AtomicBool::new(false);
    let (path, name) = fetch(&url, dir.path(), 5000, &off, |n| {
        assert!(n >= last.get() && n <= 1.);
        last.set(n);
    })
    .unwrap();
    assert_eq!(last.get(), 1.);
    assert_eq!(name, "a%20clip.bin");
    assert!(path.starts_with(dir.path().join("Originals")));
    assert_eq!(path.extension().unwrap(), "mov");
    assert_eq!(std::fs::read(path).unwrap(), body);
    assert_eq!(kept(dir.path()), 1);
}

#[test]
fn a_download_that_is_not_whole_media_leaves_nothing() {
    for (answer, body, want) in [
        (head("200 OK", "video/mp4", 100), 40, INTERRUPTED),
        (head("302 Found", "video/mp4", 4), 4, "Source returned 302"),
        (
            head("206 Partial Content", "video/mp4", 4),
            4,
            "Source returned 206",
        ),
        (head("200 OK", "text/html", 4), 4, "point directly to media"),
        (
            head("200 OK", "video/mp4", 0),
            0,
            "The download was incomplete.",
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let (url, _) = source(vec![(0, answer), (0, vec![7; body])], 0);
        let off = AtomicBool::new(false);
        let error = fetch(&url, dir.path(), 5000, &off, |_| {}).unwrap_err();
        assert!(error.contains(want), "{error}");
        assert_eq!(kept(dir.path()), 0, "{want}");
    }
}

#[test]
fn a_stalled_source_can_be_cancelled_before_and_during_the_body() {
    let part = vec![(0, head("200 OK", "video/mp4", 100)), (0, vec![7; 40])];
    for (pieces, in_body) in [(vec![], false), (part, true)] {
        let dir = tempfile::tempdir().unwrap();
        let (url, all_sent) = source(pieces, 4000);
        let flag = AtomicBool::new(false);
        let arrived = AtomicBool::new(false);
        let (stop, seen) = (&flag, &arrived);
        std::thread::scope(|s| {
            // Cancel once the source has gone quiet, and in the body only after
            // what it did send has been written.
            let cancel = s.spawn(move || {
                all_sent.recv_timeout(Duration::from_secs(3)).unwrap();
                let limit = Instant::now() + Duration::from_secs(3);
                while in_body && !seen.load(Ordering::Relaxed) {
                    assert!(Instant::now() < limit, "nothing arrived");
                    std::thread::sleep(Duration::from_millis(5));
                }
                let at = Instant::now();
                stop.store(true, Ordering::Relaxed);
                at
            });
            let error = fetch(&url, dir.path(), 60_000, &flag, |_| {
                arrived.store(true, Ordering::Relaxed)
            })
            .unwrap_err();
            let ended = Instant::now();
            assert_eq!(error, "Cancelled");
            let at = cancel.join().unwrap();
            assert!(ended - at < Duration::from_millis(500), "{:?}", ended - at);
        });
        assert_eq!(kept(dir.path()), 0);
    }
}

#[test]
fn only_silence_ends_a_slow_download() {
    let off = AtomicBool::new(false);
    for sent in [
        vec![],
        vec![(0, head("200 OK", "video/mp4", 100)), (0, vec![7; 40])],
    ] {
        let dir = tempfile::tempdir().unwrap();
        let (url, _) = source(sent, 4000);
        let error = fetch(&url, dir.path(), 400, &off, |_| {}).unwrap_err();
        assert_eq!(error, INTERRUPTED);
        assert_eq!(kept(dir.path()), 0);
    }
    // Longer altogether than the silence allowed, but never silent for that long.
    let dir = tempfile::tempdir().unwrap();
    let mut sent = vec![(0, head("200 OK", "video/mp4", 8))];
    sent.extend((0..8).map(|i| (150, vec![i])));
    let (url, _) = source(sent, 0);
    let (path, _) = fetch(&url, dir.path(), 600, &off, |_| {}).unwrap();
    assert_eq!(std::fs::read(path).unwrap(), (0..8).collect::<Vec<u8>>());
}

#[test]
fn a_download_onto_a_full_drive_says_so_and_leaves_nothing() {
    let drive = Volume::new();
    drive.fill(100_000);
    let (url, _) = source(
        vec![
            (0, head("200 OK", "video/mp4", 1_000_000)),
            (0, vec![7; 1_000_000]),
        ],
        0,
    );
    let off = AtomicBool::new(false);
    let error = fetch(&url, drive.path(), 5000, &off, |_| {}).unwrap_err();
    assert_eq!(error, MAC_FULL);
    assert_eq!(kept(drive.path()), 0);
}
