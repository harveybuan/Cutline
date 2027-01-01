//! Decode the actual output of the local media tools. All sources are synthetic.
use super::render;
use crate::shared::{tool, Asset, Clip, Project};
use std::{
    cell::Cell,
    collections::HashMap,
    path::Path,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
};

fn media(args: &[&str]) -> Vec<u8> {
    let out = Command::new(tool("ffmpeg"))
        .args(["-nostdin", "-v", "error"])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}

fn project() -> Project {
    Project {
        id: "p".into(),
        name: "Local test".into(),
        width: 320,
        height: 180,
        start: 0.,
        end: 0.,
        assets: vec![],
        clips: vec![],
    }
}

fn add(p: &mut Project, id: &str, w: u32, h: u32, audio: bool, duration: f64) -> Clip {
    if !id.is_empty() {
        p.assets.push(Asset {
            id: id.into(),
            name: id.into(),
            width: w,
            height: h,
            has_audio: audio,
            duration,
            peaks: vec![],
            youtube: String::new(),
            shift: 0.,
            linked: false,
            still: false,
            profile: String::new(),
        });
    }
    Clip {
        id: id.into(),
        asset_id: id.into(),
        track: 0,
        start: 0.,
        offset: 0.,
        duration,
        volume: 1.,
        fade_in: 0.,
        fade_out: 0.,
        x: 0.5,
        y: 0.5,
        scale: 1.,
        text: String::new(),
        color: "#ffffff".into(),
        font_size: 28,
        enter: String::new(),
        exit: String::new(),
        drift: String::new(),
        part: String::new(),
        link: String::new(),
    }
}

fn pixels(path: &Path, t: f64) -> Vec<u8> {
    media(&[
        "-ss",
        &format!("{t:.6}"),
        "-i",
        path.to_str().unwrap(),
        "-frames:v",
        "1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
    ])
}

fn color(rgb: &[u8], width: usize, x: usize, y: usize, target: [u8; 3]) {
    let i = 3 * (y * width + x);
    let sample = &rgb[i..i + 3];
    assert!(
        sample.iter().zip(target).all(|(&a, b)| a.abs_diff(b) < 20),
        "pixel {x},{y}: {sample:?} expected {target:?}"
    );
}

fn audio(path: &Path) -> Vec<f32> {
    media(&[
        "-i",
        path.to_str().unwrap(),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-f",
        "f32le",
        "-",
    ])
    .chunks_exact(4)
    .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
    .collect()
}

fn level(pcm: &[f32], at: f64, hz: f64) -> f64 {
    let start = (48000. * at) as usize;
    let (mut x, mut y) = (0., 0.);
    for (i, s) in pcm[start..start + 2400].iter().enumerate() {
        let (sin, cos) = (i as f64 * std::f64::consts::TAU * hz / 48000.).sin_cos();
        x += *s as f64 * sin;
        y += *s as f64 * cos;
    }
    f64::hypot(x, y) / 1200.
}

