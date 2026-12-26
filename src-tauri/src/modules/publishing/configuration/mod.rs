use super::{domain::*, infrastructure};
use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

pub(super) fn vault() -> impl Vault {
    infrastructure::Keychain
}

pub(super) fn google<'a>(
    client_id: &'a str,
    client_secret: &'a str,
) -> Result<impl YouTube + 'a, String> {
    if client_id.trim().is_empty() {
        return Err(
            "Configure a Google Desktop OAuth client in Cutline before connecting YouTube.".into(),
        );
    }
    infrastructure::Google::new(client_id.trim(), client_secret.trim())
}

pub(super) fn revocation() -> Result<impl YouTube, String> {
    infrastructure::Google::new("", "")
}

pub(super) fn prepare<'a>(
    path: &'a Path,
    expected_digest: &str,
    cancel: &AtomicBool,
) -> Result<impl Artifact + 'a, String> {
    let file = infrastructure::Mp4::open(path, cancel)?;
    file.verify(expected_digest)?;
    Ok(file)
}

// Keychain updates must be serialized across application processes too. The
// operating system releases the lock if Cutline crashes during an upload.
pub(super) fn exclusive() -> Result<File, String> {
    let home = std::env::var_os("HOME").ok_or("Could not locate the macOS home folder.")?;
    let directory = PathBuf::from(home).join("Library/Application Support/studio.cutline.desktop");
    fs::create_dir_all(&directory).map_err(|_| "Could not access the Cutline support folder.")?;
    acquire(&directory.join("publishing.lock"))
}

fn acquire(path: &Path) -> Result<File, String> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)
        .map_err(|_| "Could not open the Cutline upload lock.")?;
    lock.try_lock()
        .map_err(|_| "Another YouTube operation is active. Wait for it to finish and try again.")?;
    Ok(lock)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_process_cannot_start_a_competing_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("upload.lock");
        let lock = acquire(&path).unwrap();
        assert!(acquire(&path).is_err());
        drop(lock);
        assert!(acquire(&path).is_ok());
    }

    #[test]
    fn missing_client_id_prevents_opening_the_browser() {
        assert!(google(" ", "").is_err());
    }
}
