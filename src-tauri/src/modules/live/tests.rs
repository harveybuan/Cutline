use super::{
    chat::{self, message},
    domain::*,
    moments::{find, Sound},
    recording::*,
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
    assert_eq!(find(&sound, &chat), vec![]);
    assert_eq!(find(&[], &chat), vec![]);
    // Forty messages in five seconds, and a shout elsewhere.
    chat.extend((0..40).map(|n| 300. + f64::from(n) / 8.));
    sound[110].db = -12.;
    let found = find(&sound, &chat);
    assert_eq!(found.len(), 2, "{found:?}");
    let (busy, loud) = (&found[0], &found[1]);
    assert_eq!((busy.time, busy.start, busy.end), (300., 280., 315.));
    assert_eq!((busy.chat, busy.usual), (45, 5.));
    assert!((440. ..=450.).contains(&loud.time) && loud.louder >= 16.);
    // The same moments, once the beginning is no longer kept.
    let kept: Vec<_> = sound.into_iter().skip(35).collect();
    let times: Vec<_> = find(&kept, &chat).iter().map(|m| m.time).collect();
    assert_eq!(times, [found[0].time, found[1].time]);
    // A clip that is not recorded to its end is not told yet.
    assert!(find(&kept[..40], &chat).is_empty());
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
    let rec = Recording::start(source(), &home.path().join("buffer"), 3600., stream(200)).unwrap();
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
    let rec = Recording::start(source(), &dir, 10., stream(40)).unwrap();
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
    let rec = Recording::start(source(), &dir, 10., offline).unwrap();
    wait("it fails", || rec.end().is_some());
    assert!(rec.end().unwrap().contains("no live stream"));
    let mut noise = Command::new("sh");
    noise.args(["-c", "head -c 300000 /dev/zero"]);
    let rec = Recording::start(source(), &dir, 10., noise).unwrap();
    wait("it cannot be written", || rec.end().is_some());
    let end = rec.end().unwrap();
    assert!(
        end.starts_with("The recording could not be written. "),
        "{end}"
    );
    let missing = Recording::start(source(), &dir, 10., Command::new("no-such-program"));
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
    let rec = Recording::start(source(), &home.path().join("b"), 3600., stream(100)).unwrap();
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
