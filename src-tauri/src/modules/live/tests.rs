use super::{
    chat::{self, message},
    domain::*,
    moments::{find, Sound},
    recording::*,
    sound::{self, listen, pause_near},
    speech::{Speech, Word},
    yamnet,
};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    process::Command,
    time::{Duration, Instant},
};
#[test]
fn only_the_page_of_a_channel_can_be_live() {
    let channel = |s: &str| page(s) == Page::Channel("some_name".into());
    assert!(channel("https://www.twitch.tv/some_name"));
    assert!(channel("https://www.twitch.tv/Some_Name/?referrer=raid"));
    assert!(channel("https://m.twitch.tv/some_name"));
    for s in [
        "https://www.twitch.tv/videos/123456",
        "https://www.twitch.tv/some_name/clip/FunnyThing-abc",
        "https://www.twitch.tv/some_name/video/123456",
        "https://clips.twitch.tv/FunnyThing",
    ] {
        assert!(matches!(page(s), Page::Recorded(_)), "{s}");
    }
    for s in [
        "https://www.twitch.tv/",
        "https://www.twitch.tv/directory",
        "https://www.twitch.tv/some_name/about",
        "https://www.twitch.tv/some_name/videos",
        "https://twitch.tv.evil.example/some_name",
        "http://www.twitch.tv/some_name",
        "https://www.twitch.tv/--stdout",
        "nonsense",
    ] {
        assert_eq!(page(s), Page::Other, "{s}");
    }
}
#[test]
fn names_of_strangers_become_plain_file_names() {
    assert_eq!(file_name("../../etc: a\nb", "x"), "-..-etc- a b");
    assert_eq!(file_name(" ... ", "Clip"), "Clip");
    assert_eq!(file_name(&"é".repeat(300), "x").chars().count(), 80);
}
#[test]
fn reads_chat_and_the_list_of_pieces() {
    let line = ":ann!ann@ann.tmi.twitch.tv PRIVMSG #some_name :what : a play\r\n";
    assert_eq!(message(line), Some(("ann", "what : a play")));
    assert_eq!(message(":tmi.twitch.tv 001 justinfan1 :Welcome"), None);
    assert_eq!(message("PING :tmi.twitch.tv"), None);
    // The last line is still being written.
    let list = listed("0.ts,0.000000,4.02\n1.ts,4.02,8.02\n2.ts,8.02,12");
    assert_eq!(list.len(), 2);
    assert_eq!(list[1], ("1.ts".to_string(), 4.02, 8.02));
    assert!(reason("error: No playable streams found on this URL: x").contains("no live stream"));
}
fn even(seconds: usize) -> Vec<Sound> {
    (0..seconds / 4)
        .map(|n| Sound {
            start: n as f64 * 4.,
            end: n as f64 * 4. + 4.,
            db: -30. + (n % 3) as f64,
        })
        .collect()
}
#[test]
fn finds_what_people_reacted_to_and_nothing_else() {
    let mut sound = even(600);
    let mut chat: Vec<f64> = (0..600).map(f64::from).collect();
    assert_eq!(find(&sound, &chat, &[]), vec![]);
    assert_eq!(find(&[], &chat, &[]), vec![]);
    // Forty messages in five seconds, and a shout elsewhere.
    chat.extend((0..40).map(|n| 300. + f64::from(n) / 8.));
    sound[110].db = -12.;
    let found = find(&sound, &chat, &[]);
    assert_eq!(found.len(), 2, "{found:?}");
    let (busy, loud) = (&found[0], &found[1]);
    assert_eq!((busy.time, busy.start, busy.end), (300., 280., 315.));
    assert_eq!((busy.chat, busy.usual), (45, 5.));
    assert!((440. ..=450.).contains(&loud.time) && loud.louder >= 16.);
    // The same moments, once the beginning is no longer kept.
    let kept: Vec<_> = sound.into_iter().skip(35).collect();
    let times: Vec<_> = find(&kept, &chat, &[]).iter().map(|m| m.time).collect();
    assert_eq!(times, [found[0].time, found[1].time]);
    // A clip that is not recorded to its end is not told yet.
    assert!(find(&kept[..40], &chat, &[]).is_empty());
}
/// A stream of numbered pictures and a tone, sent as fast as it would arrive.
fn stream(seconds: u32) -> Command {
    let mut cmd = Command::new(crate::shared::tool("ffmpeg"));
    cmd.args([
        "-loglevel",
        "error",
        "-nostdin",
        "-readrate",
        "8",
        "-f",
        "lavfi",
        "-i",
    ])
    .arg(format!("testsrc2=s=320x180:r=30:d={seconds}"))
    .args(["-f", "lavfi", "-i"])
    .arg(format!("sine=d={seconds}"))
    .args([
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-g",
        "60",
        "-c:a",
        "aac",
    ])
    .args(["-output_ts_offset", "7000", "-f", "mpegts", "pipe:1"]);
    cmd
}
fn once(cmd: Command) -> impl FnMut() -> Option<Command> + Send {
    let mut cmd = Some(cmd);
    move || cmd.take()
}
fn source() -> Source {
    Source {
        site: "twitch",
        id: "some_name".into(),
        title: "A stream".into(),
    }
}
fn wait(what: &str, mut ready: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(40);
    while !ready() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}
