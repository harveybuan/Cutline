use super::domain::*;
#[test]
fn parse_urls() {
    for u in [
        "https://www.youtube.com/watch?v=abcdefghij1&t=1m23s",
        "https://youtu.be/abcdefghij1?t=83",
    ] {
        assert_eq!(video_url(u).unwrap(), ("abcdefghij1".to_string(), 83));
    }
    assert!(video_url("https://youtube.com/shorts/abcdefghij1").is_ok());
    for u in [
        "https://youtube.com.fake.com/watch?v=abcdefghij1",
        "http://youtube.com/watch?v=abcdefghij1",
        "https://www.youtube.com/",
        "https://youtu.be/abc",
    ] {
        assert!(video_url(u).is_err());
    }
}
#[test]
fn playback_keeps_only_usable_values_from_the_page() {
    let read = |s: &str| Playback::read("abcdefghij1".into(), s);
    let p = read(
        r#"{"Title":"(3) A talk - YouTube","Time":83.25,"Duration":1344,"Playing":true,"Ad":false}"#,
    )
    .unwrap();
    assert_eq!(p.title, "A talk");
    assert_eq!((p.time, p.duration, p.playing), (83.25, 1344., true));
    let long = format!(
        r#"{{"Title":"{}","Time":-5,"Duration":1e300,"Playing":false,"Ad":true}}"#,
        "é".repeat(900)
    );
    let p = read(&long).unwrap();
    assert_eq!(p.title.chars().count(), 200);
    assert_eq!((p.time, p.duration, p.ad), (0., 86400., true));
    assert!(read("null").is_err());
    assert!(read(r#"{"Title":"x"}"#).is_err());
}
