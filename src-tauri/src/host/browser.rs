use crate::{
    modules::discovery::domain::{embedded, valid_id, video_url, youtube, Cue, Found, Playback},
    shared::{msg, Outcome},
};
use serde::Deserialize;
use std::{sync::mpsc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl,
};
use url::Url;
const TAB: &str = "discovery";
const PLAYER: &str = "player";
const HOME: &str = "https://www.youtube.com/";
/// The dock is narrower than a browser window. This keeps YouTube's full search bar.
const ZOOM: f64 = 0.8;
/// The largest loaded video is the one being watched, on watch pages and Shorts.
const FIND: &str = "[...document.querySelectorAll('video')].filter(v => v.readyState > 0)\
    .sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0]";
const RESULTS: &str = "(() => ({
    Query: new URLSearchParams(location.search).get('search_query') || '',
    Items: [...document.querySelectorAll('ytd-video-renderer')].slice(0, 12).map(e => {
        const text = s => (e.querySelector(s)?.textContent || '').trim();
        const link = e.querySelector('a#video-title');
        return {
            Url: link ? link.href : '',
            Title: link ? link.textContent.trim() : '',
            Channel: text('ytd-channel-name #text'),
            Length: (e.querySelector('ytd-thumbnail')?.innerText.match(/(\\d+:)?\\d+:\\d+/) || [''])[0],
        };
    }),
}))()";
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
fn view(app: &AppHandle, label: &str) -> Outcome<Webview> {
    app.get_webview(label)
        .ok_or("YouTube is not open yet.".into())
}
/// Place one of the two native YouTube views over the editor's stage. Each stays
/// loaded while hidden, so switching never loses the user's place.
#[tauri::command]
pub async fn place_browser(
    app: AppHandle,
    label: String,
    bounds: Bounds,
    visible: bool,
) -> Outcome<()> {
    if label != TAB && label != PLAYER {
        return Err("Unknown view".into());
    }
    let rect = bounds.rect(&app)?;
    if let Some(w) = app.get_webview(&label) {
        w.set_bounds(rect).map_err(msg)?;
        return if visible { w.show() } else { w.hide() }.map_err(msg);
    }
    if !visible {
        return Ok(());
    }
    let player = label == PLAYER;
    let url = if player { "about:blank" } else { HOME };
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url.parse().map_err(msg)?))
        .incognito(true)
        .on_download(|_, _| false)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_navigation(move |u| if player { embedded(u) } else { youtube(u) });
    let w = app
        .get_window("workspace")
        .ok_or("Window unavailable")?
        .add_child(builder, rect.position, rect.size)
        .map_err(msg)?;
    if !player {
        return w.set_zoom(ZOOM).map_err(msg);
    }
    let html = std::ffi::CString::new(include_str!("player.html")).map_err(msg)?;
    w.with_webview(move |v| {
        extern "C" {
            fn cutline_load_player(handle: *mut std::ffi::c_void, html: *const std::ffi::c_char);
        }
        // SAFETY: wry hands out a live WKWebView on the main thread, and the
        // adapter copies the terminated string before it returns.
        unsafe { cutline_load_player(v.inner(), html.as_ptr()) }
    })
    .map_err(msg)
}
/// Pages answer through a callback on the main thread. Wait for it elsewhere.
async fn ask(w: Webview, script: String) -> Outcome<String> {
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(script, move |reply| {
        let _ = tx.send(reply);
    })
    .map_err(msg)?;
    super::blocking(move || {
        rx.recv_timeout(Duration::from_secs(2))
            .map_err(|_| "YouTube is still loading.".into())
    })
    .await
}
/// Read the playhead. The page supplies only numbers and a title. Which video it
/// is comes from the address that the native view reports.
#[tauri::command]
pub async fn browser_state(app: AppHandle) -> Outcome<Option<Playback>> {
    let w = view(&app, TAB)?;
    let Ok((id, _)) = video_url(w.url().map_err(msg)?.as_str()) else {
        return Ok(None);
    };
    let script = format!(
        "(() => {{ const v = {FIND}; return {{ Title: document.title,\
         Time: v ? v.currentTime : 0,\
         Duration: v && isFinite(v.duration) ? v.duration : 0,\
         Playing: !!v && !v.paused,\
         Ad: !!document.querySelector('.ad-showing') }}; }})()"
    );
    Playback::read(id, &ask(w, script).await?).map(Some)
}
/// Take the browsing view to a video or to search results.
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    video: Option<String>,
    time: f64,
    query: Option<String>,
) -> Outcome<Option<String>> {
    let w = view(&app, TAB)?;
    let mut url = Url::parse(HOME).map_err(msg)?;
    let id = match (video, query) {
        (Some(v), _) => {
            let id = if valid_id(&v) { v } else { video_url(&v)?.0 };
            let start = format!("{}s", time.clamp(0., 86400.) as u64);
            url.set_path("watch");
            url.query_pairs_mut()
                .append_pair("v", &id)
                .append_pair("t", &start);
            Some(id)
        }
        (None, Some(q)) if !q.trim().is_empty() && q.len() <= 300 => {
            url.set_path("results");
            url.query_pairs_mut().append_pair("search_query", q.trim());
            None
        }
        _ => return Err("Enter something to search for.".into()),
    };
    w.navigate(url).map_err(msg)?;
    Ok(id)
}
/// Read the results of one search, or nothing while they load.
#[tauri::command]
pub async fn browser_results(app: AppHandle, query: String) -> Outcome<Vec<Found>> {
    let reply = ask(view(&app, TAB)?, RESULTS.to_string()).await?;
    Found::read(query.trim(), &reply)
}
#[tauri::command]
pub async fn browser_action(app: AppHandle, action: String) -> Outcome<()> {
    let w = view(&app, TAB)?;
    match action.as_str() {
        "back" => w.eval("history.back()"),
        "forward" => w.eval("history.forward()"),
        "home" => w.navigate(HOME.parse().map_err(msg)?),
        "pause" => w.eval("document.querySelectorAll('video').forEach(v => v.pause())"),
        _ => return Err("Unknown browser action".into()),
    }
    .map_err(msg)
}
/// Move the embedded player to the timeline's playhead.
#[tauri::command]
pub async fn cue_player(
    app: AppHandle,
    id: String,
    time: f64,
    play: bool,
    volume: f64,
) -> Outcome<()> {
    if !valid_id(&id) || !time.is_finite() || !volume.is_finite() {
        return Err("Invalid YouTube clip".into());
    }
    let (time, volume) = (time.clamp(0., 86400.), volume.clamp(0., 1.));
    view(&app, PLAYER)?
        .eval(format!(
            "window.cue && cue('{id}', {time:.3}, {play}, {volume:.3})"
        ))
        .map_err(msg)
}
#[tauri::command]
pub async fn player_state(app: AppHandle) -> Outcome<Cue> {
    let reply = ask(
        view(&app, PLAYER)?,
        "window.state ? state() : null".to_string(),
    )
    .await?;
    serde_json::from_str(&reply).map_err(|_| "The YouTube player is still loading.".into())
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