#[cfg(target_os = "macos")]
#[test]
fn mixes_different_timebases_and_composites_dissolve_crop_and_timed_title() {
    let dir = tempfile::tempdir().unwrap();
    let red = dir.path().join("red 🌺.mp4");
    let blue = dir.path().join("blue's 20% [#1].mp4");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=red:s=320x180:r=24:d=3",
        "-f",
        "lavfi",
        "-i",
        "sine=f=440:r=44100:d=3",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        red.to_str().unwrap(),
    ]);
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=blue:s=90x160:r=60:d=1",
        "-itsoffset",
        "0.2",
        "-f",
        "lavfi",
        "-i",
        "sine=f=880:r=48000:d=0.8",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        blue.to_str().unwrap(),
    ]);
    let mut p = project();
    let mut bottom = add(&mut p, "red", 320, 180, true, 3.);
    bottom.volume = 0.5;
    let mut top = add(&mut p, "blue", 90, 160, true, 1.);
    top.track = 1;
    top.start = 1.;
    top.fade_in = 1.;
    top.x = 0.25;
    top.scale = 1.5;
    let mut title = add(&mut p, "", 0, 0, false, 0.5);
    title.track = 2;
    title.start = 1.4;
    title.x = 0.75;
    title.y = 0.25;
    title.text = "Å 50%".into();
    p.clips = vec![title, top, bottom];
    p.start = 0.5;
    p.end = 2.5;
    let paths = HashMap::from([("blue".into(), blue), ("red".into(), red)]);
    let output = dir.path().join("output.mp4");
    let progress = Cell::new(0.);
    render(&p, &paths, &output, &AtomicBool::new(false), |n| {
        assert!((progress.get()..=1.).contains(&n));
        progress.set(n);
    })
    .unwrap();
    assert_eq!(progress.get(), 1.);
    let middle = pixels(&output, 1.);
    assert_eq!(middle.len(), 320 * 180 * 3);
    color(&middle, 320, 15, 90, [128, 0, 128]);
    color(&middle, 320, 175, 90, [255, 0, 0]);
    let white = |rgb: &[u8]| {
        rgb.chunks_exact(3)
            .enumerate()
            .filter(|(i, pix)| {
                (185..295).contains(&(i % 320)) && (25..65).contains(&(i / 320)) && pix[1] > 200
            })
            .count()
    };
    assert!(white(&middle) > 100);
    assert_eq!(white(&pixels(&output, 0.8666)), 0);
    assert_eq!(white(&pixels(&output, 1.4)), 0);
    color(&pixels(&output, 1.5), 320, 15, 90, [255, 0, 0]);
    let pcm = audio(&output);
    assert!(pcm.len().abs_diff(96000) < 1100);
    let base = level(&pcm, 0.1, 440.);
    assert!(base > 0.03);
    assert!((level(&pcm, 1.1, 440.) / base - 1.).abs() < 0.1);
    assert!(level(&pcm, 0.59, 880.) < 0.001);
    assert!((level(&pcm, 0.975, 880.) / base - 1.).abs() < 0.13);
    assert!(level(&pcm, 1.6, 880.) < 0.001);
    p.start = 1.5;
    p.end = 1.9;
    let cut = dir.path().join("mid-fade.mp4");
    render(&p, &paths, &cut, &AtomicBool::new(false), |_| {}).unwrap();
    color(&pixels(&cut, 0.), 320, 15, 90, [128, 0, 128]);
    assert!((level(&audio(&cut), 0., 880.) / base - 1.).abs() < 0.16);
}

#[test]
fn trims_a_long_original_to_45_seconds_in_both_formats() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("source.mp4");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=red:s=160x90:r=15:d=180,drawbox=0:0:iw:ih:blue:t=fill:enable='gte(t,135)'",
        "-f",
        "lavfi",
        "-i",
        "sine=f=1000:r=44100:d=180,volume=0:enable='lt(t,135)':eval=frame",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        path.to_str().unwrap(),
    ]);
    let mut p = project();
    (p.width, p.height) = (160, 90);
    let clip = add(&mut p, "source", 160, 90, true, 180.);
    p.clips.push(clip);
    p.start = 135.;
    p.end = 180.;
    let paths = HashMap::from([("source".into(), path)]);
    for ext in ["mp4", "mp3"] {
        let dst = dir.path().join(format!("selection.{ext}"));
        render(&p, &paths, &dst, &AtomicBool::new(false), |_| {}).unwrap();
        let samples = audio(&dst);
        assert!(samples.len().abs_diff(2160000) < 1100);
        for t in [0.1, 44.9] {
            assert!(level(&samples, t, 1000.) > 0.06);
        }
        if ext == "mp4" {
            for t in [0., 44.96] {
                color(&pixels(&dst, t), 160, 80, 45, [0, 0, 255]);
            }
        }
    }
}

#[test]
fn exports_split_reordered_audio_only_clips_and_fades_to_silence() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tone.wav");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "sine=f=440:d=1[a];sine=f=880:d=1[b];[a][b]concat=n=2:v=0:a=1",
        path.to_str().unwrap(),
    ]);
    let mut p = project();
    let mut first = add(&mut p, "sound", 0, 0, true, 2.);
    first.offset = 1.;
    first.duration = 1.;
    let mut second = first.clone();
    second.id = "copy".into();
    second.offset = 0.;
    second.start = 1.2;
    second.fade_out = 0.5;
    p.clips = vec![second, first];
    let dst = dir.path().join("edit.mp3");
    render(
        &p,
        &HashMap::from([("sound".into(), path)]),
        &dst,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let samples = audio(&dst);
    assert!(samples.len().abs_diff(105600) < 10);
    let high = level(&samples, 0.2, 880.);
    assert!(high > 0.06);
    assert!(level(&samples, 1.07, 440.) < 0.001);
    assert!((level(&samples, 1.4, 440.) / high - 1.).abs() < 0.06);
    assert!((level(&samples, 1.925, 440.) / high - 0.5).abs() < 0.06);
}

