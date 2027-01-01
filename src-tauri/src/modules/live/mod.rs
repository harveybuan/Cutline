//! Live streams from Twitch and YouTube: what counts as live, a rolling recording of the one the
//! user is watching, and the moments in it that are worth a clip.
pub mod chat;
pub mod domain;
pub mod lively;
pub mod moments;
pub mod recording;
pub mod sound;
pub mod speech;
#[cfg(test)]
mod tests;
pub mod yamnet;
