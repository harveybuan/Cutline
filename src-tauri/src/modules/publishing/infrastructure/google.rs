use super::{super::domain::*, oauth};
use reqwest::{
    blocking::{Client, RequestBuilder, Response},
    header,
    redirect::Policy,
    retry,
};
use serde_json::{json, Value};
use std::time::Duration;
use url::Url;

const TOKEN: &str = "https://oauth2.googleapis.com/token";
const REVOKE: &str = "https://oauth2.googleapis.com/revoke";
const CHANNELS: &str = "https://youtube.googleapis.com/youtube/v3/channels?part=snippet&mine=true";
const VIDEOS: &str =
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";
const BAD_SESSION: &str = "YouTube returned an invalid upload session. No new files were sent.";
const BAD_RANGE: &str = "YouTube could not confirm upload progress. Retry the same export.";
const RECONNECT: &str =
    "YouTube access expired or was revoked. Reconnect the channel and retry the same export.";
const NETWORK:&str="Could not reach Google. Check your connection and retry with the same settings to resume an upload.";
const INVALID_CHANNEL: &str = "Choose a single YouTube channel in your browser and connect again.";

fn session(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| BAD_SESSION)?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some("www.googleapis.com" | "youtube.googleapis.com")
        )
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.path() != "/upload/youtube/v3/videos"
        || url.fragment().is_some()
        || !url
            .query_pairs()
            .any(|(k, v)| k == "upload_id" && !v.is_empty())
    {
        return Err(BAD_SESSION.into());
    }
    Ok(url)
}

fn next_offset(range: Option<&str>) -> Result<u64, String> {
    let Some(value) = range else { return Ok(0) };
    value
        .strip_prefix("bytes=0-")
        .and_then(|n| n.parse::<u64>().ok())
        .and_then(|n| n.checked_add(1))
        .ok_or_else(|| BAD_RANGE.into())
}

fn body(s: &Settings) -> Value {
    json!({"snippet":{"title":s.title,"description":s.description},"status":{"privacyStatus":s.privacy,"selfDeclaredMadeForKids":s.made_for_kids}})
}

fn field<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.pointer(key)?.as_str().filter(|s| !s.trim().is_empty())
}
fn channel(v: &Value) -> Result<Channel, String> {
    let items = v["items"].as_array().ok_or(INVALID_CHANNEL)?;
    let [item] = items.as_slice() else {
        return Err(INVALID_CHANNEL.into());
    };
    Ok(Channel {
        id: field(item, "/id").ok_or(INVALID_CHANNEL)?.into(),
        name: field(item, "/snippet/title").ok_or(INVALID_CHANNEL)?.into(),
    })
}

// Do not expose arbitrary API responses or transport errors. They can include
// authorization codes, session locations and other credentials.
fn api_error(status: u16, v: &Value) -> String {
    let reason = field(v, "/error")
        .or_else(|| field(v, "/error/errors/0/reason"))
        .unwrap_or("");
    match (status, reason) {
        (401, _) | (_, "invalid_grant") => RECONNECT,
        (_, "invalid_client" | "unauthorized_client") => {
            "Check the Google Desktop OAuth client ID and secret, then reconnect."
        }
        (_, "quotaExceeded" | "dailyLimitExceeded") => {
            "The YouTube API quota is exhausted. Retry after the quota resets."
        }
        (_, "uploadLimitExceeded") => {
            "This channel reached its YouTube upload limit. Try again later."
        }
        (_, "accessNotConfigured") => {
            "Enable YouTube Data API v3 for your Google project, then try again."
        }
        (403, _) => {
            "YouTube denied access. Reconnect the channel and allow both viewing and uploading."
        }
        (429, _) | (500..=599, _) => {
            "YouTube is busy. Wait a moment and retry with the same export and settings."
        }
        (400, _) => {
            "Google rejected the request. Check your OAuth configuration and upload fields."
        }
        _ => {
            return format!("Google returned HTTP {status}. Check YouTube Studio before retrying.")
        }
    }
    .into()
}

fn send(request: RequestBuilder) -> Result<Response, String> {
    request.send().map_err(|_| NETWORK.into())
}
fn checked(response: Response) -> Result<Response, String> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    Err(api_error(
        status.as_u16(),
        &response.json().unwrap_or(Value::Null),
    ))
}
fn read_json(response: Response) -> Result<Value, String> {
    checked(response)?
        .json()
        .map_err(|_| "Google sent an unreadable response. Retry the same request.".into())
}

pub(crate) struct Google<'a> {
    http: Client,
    client: &'a str,
    secret: &'a str,
    access: String,
}

impl<'a> Google<'a> {
    pub(crate) fn new(client: &'a str, secret: &'a str) -> Result<Self, String> {
        // In particular, 308 is upload progress, never a redirect.
        let http = Client::builder()
            .https_only(true)
            .redirect(Policy::none())
            .retry(retry::never())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|_| "Could not initialize the secure YouTube connection.")?;
        Ok(Self {
            http,
            client,
            secret,
            access: String::new(),
        })
    }

    fn authenticate(
        &mut self,
        fields: &[(&str, &str)],
    ) -> Result<(Channel, Option<String>), String> {
        let mut form = fields.to_vec();
        form.push(("client_id", self.client));
        if !self.secret.is_empty() {
            form.push(("client_secret", self.secret));
        }
        let tokens = read_json(send(self.http.post(TOKEN).form(&form))?)?;
        if let Some(granted) = field(&tokens, "/scope") {
            if !oauth::SCOPES
                .split_whitespace()
                .all(|scope| granted.split_whitespace().any(|s| s == scope))
            {
                return Err("Reconnect and grant both YouTube permissions to view the channel and upload videos.".into());
            }
        }
        self.access = field(&tokens, "/access_token").ok_or(RECONNECT)?.into();
        let info = read_json(send(self.http.get(CHANNELS).bearer_auth(&self.access))?)?;
        Ok((
            channel(&info)?,
            field(&tokens, "/refresh_token").map(str::to_owned),
        ))
    }
}