fn length(path: &std::path::Path) -> f64 {
    let out = Command::new(crate::shared::tool("ffprobe"))
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
#[test]
fn clips_are_cut_while_the_stream_goes_on() {
    let home = tempfile::tempdir().unwrap();
    let rec = Recording::start(
        source(),
        &home.path().join("buffer"),
        3600.,
        once(stream(200)),
    )
    .unwrap();
    wait("pieces arrive", || rec.span().1 > 16.);
    assert!(!rec.over());
    let clip = home.path().join("clip.mp4");
    let saved = rec.clip(5.5, 12.25, "Nice", &clip).unwrap();
    assert!((length(&clip) - 6.75).abs() < 0.1, "{}", length(&clip));
    assert_eq!((saved.name.as_str(), rec.clips().len()), ("Nice", 1));
    // Nothing is replaced, and nothing left lying around.
    assert!(rec.clip(5.5, 12.25, "Nice", &clip).is_err());
    assert_eq!(std::fs::read_dir(home.path()).unwrap().count(), 2);
    for (start, end) in [(5., 5.), (0., 9000.), (0., 500.), (f64::NAN, 4.), (-9., 4.)] {
        assert!(rec
            .clip(start, end, "x", &home.path().join("no.mp4"))
            .is_err());
    }
    let sheet = rec.look(0., 14., 6).unwrap();
    assert!(sheet.len() > 5000);
    assert!(rec.look(2., 3., 1).is_ok());
    rec.stop();
    wait("it stops", || rec.end().is_some());
    assert_eq!(rec.end().unwrap(), "Stopped.");
    // What was recorded can still be used.
    let all = home.path().join("all.mp4");
    rec.whole("All", &all).unwrap();
    assert!((length(&all) - rec.span().1).abs() < 0.5);
}
#[test]
fn drops_what_is_too_old_and_says_why_it_ended() {
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join("buffer");
    let rec = Recording::start(source(), &dir, 10., once(stream(40))).unwrap();
    wait("the stream ends", || rec.end().is_some());
    assert_eq!(rec.end().unwrap(), "The stream has ended.");
    let (from, to) = rec.span();
    assert!(
        (39. ..41.).contains(&to) && (10. ..16.).contains(&(to - from)),
        "{from} {to}"
    );
    let left = std::fs::read_dir(&dir).unwrap().flatten();
    let left = left
        .filter(|f| f.path().extension().is_some_and(|e| e == "ts"))
        .count();
    assert!(left <= 4, "{left}");
    let mut offline = Command::new("sh");
    offline.args([
        "-c",
        "echo 'error: No playable streams found on this URL: x' >&2; exit 1",
    ]);
    let rec = Recording::start(source(), &dir, 10., once(offline)).unwrap();
    wait("it fails", || rec.end().is_some());
    assert!(rec.end().unwrap().contains("no live stream"));
    let mut noise = Command::new("sh");
    noise.args(["-c", "head -c 300000 /dev/zero"]);
    let rec = Recording::start(source(), &dir, 10., once(noise)).unwrap();
    wait("it cannot be written", || rec.end().is_some());
    let end = rec.end().unwrap();
    assert!(
        end.starts_with("The recording could not be written. "),
        "{end}"
    );
    let missing = Recording::start(source(), &dir, 10., once(Command::new("no-such-program")));
    assert!(missing.err().unwrap().contains("brew install streamlink"));
}
#[test]
fn chat_is_read_without_an_account_and_lies_beside_the_picture() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = server.local_addr().unwrap().to_string();
    let talk = std::thread::spawn(move || {
        let (mut to, _) = server.accept().unwrap();
        let mut lines = BufReader::new(to.try_clone().unwrap()).lines();
        assert!(lines.next().unwrap().unwrap().starts_with("NICK justinfan"));
        assert_eq!(lines.next().unwrap().unwrap(), "JOIN #some_name");
        write!(to, "PING :x\r\n:ann!a@b PRIVMSG #some_name :fir").unwrap();
        // Longer than the reader waits at once.
        std::thread::sleep(Duration::from_millis(1300));
        write!(to, "st\r\n:bob!a@b PRIVMSG #some_name :second\r\n").unwrap();
        assert_eq!(lines.next().unwrap().unwrap(), "PONG :x");
        std::thread::sleep(Duration::from_millis(300));
    });
    let home = tempfile::tempdir().unwrap();
    let rec = Recording::start(source(), &home.path().join("b"), 3600., once(stream(100))).unwrap();
    wait("pieces arrive", || rec.span().1 > 4.);
    chat::follow(address, rec.clone());
    talk.join().unwrap();
    wait("messages arrive", || rec.said(0., 1e6, 50).0 == 2);
    let (_, said) = rec.said(0., 1e6, 50);
    assert_eq!(
        (said[0].who.as_str(), said[0].text.as_str()),
        ("ann", "first")
    );
    assert!(said[0].time > 4. && said[0].time <= said[1].time);
    assert_eq!(rec.said(0., 1e6, 1).1.len(), 1);
}