#[test]
fn preserves_gaps_and_silence_and_honors_cancellation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("silent.mp4");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=lime:s=96x64:r=24:d=1",
        "-an",
        "-c:v",
        "libx264",
        path.to_str().unwrap(),
    ]);
    let mut p = project();
    (p.width, p.height) = (180, 320);
    let mut clip = add(&mut p, "silent", 96, 64, false, 1.);
    clip.start = 0.5;
    p.clips.push(clip);
    let paths = HashMap::from([("silent".into(), path)]);
    let dst = dir.path().join("silence.mp4");
    render(&p, &paths, &dst, &AtomicBool::new(false), |_| {}).unwrap();
    color(&pixels(&dst, 0.4), 180, 90, 160, [0, 0, 0]);
    color(&pixels(&dst, 0.5), 180, 90, 160, [0, 255, 0]);
    assert!(audio(&dst).iter().all(|x| x.abs() < 0.0001));
    let flag = AtomicBool::new(true);
    let stopped = dir.path().join("stopped.mp4");
    assert!(render(&p, &paths, &stopped, &flag, |_| {}).is_err());
    assert!(!stopped.exists());
    flag.store(false, Ordering::Relaxed);
    assert!(render(&p, &paths, &stopped, &flag, |_| flag
        .store(true, Ordering::Relaxed))
    .is_err());
}

#[test]
fn keeps_video_stream_offset_relative_to_its_earlier_audio() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("delayed.mp4");
    media(&[
        "-f",
        "lavfi",
        "-itsoffset",
        "0.4",
        "-i",
        "color=yellow:s=320x180:r=30:d=0.6",
        "-f",
        "lavfi",
        "-i",
        "sine=f=700:r=48000:d=1",
        "-fps_mode",
        "passthrough",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        path.to_str().unwrap(),
    ]);
    let mut p = project();
    let clip = add(&mut p, "source", 320, 180, true, 1.);
    p.clips.push(clip);
    p.start = 0.2;
    let out = dir.path().join("delayed-cut.mp4");
    render(
        &p,
        &HashMap::from([("source".into(), path)]),
        &out,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    assert!(level(&audio(&out), 0.05, 700.) > 0.05);
    color(&pixels(&out, 0.15), 320, 160, 90, [0, 0, 0]);
    color(&pixels(&out, 0.2), 320, 160, 90, [255, 255, 0]);
}

#[test]
fn refuses_replaced_source_with_unsupported_container() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("source.wav");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "sine=f=400:d=1",
        "-c:a",
        "pcm_s16le",
        "-f",
        "nut",
        path.to_str().unwrap(),
    ]);
    let mut p = project();
    let clip = add(&mut p, "sound", 0, 0, true, 1.);
    p.clips.push(clip);
    let paths = HashMap::from([("sound".into(), path)]);
    let out = dir.path().join("sound.mp3");
    assert!(render(&p, &paths, &out, &AtomicBool::new(false), |_| {}).is_err());
}

#[test]
fn can_stop_an_active_encode_and_never_overwrites_an_existing_file() {
    let dir = tempfile::tempdir().unwrap();
    let media_file = dir.path().join("source.wav");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "sine=f=260:d=1",
        media_file.to_str().unwrap(),
    ]);
    let mut p = project();
    let mut clip = add(&mut p, "tone", 0, 0, true, 1.);
    let paths = HashMap::from([("tone".into(), media_file)]);
    clip.start = 120.;
    p.clips.push(clip);
    (p.width, p.height) = (640, 360);
    let existing = dir.path().join("existing.mp4");
    std::fs::write(&existing, b"Preserve this file.").unwrap();
    let flag = AtomicBool::new(false);
    assert!(render(&p, &paths, &existing, &flag, |_| {}).is_err());
    assert_eq!(std::fs::read(&existing).unwrap(), b"Preserve this file.");
    let stage = dir.path().join("stage.mp4");
    let result = render(&p, &paths, &stage, &flag, |n| {
        if n > 0. && n < 1. {
            flag.store(true, Ordering::Relaxed);
        }
    });
    assert!(flag.load(Ordering::Relaxed));
    assert!(result.is_err());
}

