//! Finds the file on this Mac that belongs to a YouTube video, so that the user
//! does not have to point at it. It only ever looks at names and lengths. A name
//! with the video's own id is certain. A title is not: the same song has many videos.
use crate::shared::{tool, MEDIA_FORMATS};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Command,
};

const VIDEOS: [&str; 5] = ["mp4", "mov", "m4v", "webm", "mkv"];
/// Words that tell versions of the same title apart.
const VERSIONS: [&str; 9] = [
    "lyrics",
    "live",
    "remix",
    "cover",
    "acoustic",
    "karaoke",
    "instrumental",
    "trailer",
    "reaction",
];
/// Words that uploaders and tools add, and that say nothing about the content.
const FILLER: [&str; 15] = [
    "official", "video", "music", "audio", "hd", "hq", "uhd", "4k", "mv", "the", "a", "and", "of",
    "ft", "feat",
];
/// A longer difference means another cut of the video.
const TOLERANCE: f64 = 1.5;

fn words(text: &str) -> HashSet<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| if w == "lyric" { "lyrics" } else { w }.to_string())
        .collect()
}
/// Every telling word of the title is in the file name, and both are the same version.
fn named(title: &str, file: &str) -> bool {
    let (title, file) = (words(title), words(file));
    let telling = |w: &&String| !FILLER.contains(&w.as_str());
    title.iter().filter(telling).count() >= 2
        && title.iter().filter(telling).all(|w| file.contains(w))
        && VERSIONS
            .iter()
            .all(|v| title.contains(*v) == file.contains(*v))
}
fn collect(dir: &Path, depth: u32, skip: &Path, found: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten().take(5000) {
        let path = entry.path();
        let hidden = entry.file_name().to_string_lossy().starts_with('.');
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if hidden || path == skip {
            continue;
        }
        if kind.is_file() {
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
            if VIDEOS.contains(&ext.to_ascii_lowercase().as_str()) {
                found.push(path);
            }
        // A folder with an extension is an app, a library or a project.
        } else if kind.is_dir() && depth > 0 && path.extension().is_none() {
            collect(&path, depth - 1, skip, found);
        }
    }
}
fn length(path: &Path) -> Option<f64> {
    let out = Command::new(tool("ffprobe"))
        .args(["-v", "error", "-protocol_whitelist", "file"])
        .args(["-format_whitelist", MEDIA_FORMATS])
        .args(["-show_entries", "format=duration", "-of", "csv=p=0", "-i"])
        .arg(path)
        .output()
        .ok()?;
    String::from_utf8(out.stdout).ok()?.trim().parse().ok()
}
#[derive(Debug, PartialEq)]
pub struct Match {
    pub path: PathBuf,
    /// The file is named after this very video, not only after its title.
    pub certain: bool,
}
/// `skip` is where Cutline puts its own exports, which can carry the same title.
pub fn original(
    dirs: &[PathBuf],
    skip: &Path,
    id: &str,
    title: &str,
    duration: f64,
) -> Option<Match> {
    let mut files = vec![];
    for dir in dirs {
        collect(dir, 2, skip, &mut files);
    }
    files
        .into_iter()
        .filter_map(|path| {
            let name = path.file_stem()?.to_string_lossy().to_string();
            let certain = name.contains(id);
            if !certain && !named(title, &name) {
                return None;
            }
            let gap = (length(&path)? - duration).abs();
            (gap <= TOLERANCE).then_some((gap, Match { path, certain }))
        })
        .min_by(|a, b| b.1.certain.cmp(&a.1.certain).then(a.0.total_cmp(&b.0)))
        .map(|(_, found)| found)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_name_has_to_carry_the_whole_title_and_the_same_version() {
        let title = "Tom Odell - Another Love (Lyrics)";
        assert!(named(title, "Tom-Odell-Another-Love-Lyrics_001_1080p"));
        assert!(named(title, "another love tom odell lyric video"));
        assert!(!named(title, "Tom Odell - Another Love (Official Video)"));
        assert!(!named(title, "Tom Odell - Another Love (Lyrics) live"));
        assert!(!named(title, "Tom Odell - Heal (Lyrics)"));
        assert!(!named("Video", "my video"));
    }
    #[test]
    fn finds_the_closest_file_and_leaves_other_cuts_and_exports_alone() {
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, seconds: &str| {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            assert!(Command::new(tool("ffmpeg"))
                .args(["-v", "error", "-f", "lavfi", "-i"])
                .arg(format!("color=s=16x16:r=5:d={seconds}"))
                .arg(&path)
                .status()
                .unwrap()
                .success());
            path
        };
        let exports = dir.path().join("Cutline");
        let find = |id: &str| {
            original(
                &[dir.path().into()],
                &exports,
                id,
                "Night Drive (Official Video)",
                10.,
            )
        };
        make("Cutline/Night Drive.mp4", "10");
        make("Night Drive extended.mp4", "14");
        make("Holiday.mp4", "10");
        assert_eq!(find("abcdefghij1"), None);
        let near = make("clips/night_drive.mp4", "11");
        assert_eq!(
            find("abcdefghij1"),
            Some(Match {
                path: near,
                certain: false
            })
        );
        let exact = make("download abcdefghij1.mp4", "10.6");
        assert_eq!(
            find("abcdefghij1"),
            Some(Match {
                path: exact,
                certain: true
            })
        );
    }
}
