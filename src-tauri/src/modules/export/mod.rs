//! Render an immutable project revision into a caller-owned staging directory.
mod application;
mod configuration;
mod domain;
mod infrastructure;
mod presentation;
pub(crate) use infrastructure::draw_title;
pub use presentation::render;

#[cfg(test)]
mod tests;