/// A sound of `seconds` in which `hit` says how strongly a click has just begun.
fn made(seconds: f64, noise: f32, clicks: &[f64]) -> Vec<f32> {
    let mut seed = 1u32;
    let mut out: Vec<f32> = (0..(seconds * sound::RATE as f64) as usize)
        .map(|_| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 16) as f32 / 32768. - 1.
        })
        .map(|v| v * noise)
        .collect();
    for c in clicks {
        let at = (c * sound::RATE as f64) as usize;
        for i in 0..sound::RATE / 12 {
            if let Some(v) = out.get_mut(at + i) {
                let t = i as f32 / sound::RATE as f32;
                *v += 0.6 * (-t * 40.).exp() * (t * 900.).sin();
            }
        }
    }
    out
}
#[test]
fn hears_a_beat_only_where_there_is_one() {
    for bpm in [92., 128., 150.] {
        let clicks: Vec<f64> = (0..200).map(|n| 0.4 + f64::from(n) * 60. / bpm).collect();
        let heard = listen(&made(24., 0.02, &clicks), 100.);
        let beat = heard.beat.unwrap_or_else(|| panic!("no beat at {bpm}"));
        assert!((beat.bpm - bpm).abs() < 1.5, "{} for {bpm}", beat.bpm);
        // Every beat lies on a click.
        let far = |t: &f64| {
            let off = (t - 100.4) / (60. / bpm);
            (off - off.round()).abs() * 60. / bpm
        };
        let near = beat.times.iter().filter(|t| far(t) < 0.05).count();
        assert!(
            near * 10 >= beat.times.len() * 9,
            "{near} of {}",
            beat.times.len()
        );
    }
    // Noise, and claps that follow no pace.
    assert!(listen(&made(24., 0.3, &[]), 0.).beat.is_none());
    let mut at = 0.;
    let odd: Vec<f64> = (0..40u32)
        .map(|n| {
            at += 0.25 + f64::from(n * 7919 % 97) / 97. * 0.9;
            at
        })
        .collect();
    assert!(listen(&made(24., 0.02, &odd), 0.).beat.is_none());
}
#[test]
fn hears_hits_and_pauses() {
    let mut sound = made(20., 0.1, &[12.5]);
    for v in &mut sound[sound::RATE * 5..sound::RATE * 6] {
        *v = 0.;
    }
    let heard = listen(&sound, 50.);
    assert_eq!(heard.quiet, vec![(55., 56.)]);
    assert!(
        heard.hits.iter().any(|t| (t - 62.5).abs() < 0.05),
        "{:?}",
        heard.hits
    );
    assert_eq!(heard.levels.len(), 20);
    assert_eq!(heard.levels[5], sound::SILENCE);
    // A cut moves into the pause when it is near, and stays when there is none.
    let fine = sound::levels(&sound);
    let cut = pause_near(&fine, 50., 57., 3., 3.);
    assert!((55. ..56.).contains(&cut), "{cut}");
    assert!((pause_near(&fine, 50., 65., 3., 3.) - 65.).abs() < 1.);
}
#[test]
fn a_short_shout_is_found_and_a_flat_stretch_is_not() {
    // A quiet tone with one loud second at 80, which an average over four seconds would hide.
    let mut cmd = Command::new(crate::shared::tool("ffmpeg"));
    cmd.args(["-loglevel", "error", "-nostdin", "-readrate", "12"])
        .args([
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=10:d=130",
            "-f",
            "lavfi",
            "-i",
        ])
        .arg("sine=d=130,volume='if(between(t,80,81),1,0.1)':eval=frame")
        .args([
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-g",
            "20",
            "-c:a",
            "aac",
        ])
        .args(["-f", "mpegts", "pipe:1"]);
    let home = tempfile::tempdir().unwrap();
    let rec = Recording::start(source(), &home.path().join("b"), 3600., once(cmd)).unwrap();
    wait("the stream ends", || rec.end().is_some());
    let found = rec.moments();
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0].time, 80.);
    assert!(found[0].start < 70. && found[0].end > 82. && found[0].louder >= 15.);
    let (loud, picture) = rec.listen(70., 90.).unwrap();
    assert!(
        loud.stands_out && loud.heard.loudest == 80. && loud.louder >= 15.,
        "{loud:?}"
    );
    assert!(picture.starts_with(&[0xff, 0xd8]));
    assert!(loud.cut_start >= 67. && loud.cut_end <= 93.);
    let (flat, _) = rec.listen(100., 120.).unwrap();
    assert!(!flat.stands_out, "{flat:?}");
    let (from, graph) = rec.graph(60);
    assert_eq!(graph.len(), 60);
    assert!((from - (rec.span().1 - 60.)).abs() <= 1.);
}

