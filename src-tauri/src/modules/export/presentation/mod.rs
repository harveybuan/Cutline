use super::{application, configuration};
use crate::{modules::media::profile::Conversion, shared::Project};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

/// `conversions` are for the sources whose picture a camera recorded in a profile of its own.
/// The destination must be a fresh temporary path. The caller only promotes it
/// to the user-selected location after a successful and verified encode.
pub fn render_converted(
    project: &Project,
    paths: &HashMap<String, PathBuf>,
    conversions: &HashMap<String, Conversion>,
    dest: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<(), String> {
    application::export(
        configuration::encoder(),
        project,
        paths,
        conversions,
        dest,
        cancel,
        &progress,
    )
}
#[cfg(test)]
pub fn render(
    project: &Project,
    paths: &HashMap<String, PathBuf>,
    dest: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<(), String> {
    render_converted(project, paths, &HashMap::new(), dest, cancel, progress)
}
