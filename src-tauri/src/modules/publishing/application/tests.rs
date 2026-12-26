use super::*;
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    sync::atomic::Ordering,
};

#[derive(Default)]
struct Memory {
    bytes: RefCell<Option<Vec<u8>>>,
    locked: Cell<bool>,
}

impl Vault for Memory {
    fn load(&self) -> Result<Option<Account>, String> {
        Ok(self
            .bytes
            .borrow()
            .as_ref()
            .map(|bytes| serde_json::from_slice(bytes).unwrap()))
    }
    fn save(&self, account: &Account) -> Result<(), String> {
        if self.locked.get() {
            return Err("locked".into());
        }
        *self.bytes.borrow_mut() = Some(serde_json::to_vec(account).unwrap());
        Ok(())
    }
    fn erase(&self) -> Result<(), String> {
        self.bytes.take();
        Ok(())
    }
}

struct Server {
    channel: Channel,
    replies: RefCell<VecDeque<Result<Status, String>>>,
    starts: Cell<u32>,
    sent: RefCell<Vec<(u64, Vec<u8>)>>,
    revoked: Cell<bool>,
}

impl YouTube for Server {
    fn client_id(&self) -> &str {
        "client"
    }
    fn consent(&mut self) -> Result<(Channel, String), String> {
        Ok((self.channel.clone(), "refresh".into()))
    }
    fn revoke(&self, refresh: &str) -> Result<(), String> {
        self.revoked.set(refresh == "refresh");
        Ok(())
    }
    fn refresh(&mut self, _: &str) -> Result<(Channel, Option<String>), String> {
        if self.revoked.get() {
            return Err("reconnect".into());
        }
        Ok((self.channel.clone(), None))
    }
    fn begin(&self, _: &Settings, _: u64) -> Result<String, String> {
        self.starts.set(self.starts.get() + 1);
        Ok(format!("session-{}", self.starts.get()))
    }
    fn put(&self, url: &str, size: u64, start: u64, data: Vec<u8>) -> Result<Status, String> {
        assert_eq!(url, format!("session-{}", self.starts.get()));
        assert_eq!(size, 5);
        self.sent.borrow_mut().push((start, data));
        self.replies
            .borrow_mut()
            .pop_front()
            .expect("Unexpected upload request")
    }
}

struct File([u8; 32]);
impl Artifact for File {
    fn size(&self) -> u64 {
        5
    }
    fn fingerprint(&self) -> &[u8; 32] {
        &self.0
    }
    fn chunk(&mut self, offset: u64) -> Result<Vec<u8>, String> {
        Ok(b"12345"[offset as usize..]
            .iter()
            .take(3)
            .copied()
            .collect())
    }
}
fn setup(replies: Vec<Result<Status, String>>) -> (Memory, Server, Settings) {
    let vault = Memory::default();
    let channel = Channel {
        id: "A".into(),
        name: "Alice".into(),
    };
    let api = Server {
        channel: channel.clone(),
        replies: RefCell::new(replies.into()),
        starts: Cell::new(0),
        sent: RefCell::new(Vec::new()),
        revoked: Cell::new(false),
    };
    vault
        .save(&Account {
            channel,
            client_id: "client".into(),
            refresh_token: "refresh".into(),
            uploads: Default::default(),
        })
        .unwrap();
    let settings = Settings {
        channel_id: "A".into(),
        title: "Clip".into(),
        description: "".into(),
        privacy: "private".into(),
        made_for_kids: true,
    };
    (vault, api, settings)
}

fn attempt(vault: &Memory, api: &mut Server, s: &Settings) -> Result<String, String> {
    publish(
        vault,
        api,
        &mut File([1; 32]),
        s,
        &AtomicBool::new(false),
        |_| {},
    )
}

#[test]
fn disconnect_revokes_consent_and_removes_access() {
    let (vault, mut api, settings) = setup(vec![]);
    vault.erase().unwrap();
    assert_eq!(connect(&vault, &mut api).unwrap().id, "A");
    assert!(vault.load().unwrap().is_some());
    disconnect(&vault, &api).unwrap();
    assert!(api.revoked.get());
    assert!(vault.load().unwrap().is_none());
    assert!(attempt(&vault, &mut api, &settings).is_err());
    assert_eq!(api.starts.get(), 0);
    disconnect(&vault, &api).unwrap();
}

