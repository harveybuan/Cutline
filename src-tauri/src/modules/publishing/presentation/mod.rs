use super::{application, configuration, Channel, Settings};
use std::{path::Path, sync::atomic::AtomicBool};

pub fn connect(client_id: &str, client_secret: &str) -> Result<Channel, String> {
    let _guard = configuration::exclusive()?;
    let mut api = configuration::google(client_id, client_secret)?;
    application::connect(&configuration::vault(), &mut api)
}

pub fn current() -> Result<Option<Channel>, String> {
    application::current(&configuration::vault())
}

pub fn disconnect() -> Result<(), String> {
    let _guard = configuration::exclusive()?;
    application::disconnect(&configuration::vault(), &configuration::revocation()?)
}

/// Call on a blocking worker with the host-verified export. Progress is the
/// fraction of video bytes acknowledged by YouTube. 1.0 includes its receipt.
pub fn upload(
    client_id: &str,
    client_secret: &str,
    path: &Path,
    expected_digest: &str,
    settings: &Settings,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<String, String> {
    let _guard = configuration::exclusive()?;
    let mut api = configuration::google(client_id, client_secret)?;
    let mut file = configuration::prepare(path, expected_digest, cancel)?;
    application::publish(
        &configuration::vault(),
        &mut api,
        &mut file,
        settings,
        cancel,
        progress,
    )
}
