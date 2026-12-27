//! Live streams from Twitch and YouTube: what counts as live, a rolling recording of the one the
//! user is watching, and the moments in it that are worth a clip.
pub mod chat;
pub mod domain;
pub mod moments;
pub mod recording;
pub mod sound;
#[cfg(test)]
mod tests;
pub mod yamnet;
