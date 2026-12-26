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
