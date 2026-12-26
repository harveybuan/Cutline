//! What the Help menu and the About window ask of the app: links, the log, facts about this Mac
//! and whether there is a newer release.
use super::{blocking, Desktop};
use crate::shared::{msg, Outcome};
use serde_json::{json, Value};
use std::{path::Path, process::Command, time::Duration};
use tauri::{AppHandle, Manager};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const LATEST: &str = "https://api.github.com/repos/harveybuan/Cutline/releases/latest";
/// The only addresses the page can open, by name.
const LINKS: [(&str, &str); 4] = [
    ("code", "https://github.com/harveybuan/Cutline"),
    ("issues", "https://github.com/harveybuan/Cutline/issues"),
    ("releases", "https://github.com/harveybuan/Cutline/releases"),
    (
        "licences",
        "https://github.com/harveybuan/Cutline/blob/main/engine/THIRD-PARTY.md",
    ),
];
fn address(name: &str) -> Outcome<&'static str> {
    LINKS
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, url)| *url)
        .ok_or_else(|| "Unknown link".into())
}
fn open(args: &[&std::ffi::OsStr]) -> Outcome<()> {
    Command::new("/usr/bin/open")
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(msg)
}
fn show(path: &Path) -> Outcome<()> {
    open(&["-R".as_ref(), path.as_os_str()])
}
/// Open one of Cutline's links in the user's own browser.
#[tauri::command]
pub async fn open_link(name: String) -> Outcome<()> {
    open(&[address(&name)?.as_ref()])
}
/// Show where the full edit of a project is kept.
#[tauri::command]
pub async fn show_edit(app: AppHandle, project: String) -> Outcome<()> {
    blocking(move || {
        let path = super::engine::edit_file(&app.state::<Desktop>().root, &project)?;
        if !path.is_file() {
            return Err("This project has no full edit yet.".into());
        }
        show(&path)
    })
    .await
}
/// Write down what the editor reported since it was started and show the file.
#[tauri::command]
pub async fn show_log(app: AppHandle) -> Outcome<()> {
    blocking(move || {
        let desktop = app.state::<Desktop>();
        let events =
            desktop
                .engine
                .ask(&app, "run", json!({"command": "events.list", "input": {}}))?;
        let folder = desktop.root.join("Logs");
        std::fs::create_dir_all(&folder).map_err(msg)?;
        let path = folder.join("Cutline.log");
        std::fs::write(&path, log(&events["result"])).map_err(msg)?;
        show(&path)
    })
    .await
}
fn log(events: &Value) -> String {
    let mut out = format!("Cutline {VERSION}\n{}\n\n", system().join("\n"));
    let list = events["entries"].as_array();
    for event in list.into_iter().flatten() {
        out.push_str(&event.to_string());
        out.push('\n');
    }
    out
}
fn says(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    let text = String::from_utf8(out.stdout).ok()?.trim().to_owned();
    (out.status.success() && !text.is_empty()).then_some(text)
}
/// Facts for a report. Nothing in it names the user, their Mac or their files.
fn system() -> Vec<String> {
    let sysctl = |name| says("/usr/sbin/sysctl", &["-n", name]);
    let memory = sysctl("hw.memsize")
        .and_then(|n| n.parse::<u64>().ok())
        .map(|n| format!("{} GB", n >> 30));
    [
        ("macOS", says("/usr/bin/sw_vers", &["-productVersion"])),
        ("Build", says("/usr/bin/sw_vers", &["-buildVersion"])),
        ("Mac", sysctl("hw.model")),
        ("Processor", sysctl("machdep.cpu.brand_string")),
        ("Memory", memory),
        ("Architecture", Some(std::env::consts::ARCH.into())),
    ]
    .into_iter()
    .filter_map(|(name, value)| Some(format!("{name}: {}", value?)))
    .collect()
}
#[tauri::command]
pub async fn system_info() -> Outcome<Value> {
    blocking(|| Ok(json!({"Version": VERSION, "Lines": system()}))).await
}
/// `1.10.0` is newer than `1.9.2`, and a release is newer than its own previews.
fn newer(found: &str, own: &str) -> bool {
    let parts = |text: &str| {
        let text = text.trim().trim_start_matches('v');
        let (numbers, preview) = text
            .split_once('-')
            .map_or((text, false), |(n, _)| (n, true));
        let numbers: Option<Vec<u64>> = numbers.split('.').map(|n| n.parse().ok()).collect();
        numbers.map(|mut n| {
            n.resize(4, 0);
            (n, !preview)
        })
    };
    matches!((parts(found), parts(own)), (Some(found), Some(own)) if found > own)
}
/// Asks GitHub, only when the user presses the button. Nothing is downloaded.
#[tauri::command]
pub async fn check_update() -> Outcome<Value> {
    blocking(|| {
        let reply = reqwest::blocking::Client::builder()
            .user_agent("Cutline")
            .timeout(Duration::from_secs(15))
            .build()
            .and_then(|c| c.get(LATEST).send())
            .map_err(|_| "GitHub could not be reached.")?;
        if reply.status().as_u16() == 404 {
            return Err("There is no published version to compare with yet.".into());
        }
        let found: Value = reply
            .error_for_status()
            .and_then(|r| r.json())
            .map_err(|_| "GitHub did not answer as expected.")?;
        let tag = found["tag_name"].as_str().unwrap_or_default();
        if !newer(tag, "0.0.0") {
            return Err("GitHub did not name the newest version.".into());
        }
        let next = newer(tag, VERSION).then(|| tag.trim_start_matches('v'));
        Ok(json!({"Version": VERSION, "Newer": next}))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_links_open() {
        assert!(LINKS.iter().all(|(_, url)| url.starts_with("https://")));
        assert_eq!(address("code"), Ok(LINKS[0].1));
        assert!(address("https://example.com").is_err());
        assert!(address("").is_err());
    }
    #[test]
    fn versions_are_compared_by_number() {
        assert!(newer("v0.10.0", "0.9.9"));
        assert!(newer("1.0.0", "1.0.0-beta.2"));
        assert!(!newer("v0.2.0", "0.2.0"));
        assert!(!newer("0.1.9", "0.2.0"));
        assert!(!newer("latest", "0.2.0"));
    }
    #[test]
    fn the_report_names_no_person() {
        let home = std::env::var("HOME").unwrap_or_default();
        let user = home.rsplit('/').next().unwrap_or_default();
        let text = log(&json!({"entries": [{"level": "info", "message": "Saved"}]}));
        assert!(text.contains("Saved") && text.contains(VERSION));
        assert!(user.is_empty() || !text.contains(user));
    }
}