#[test]
fn lost_final_response_checks_status_then_deduplicates_even_after_reconnect() {
    let (vault, mut api, s) = setup(vec![
        Ok(Status::Offset(3)),
        Err("offline".into()),
        Ok(Status::Complete("published".into())),
    ]);
    assert_eq!(attempt(&vault, &mut api, &s).unwrap_err(), "offline");
    connect(&vault, &mut api).unwrap();
    for _ in 0..2 {
        assert_eq!(attempt(&vault, &mut api, &s).unwrap(), "published");
    }
    assert_eq!(api.starts.get(), 1);
    assert_eq!(
        *api.sent.borrow(),
        vec![(0, b"123".to_vec()), (3, b"45".to_vec()), (0, vec![])]
    );
}

#[test]
fn cancellation_and_retry_use_the_servers_actual_offset() {
    let (vault, mut api, s) = setup(vec![
        Ok(Status::Offset(3)),
        Ok(Status::Offset(2)),
        Ok(Status::Complete("done".into())),
    ]);
    let cancel = AtomicBool::new(false);
    let result = publish(
        &vault,
        &mut api,
        &mut File([1; 32]),
        &s,
        &cancel,
        |fraction| {
            if fraction > 0.0 {
                cancel.store(true, Ordering::Relaxed)
            }
        },
    );
    assert!(result.unwrap_err().to_lowercase().contains("cancel"));
    assert_eq!(api.sent.borrow().len(), 1);
    assert_eq!(attempt(&vault, &mut api, &s).unwrap(), "done");
    assert_eq!(api.starts.get(), 1);
    assert_eq!(
        *api.sent.borrow(),
        vec![(0, b"123".to_vec()), (0, vec![]), (2, b"345".to_vec())]
    );
}

#[test]
fn no_new_session_when_final_submission_cannot_be_confirmed() {
    let (vault, mut api, s) = setup(vec![
        Ok(Status::Offset(3)),
        Err("lost".into()),
        Ok(Status::Expired),
    ]);
    assert!(attempt(&vault, &mut api, &s).is_err());
    assert!(attempt(&vault, &mut api, &s)
        .unwrap_err()
        .contains("Studio"));
    assert_eq!(api.starts.get(), 1);
}

#[test]
fn approved_metadata_and_file_identity_are_part_of_the_receipt() {
    let mut replies = vec![];
    for id in ["first", "second", "third"] {
        replies.extend([Ok(Status::Offset(3)), Ok(Status::Complete(id.into()))]);
    }
    let (vault, mut api, mut s) = setup(replies);
    assert_eq!(attempt(&vault, &mut api, &s).unwrap(), "first");
    s.privacy = "unlisted".into();
    assert_eq!(attempt(&vault, &mut api, &s).unwrap(), "second");
    assert_eq!(
        publish(
            &vault,
            &mut api,
            &mut File([2; 32]),
            &s,
            &AtomicBool::new(false),
            |_| {}
        )
        .unwrap(),
        "third"
    );
}

#[test]
fn changed_channel_or_revoked_access_stops_before_session_creation() {
    let (vault, mut api, s) = setup(vec![]);
    api.channel.id = "B".into();
    assert!(attempt(&vault, &mut api, &s)
        .unwrap_err()
        .to_lowercase()
        .contains("channel"));
    api.channel.id = "A".into();
    api.revoked.set(true);
    assert!(attempt(&vault, &mut api, &s)
        .unwrap_err()
        .contains("reconnect"));
    assert_eq!(api.starts.get(), 0);
}

#[test]
fn keychain_failure_prevents_any_video_bytes_from_leaving() {
    let (vault, mut api, s) = setup(vec![]);
    vault.locked.set(true);
    assert_eq!(attempt(&vault, &mut api, &s).unwrap_err(), "locked");
    assert!(api.sent.borrow().is_empty());
}

#[test]
fn expired_session_can_restart_only_if_final_chunk_never_left() {
    let (vault, mut api, s) = setup(vec![
        Err("offline".into()),
        Ok(Status::Expired),
        Ok(Status::Offset(3)),
        Ok(Status::Complete("done".into())),
    ]);
    assert!(attempt(&vault, &mut api, &s).is_err());
    assert_eq!(attempt(&vault, &mut api, &s).unwrap(), "done");
    assert_eq!(api.starts.get(), 2);
}

#[test]
fn pre_cancelled_job_never_begins_an_upload() {
    let (vault, mut api, s) = setup(vec![]);
    let error = publish(
        &vault,
        &mut api,
        &mut File([1; 32]),
        &s,
        &AtomicBool::new(true),
        |_| {},
    )
    .unwrap_err();
    assert!(error.to_lowercase().contains("cancel"));
    assert_eq!(api.starts.get(), 0);
}