/// The preview is tested against the same table, so the two must agree.
#[test]
fn animated_pictures_land_where_the_preview_shows_them() {
    let cases: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../../tests/motion.json")).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let art = dir.path().join("art 100%.png");
    // A red box in the middle of a transparent picture.
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=40x30,format=rgba,pad=200:100:80:35:color=black@0",
        "-frames:v",
        "1",
        art.to_str().unwrap(),
    ]);
    let text = |c: &serde_json::Value, k: &str| c[k].as_str().unwrap().to_string();
    for group in cases.chunks(5) {
        let mut p = project();
        let mut clip = add(&mut p, "a", 200, 100, false, 2.);
        p.assets[0].still = true;
        p.assets[0].duration = 3600.;
        clip.enter = text(&group[0], "Enter");
        clip.exit = text(&group[0], "Exit");
        clip.drift = text(&group[0], "Drift");
        clip.x = 0.4;
        p.clips = vec![clip];
        let out = dir.path().join("moved.mp4");
        let _ = std::fs::remove_file(&out);
        let paths = HashMap::from([("a".to_string(), art.clone())]);
        render(&p, &paths, &out, &AtomicBool::new(false), |_| {}).unwrap();
        for case in group {
            let n = |k: &str| case[k].as_f64().unwrap();
            let pick = format!("select=eq(n\\,{})", n("Frame"));
            let raw = media(&[
                "-i",
                out.to_str().unwrap(),
                "-vf",
                &pick,
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-",
            ]);
            let (mut left, mut right, mut up, mut down) = (320., 0f64, 180., 0f64);
            for (i, px) in raw.chunks(3).enumerate().filter(|(_, px)| px[0] > 110) {
                assert!(px[1] < 90, "transparent parts must stay clear");
                let (x, y) = ((i % 320) as f64, (i / 320) as f64);
                (left, right) = (f64::min(left, x), right.max(x + 1.));
                (up, down) = (f64::min(up, y), down.max(y + 1.));
            }
            // Fitted to 320 wide, the box is 64 by 48 around the picture's centre.
            let s = n("Scale");
            let (cx, cy) = (128. + n("X") * 320., 90. + n("Y") * 180.);
            let want = [cx - 32. * s, cx + 32. * s, cy - 24. * s, cy + 24. * s];
            let limit = [320., 320., 180., 180.];
            if want[1] <= 2. || want[0] >= 318. || want[3] <= 2. || want[2] >= 178. {
                assert!(right <= left + 4. || down <= up + 4., "{case}");
                continue;
            }
            for ((got, want), limit) in [left, right, up, down].iter().zip(want).zip(limit) {
                let want = want.clamp(0., limit);
                assert!(
                    (got - want).abs() <= 2.5,
                    "{got} instead of {want} for {case}"
                );
            }
        }
    }
}

#[test]
fn separate_picture_and_sound_export_like_the_whole_clip_and_move_on_their_own() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("clip.mp4");
    media(&[
        "-f",
        "lavfi",
        "-i",
        "color=red:s=320x180:r=30:d=2[a];color=blue:s=320x180:r=30:d=2[b];[a][b]concat[out0];\
        sine=f=440:d=2[c];sine=f=880:d=2[d];[c][d]concat=v=0:a=1[out1]",
        "-pix_fmt",
        "yuv420p",
        path.to_str().unwrap(),
    ]);
    let run = |name: &str, clips: Vec<Clip>, p: &Project| {
        let dst = dir.path().join(name);
        let p = Project { clips, ..p.clone() };
        let paths = HashMap::from([("a".into(), path.clone())]);
        render(&p, &paths, &dst, &AtomicBool::new(false), |_| {}).unwrap();
        dst
    };
    let mut p = project();
    let mut whole = add(&mut p, "a", 320, 180, true, 4.);
    (whole.offset, whole.duration, whole.volume) = (1., 2., 0.5);
    let part = |part: &str, track| Clip {
        id: part.into(),
        part: part.into(),
        track,
        ..whole.clone()
    };
    let (sound, picture) = (part("audio", 0), part("video", 1));
    let one = run("one.mp4", vec![whole.clone()], &p);
    let two = run("two.mp4", vec![sound.clone(), picture.clone()], &p);
    let (a, b) = (audio(&one), audio(&two));
    assert_eq!(a.len(), b.len());
    assert!(a.iter().zip(&b).all(|(x, y)| (x - y).abs() < 1e-3));
    for t in [0.5, 1.5] {
        assert_eq!(pixels(&one, t), pixels(&two, t));
    }
    // Sound that is moved half a second later leaves its picture where it was.
    let late = Clip {
        start: 0.5,
        ..sound
    };
    let moved = run("moved.mp4", vec![late, picture.clone()], &p);
    let pcm = audio(&moved);
    assert!(level(&pcm, 0.2, 440.) < 0.002 && level(&pcm, 1.3, 440.) > 0.02);
    color(&pixels(&moved, 0.5), 320, 160, 90, [254, 0, 0]);
    color(&pixels(&moved, 1.5), 320, 160, 90, [0, 0, 254]);
    let quiet = audio(&run("quiet.mp4", vec![picture], &p));
    assert!(quiet.iter().all(|s| s.abs() < 1e-4));
}
