use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
    AppHandle, Emitter, Wry,
};
const UNDO: &str = "undo-edit";
const REDO: &str = "redo-edit";
const FILE: [(&str, &str, &str); 3] = [
    ("open", "Open Project…", "CmdOrCtrl+O"),
    ("save", "Save Project", "CmdOrCtrl+S"),
    ("save-as", "Save Project As…", "CmdOrCtrl+Shift+S"),
];

/// The stock Edit menu claims Command-Z before the page can see it and only
/// undoes typing. Send both commands to the editor, which owns the history.
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    for item in menu.items()? {
        let Some(sub) = item.as_submenu() else {
            continue;
        };
        if sub.text()? == "File" {
            sub.insert(&PredefinedMenuItem::separator(app)?, 0)?;
            for (id, label, keys) in FILE.iter().rev() {
                sub.insert(&MenuItem::with_id(app, *id, label, true, Some(*keys))?, 0)?;
            }
        }
        if sub.text()? == "Edit" {
            sub.remove_at(1)?;
            sub.remove_at(0)?;
            let undo = MenuItem::with_id(app, UNDO, "Undo", true, Some("CmdOrCtrl+Z"))?;
            let redo = MenuItem::with_id(app, REDO, "Redo", true, Some("CmdOrCtrl+Shift+Z"))?;
            sub.insert_items(&[&undo, &redo], 0)?;
        }
    }
    Ok(menu)
}
pub fn dispatch(app: &AppHandle, event: MenuEvent) {
    if let Some((id, ..)) = FILE.iter().find(|f| event.id() == f.0) {
        let _ = app.emit_to("main", "file-command", id);
        return;
    }
    let command = match event.id().as_ref() {
        UNDO => "undo",
        REDO => "redo",
        _ => return,
    };
    let _ = app.emit_to("main", "edit-command", command);
}
