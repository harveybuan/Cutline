pub mod agent;
mod browser;
mod config;
mod engine;
mod files;
mod floats;
mod help;
mod jobs;
mod library;
mod live;
mod menu;
mod update;
use crate::{
    modules::projects::infrastructure::Store,
    shared::{msg, Outcome},
};
use std::path::PathBuf;
use tauri::{
    utils::config::BackgroundThrottlingPolicy, webview::WebviewBuilder, window::WindowBuilder,
    AppHandle, LogicalPosition, Manager, WebviewUrl, WindowEvent,
};
pub struct Desktop {
    pub root: PathBuf,
    pub jobs: jobs::Jobs,
    pub agents: agent::Agents,
    pub engine: engine::Engine,
    pub live: live::Live,
    pub updates: update::Updates,
    pub gate: std::sync::Arc<update::Gate>,
}
impl Desktop {
    pub fn store(&self) -> Outcome<Store> {
        Store::open(&self.root)
    }
}
pub async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Outcome<T> + Send + 'static,
) -> Outcome<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(msg)?
}
/// The size of everything in the window. The page asks for one of its own few steps.
#[tauri::command]
async fn zoom(app: AppHandle, factor: f64) -> Outcome<()> {
    if !(0.5..=2.).contains(&factor) {
        return Err("Unknown size".into());
    }
    floats::zoom(&app, factor);
    app.get_webview("main")
        .ok_or("Window unavailable")?
        .set_zoom(factor)
        .map_err(msg)
}
pub fn run() {
    let handler: Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> =
        Box::new(tauri::generate_handler![
            browser::page_top,
            browser::place_browser,
            browser::browser_site,
            browser::browser_state,
            browser::browser_action,
            browser::browser_open,
            browser::place_player,
            browser::show_player,
            browser::cue_player,
            browser::player_state,
            browser::skip_ad,
            browser::browser_results,
            browser::twitch_search,
            browser::twitch_open,
            agent::agent_reply,
            agent::agent_launch,
            agent::agent_start,
            agent::agent_stop,
            agent::agent_write,
            agent::agent_resize,
            config::credentials,
            engine::engine,
            engine::engine_edit,
            engine::engine_exported,
            engine::engine_folder,
            engine::engine_frame,
            engine::engine_media,
            engine::engine_new_path,
            engine::engine_pack,
            engine::engine_unpacked,
            engine::engine_pick,
            engine::engine_reveal,
            engine::engine_save_as,
            help::open_link,
            help::show_edit,
            help::show_log,
            help::system_info,
            update::update_check,
            update::update_download,
            update::update_cancel,
            update::update_install,
            floats::close_float,
            floats::floats,
            zoom,
            files::save_file,
            files::open_file,
            files::opened_file,
            library::projects,
            library::check_originals,
            library::choose_table,
            library::import_media,
            library::make_preview,
            library::pick_media,
            library::find_original,
            library::save_graphic,
            live::live_start,
            live::live_stop,
            live::live_state,
            live::live_moments,
            live::live_chat,
            live::live_look,
            live::live_graph,
            live::live_listen,
            live::live_words,
            live::live_clip,
            live::live_whole,
            live::live_reveal,
            jobs::cancel,
            jobs::progress,
            jobs::export_media,
            jobs::channel,
            jobs::publish,
            jobs::reveal
        ]);
    tauri::Builder::default()
        // Before anything else, because a file that starts the app arrives before setup.
        .manage(files::Opened::default())
        // Used from Rust only: the page has no permission for any of its commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .menu(menu::build)
        .on_menu_event(menu::dispatch)
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            std::fs::create_dir_all(&root)?;
            let gate = std::sync::Arc::new(update::Gate::default());
            app.manage(Desktop {
                root,
                jobs: jobs::Jobs::new(gate.clone()),
                agents: agent::Agents::default(),
                engine: engine::Engine::default(),
                live: live::Live::default(),
                updates: update::Updates::default(),
                gate,
            });
            // The editor works without agents, so a failure here must not stop it.
            if let Err(e) = agent::listen(app.handle()) {
                eprintln!("Agents are unavailable: {e}");
            }
            let window = WindowBuilder::new(app, "workspace")
                .title("Cutline")
                .inner_size(1440., 900.)
                .min_inner_size(1080., 740.)
                .center()
                .build()?;
            // Seen for a moment wherever the page is clear.
            window.set_background_color(Some(tauri::window::Color(17, 20, 25, 255)))?;
            let handle = app.handle().clone();
            let main = WebviewBuilder::new("main", WebviewUrl::App("index.html".into()))
                .auto_resize()
                // The page carries on a job when one part of it ends. macOS would suspend it while
                // the window is hidden or the display sleeps, and the job would stop halfway.
                .background_throttling(BackgroundThrottlingPolicy::Disabled)
                .on_new_window(move |url, features| floats::open(&handle, &url, features))
                .on_navigation(|u| {
                    u.scheme() == "tauri" && u.host_str() == Some("localhost")
                        || cfg!(debug_assertions)
                            && u.scheme() == "http"
                            && u.host_str() == Some("localhost")
                            && u.port() == Some(8082)
                });
            window.add_child(main, LogicalPosition::new(0., 0.), window.inner_size()?)?;
            Ok(())
        })
        .invoke_handler(move |invoke| {
            if invoke.message.webview_ref().label() != "main" {
                invoke
                    .resolver
                    .reject("Desktop commands are unavailable here");
                true
            } else {
                handler(invoke)
            }
        })
        .build(tauri::generate_context!())
        .expect("Cutline desktop runtime failed")
        .run(|app, event| match event {
            tauri::RunEvent::Opened { urls } => files::receive(app, &urls),
            tauri::RunEvent::WindowEvent {
                label,
                event: WindowEvent::Destroyed,
                ..
            } if label == "workspace" => floats::close_all(app),
            tauri::RunEvent::Exit => {
                app.state::<Desktop>().live.stop();
                app.state::<Desktop>().engine.stop();
            }
            _ => {}
        });
}
