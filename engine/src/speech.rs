//! Writes down what is said in a stretch of plain sound that belongs to no project, such as a live
//! recording. It uses the speech models that the user downloaded for transcripts.
use craft_asr::transcribe::{self, Options, SpeechError, Transcriber, models};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, PoisonError};

/// Whisper's samples in a second.
const RATE: usize = 16_000;
/// Ten minutes. Longer files belong in a project, where the work can be followed and stopped.
const LONGEST: usize = RATE * 600;

/// The model stays loaded, because a stream asks for it again and again.
static LOADED: Mutex<Option<(String, Arc<dyn Transcriber>)>> = Mutex::new(None);

/// One channel of 16-bit samples, 16,000 a second.
fn samples(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(2)
        .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.)
        .collect()
}
fn transcriber(id: &str) -> Result<Arc<dyn Transcriber>, String> {
    // Held while loading, so two requests never load it twice. Writing goes on outside.
    let mut loaded = LOADED.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((_, model)) = loaded.as_ref().filter(|(have, _)| have == id) {
        return Ok(model.clone());
    }
    let info = models::find(id).ok_or("Unknown speech model.")?;
    let dir = filmcraft_engine::transcript::models_dir().ok_or("There is no model folder.")?;
    let model = transcribe::load(&dir, info.id).map_err(|e| match e {
        SpeechError::NotInstalled(_) => "The speech model is not downloaded.".into(),
        e => e.to_string(),
    })?;
    *loaded = Some((info.id.into(), model.clone()));
    Ok(model)
}
/// The words of the file at `path` with their times in seconds, and the language.
pub fn words(params: &Value) -> Result<Value, String> {
    let path = params["path"].as_str().ok_or("path is required.")?;
    let sound = samples(&std::fs::read(path).map_err(|e| e.to_string())?);
    if sound.len() > LONGEST {
        return Err("At most ten minutes at once.".into());
    }
    let model = transcriber(params["model"].as_str().unwrap_or(models::DEFAULT_MODEL))?;
    let options = Options {
        language: params["language"].as_str().map(Into::into),
        diarize: false,
        ..Options::default()
    };
    let found = model
        .transcribe(&sound, &options, &mut |_, _| true)
        .map_err(|e| e.to_string())?;
    let words: Vec<Value> = found
        .words
        .iter()
        .map(|w| json!({"Text": w.text, "Start": w.start.seconds(), "End": w.end.seconds(), "Sure": w.confidence}))
        .collect();
    // It names some language for silence, too.
    let language = if words.is_empty() {
        ""
    } else {
        &found.language
    };
    Ok(json!({"Language": language, "Words": words}))
}
