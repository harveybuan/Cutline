use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Channel {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Settings {
    pub channel_id: String,
    pub title: String,
    pub description: String,
    #[serde(default = "private")]
    pub privacy: String,
    pub made_for_kids: bool,
}

fn private() -> String {
    "private".into()
}

impl Settings {
    pub(super) fn validate(&self) -> Result<(), String> {
        if self.channel_id.trim().is_empty() {
            return Err("Choose a YouTube channel before uploading.".into());
        }
        if self.title.trim().is_empty()
            || self.title.chars().count() > 100
            || self.title.contains(['<', '>'])
        {
            return Err("Use a title of 1–100 characters without < or >.".into());
        }
        if self.description.len() > 5000 || self.description.contains(['<', '>']) {
            return Err("Use a description of at most 5,000 UTF-8 bytes without < or >.".into());
        }
        if !matches!(self.privacy.as_str(), "private" | "unlisted" | "public") {
            return Err("Choose Private, Unlisted or Public.".into());
        }
        Ok(())
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) enum Checkpoint {
    Active { url: String, final_sent: bool },
    Published(String),
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Account {
    pub channel: Channel,
    pub client_id: String,
    pub refresh_token: String,
    pub uploads: HashMap<String, Checkpoint>,
}

pub(super) trait Vault {
    fn load(&self) -> Result<Option<Account>, String>;
    fn save(&self, account: &Account) -> Result<(), String>;
    fn erase(&self) -> Result<(), String>;
}

pub(super) enum Status {
    Offset(u64),
    Complete(String),
    Expired,
}

pub(super) trait YouTube {
    fn client_id(&self) -> &str;
    fn consent(&mut self) -> Result<(Channel, String), String>;
    fn revoke(&self, refresh_token: &str) -> Result<(), String>;
    fn refresh(&mut self, refresh_token: &str) -> Result<(Channel, Option<String>), String>;
    fn begin(&self, settings: &Settings, size: u64) -> Result<String, String>;
    /// An empty payload asks for the committed byte range.
    fn put(&self, url: &str, size: u64, start: u64, data: Vec<u8>) -> Result<Status, String>;
}

pub(super) trait Artifact {
    fn size(&self) -> u64;
    fn fingerprint(&self) -> &[u8; 32];
    fn chunk(&mut self, offset: u64) -> Result<Vec<u8>, String>;
}

pub(super) fn check_cancel(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        Err("Upload cancelled. Your exported file is still on this Mac.".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_to_private_and_requires_the_audience() {
        let mut wire = json!({"ChannelId":"channel","Title":"Test","Description":"Example"});
        assert!(serde_json::from_value::<Settings>(wire.clone()).is_err());
        wire["MadeForKids"] = true.into();
        let settings: Settings = serde_json::from_value(wire.clone()).unwrap();
        wire["Privacy"] = "private".into();
        assert_eq!(serde_json::to_value(settings).unwrap(), wire);
    }

    #[test]
    fn validates_youtube_metadata_before_network_use() {
        let mut s = Settings {
            channel_id: "user".into(),
            title: "OK".into(),
            description: String::new(),
            privacy: "unlisted".into(),
            made_for_kids: false,
        };
        assert!(s.validate().is_ok());
        for title in [" ".into(), "💚".repeat(101), "a<b".into(), ">".into()] {
            s.title = title;
            assert!(s.validate().is_err());
        }
        s.title = "💚".repeat(100);
        s.description = "é".repeat(2500);
        assert!(s.validate().is_ok());
        s.description.push('!');
        assert!(s.validate().is_err());
        s.description.clear();
        s.privacy = "everyone".into();
        assert!(s.validate().is_err());
        s.privacy = "public".into();
        s.channel_id.clear();
        assert!(s.validate().is_err());
    }
}
