use super::{infrastructure::*, package};
use crate::{
    modules::media::infrastructure::fingerprint,
    shared::{testing::Volume, Project, MAC_FULL},
};
use std::{fs, path::Path, sync::atomic::AtomicBool};
#[test]
fn saves_last_revision() {
    let dir = tempfile::tempdir().unwrap();
    let p = Project {
        id: "alpha".into(),
        name: "demo".into(),
        width: 1920,
        height: 1080,
        start: 0.,
        end: 0.,
        assets: vec![],
        clips: vec![],
    };
    let store = Store::open(dir.path()).unwrap();
    store.save(&p).unwrap();
    let mut p = p;
    p.name = "revised".into();
    store.save(&p).unwrap();
    drop(store);
    let store = Store::open(dir.path()).unwrap();
    assert_eq!(store.read("alpha").unwrap().name, "revised");
    assert_eq!(store.list().unwrap().len(), 1);
}
#[test]
fn opens_projects_saved_before_youtube_clips() {
    let old = r#"{"Id":"a","Name":"n","Width":2,"Height":2,"In":0,"Out":0,"Clips":[],"Assets":[
        {"Id":"m","Name":"m","Duration":1,"Width":2,"Height":2,"HasAudio":false,"Peaks":[]}]}"#;
    let p: Project = serde_json::from_str(old).unwrap();
    assert!(p.assets[0].youtube.is_empty());
    assert_eq!(p.assets[0].shift, 0.);
    let new = serde_json::to_value(&p).unwrap();
    assert_eq!(new["Assets"][0]["YouTube"], "");
    assert_eq!(new["Assets"][0]["Shift"], 0.);
}

