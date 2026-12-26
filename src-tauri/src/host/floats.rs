//! Panels in windows of their own. The page opens and draws them. They are its own empty
//! documents, so nothing else can be shown in one.
use crate::shared::{msg, Outcome};
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry,
};

const LABEL: &str = "float-";
/// The panel in an address such as `about:blank#mixer`.
fn panel(url: &Url) -> Option<&str> {
    let name = url.fragment()?;
    let plain = url.scheme() == "about" && url.path() == "blank" && url.query().is_none();
    let known = !name.is_empty()
        && name.len() <= 20
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    (plain && known).then_some(name)
}
pub fn open(app: &AppHandle, url: &Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    let Some(name) = panel(url) else {
        return NewWindowResponse::Deny;
    };
    let label = format!("{LABEL}{name}");
    if app.get_webview_window(&label).is_some() {
        return NewWindowResponse::Deny;
    }
    let Ok(blank) = "about:blank".parse() else {
        return NewWindowResponse::Deny;
    };
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(blank))
        .window_features(features)
        .title("Cutline")
        .min_inner_size(240., 180.)
        .on_navigation(|url| url.scheme() == "about")
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .build()
        .map_or(NewWindowResponse::Deny, |window| {
            NewWindowResponse::Create { window }
        })
}
/// Put a panel back: its window closes and the page draws it where it was.
#[tauri::command]
pub async fn close_float(app: AppHandle, name: String) -> Outcome<()> {
    match app.get_webview_window(&format!("{LABEL}{name}")) {
        Some(window) => window.destroy().map_err(msg),
        None => Ok(()),
    }
}
/// The panels whose windows are still there.
#[tauri::command]
pub async fn floats(app: AppHandle) -> Vec<String> {
    app.webview_windows()
        .into_keys()
        .filter_map(|label| label.strip_prefix(LABEL).map(String::from))
        .collect()
}
pub fn zoom(app: &AppHandle, factor: f64) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(LABEL) {
            let _ = window.set_zoom(factor);
        }
    }
}
/// They belong to the editor, so they go with its window.
pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(LABEL) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_empty_pages_with_a_panel_open() {
        let name = |text: &str| panel(&text.parse().unwrap()).map(String::from);
        assert_eq!(name("about:blank#mixer"), Some("mixer".into()));
        for bad in [
            "about:blank",
            "about:blank#",
            "about:blank#../main",
            "about:srcdoc#mixer",
            "https://example.com/#mixer",
            "tauri://localhost/#mixer",
        ] {
            assert_eq!(name(bad), None, "{bad}");
        }
    }
}
