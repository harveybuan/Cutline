use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[cfg(test)]
pub mod testing;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub assets: Vec<Asset>,
    pub clips: Vec<Clip>,
    #[serde(rename = "In")]
    pub start: f64,
    #[serde(rename = "Out")]
    pub end: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
    pub peaks: Vec<f64>,
    /// The YouTube video this footage is from. The edit shows its cover
    /// picture until the user links an original, which is what gets exported.
    #[serde(rename = "YouTube", default)]
    pub youtube: String,
    /// How much later a moment falls in the original than on YouTube.
    #[serde(default)]
    pub shift: f64,
    /// Set once the user has lined their file up with the YouTube video.
    #[serde(default)]
    pub linked: bool,
    /// A picture. It can be shown for any length of time.
    #[serde(default)]
    pub still: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Clip {
    pub id: String,
    pub asset_id: String,
    pub track: u32,
    pub start: f64,
    pub offset: f64,
    pub duration: f64,
    pub volume: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub text: String,
    pub color: String,
    pub font_size: u32,
    /// How the clip arrives, leaves and moves while it is shown. Empty means still.
    #[serde(default)]
    pub enter: String,
    #[serde(default)]
    pub exit: String,
    #[serde(default)]
    pub drift: String,
    /// "video" for only the picture of a source, "audio" for only its sound.
    #[serde(default)]
    pub part: String,
    /// Clips with the same link are changed together in the editor.
    #[serde(default)]
    pub link: String,
}

impl Asset {
    /// A YouTube clip has no usable file until its timing has been confirmed.
    pub fn exportable(&self) -> bool {
        self.youtube.is_empty() || self.linked
    }
}
pub fn tool(name: &str) -> PathBuf {
    let sibling = std::env::current_exe()
        .unwrap_or_default()
        .with_file_name(name);
    if sibling.is_file() {
        return sibling;
    }
    for dir in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let path = PathBuf::from(dir).join(name);
        if path.is_file() {
            return path;
        }
    }
    PathBuf::from(name)
}
pub type Outcome<T> = Result<T, String>;
pub fn msg(e: impl std::fmt::Display) -> String {
    e.to_string()
}
/// The whole answer when the user stopped a job. The app shows it as no error.
pub const CANCELLED: &str = "Cancelled";
/// The answer when a drive has no room for what was being written.
pub const NO_SPACE: &str =
    "There is not enough free space there. Choose another drive or free some up.";
/// The same, when it is the Mac's own drive that is full. Choosing another is no help.
pub const MAC_FULL: &str = "Your Mac is out of free space. Free some up and try again.";
/// What to tell the user about a file that could not be read or written.
pub fn trouble(e: std::io::Error) -> String {
    // By kind, because `tempfile` wraps the system's error and drops its number.
    match e.kind() {
        std::io::ErrorKind::StorageFull => NO_SPACE.into(),
        _ => msg(e),
    }
}
/// `trouble`, for the app's own files, which are always on the Mac.
pub fn own_trouble(e: std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::StorageFull => MAC_FULL.into(),
        _ => msg(e),
    }
}
pub type Sources = std::collections::HashMap<String, PathBuf>;
/// A picture has no length of its own, so it gets one nobody will reach.
pub const STILL_SECONDS: f64 = 3600.;
pub const PICTURE_FORMATS: &str = "image2,png_pipe,jpeg_pipe,webp_pipe";
pub const MEDIA_FORMATS: &str = "mov,mp4,m4a,3gp,3g2,mj2,mp3,wav,aac,matroska,webm,flac,aiff";