impl YouTube for Google<'_> {
    fn client_id(&self) -> &str {
        self.client
    }

    fn consent(&mut self) -> Result<(Channel, String), String> {
        let grant = oauth::request_code(self.client)?;
        let (channel, token) = self.authenticate(&[
            ("grant_type", "authorization_code"),
            ("code", &grant.code),
            ("code_verifier", &grant.verifier),
            ("redirect_uri", &grant.redirect),
        ])?;
        Ok((channel, token.ok_or(RECONNECT)?))
    }

    fn revoke(&self, token: &str) -> Result<(), String> {
        let response = send(self.http.post(REVOKE).form(&[("token", token)]))?;
        if response.status().is_success() {
            return Ok(());
        }
        if response.status().as_u16() == 400
            && response.json::<Value>().unwrap_or_default()["error"] == "invalid_token"
        {
            return Ok(());
        }
        Err("Could not revoke Google access.".into())
    }

    fn refresh(&mut self, refresh_token: &str) -> Result<(Channel, Option<String>), String> {
        self.authenticate(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
        ])
    }

    fn begin(&self, settings: &Settings, size: u64) -> Result<String, String> {
        let request = self
            .http
            .post(VIDEOS)
            .bearer_auth(&self.access)
            .header("X-Upload-Content-Length", size)
            .header("X-Upload-Content-Type", "video/mp4")
            .json(&body(settings));
        let response = checked(send(request)?)?;
        let url = response
            .headers()
            .get(header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or(BAD_SESSION)?;
        Ok(session(url)?.into())
    }

    fn put(&self, url: &str, size: u64, start: u64, data: Vec<u8>) -> Result<Status, String> {
        let range = if data.is_empty() {
            format!("bytes */{size}")
        } else {
            format!("bytes {start}-{}/{size}", start + data.len() as u64 - 1)
        };
        let request = self
            .http
            .put(session(url)?)
            .bearer_auth(&self.access)
            .header(header::CONTENT_RANGE, range)
            .header(header::CONTENT_TYPE, "video/mp4")
            .header(header::CONTENT_LENGTH, data.len())
            .body(data);
        let response = send(request)?;
        match response.status().as_u16() {
            308 => {
                let headers = response.headers();
                if headers.contains_key(header::RETRY_AFTER) {
                    return Err(
                        "YouTube paused this upload. Wait and retry the same export.".into(),
                    );
                }
                let range = headers
                    .get(header::RANGE)
                    .map(|h| h.to_str())
                    .transpose()
                    .map_err(|_| BAD_RANGE)?;
                Ok(Status::Offset(next_offset(range)?))
            }
            404 | 410 => Ok(Status::Expired),
            _ => {
                let v = read_json(response)?;
                let id=field(&v,"/id").filter(|s|s.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-'||c==b'_'))
                    .ok_or("YouTube did not return a video ID. Retry the same export to check the saved session.")?;
                Ok(Status::Complete(id.into()))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn avoids_sending_video_or_tokens_to_untrusted_session_links() {
        assert!(
            session("https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc").is_ok()
        );
        for url in [
            "https://www.googleapis.com.bad/upload/youtube/v3/videos?upload_id=abc",
            "https://www.googleapis.com@bad/upload/youtube/v3/videos?upload_id=abc",
            "http://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc",
            "https://www.googleapis.com:9443/upload/youtube/v3/videos?upload_id=abc",
            "https://www.googleapis.com/unrelated?upload_id=abc",
        ] {
            assert!(session(url).is_err());
        }
    }
    #[test]
    fn resume_ranges_represent_contiguous_bytes_and_are_inclusive() {
        assert_eq!(next_offset(None).unwrap(), 0);
        assert_eq!(next_offset(Some("bytes=0-999999")).unwrap(), 1_000_000);
        for bad in [
            "bytes=1-100",
            "bytes=0-18446744073709551615",
            "unknown",
            "bytes=0-9,22-37",
        ] {
            assert!(next_offset(Some(bad)).is_err());
        }
    }
    #[test]
    fn explicit_privacy_and_audience_match_approval() {
        let s = Settings {
            channel_id: "A".into(),
            title: "Clip".into(),
            description: "D".into(),
            privacy: "private".into(),
            made_for_kids: false,
        };
        assert_eq!(
            body(&s),
            json!({"snippet":{"title":"Clip","description":"D"},"status":{"privacyStatus":"private","selfDeclaredMadeForKids":false}})
        );
    }
    #[test]
    fn never_assumes_the_first_of_multiple_channels() {
        let item = json!({"id":"A","snippet":{"title":"Alice"}});
        assert_eq!(channel(&json!({"items":[item]})).unwrap().name, "Alice");
        assert!(channel(&json!({"items":[]})).is_err());
        assert!(channel(&json!({"items":[item,item]})).is_err());
    }
    #[test]
    fn expired_consent_and_quota_errors_are_actionable_and_redacted() {
        let err = api_error(
            400,
            &json!({"error":"invalid_grant","error_description":"sensitive"}),
        );
        assert!(err.to_lowercase().contains("reconnect"));
        assert!(!err.contains("sensitive"));
        assert!(api_error(
            403,
            &json!({"error":{"errors":[{"reason":"quotaExceeded"}]}})
        )
        .to_lowercase()
        .contains("quota"));
    }
}
