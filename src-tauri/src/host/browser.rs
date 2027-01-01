use crate::{
    modules::{
        discovery::domain::{valid_id, video_url, youtube, Cue, Found, Playback},
        live::domain::{category_for, channel_for, page, search_term, twitch, TWITCH},
    },
    shared::{msg, Outcome},
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl,
};
use url::Url;
const TAB: &str = "discovery";
/// Twitch has a view of its own, so each site stays where the user left it.
const TWITCH_TAB: &str = "twitch";
static ON_TWITCH: AtomicBool = AtomicBool::new(false);
/// Twitch turns away a browser that does not name itself, and YouTube's live chat calls one without
/// a version too old. This engine is Safari's.
const SAFARI: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
    (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
/// Two videos behind the edit. One plays while the other waits at the next cut.
const PLAYERS: [&str; 2] = ["player", "player-next"];
const HOME: &str = "https://www.youtube.com/";
/// The dock is narrower than a browser window. This keeps YouTube's full search bar.
const ZOOM: f64 = 0.8;
/// The largest loaded video is the one being watched, on watch pages and Shorts.
const FIND: &str = "[...document.querySelectorAll('video')].filter(v => v.readyState > 0)\
    .sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0]";
/// YouTube's player knows whether the broadcast is on the air now. A finished stream stays marked
/// as live content, and a premiere is not a stream, so neither of those is asked alone.
const LIVE_NOW: &str = "(() => { try {
    const p = document.getElementById('movie_player');
    const d = p.getVideoData(), r = p.getPlayerResponse() || {};
    const v = r.videoDetails || {};
    if (v.videoId && v.videoId !== d.video_id) return false;
    return !!d.isLive && v.isLiveContent !== false;
} catch { return false; } })()";
/// A channel that is off the air shows an old broadcast or a banner in the same place. Live, its
/// video has no end and the number of viewers is shown.
const ON_AIR: &str = "
    const viewers = !!document.querySelector('[data-a-target=\"animated-channel-viewers-count\"]');
    const endless = !!v && v.readyState > 0 && (!isFinite(v.duration) || v.duration > 1e8);
    return { Title: document.title,
        Time: v ? v.currentTime : 0,
        Duration: v && isFinite(v.duration) ? v.duration : 0,
        Playing: !!v && !v.paused,
        Live: viewers || endless,
        Ad: !!document.querySelector('[data-a-target=\"video-ad-label\"]') };";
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
/// How far down in its view the page begins. Drops from the Finder count from the view's top.
#[tauri::command]
pub async fn page_top(app: AppHandle, viewport: f64) -> Outcome<f64> {
    let main = app.get_webview("main").ok_or("Window unavailable")?;
    let scale = main.window().scale_factor().map_err(msg)?;
    let native = main.size().map_err(msg)?.to_logical::<f64>(scale).height;
    Ok((native - viewport).max(0.))
}
fn on_twitch() -> bool {
    ON_TWITCH.load(Ordering::Relaxed)
}
/// The view of the site that is chosen.
fn view(app: &AppHandle) -> Outcome<Webview> {
    if on_twitch() {
        return app
            .get_webview(TWITCH_TAB)
            .ok_or("Twitch is not open yet.".into());
    }
    app.get_webview(TAB)
        .ok_or("YouTube is not open yet.".into())
}
const HUSH: &str = "document.querySelectorAll('video').forEach(v => v.pause())";
/// Choose which site the stage shows. The page places it afterwards.
#[tauri::command]
pub async fn browser_site(app: AppHandle, site: String) -> Outcome<()> {
    let to = match site.as_str() {
        "twitch" => true,
        "youtube" => false,
        _ => return Err("Unknown site".into()),
    };
    if on_twitch() != to {
        if let Ok(old) = view(&app) {
            old.eval(HUSH).map_err(msg)?;
            old.hide().map_err(msg)?;
        }
        ON_TWITCH.store(to, Ordering::Relaxed);
    }
    Ok(())
}
/// Place YouTube over its empty box on the stage. The page stays loaded while it
/// is hidden, so switching to the edit never loses the user's place.
#[tauri::command]
pub async fn place_browser(app: AppHandle, bounds: Bounds, visible: bool) -> Outcome<()> {
    let rect = bounds.rect(&app)?;
    if let Ok(w) = view(&app) {
        w.set_bounds(rect).map_err(msg)?;
        return if visible { w.show() } else { w.hide() }.map_err(msg);
    }
    if !visible {
        return Ok(());
    }
    let builder = if on_twitch() {
        let home = TWITCH.parse().map_err(msg)?;
        WebviewBuilder::new(TWITCH_TAB, WebviewUrl::External(home))
            .user_agent(SAFARI)
            .on_navigation(|u| u.scheme() == "about" || twitch(u))
    } else {
        let home = HOME.parse().map_err(msg)?;
        WebviewBuilder::new(TAB, WebviewUrl::External(home))
            .user_agent(SAFARI)
            .on_navigation(youtube)
    }
    .incognito(true)
    .on_download(|_, _| false)
    .on_new_window(|_, _| NewWindowResponse::Deny);
    app.get_window("workspace")
        .ok_or("Window unavailable")?
        .add_child(builder, rect.position, rect.size)
        .map_err(msg)?
        .set_zoom(ZOOM)
        .map_err(msg)
}
extern "C" {
    fn cutline_clear_background(view: *mut std::ffi::c_void);
    fn cutline_send_behind(view: *mut std::ffi::c_void, editor: *mut std::ffi::c_void);
    fn cutline_set_alpha(view: *mut std::ffi::c_void, alpha: f64);
}
/// A view's address, to hand to the main thread. Both views live until the app ends.
struct Handle(usize);
fn slot_label(slot: usize) -> Outcome<&'static str> {
    PLAYERS
        .get(slot)
        .copied()
        .ok_or("Unknown player".to_string())
}
fn player(app: &AppHandle, slot: usize) -> Outcome<Webview> {
    app.get_webview(slot_label(slot)?)
        .ok_or("YouTube is not open yet.".into())
}
/// Place a video behind the editor. Only the part under a clear area of the page
/// can be seen, so it may reach past the canvas.
#[tauri::command]
pub async fn place_player(
    app: AppHandle,
    slot: usize,
    bounds: Bounds,
    visible: bool,
) -> Outcome<()> {
    let label = slot_label(slot)?;
    let main = app.get_webview("main").ok_or("Window unavailable")?;
    let scale = main.window().scale_factor().map_err(msg)?;
    let native = main.size().map_err(msg)?.to_logical::<f64>(scale).height;
    let inset = (native - bounds.viewport).max(0.);
    let rect = Rect {
        position: LogicalPosition::new(bounds.x, bounds.y + inset).into(),
        size: LogicalSize::new(
            bounds.width.clamp(40., 8000.),
            bounds.height.clamp(24., 8000.),
        )
        .into(),
    };
    if let Some(w) = app.get_webview(label) {
        w.set_bounds(rect).map_err(msg)?;
        return if visible { w.show() } else { w.hide() }.map_err(msg);
    }
    if !visible {
        return Ok(());
    }
    let blank = "about:blank".parse().map_err(msg)?;
    let builder = WebviewBuilder::new(label, WebviewUrl::External(blank))
        .incognito(true)
        .initialization_script(include_str!("player.js"))
        .on_download(|_, _| false)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_navigation(|u| u.as_str() == "about:blank" || youtube(u));
    let w = main
        .window()
        .add_child(builder, rect.position, rect.size)
        .map_err(msg)?;
    // The first goes behind the second when both are there, and both behind the editor.
    let above = match (slot, app.get_webview(PLAYERS[1])) {
        (0, Some(second)) => second,
        _ => main.clone(),
    };
    let (tx, rx) = mpsc::channel();
    // SAFETY: wry hands out live WKWebViews on the main thread, where all of these run.
    main.with_webview(|v| unsafe { cutline_clear_background(v.inner()) })
        .map_err(msg)?;
    above
        .with_webview(move |v| {
            let _ = tx.send(Handle(v.inner() as usize));
        })
        .map_err(msg)?;
    let front = super::blocking(move || {
        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|_| "The editor window did not answer.".into())
    })
    .await?;
    w.with_webview(move |v| unsafe {
        let Handle(front) = front;
        cutline_send_behind(v.inner(), front as *mut _);
        cutline_set_alpha(v.inner(), if slot == 0 { 1. } else { 0. });
    })
    .map_err(msg)
}
/// Show one of the two. The second lies on top, so only it has to change.
#[tauri::command]
pub async fn show_player(app: AppHandle, slot: usize) -> Outcome<()> {
    slot_label(slot)?;
    let Some(second) = app.get_webview(PLAYERS[1]) else {
        return Ok(());
    };
    let alpha = if slot == 1 { 1. } else { 0. };
    // SAFETY: as above.
    second
        .with_webview(move |v| unsafe { cutline_set_alpha(v.inner(), alpha) })
        .map_err(msg)
}
/// Move a video to a moment, opening it first if needed.
#[tauri::command]
pub async fn cue_player(
    app: AppHandle,
    slot: usize,
    id: String,
    time: f64,
    play: bool,
    volume: f64,
) -> Outcome<()> {
    if !valid_id(&id) || !time.is_finite() || !volume.is_finite() {
        return Err("Invalid YouTube clip".into());
    }
    let (time, volume) = (time.clamp(0., 86400.), volume.clamp(0., 1.));
    let w = player(&app, slot)?;
    if shown(&w).as_ref() != Some(&id) {
        let start = time as u64;
        let url = format!("{HOME}watch?v={id}&t={start}s");
        return w.navigate(url.parse().map_err(msg)?).map_err(msg);
    }
    w.eval(format!(
        "window.__cutline?.cue({time:.3}, {play}, {volume:.3})"
    ))
    .map_err(msg)
}
/// The user pressed Skip, and YouTube is offering to.
#[tauri::command]
pub async fn skip_ad(app: AppHandle, slot: usize) -> Outcome<()> {
    player(&app, slot)?
        .eval("window.__cutline?.skip()")
        .map_err(msg)
}
/// The video a view has open. Before its first page a view has no address at all,
/// and asking for one is an error.
fn shown(w: &Webview) -> Option<String> {
    let url = w.url().ok()?;
    video_url(url.as_str()).ok().map(|(id, _)| id)
}
#[tauri::command]
pub async fn player_state(app: AppHandle, slot: usize) -> Outcome<Cue> {
    let w = player(&app, slot)?;
    let id = shown(&w).ok_or("The video is still loading.")?;
    let reply = ask(w, "window.__cutline?.state() ?? null".to_string()).await?;
    let mut cue: Cue =
        serde_json::from_str(&reply).map_err(|_| "The video is still loading.".to_string())?;
    cue.id = id;
    Ok(cue)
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
            .map_err(|_| "The page is still loading.".into())
    })
    .await
}
/// Read the playhead. The page supplies only numbers and a title. Which video it
/// is comes from the address that the native view reports.
#[tauri::command]
pub async fn browser_state(app: AppHandle) -> Outcome<Option<Playback>> {
    let w = view(&app)?;
    if on_twitch() {
        let page = page(w.url().map_err(msg)?.as_str());
        return Playback::twitch(
            page,
            &ask(w, format!("(() => {{ const v = {FIND}; {ON_AIR} }})()")).await?,
        );
    }
    let Ok((id, _)) = video_url(w.url().map_err(msg)?.as_str()) else {
        return Ok(None);
    };
    let script = format!(
        "(() => {{ const v = {FIND}; return {{ Title: document.title,\
         Time: v ? v.currentTime : 0,\
         Duration: v && isFinite(v.duration) ? v.duration : 0,\
         Playing: !!v && !v.paused,\
         Live: {LIVE_NOW},\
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
    // Searching and opening are for YouTube, so an agent that does either brings it back.
    browser_site(app.clone(), "youtube".into()).await?;
    let w = view(&app)?;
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
    let reply = ask(view(&app)?, RESULTS.to_string()).await?;
    Found::read(query.trim(), &reply)
}
/// A search on Twitch, and where it can be followed up. Twitch's own search refuses to answer a
/// browser inside an app, so the bar under the stage offers these instead.
#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Search {
    term: String,
    channel: Option<String>,
    category: Option<String>,
}
/// The search the Twitch view shows, taken from its own address.
fn searched(app: &AppHandle) -> Outcome<Option<Search>> {
    if !on_twitch() {
        return Ok(None);
    }
    let address = view(app)?.url().map_err(msg)?;
    Ok(search_term(address.as_str()).map(|term| Search {
        channel: channel_for(&term),
        category: category_for(&term),
        term,
    }))
}
#[tauri::command]
pub async fn twitch_search(app: AppHandle) -> Outcome<Option<Search>> {
    searched(&app)
}
/// Open the channel or the category of the searched name. The address is built here from checked
/// parts, never taken from the page.
#[tauri::command]
pub async fn twitch_open(app: AppHandle, to: String) -> Outcome<()> {
    let found = searched(&app)?.ok_or("Search on Twitch first.")?;
    let mut url = Url::parse(TWITCH).map_err(msg)?;
    let path = match to.as_str() {
        "channel" => vec![found.channel.ok_or("No channel can have that name.")?],
        "category" => vec![
            "directory".into(),
            "category".into(),
            found.category.ok_or("No category can have that name.")?,
        ],
        _ => return Err("Unknown page".into()),
    };
    url.path_segments_mut()
        .map_err(|_| "Unknown page")?
        .clear()
        .extend(path);
    view(&app)?.navigate(url).map_err(msg)
}
#[tauri::command]
pub async fn browser_action(app: AppHandle, action: String) -> Outcome<()> {
    let w = view(&app)?;
    match action.as_str() {
        "back" => w.eval("history.back()"),
        "forward" => w.eval("history.forward()"),
        "home" => {
            let home = if on_twitch() { TWITCH } else { HOME };
            w.navigate(home.parse().map_err(msg)?)
        }
        "pause" => w.eval(HUSH),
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