/// An edit with one picture, one YouTube clip and an awkward time.
fn edit() -> Project {
    let asset = |id: &str, tube: &str| {
        serde_json::json!({"Id":id,"Name":id,"Duration":100,"Width":2,"Height":2,
            "HasAudio":false,"Peaks":[0.1],"YouTube":tube})
    };
    serde_json::from_value(serde_json::json!({
        "Id":"p","Name":"Edit","Width":1920,"Height":1080,"In":0,"Out":0,
        "Assets":[asset("art",""),asset("tube","abcdefghij1")],
        "Clips":[{"Id":"c","AssetId":"art","Track":1,"Start":0,"Offset":0,
            "Duration":4.800000000000011,"Volume":1,"FadeIn":0,"FadeOut":0,"X":0.5,"Y":0.5,
            "Scale":0.78,"Text":"","Color":"#ffffff","FontSize":64,"Enter":"pop"}]
    }))
    .unwrap()
}
fn add(db: &Store, p: &Project, path: &Path, bytes: &[u8]) {
    fs::write(path, bytes).unwrap();
    db.link(&p.assets[0], path, &fingerprint(path).unwrap())
        .unwrap();
}
fn save(db: &Store, p: &Project, to: &Path) -> crate::shared::Outcome<Vec<String>> {
    package::write(db, p, to, &AtomicBool::new(false), &|_| {})
}
fn json(p: &Project) -> String {
    serde_json::to_string(p).unwrap()
}
#[test]
fn a_project_file_opens_on_another_mac_with_its_media() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let db = Store::open(here.path()).unwrap();
    let p = edit();
    let art = here.path().join("my art.png");
    add(&db, &p, &art, b"picture");
    let file = there.path().join("Edit.cutline");
    assert!(save(&db, &p, &file).unwrap().is_empty());
    fs::remove_file(art).unwrap();

    let other = Store::open(there.path()).unwrap();
    let opened = package::adopt(&other, &file, package::read(&file).unwrap(), false).unwrap();
    assert_eq!(json(&opened), json(&p));
    let (path, digest) = other.source("art").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"picture");
    assert_eq!(fingerprint(&path).unwrap(), digest);
    assert!(other.source("tube").is_err());

    // The first Mac lost its original. Opening the file brings it back, and saving
    // again must not lose the copy inside.
    package::adopt(&db, &file, package::read(&file).unwrap(), false).unwrap();
    assert!(db.source("art").unwrap().0.is_file());
    assert!(save(&db, &p, &file).unwrap().is_empty());
}
#[test]
fn saving_again_keeps_one_copy_and_never_replaces_another_project() {
    let dir = tempfile::tempdir().unwrap();
    let db = Store::open(dir.path()).unwrap();
    let mut p = edit();
    add(&db, &p, &dir.path().join("a.png"), b"picture");
    let file = dir.path().join("Edit.cutline");
    save(&db, &p, &file).unwrap();
    p.name = "Later".into();
    save(&db, &p, &file).unwrap();
    assert_eq!(package::read(&file).unwrap().project.name, "Later");
    assert_eq!(fs::read_dir(file.join("Media")).unwrap().count(), 1);
    assert_eq!(fs::read_dir(&file).unwrap().count(), 2);

    p.id = "other".into();
    assert!(save(&db, &p, &file).unwrap_err().contains("different"));
    let folder = dir.path().join("Holiday.cutline");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("keep.txt"), "mine").unwrap();
    assert!(save(&db, &p, &folder).is_err());
    assert!(folder.join("keep.txt").is_file());
}
#[test]
fn a_changed_or_lost_original_is_reported_and_a_stopped_save_leaves_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let db = Store::open(dir.path()).unwrap();
    let p = edit();
    let art = dir.path().join("a.png");
    add(&db, &p, &art, b"picture");
    fs::write(&art, b"something else").unwrap();
    let file = dir.path().join("Edit.cutline");
    assert_eq!(save(&db, &p, &file).unwrap(), ["art"]);
    assert_eq!(fs::read_dir(file.join("Media")).unwrap().count(), 0);
    fs::remove_file(&art).unwrap();
    assert_eq!(save(&db, &p, &file).unwrap(), ["art"]);

    add(&db, &p, &art, b"picture");
    let stopped = dir.path().join("Stopped.cutline");
    let done = package::write(&db, &p, &stopped, &AtomicBool::new(true), &|_| {});
    assert_eq!(done.unwrap_err(), "Cancelled");
    assert!(!stopped.exists());
}
#[test]
fn a_copy_leaves_the_project_and_media_that_are_here_alone() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (db, other) = (
        Store::open(here.path()).unwrap(),
        Store::open(there.path()).unwrap(),
    );
    let p = edit();
    add(&other, &p, &there.path().join("a.png"), b"theirs");
    let file = there.path().join("Edit.cutline");
    save(&other, &p, &file).unwrap();
    let mine = here.path().join("a.png");
    add(&db, &p, &mine, b"mine");
    db.save(&p).unwrap();

    let copy = package::adopt(&db, &file, package::read(&file).unwrap(), true).unwrap();
    assert_eq!(copy.name, "Edit copy");
    assert_ne!(copy.id, p.id);
    assert_eq!(copy.clips[0].asset_id, copy.assets[0].id);
    let theirs = db.source(&copy.assets[0].id).unwrap().0;
    assert_eq!(fs::read(theirs).unwrap(), b"theirs");
    assert_eq!(db.source("art").unwrap().0, mine);
    assert_eq!(json(&db.find("p").unwrap().unwrap().0), json(&p));
}
#[test]
fn a_file_from_someone_else_cannot_reach_outside_itself() {
    let dir = tempfile::tempdir().unwrap();
    let db = Store::open(dir.path()).unwrap();
    let p = edit();
    add(&db, &p, &dir.path().join("a.png"), b"picture");
    let file = dir.path().join("Edit.cutline");
    save(&db, &p, &file).unwrap();
    let text = fs::read_to_string(file.join("project.json")).unwrap();
    let real = fs::read_dir(file.join("Media")).unwrap().next().unwrap();
    let real = real.unwrap().file_name().into_string().unwrap();
    std::os::unix::fs::symlink("/etc/hosts", file.join("Media/link")).unwrap();
    let there = tempfile::tempdir().unwrap();
    let other = Store::open(there.path()).unwrap();
    for bad in ["../../a.png", "/etc/hosts", "link", "..", ""] {
        fs::write(file.join("project.json"), text.replace(&real, bad)).unwrap();
        package::adopt(&other, &file, package::read(&file).unwrap(), false).unwrap();
        assert!(other.source("art").is_err(), "{bad}");
    }
    fs::write(file.join("project.json"), "{}").unwrap();
    assert!(package::read(&file).is_err());
    let newer = text.replace("\"Format\": 1", "\"Format\": 2");
    fs::write(file.join("project.json"), newer).unwrap();
    assert!(package::read(&file).err().unwrap().contains("newer"));
}
#[test]
fn a_save_onto_a_full_drive_says_so() {
    let drive = Volume::new();
    let store = Store::open(drive.path()).unwrap();
    drive.fill(0);
    let text =
        r#"{"Id":"a","Name":"n","Width":2,"Height":2,"In":0,"Out":0,"Assets":[],"Clips":[]}"#;
    let project: Project = serde_json::from_str(text).unwrap();
    assert_eq!(store.save(&project).unwrap_err(), MAC_FULL);
}
