use url::Url;
pub const TWITCH: &str = "https://www.twitch.tv/";
/// First words of Twitch's own pages, which look like the name of a channel.
const RESERVED: [&str; 34] = [
    "directory",
    "videos",
    "settings",
    "search",
    "downloads",
    "jobs",
    "p",
    "turbo",
    "subscriptions",
    "inventory",
    "drops",
    "wallet",
    "friends",
    "login",
    "signup",
    "store",
    "popout",
    "moderator",
    "u",
    "prime",
    "bits",
    "broadcast",
    "team",
    "collections",
    "clips",
    "following",
    "logout",
    "payments",
    "privacy",
    "products",
    "redeem",
    "embed",
    "user",
    "event",
];
pub fn twitch(u: &Url) -> bool {
    u.scheme() == "https"
        && u.port().is_none()
        && u.host_str()
            .is_some_and(|h| h == "twitch.tv" || h.ends_with(".twitch.tv"))
}
/// What an address on Twitch leads to. Only a channel's own page can be live.
#[derive(Debug, PartialEq)]
pub enum Page {
    Channel(String),
    /// A past broadcast, a highlight or a clip.
    Recorded(String),
    Other,
}
pub fn valid_channel(name: &str) -> bool {
    (2..=25).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && !RESERVED.contains(&name)
}
pub fn page(address: &str) -> Page {
    let Ok(u) = Url::parse(address) else {
        return Page::Other;
    };
    if !twitch(&u) {
        return Page::Other;
    }
    let path = u.path().trim_matches('/').to_ascii_lowercase();
    let parts: Vec<_> = path.split('/').collect();
    let short = |id: &str| Page::Recorded(id.chars().take(120).collect());
    if u.host_str() == Some("clips.twitch.tv") {
        return if path.is_empty() {
            Page::Other
        } else {
            short(parts[0])
        };
    }
    match parts.as_slice() {
        ["videos", id] | [_, "clip" | "video" | "v", id] => short(id),
        [name] if valid_channel(name) => Page::Channel(name.to_string()),
        _ => Page::Other,
    }
}
/// What was typed into Twitch's search, read from the address of its results.
pub fn search_term(address: &str) -> Option<String> {
    let u = Url::parse(address).ok()?;
    if !twitch(&u) || u.path().trim_matches('/') != "search" {
        return None;
    }
    let (_, term) = u.query_pairs().find(|(name, _)| name == "term")?;
    let term: String = term.trim().chars().take(100).collect();
    (!term.is_empty()).then_some(term)
}
/// The channel that could have that name, which has no spaces.
pub fn channel_for(term: &str) -> Option<String> {
    let name = term.split_whitespace().collect::<String>().to_lowercase();
    valid_channel(&name).then_some(name)
}
/// Twitch names the page of a category after it, in lower case with dashes.
pub fn category_for(term: &str) -> Option<String> {
    let slug = term
        .to_lowercase()
        // Twitch drops an apostrophe rather than putting a dash there.
        .replace(['\'', '’'], "")
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    (!slug.is_empty()).then_some(slug)
}
/// A stream that the user has open and that is live.
#[derive(Clone, Debug)]
pub struct Source {
    pub site: &'static str,
    /// The channel on Twitch, or the id of the video on YouTube.
    pub id: String,
    /// Written by a stranger.
    pub title: String,
}
impl Source {
    /// Built from checked parts, never from what a page says.
    pub fn address(&self) -> String {
        match self.site {
            "twitch" => format!("{TWITCH}{}", self.id),
            _ => format!("https://www.youtube.com/watch?v={}", self.id),
        }
    }
}
/// A name that can be a file on any drive.
pub fn file_name(text: &str, otherwise: &str) -> String {
    let clean: String = text
        .chars()
        .map(|c| match c {
            '/' | ':' | '\\' => '-',
            c if c.is_control() => ' ',
            c => c,
        })
        .take(80)
        .collect();
    let clean = clean.trim().trim_start_matches('.').trim();
    if clean.is_empty() { otherwise } else { clean }.to_string()
}
