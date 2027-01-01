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
    let same = make(
        dir.path(),
        &source,
        "d",
        Kind::Relabelled,
        None,
        1.,
        &go,
        &|_| {},
    )
    .unwrap();
    assert!(
        streams(&same).starts_with("hevc,hvc1,2560,1440"),
        "{}",
        streams(&same)
    );
    assert_eq!(kept(dir.path(), "d").unwrap(), same);
    let small = make(
        dir.path(),
        &source,
        "d",
        Kind::Encoded,
        None,
        1.,
        &go,
        &|_| {},
    )
    .unwrap();
    assert!(
        streams(&small).starts_with("h264,avc1,1920,1080"),
        "{}",
        streams(&small)
    );
    assert_eq!(kept(dir.path(), "d").unwrap(), small);
    // Cancelled before it is complete, it leaves nothing behind.
    let stop = AtomicBool::new(true);
    let told = Cell::new(0.);
    let cancelled = make(
        dir.path(),
        &source,
        "e",
        Kind::Encoded,
        None,
        1.,
        &stop,
        &|v| told.set(v),
    );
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

/// The middle pixel of a picture at half a second, as the page or a player shows it.
fn pixel(path: &std::path::Path) -> [i32; 3] {
    let out = Command::new(crate::shared::tool("ffmpeg"))
        .args(["-nostdin", "-v", "error", "-ss", "0.5", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf"])
        .arg("scale=in_color_matrix=bt709,format=rgb24,crop=2:2")
        .args(["-f", "rawvideo", "-"])
        .output()
        .unwrap();
    [0, 1, 2].map(|i| i32::from(out.stdout[i]))
}
fn near(a: [i32; 3], b: [i32; 3], by: i32) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() <= by)
}
#[test]
fn a_recording_is_converted_once_and_alike_in_preview_and_export() {
    use super::{
        preview::{make, Kind},
        profile::{conversion, keep, valid},
    };
    use crate::{modules::export::render_converted, shared::Project};
    use std::collections::HashMap;
    let dir = tempfile::tempdir().unwrap();
    let go = AtomicBool::new(false);
    // One 10-bit colour, in the range of video or with every value used.
    let patch = |name: &str, (y, u, v): (u32, u32, u32), range: &str| {
        let path = dir.path().join(name);
        let made = Command::new(crate::shared::tool("ffmpeg"))
            .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i"])
            .arg("color=black:s=320x180:r=30:d=1,format=yuv420p10le")
            .arg("-vf")
            .arg(format!("setrange={range},lutyuv=y={y}:u={u}:v={v}"))
            .args(["-c:v", "libx264", "-qp", "1", "-colorspace", "bt709"])
            .args(["-color_range", range])
            .arg(&path)
            .status()
            .unwrap();
        assert!(made.success());
        path
    };
    let both = |source: &std::path::Path, profile: &str| -> Result<[[i32; 3]; 2], String> {
        let p: Project = serde_json::from_value(serde_json::json!({
            "Id":"p","Name":"n","Width":320,"Height":180,"In":0,"Out":0,
            "Assets":[{"Id":"a","Name":"Drone","Duration":1,"Width":320,"Height":180,
                "HasAudio":false,"Peaks":[],"Profile":profile}],
            "Clips":[{"Id":"c","AssetId":"a","Track":1,"Start":0,"Offset":0,"Duration":1,
                "Volume":1,"FadeIn":0,"FadeOut":0,"X":0.5,"Y":0.5,"Scale":1,"Text":"",
                "Color":"#ffffff","FontSize":72}]}))
        .unwrap();
        let found = conversion(dir.path(), &p.assets[0], source)?;
        let copy = make(
            dir.path(),
            source,
            "x",
            Kind::Encoded,
            found.as_ref(),
            1.,
            &go,
            &|_| {},
        )?;
        let paths = HashMap::from([("a".to_string(), source.to_path_buf())]);
        let conversions = found.map(|c| ("a".to_string(), c)).into_iter().collect();
        let out = tempfile::tempdir().unwrap();
        let out = out.path().join("cut.mp4");
        render_converted(&p, &paths, &conversions, &out, &go, |_| {})?;
        Ok([pixel(&copy), pixel(&out)])
    };
    // D-Log puts 18 % grey at 0.3988 of all values, which is 46 % of a screen's signal.
    let grey = patch("grey.mp4", (408, 512, 512), "tv");
    let [preview, export] = both(&grey, "dlog").unwrap();
    println!("18 % grey: {preview:?} {export:?}");
    assert!(
        near(preview, [118; 3], 4) && near(export, preview, 2),
        "{preview:?} {export:?}"
    );
    let whole = patch("whole.mp4", (408, 512, 512), "pc");
    let [preview, export] = both(&whole, "dlog").unwrap();
    println!("18 % grey, full range: {preview:?} {export:?}");
    assert!(
        near(preview, [118; 3], 4) && near(export, preview, 2),
        "{preview:?} {export:?}"
    );
    // A colour that is already normal stays as it is without a profile and as D-Cinelike.
    let skin = patch("skin.mp4", (600, 460, 570), "tv");
    let plain = pixel(&skin);
    for profile in ["", "dcinelike"] {
        let [preview, export] = both(&skin, profile).unwrap();
        assert!(
            near(preview, plain, 2) && near(export, plain, 2),
            "{plain:?} {preview:?} {export:?}"
        );
    }
    let [preview, export] = both(&skin, "dlog").unwrap();
    println!("colour: {plain:?} as D-Log {preview:?} {export:?}");
    assert!(
        !near(preview, plain, 10) && near(export, preview, 3),
        "{preview:?} {export:?}"
    );
    // The user's own table. Halving twice would show that it was applied twice.
    let half = dir.path().join("half.cube");
    let mut text = String::from("LUT_3D_SIZE 2\n");
    for n in 0..8 {
        text += &[n & 1, n >> 1 & 1, n >> 2]
            .map(|b| format!("{}", b as f64 / 2.))
            .join(" ");
        text += "\n";
    }
    std::fs::write(&half, &text).unwrap();
    let profile = keep(dir.path(), &half).unwrap();
    assert!(valid(&profile) && !valid("dlogm:") && !valid("dlogm:../x") && !valid("slog"));
    let [preview, export] = both(&skin, &profile).unwrap();
    let halved = plain.map(|v| v / 2);
    println!("own table: {plain:?} {preview:?} {export:?}");
    assert!(
        near(preview, halved, 3) && near(export, halved, 3),
        "{preview:?} {export:?}"
    );
    // Without its table it says so and nothing is made.
    std::fs::remove_dir_all(super::profile::tables(dir.path())).unwrap();
    assert!(both(&skin, &profile).unwrap_err().contains("Drone"));
    for wrong in [
        "",
        "hello",
        "LUT_1D_SIZE 2\n0 0 0\n1 1 1",
        "LUT_3D_SIZE 2\n0 0 0",
        "LUT_3D_SIZE 2\nnan 0 0",
    ] {
        std::fs::write(&half, wrong).unwrap();
        assert!(keep(dir.path(), &half).is_err(), "{wrong}");
    }
}