#[test]
fn laughter_makes_a_moment_and_constant_gunfire_does_not() {
    let place = |kind: &str| yamnet::KINDS.iter().position(|k| k.0 == kind).unwrap();
    let mut heard: Vec<(f64, yamnet::Reactions)> = (0..1200)
        .map(|n| {
            let mut sure = [0.02; yamnet::KINDS.len()];
            // A shooter: shots in nearly every look.
            sure[place("gunfire")] = 0.5 + (n % 5) as f32 / 10.;
            (f64::from(n) * 0.48, sure)
        })
        .collect();
    let sound = even(576);
    assert_eq!(find(&sound, &[], &heard), vec![]);
    for (time, sure) in &mut heard {
        if (300. ..304.).contains(time) {
            sure[place("laughter")] = 0.85;
        }
    }
    let found = find(&sound, &[], &heard);
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(
        (found[0].time, found[0].sounds.as_slice()),
        (300., &["laughter"][..])
    );
}
#[test]
fn the_network_names_what_it_hears() {
    assert_eq!(yamnet::names().len(), 521);
    let look = vec![0.; 521];
    assert_eq!(yamnet::reactions(&look), [0.; yamnet::KINDS.len()]);
    // Every name in the kinds is one the network knows.
    for (_, all, _) in yamnet::KINDS {
        assert!(all.iter().all(|n| yamnet::names().contains(n)), "{all:?}");
    }
    // A siren that rises and falls, for four seconds, then silence.
    let rate = yamnet::RATE as f32;
    let mut phase = 0f32;
    let mut siren: Vec<f32> = (0..yamnet::RATE * 4)
        .map(|n| {
            let pitch = 900. + 400. * (n as f32 / rate * std::f32::consts::TAU / 2.).sin();
            phase += std::f32::consts::TAU * pitch / rate;
            0.3 * phase.sin().signum() * 0.5 + 0.2 * phase.sin()
        })
        .collect();
    siren.resize(yamnet::RATE * 7, 0.);
    let looks = yamnet::hear(&siren);
    assert_eq!(looks.len(), 13);
    let spans = yamnet::named(&looks, 100., 30);
    let siren = spans.iter().find(|s| s.name == "Siren").expect("a siren");
    assert!(siren.start < 102. && siren.end < 105.5, "{siren:?}");
    assert!(spans.iter().any(|s| s.name == "Silence" && s.start > 103.));
    assert!(yamnet::hear(&[0.; 100]).is_empty());
}

