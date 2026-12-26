use super::domain::*;
use sha2::{Digest, Sha256};
use std::sync::atomic::AtomicBool;

const CHANNEL_CHANGED: &str =
    "The connected YouTube channel changed. Review the destination and try again.";
const UNCERTAIN: &str = "YouTube could not confirm the previous upload. Check YouTube Studio for the video before uploading again.";

pub(super) fn connect(vault: &impl Vault, api: &mut impl YouTube) -> Result<Channel, String> {
    let previous = vault.load()?;
    let (channel, refresh_token) = api.consent()?;
    let uploads = match previous {
        Some(account) if account.channel.id == channel.id => account.uploads,
        Some(_) => {
            return Err(
                "Disconnect the current channel before switching to another YouTube channel."
                    .into(),
            )
        }
        None => Default::default(),
    };
    vault.save(&Account {
        client_id: api.client_id().into(),
        channel: channel.clone(),
        refresh_token,
        uploads,
    })?;
    Ok(channel)
}

pub(super) fn current(vault: &impl Vault) -> Result<Option<Channel>, String> {
    Ok(vault.load()?.map(|account| account.channel))
}

pub(super) fn disconnect(vault: &impl Vault, api: &impl YouTube) -> Result<(), String> {
    if let Some(account) = vault.load()? {
        let result = api.revoke(&account.refresh_token);
        vault.erase()?;
        result.map_err(|_|"Disconnected on this Mac. Remove Cutline in your Google Account connections to finish revoking access.".to_owned())?;
    }
    Ok(())
}

fn key(file: &impl Artifact, settings: &Settings) -> Result<String, String> {
    let mut hash = Sha256::new();
    hash.update(file.fingerprint());
    hash.update(serde_json::to_vec(settings).map_err(|_| "Could not read the upload settings.")?);
    Ok(format!("{:x}", hash.finalize()))
}

pub(super) fn publish(
    vault: &impl Vault,
    api: &mut impl YouTube,
    file: &mut impl Artifact,
    settings: &Settings,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<String, String> {
    check_cancel(cancel)?;
    settings.validate()?;
    let mut account = vault
        .load()?
        .ok_or("Connect your YouTube channel to upload.")?;
    if account.channel.id != settings.channel_id || account.client_id != api.client_id() {
        return Err(CHANNEL_CHANGED.into());
    }
    let key = key(file, settings)?;
    let size = file.size();
    if let Some(Checkpoint::Published(id)) = account.uploads.get(&key) {
        progress(1.0);
        return Ok(id.clone());
    }
    let (actual, token) = api.refresh(&account.refresh_token)?;
    if actual.id != settings.channel_id {
        return Err(CHANNEL_CHANGED.into());
    }
    if let Some(token) = token {
        account.refresh_token = token;
        vault.save(&account)?;
    }

    check_cancel(cancel)?;
    // A status probe also recovers the video ID when only the final reply was lost.
    let resume = match account.uploads.get(&key) {
        Some(Checkpoint::Active { url, final_sent }) => match api.put(url, size, 0, Vec::new())? {
            Status::Expired if !final_sent => None,
            Status::Expired => return Err(UNCERTAIN.into()),
            status => Some((url.clone(), status)),
        },
        _ => None,
    };
    let (url, mut status) = if let Some(resume) = resume {
        resume
    } else {
        check_cancel(cancel)?;
        let url = api.begin(settings, size)?;
        account.uploads.insert(
            key.clone(),
            Checkpoint::Active {
                url: url.clone(),
                final_sent: false,
            },
        );
        vault.save(&account)?;
        (url, Status::Offset(0))
    };
    loop {
        let offset = match status {
            Status::Complete(id) => {
                account
                    .uploads
                    .insert(key, Checkpoint::Published(id.clone()));
                vault.save(&account).map_err(|_|"YouTube accepted the upload, but Keychain could not save the receipt. Check YouTube Studio.")?;
                progress(1.0);
                return Ok(id);
            }
            Status::Offset(n) if n < size => n,
            _ => return Err(UNCERTAIN.into()),
        };
        progress(offset as f64 / size as f64);
        check_cancel(cancel)?;
        let data = file.chunk(offset)?;
        let end = offset + data.len() as u64;
        if end == size {
            // Write ahead of the final PUT. A crash after it must never permit a blind restart.
            account.uploads.insert(
                key.clone(),
                Checkpoint::Active {
                    url: url.clone(),
                    final_sent: true,
                },
            );
            vault.save(&account)?;
        }
        check_cancel(cancel)?;
        status = api.put(&url, size, offset, data)?;
        if matches!(status,Status::Offset(n) if n<=offset || n>end) {
            return Err(
                "YouTube returned an unexpected upload range. Retry to check the saved session."
                    .into(),
            );
        }
    }
}

#[cfg(test)]
mod tests;
