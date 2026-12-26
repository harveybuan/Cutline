//! The private pipe to Cutline. Requests arrive as one JSON object per line. Everything sent back
//! is a kind byte, a little-endian length and that many bytes, so frames need no encoding.
//! An answer carries the `id` of its request. An event has `event` and never an `id`.
use serde_json::Value;
use std::io::{self, Write};
use std::sync::{Mutex, PoisonError};

const JSON: u8 = 1;
const FRAME: u8 = 2;
static OUT: Mutex<()> = Mutex::new(());

fn send(kind: u8, parts: &[&[u8]]) -> io::Result<()> {
    let _one = OUT.lock().unwrap_or_else(PoisonError::into_inner);
    let mut out = io::stdout().lock();
    let len: usize = parts.iter().map(|p| p.len()).sum();
    let len = u32::try_from(len).map_err(|_| io::Error::other("message too large"))?;
    out.write_all(&[kind])?;
    out.write_all(&len.to_le_bytes())?;
    for part in parts {
        out.write_all(part)?;
    }
    out.flush()
}
/// Cutline is gone when the pipe is closed. Nothing is left to work for.
fn or_quit(sent: io::Result<()>) {
    if sent.is_err() {
        std::process::exit(0);
    }
}
pub fn json(value: &Value) {
    or_quit(send(JSON, &[value.to_string().as_bytes()]));
}
/// A picture: width, height, seconds, revision of the edit, then RGBA rows from the top.
pub fn frame(width: usize, height: usize, seconds: f64, revision: u64, rgba: &[u8]) {
    let mut head = [0u8; 24];
    head[0..4].copy_from_slice(&(width as u32).to_le_bytes());
    head[4..8].copy_from_slice(&(height as u32).to_le_bytes());
    head[8..16].copy_from_slice(&seconds.to_le_bytes());
    head[16..24].copy_from_slice(&revision.to_le_bytes());
    or_quit(send(FRAME, &[&head, rgba]));
}
