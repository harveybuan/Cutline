//! Render an immutable project revision into a caller-owned staging directory.
mod application;
mod configuration;
mod domain;
mod infrastructure;
mod presentation;
pub(crate) use infrastructure::draw_title;
#[cfg(test)]
use presentation::render;
pub use presentation::render_converted;

#[cfg(test)]
mod tests;
