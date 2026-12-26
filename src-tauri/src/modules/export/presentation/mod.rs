use super::{application, configuration};
use crate::shared::Project;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

/// The destination must be a fresh temporary path. The caller only promotes it
/// to the user-selected location after a successful and verified encode.
pub fn render(
    project: &Project,
    paths: &HashMap<String, PathBuf>,
    dest: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<(), String> {
    application::export(
        configuration::encoder(),
        project,
        paths,
        dest,
        cancel,
        &progress,
    )
}
