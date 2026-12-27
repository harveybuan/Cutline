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
    assert!(!p.live && p.site == "youtube");
    assert!(read("null").is_err());
    assert!(read(r#"{"Title":"x"}"#).is_err());
}
#[test]
fn a_past_broadcast_is_never_live_whatever_its_page_says() {
    use crate::modules::live::domain::page;
    let reply =
        r#"{"Title":"Ann - Twitch","Time":1,"Duration":0,"Playing":true,"Ad":false,"Live":true}"#;
    let read = |url: &str| Playback::twitch(page(url), reply).unwrap();
    let p = read("https://www.twitch.tv/ann").unwrap();
    assert_eq!(
        (p.id.as_str(), p.title.as_str(), p.live),
        ("ann", "Ann", true)
    );
    assert!(!read("https://www.twitch.tv/videos/12345").unwrap().live);
    assert!(read("https://www.twitch.tv/directory").is_none());
}
#[test]
fn results_must_belong_to_the_search_and_name_real_videos() {
    let reply = r#"{"Query":"cats","Items":[
        {"Url":"https://www.youtube.com/watch?v=abcdefghij1&pp=x","Title":"Cats","Channel":"C","Length":"1:02"},
        {"Url":"https://evil.example/watch?v=abcdefghij1","Title":"No","Channel":"","Length":""}]}"#;
    let found = Found::read("cats", reply).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(
        (found[0].id.as_str(), found[0].length.as_str()),
        ("abcdefghij1", "1:02")
    );
    assert!(Found::read("dogs", reply).unwrap().is_empty());
    assert!(Found::read("cats", "null").is_err());
}
