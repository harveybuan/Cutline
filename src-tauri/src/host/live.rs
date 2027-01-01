//! Recording the live stream the user is watching. Only the user starts and stops it. The page and
//! agents can look at what is recorded and cut clips from it.
use super::{blocking, browser::browser_state, library::grant, Desktop};
use crate::{
    modules::live::{
        chat,
        domain::{file_name, Source},
        lively::Lively,
        recording::{fetcher, Recording},
        speech::Speech,
    },
    shared::{msg, Outcome},
};
use base64::Engine;
use serde_json::{json, Value};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Live(Mutex<Option<Arc<Recording>>>);
impl Live {
    fn now(&self) -> Outcome<Option<Arc<Recording>>> {
        Ok(self.0.lock().map_err(msg)?.clone())
    }
    fn get(&self) -> Outcome<Arc<Recording>> {
        self.now()?.ok_or("Nothing was recorded yet.".into())
    }
    /// The recording that times given by the page belong to.
    fn of(&self, run: u64) -> Outcome<Arc<Recording>> {
        let rec = self.get()?;
        if rec.run != run {
            return Err(
                "That clip was meant for an earlier recording. Another one was started \
                        since."
                    .into(),
            );
        }
        Ok(rec)
    }
    /// A stream is being recorded. Not knowing counts as yes.
    pub fn recording(&self) -> bool {
        self.now()
            .map_or(true, |r| r.is_some_and(|r| r.end().is_none()))
    }
    pub fn stop(&self) {
        if let Ok(Some(rec)) = self.now() {
            rec.stop();
        }
    }
}
fn describe(rec: &Recording) -> Value {
    let (from, to) = rec.span();
    json!({
        "Run": rec.run,
        "Site": rec.source.site,
        "Id": rec.source.id,
        "Title": rec.source.title,
        "From": from,
        "To": to,
        "Bytes": rec.size(),
        "Limit": rec.limit,
        "Chat": rec.source.site == "twitch",
        "Clips": rec.clips(),
        "Ended": rec.end(),
        "Away": rec.away(),
    })
}
/// Record what the browsing view shows. Its own address says what that is, not the page.
#[tauri::command]
pub async fn live_start(app: AppHandle, minutes: f64) -> Outcome<Value> {
    let playing = browser_state(app.clone()).await?;
    let playing = playing
        .filter(|p| p.live)
        .ok_or("This is not live now. Open a stream that is on the air.")?;
    if !(1. ..=1440.).contains(&minutes) {
        return Err("Unknown length".into());
    }
    blocking(move || {
        let state = app.state::<Desktop>();
        let _pass = state.gate.enter("Starting a recording")?;
        let mut slot = state.live.0.lock().map_err(msg)?;
        if slot.as_ref().is_some_and(|r| r.end().is_none()) {
            return Err("Stop the other recording first.".into());
        }
        let source = Source {
            site: if playing.site == "twitch" {
                "twitch"
            } else {
                "youtube"
            },
            id: playing.id,
            title: playing.title,
        };
        let again = source.clone();
        let fetch = move || Some(fetcher(&again));
        // The recording before this one is dropped here. Its clips are files of their own.
        let rec = Recording::start(source, &state.root.join("Live"), minutes * 60., fetch)?;
        if rec.source.site == "twitch" {
            chat::follow(chat::SERVER.into(), rec.clone());
        }
        let reply = describe(&rec);
        *slot = Some(rec);
        Ok(reply)
    })
    .await
}
#[tauri::command]
pub fn live_stop(state: tauri::State<Desktop>) -> Outcome<()> {
    state.live.stop();
    Ok(())
}
#[tauri::command]
pub fn live_state(state: tauri::State<Desktop>) -> Outcome<Value> {
    Ok(state.live.now()?.map_or(Value::Null, |r| describe(&r)))
}
#[tauri::command]
pub async fn live_moments(app: AppHandle) -> Outcome<Value> {
    blocking(move || {
        let rec = app.state::<Desktop>().live.now()?;
        Ok(json!(rec.map(|r| r.moments()).unwrap_or_default()))
    })
    .await
}
#[tauri::command]
pub fn live_chat(state: tauri::State<Desktop>, start: f64, end: f64) -> Outcome<Value> {
    let (count, said) = state.live.get()?.said(start, end, 60);
    Ok(json!({"Count": count, "Messages": said}))
}
#[tauri::command]
pub async fn live_look(app: AppHandle, start: f64, end: f64, count: usize) -> Outcome<Value> {
    blocking(move || {
        let rec = app.state::<Desktop>().live.get()?;
        let (picture, end) = rec.look(start, end, count.clamp(1, 9))?;
        let data = base64::engine::general_purpose::STANDARD.encode(picture);
        Ok(json!({"Picture": format!("data:image/jpeg;base64,{data}"), "End": end}))
    })
    .await
}
/// Loudness of the last seconds, for the graph.
#[tauri::command]
pub async fn live_graph(app: AppHandle, seconds: usize) -> Outcome<Value> {
    blocking(move || {
        let (from, levels) = app.state::<Desktop>().live.get()?.graph(seconds.min(3600));
        Ok(json!({"From": from, "Levels": levels}))
    })
    .await
}
/// Listen to a part of the recording: what is heard, how loud, the beat, and where to cut.
#[tauri::command]
pub async fn live_listen(app: AppHandle, start: f64, end: f64) -> Outcome<Value> {
    blocking(move || {
        let (heard, picture) = app.state::<Desktop>().live.get()?.listen(start, end)?;
        let mut reply = json!(heard);
        let data = base64::engine::general_purpose::STANDARD.encode(picture);
        reply["Picture"] = json!(format!("data:image/jpeg;base64,{data}"));
        Ok(reply)
    })
    .await
}
/// Write down what is said in a part of the recording, with a model the user has downloaded. The
/// sound stays on this Mac.
#[tauri::command]
pub async fn live_words(app: AppHandle, start: f64, end: f64, model: String) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let (sound, from) = state.live.get()?.sound(start, end)?;
        // Gone again as soon as it was read.
        let mut file = tempfile::NamedTempFile::new().map_err(msg)?;
        file.write_all(&sound).map_err(msg)?;
        let asked = json!({"path": file.path(), "model": model});
        let said: Speech =
            serde_json::from_value(state.engine.ask(&app, "words", asked)?).map_err(msg)?;
        let said = said.within(from, start, end);
        Ok(json!({"Language": said.language, "Lines": said.lines()}))
    })
    .await
}
fn folder(app: &AppHandle, rec: &Recording) -> Outcome<PathBuf> {
    let movies = app.path().video_dir().map_err(msg)?;
    let name = match rec.source.site {
        "twitch" => file_name(&rec.source.id, "Twitch"),
        _ => file_name(&rec.source.title, "YouTube"),
    };
    let dir = movies.join("Cutline").join("Live").join(name);
    std::fs::create_dir_all(&dir).map_err(msg)?;
    Ok(dir)
}
fn unused(dir: &Path, name: &str) -> Outcome<PathBuf> {
    (1..10_000)
        .map(|n| match n {
            1 => dir.join(format!("{name}.mp4")),
            n => dir.join(format!("{name} {n}.mp4")),
        })
        .find(|p| !p.exists())
        .ok_or("Clear out the folder of the clips first.".into())
}
/// Without `lively` the clip is the plain cut. `recording` is the one the times are from.
#[tauri::command]
pub async fn live_clip(
    app: AppHandle,
    recording: u64,
    start: f64,
    end: f64,
    name: String,
    lively: Option<Lively>,
) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let _pass = state.gate.enter("Saving a clip")?;
        let rec = state.live.of(recording)?;
        let name = file_name(&name, "Clip");
        let path = unused(&folder(&app, &rec)?, &name)?;
        let saved = match lively {
            Some(lively) => rec.lively_clip(start, end, &name, &path, &lively)?,
            None => rec.clip(start, end, &name, &path)?,
        };
        grant(&app, &path)?;
        Ok(json!(saved))
    })
    .await
}
/// Everything that is still kept, as one file.
#[tauri::command]
pub async fn live_whole(app: AppHandle) -> Outcome<Value> {
    blocking(move || {
        let state = app.state::<Desktop>();
        let _pass = state.gate.enter("Saving the recording")?;
        let rec = state.live.get()?;
        let name = file_name(&rec.source.title, "Recording");
        let path = unused(&folder(&app, &rec)?, &name)?;
        let saved = rec.whole(&name, &path)?;
        grant(&app, &path)?;
        Ok(json!(saved))
    })
    .await
}
#[tauri::command]
pub fn live_reveal(app: AppHandle) -> Outcome<()> {
    let rec = app.state::<Desktop>().live.get()?;
    Command::new("/usr/bin/open")
        .arg(folder(&app, &rec)?)
        .spawn()
        .map_err(msg)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::{unused, Live, Recording, Source};
    #[test]
    fn a_clip_never_replaces_another() {
        let dir = tempfile::tempdir().unwrap();
        let first = unused(dir.path(), "Clip").unwrap();
        std::fs::write(&first, "x").unwrap();
        assert!(unused(dir.path(), "Clip").unwrap().ends_with("Clip 2.mp4"));
    }
    #[test]
    fn a_clip_meant_for_an_earlier_recording_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let start = || {
            let source = Source {
                site: "twitch",
                id: "somebody".into(),
                title: "A stream".into(),
            };
            let fetch = || Some(std::process::Command::new("false"));
            Recording::start(source, &dir.path().join("b"), 60., fetch).unwrap()
        };
        let live = Live::default();
        let first = start();
        let run = first.run;
        *live.0.lock().unwrap() = Some(first);
        assert!(live.of(run).is_ok());
        *live.0.lock().unwrap() = Some(start());
        let why = live.of(run).err().unwrap();
        assert!(why.contains("earlier recording"), "{why}");
    }
}
