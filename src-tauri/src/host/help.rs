//! What the Help menu and the About window ask of the app: links, the log and facts about this
//! Mac.
use super::{blocking, Desktop};
use crate::shared::{msg, Outcome};
use serde_json::{json, Value};
use std::{path::Path, process::Command};
use tauri::{AppHandle, Manager};

const VERSION: &str = env!("CARGO_PKG_VERSION");
/// The only addresses the page can open, by name.
const LINKS: [(&str, &str); 6] = [
    ("code", "https://github.com/harveybuan/Cutline"),
    ("issues", "https://github.com/harveybuan/Cutline/issues"),
    ("releases", "https://github.com/harveybuan/Cutline/releases"),
    (
        "dji-flip",
        "https://www.dji.com/downloads/softwares/flip-dlog-to-rec709",
    ),
    ("dji-tables", "https://www.dji.com/lut"),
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
    fn the_report_names_no_person() {
        let home = std::env::var("HOME").unwrap_or_default();
        let user = home.rsplit('/').next().unwrap_or_default();
        let text = log(&json!({"entries": [{"level": "info", "message": "Saved"}]}));
        assert!(text.contains("Saved") && text.contains(VERSION));
        assert!(user.is_empty() || !text.contains(user));
    }
}
