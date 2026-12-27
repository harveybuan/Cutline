use crate::{modules::live::domain::Page, shared::Outcome};
use serde::{Deserialize, Serialize};
use url::Url;
pub fn youtube(u: &Url) -> bool {
    u.scheme() == "https"
        && u.port().is_none()
        && matches!(
            u.host_str(),
            Some(
                "www.youtube.com"
                    | "m.youtube.com"
                    | "youtube.com"
                    | "youtu.be"
                    | "music.youtube.com"
            )
        )
}
pub fn valid_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|x| x.is_ascii_alphanumeric() || x == b'_' || x == b'-')
}
fn seconds(s: &str) -> u64 {
    let mut total = 0u64;
    let mut part = 0u64;
    for b in s.bytes() {
        match b {
            b'0'..=b'9' => part = (part * 10 + u64::from(b - b'0')).min(86400),
            b'h' | b'm' | b's' => {
                total += part
                    * match b {
                        b'h' => 3600,
                        b'm' => 60,
                        _ => 1,
                    };
                part = 0
            }
            _ => return 0,
        }
    }
    (total + part).min(86400)
}
pub fn video_url(s: &str) -> Outcome<(String, u64)> {
    let invalid = "Choose a YouTube watch, Shorts or share link.";
    let u = Url::parse(s.trim()).map_err(|_| invalid)?;
    if !youtube(&u) {
        return Err(invalid.into());
    }
    let query = |key: &str| {
        u.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.to_string())
    };
    let parts: Vec<_> = u.path().trim_matches('/').split('/').collect();
    let id = match (u.host_str(), parts.as_slice()) {
        (Some("youtu.be"), [id]) => id.to_string(),
        (_, ["watch"]) => query("v").ok_or(invalid)?,
        (_, ["shorts" | "embed" | "live", id]) => id.to_string(),
        _ => return Err(invalid.into()),
    };
    if !valid_id(&id) {
        return Err(invalid.into());
    }
    Ok((
        id,
        query("t")
            .or_else(|| query("start"))
            .map_or(0, |v| seconds(&v)),
    ))
}
/// What the docked YouTube page is showing. The page is untrusted, so its
/// numbers are bounded and its title is cut to a sensible length.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Playback {
    #[serde(skip_deserializing)]
    pub site: String,
    /// The video, or the channel of a live stream on Twitch.
    #[serde(skip_deserializing)]
    pub id: String,
    /// The page says that this is on the air now. Recording finds out for certain.
    #[serde(default)]
    pub live: bool,
    pub title: String,
    pub time: f64,
    pub duration: f64,
    pub playing: bool,
    pub ad: bool,
}
impl Playback {
    pub fn read(id: String, reply: &str) -> Outcome<Self> {
        let mut p: Self =
            serde_json::from_str(reply).map_err(|_| "Cannot read the YouTube player.")?;
        let title = p.title.trim().trim_end_matches(" - YouTube");
        // YouTube puts an unread count such as "(3) " before the title.
        let title = match title.strip_prefix('(').and_then(|s| s.split_once(") ")) {
            Some((n, rest)) if n.bytes().all(|b| b.is_ascii_digit() || b == b'+') => rest,
            _ => title,
        };
        p.title = title.chars().take(200).collect();
        p.time = p.time.clamp(0., 86400.);
        p.duration = p.duration.clamp(0., 86400.);
        p.id = id;
        p.site = "youtube".into();
        Ok(p)
    }
    /// Only the page of a channel can be live. A past broadcast or a clip has another address.
    pub fn twitch(page: Page, reply: &str) -> Outcome<Option<Self>> {
        let (id, channel) = match page {
            Page::Channel(name) => (name, true),
            Page::Recorded(id) => (id, false),
            Page::Other => return Ok(None),
        };
        let mut p = Self::read(id, reply)?;
        p.title = p.title.trim_end_matches(" - Twitch").into();
        p.site = "twitch".into();
        p.live &= channel;
        Ok(Some(p))
    }
}
/// One search result. Its words come from strangers, so they are cut short and
/// its address must still name a real video.
#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Found {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub length: String,
}
impl Found {
    pub fn read(query: &str, reply: &str) -> Outcome<Vec<Self>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "PascalCase")]
        struct Row {
            url: String,
            title: String,
            channel: String,
            length: String,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "PascalCase")]
        struct Page {
            query: String,
            items: Vec<Row>,
        }
        let page: Page =
            serde_json::from_str(reply).map_err(|_| "Cannot read YouTube's results.")?;
        if page.query != query {
            return Ok(vec![]);
        }
        let short = |s: String| s.chars().take(200).collect::<String>();
        Ok(page
            .items
            .into_iter()
            .filter_map(|r| {
                Some(Self {
                    id: video_url(&r.url).ok()?.0,
                    title: short(r.title),
                    channel: short(r.channel),
                    length: short(r.length),
                })
            })
            .collect())
    }
}
/// The video that plays a YouTube clip on the timeline.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Cue {
    #[serde(skip_deserializing)]
    pub id: String,
    pub cued: bool,
    pub started: bool,
    pub time: f64,
    pub playing: bool,
    pub ready: bool,
    pub ad: bool,
    pub skip: bool,
}
