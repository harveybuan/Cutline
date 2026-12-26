use crate::{
    modules::discovery::domain::{video_url, youtube, Playback},
    shared::{msg, Outcome},
};
use serde::Deserialize;
use std::{sync::mpsc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl,
};
const TAB: &str = "discovery";
const HOME: &str = "https://www.youtube.com/";
/// The dock is narrower than a browser window. This keeps YouTube's full search bar.
const ZOOM: f64 = 0.8;
/// The largest loaded video is the one being watched, on watch pages and Shorts.
const FIND: &str = "[...document.querySelectorAll('video')].filter(v => v.readyState > 0)\
    .sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0]";
#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Height of the page that measured this box.
    viewport: f64,
}
impl Bounds {
    /// macOS can lay the title bar over the web view and start the page below
    /// it. Page coordinates leave that strip out, but native ones include it.
    fn top(&self, native: f64) -> f64 {
        self.y.max(0.) + (native - self.viewport).max(0.)
    }
    fn rect(&self, app: &AppHandle) -> Outcome<Rect> {
        let main = app.get_webview("main").ok_or("Window unavailable")?;
        let scale = main.window().scale_factor().map_err(msg)?;
        let native = main.size().map_err(msg)?.to_logical::<f64>(scale).height;
        Ok(Rect {
            position: LogicalPosition::new(self.x.max(0.), self.top(native)).into(),
            size: LogicalSize::new(self.width.max(200.), self.height.max(100.)).into(),
        })
    }
}
fn tab(app: &AppHandle) -> Outcome<Webview> {
    app.get_webview(TAB).ok_or("YouTube is closed.".into())
}
/// Dock YouTube beside the editor. The page stays loaded while it is hidden, so
/// a dialog or the media panel never loses the user's place in a video.
#[tauri::command]
pub async fn place_browser(app: AppHandle, bounds: Bounds, visible: bool) -> Outcome<()> {
    let rect = bounds.rect(&app)?;
    if let Some(w) = app.get_webview(TAB) {
        w.set_bounds(rect).map_err(msg)?;
        return if visible { w.show() } else { w.hide() }.map_err(msg);
    }
    if !visible {
        return Ok(());
    }
    let view = WebviewBuilder::new(TAB, WebviewUrl::External(HOME.parse().map_err(msg)?))
        .incognito(true)
        .on_download(|_, _| false)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_navigation(youtube);
    app.get_window("workspace")
        .ok_or("Window unavailable")?
        .add_child(view, rect.position, rect.size)
        .map_err(msg)?
        .set_zoom(ZOOM)
        .map_err(msg)
}
/// Read the playhead. The page supplies only numbers and a title. Which video it
/// is comes from the address that the native view reports.
#[tauri::command]
pub async fn browser_state(app: AppHandle) -> Outcome<Option<Playback>> {
    let w = tab(&app)?;
    let Ok((id, _)) = video_url(w.url().map_err(msg)?.as_str()) else {
        return Ok(None);
    };
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(
        format!(
            "(() => {{ const v = {FIND}; return {{ Title: document.title,\
             Time: v ? v.currentTime : 0,\
             Duration: v && isFinite(v.duration) ? v.duration : 0,\
             Playing: !!v && !v.paused,\
             Ad: !!document.querySelector('.ad-showing') }}; }})()"
        ),
        move |reply| {
            let _ = tx.send(reply);
        },
    )
    .map_err(msg)?;
    super::blocking(move || {
        let reply = rx
            .recv_timeout(Duration::from_secs(2))
            .map_err(|_| "YouTube is still loading.")?;
        Playback::read(id, &reply).map(Some)
    })
    .await
}
#[tauri::command]
pub async fn browser_action(app: AppHandle, action: String) -> Outcome<()> {
    let w = tab(&app)?;
    match action.as_str() {
        "back" => w.eval("history.back()"),
        "forward" => w.eval("history.forward()"),
        "home" => w.navigate(HOME.parse().map_err(msg)?),
        "pause" => w.eval("document.querySelectorAll('video').forEach(v => v.pause())"),
        _ => return Err("Unknown browser action".into()),
    }
    .map_err(msg)
}
#[cfg(test)]
mod tests {
    use super::Bounds;
    #[test]
    fn places_the_tab_below_a_title_bar_that_overlaps_the_page() {
        let b = Bounds {
            x: 20.,
            y: 134.,
            width: 1080.,
            height: 700.,
            viewport: 868.,
        };
        assert_eq!(b.top(900.), 166.);
        assert_eq!(b.top(868.), 134.);
    }
}
