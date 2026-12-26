use super::infrastructure::*;
use crate::shared::Project;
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
