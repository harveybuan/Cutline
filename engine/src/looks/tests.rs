use super::*;
use filmcraft_project::EffectInstance;

const SWAP: &str = "LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n";

fn folder(name: &str) -> PathBuf {
    let at = std::env::temp_dir().join(format!("cutline-looks-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&at);
    std::fs::create_dir_all(&at).unwrap();
    at
}
fn put(path: PathBuf, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}
fn fresh() -> EffectInstance {
    find_effect(GRADING).unwrap().instance()
}
/// Look through the places and list them, as the engine does.
fn list(library: &mut Library, roots: Vec<Root>) -> Value {
    let places = library.places(roots);
    library.take(places.scan(), places.turn);
    library.list(&places.roots)
}
fn of<'a>(list: &'a Value, name: &str) -> &'a Value {
    let mut looks = list["looks"].as_array().unwrap().iter();
    looks
        .find(|l| l["name"] == name)
        .unwrap_or_else(|| panic!("no {name}"))
}

#[test]
fn a_folder_is_listed_with_its_places_and_remembered() {
    let at = folder("listed");
    let (home, luts) = (at.join("home"), at.join("My LUTs"));
    put(luts.join("Night/Blue.cube"), SWAP);
    put(luts.join("Camera/Sony S-Log3.cube"), SWAP);
    put(luts.join(".hidden/No.cube"), SWAP);
    put(luts.join("Notes.txt"), "no look");
    std::os::unix::fs::symlink("/", luts.join("everything")).unwrap();
    let mut library = Library::at(Some(home.clone()));
    library.change_folder(&json!({"add": luts})).unwrap();
    library.change_folder(&json!({"add": luts})).unwrap();
    let all = list(&mut library, Vec::new());
    assert_eq!(all["folders"].as_array().unwrap().len(), 1);
    let blue = of(&all, "Blue");
    assert_eq!(
        (&blue["folder"], &blue["slot"]),
        (&json!("My LUTs / Night"), &json!("look"))
    );
    assert_eq!(of(&all, "Sony S-Log3")["slot"], "camera");
    let files = all["looks"].as_array().unwrap().iter();
    assert_eq!(files.filter(|l| l["kind"] == "file").count(), 2);

    library.favour(&json!({"id": blue["id"]})).unwrap();
    let mut again = Library::at(Some(home));
    let all = list(&mut again, Vec::new());
    assert_eq!(of(&all, "Blue")["favourite"], true);
    // A drive that was taken out: the folder stays on the list and says so.
    std::fs::remove_dir_all(&luts).unwrap();
    let all = list(&mut again, Vec::new());
    assert_eq!(all["folders"][0]["missing"], true);
    let id = all["folders"][0]["id"].clone();
    again.change_folder(&json!({"remove": id})).unwrap();
    assert!(
        list(&mut again, Vec::new())["folders"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(again.change_folder(&json!({"add": "relative"})).is_err());
}
#[test]
fn a_collection_is_listed_by_its_corrections() {
    let at = folder("several");
    let one = |id: &str| {
        format!(
            "<ColorCorrection id=\"{id}\"><SATNode><Saturation>0</Saturation></SATNode></ColorCorrection>"
        )
    };
    put(
        at.join("Day 1.ccc"),
        &format!("<C>{}{}</C>", one("A001"), one("A002")),
    );
    put(at.join("Broken.cdl"), "<C>");
    let root = Root {
        label: "Set".into(),
        path: at,
        own: true,
    };
    let mut library = Library::at(None);
    let all = list(&mut library, vec![root]);
    let second = of(&all, "Day 1: A002")["id"].as_str().unwrap().to_owned();
    assert!(library.find(&second).unwrap().ready().is_ok());
    // A broken file is listed, and says why when it is wanted.
    let broken = of(&all, "Broken")["id"].as_str().unwrap().to_owned();
    assert!(library.find(&broken).unwrap().ready().is_err());
}
#[test]
fn camera_tables_are_told_from_looks() {
    for place in [
        "DaVinci Resolve/Sony/SLog3SGamut3.CineToLC-709.cube",
        "Adobe/Technical/Alexa_Default_LogC2Rec709.cube",
        "x/ARRI LogC to Rec.709.cube",
        "x/Panasonic V-Log to 709.cube",
        "x/Canon_C-Log3_BT709.cube",
    ] {
        assert_eq!(slot_of(place), Slot::Camera, "{place}");
    }
    for place in [
        "DaVinci Resolve/Film Looks/Cineon Log Kodak 2383 D65.cube",
        "Adobe/Creative/SL Blue Cold.look",
        "x/Catalogue.cube",
        "x/My vlog/Warm.cube",
        "x/Analog Dream.cube",
    ] {
        assert_eq!(slot_of(place), Slot::Look, "{place}");
    }
}
#[test]
fn a_table_is_kept_once_and_outlives_its_file() {
    let at = folder("kept");
    let file = at.join("Swap.cube");
    put(file.clone(), SWAP);
    let look = of_file(
        &Root {
            label: "L".into(),
            path: at,
            own: true,
        },
        &file,
    )
    .remove(0);
    let ready = look.ready().unwrap();
    std::fs::remove_file(file).unwrap();
    let mut p = Project::new("t");
    let e = with_look(&fresh(), &ready, Slot::Look, false, &mut p);
    let again = with_look(&e, &ready, Slot::Camera, false, &mut p);
    assert_eq!(p.luts.len(), 1);
    assert_eq!(again.params["input_lut"].value, e.params["look_lut"].value);
    let mut image = Image::new(1, 1);
    image.px = vec![1., 0., 0., 1.];
    draw_effect(&mut image, &e, &context(&p, Tick::ZERO));
    assert!(image.px[0] < 0.01 && image.px[2] > 0.99, "{:?}", image.px);
    assert!(look.ready().is_err());
}
#[test]
fn a_grade_takes_its_tables_to_another_project_and_leaves_masks() {
    let at = folder("grade");
    let mut from = Project::new("from");
    let table = keep_table(&mut from, "Swap", "cube", &SWAP.into());
    let mut e = fresh();
    set(&mut e, "look_lut", ParamValue::Text(table));
    set(&mut e, "exposure", ParamValue::Float(0.5));
    let mut value = grade::write("Mine", &e, &from, Tick::ZERO);
    value["values"]["a_new_value"] = json!({"Float": 1.0});
    value["values"]["contrast"] = json!({"Text": "not a number"});
    let file = at.join("one.json");
    put(file.clone(), &value.to_string());
    assert_eq!(grade::name(&file).unwrap(), "Mine");

    let mut to = Project::new("to");
    to.next_id = 900;
    let mut onto = fresh();
    onto.masks
        .push(filmcraft_project::Mask::new("M", Default::default()));
    set(&mut onto, "saturation", ParamValue::Float(20.));
    let e = with_look(
        &onto,
        &Ready::Grade(grade::read(&file).unwrap()),
        Slot::Look,
        false,
        &mut to,
    );
    assert_eq!(e.masks.len(), 1);
    assert_eq!(e.params["exposure"].value, ParamValue::Float(0.5));
    assert_eq!(
        e.params["saturation"].value,
        fresh().params["saturation"].value
    );
    assert_eq!(e.params["contrast"].value, fresh().params["contrast"].value);
    assert!(!e.params.contains_key("a_new_value"));
    assert_eq!(
        e.params["look_lut"].value,
        ParamValue::Text(format!("lib:{}", to.luts[0].id))
    );
    put(file.clone(), "{}");
    assert!(grade::read(&file).is_err());
}
#[test]
fn flat_footage_is_told_from_an_ordinary_picture() {
    let picture = |low: f32, high: f32, colour: f32| {
        let mut image = Image::new(20, 20);
        for (i, p) in image.px.chunks_exact_mut(4).enumerate() {
            let v = low + (high - low) * i as f32 / 399.;
            let c = [v + colour, v, v - colour];
            let linear = c.map(|v| filmcraft_color::srgb_to_linear(v.clamp(0., 1.)));
            p.copy_from_slice(&[linear[0], linear[1], linear[2], 1.]);
        }
        is_flat(&image)
    };
    assert!(picture(0.25, 0.6, 0.03));
    assert!(!picture(0., 1., 0.03));
    assert!(!picture(0.25, 0.6, 0.2));
    assert!(!picture(0.4, 0.42, 0.));
}
#[test]
fn a_slow_scan_does_not_bring_back_what_a_later_one_lost() {
    let at = folder("slow");
    put(at.join("One.cube"), SWAP);
    let mut library = Library::at(None);
    library.folders = vec![at];
    let early = library.places(Vec::new());
    let found = early.scan();
    library.folders.clear();
    let late = library.places(Vec::new());
    library.take(late.scan(), late.turn);
    library.take(found, early.turn);
    assert!(library.looks.values().all(|l| l.name != "One"));
}
#[test]
fn folders_with_one_name_are_told_apart() {
    let at = folder("twins");
    let (a, b) = (at.join("a/LUTs"), at.join("b/LUTs"));
    put(a.join("One.cube"), SWAP);
    put(b.join("Two.cube"), SWAP);
    let mut library = Library::at(None);
    library.folders = vec![a, b];
    let all = list(&mut library, Vec::new());
    assert_eq!(of(&all, "One")["folder"], "LUTs");
    assert_eq!(of(&all, "Two")["folder"], "LUTs (2)");
}
#[test]
fn a_collection_in_another_order_is_noticed() {
    let at = folder("order");
    let one = |id: &str, n: u8| {
        format!(
            "<ColorCorrection id=\"{id}\"><SATNode><Saturation>{n}</Saturation></SATNode></ColorCorrection>"
        )
    };
    let file = at.join("Day.ccc");
    put(
        file.clone(),
        &format!("<C>{}{}</C>", one("A", 0), one("B", 1)),
    );
    let root = Root {
        label: "L".into(),
        path: at,
        own: true,
    };
    let first = of_file(&root, &file).remove(0);
    assert!(first.ready().is_ok());
    put(file, &format!("<C>{}{}</C>", one("B", 1), one("A", 0)));
    assert!(first.ready().is_err());
}
#[test]
fn saves_at_the_same_time_leave_a_whole_file() {
    let file = folder("saves").join("one.json");
    std::thread::scope(|s| {
        for n in 0..8 {
            let file = &file;
            s.spawn(move || {
                write_whole(file, &json!({"n": n, "much": "x".repeat(200_000)})).unwrap()
            });
        }
    });
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(serde_json::from_str::<Value>(&text).unwrap()["n"].is_number());
    assert_eq!(names_in(file.parent().unwrap()).len(), 1);
}