#[test]
fn a_stream_that_breaks_off_goes_on_in_the_same_recording() {
    let home = tempfile::tempdir().unwrap();
    // Three parts of one broadcast. Each has its own clock, and one try in between finds nothing.
    let mut parts = vec![stream(12), Command::new("false"), stream(16), stream(20)];
    let next = move || {
        Some(if parts.is_empty() {
            Command::new("false")
        } else {
            parts.remove(0)
        })
    };
    let rec = Recording::start(source(), &home.path().join("b"), 86400., next).unwrap();
    wait("it comes back", || rec.span().1 > 30.);
    wait("it ends", || rec.end().is_some());
    assert_eq!(rec.end().unwrap(), "The stream has ended.");
    let (from, to) = rec.span();
    assert!(from == 0. && (46. ..50.).contains(&to), "{from} {to}");
    // A clip across the first break has its full length.
    let clip = home.path().join("clip.mp4");
    rec.clip(8., 20., "Across", &clip).unwrap();
    assert!((length(&clip) - 12.).abs() < 0.15, "{}", length(&clip));
    let all = home.path().join("all.mp4");
    rec.whole("All", &all).unwrap();
    assert!((length(&all) - to).abs() < 0.5, "{} {to}", length(&all));
}

#[test]
fn a_stream_without_sound_says_so() {
    let mut cmd = Command::new(crate::shared::tool("ffmpeg"));
    cmd.args(["-loglevel", "error", "-nostdin", "-f", "lavfi", "-i"])
        .args(["testsrc2=s=160x90:r=10:d=12", "-c:v", "libx264"])
        .args(["-preset", "ultrafast", "-g", "20", "-f", "mpegts", "pipe:1"]);
    let home = tempfile::tempdir().unwrap();
    let rec = Recording::start(source(), &home.path().join("b"), 3600., once(cmd)).unwrap();
    wait("the stream ends", || rec.end().is_some());
    assert_eq!(rec.listen(1., 9.).unwrap_err(), "There is no sound there.");
    assert!(rec.moments().is_empty() && rec.look(1., 9., 4).is_ok());
}

#[test]
fn words_become_lines_at_their_time_in_the_recording() {
    let word = |text: &str, start: f64| Word {
        text: text.into(),
        start,
        end: start + 0.3,
        sure: 0.9,
    };
    let said = Speech {
        language: "en".into(),
        words: vec![
            word("cut", 0.2),
            word("Oh", 1.5),
            word("no.", 1.9),
            word("That", 2.3),
            word("was", 2.6),
            word("close", 5.0),
            word("late", 12.0),
        ],
    };
    // The model heard from 99 on, and 100 to 110 was asked for.
    let said = said.within(99., 100., 110.);
    let lines: Vec<_> = said.lines().iter().map(|l| l.text.clone()).collect();
    assert_eq!(lines, ["Oh no.", "That was", "close"]);
    assert_eq!(said.lines()[0].start, 100.5);
    // A model that is stuck on noise.
    let stuck = Speech {
        language: "en".into(),
        words: (0..20).map(|n| word("Thanks.", f64::from(n))).collect(),
    };
    assert_eq!(stuck.lines().len(), 3);
}
#[test]
fn hands_the_model_the_right_stretch_of_sound() {
    let home = tempfile::tempdir().unwrap();
    let rec = Recording::start(source(), &home.path().join("b"), 3600., once(stream(24))).unwrap();
    wait("the stream ends", || rec.end().is_some());
    let (data, from) = rec.sound(5., 10.).unwrap();
    assert_eq!(from, 4.);
    let seconds = data.len() as f64 / 2. / sound::RATE as f64;
    assert!((seconds - 7.).abs() < 0.05, "{seconds}");
    // Nothing lies before the beginning.
    assert_eq!(rec.sound(0., 4.).unwrap().1, 0.);
    assert!(rec.sound(0., 9000.).is_err());
}
