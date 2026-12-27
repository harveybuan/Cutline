//! What was said in a recording, as the speech model of the editing engine wrote it down.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Word {
    pub text: String,
    pub start: f64,
    pub end: f64,
    /// From 0 to 1.
    pub sure: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Speech {
    /// A code such as `en`. Empty when nothing was said.
    pub language: String,
    pub words: Vec<Word>,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Line {
    pub start: f64,
    pub end: f64,
    pub text: String,
}
/// A model that hears only noise can write one phrase over and over. More than this many in a row
/// tell nothing.
const REPEATS: usize = 3;

impl Speech {
    /// The words count from the beginning of what the model heard, which was `from` in the
    /// recording. Only those in the range that was asked for stay.
    pub fn within(mut self, from: f64, start: f64, end: f64) -> Self {
        for w in &mut self.words {
            w.start += from;
            w.end += from;
        }
        self.words
            .retain(|w| w.end > start && w.start < end && !w.text.trim().is_empty());
        self
    }
    /// Sentences, or what is said between two pauses, short enough to read at once.
    pub fn lines(&self) -> Vec<Line> {
        const PAUSE: f64 = 0.8;
        const LONG: usize = 90;
        let mut lines: Vec<Line> = vec![];
        let mut whole = true;
        for w in &self.words {
            let text = w.text.trim();
            match lines.last_mut() {
                Some(l) if !whole && w.start - l.end < PAUSE && l.text.len() < LONG => {
                    l.text.push(' ');
                    l.text.push_str(text);
                    l.end = w.end;
                }
                _ => lines.push(Line {
                    start: w.start,
                    end: w.end,
                    text: text.into(),
                }),
            }
            whole = text.ends_with(['.', '!', '?', '…']);
        }
        let mut same = 0;
        let mut last = String::new();
        lines.retain(|l| {
            same = if l.text == last { same + 1 } else { 0 };
            last.clone_from(&l.text);
            same < REPEATS
        });
        lines
    }
}
