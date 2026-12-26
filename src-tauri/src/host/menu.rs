use tauri::{
    menu::{Menu, MenuEvent, MenuItem},
    AppHandle, Emitter, Wry,
};
const UNDO: &str = "undo-edit";
const REDO: &str = "redo-edit";

/// The stock Edit menu claims Command-Z before the page can see it and only
/// undoes typing. Send both commands to the editor, which owns the history.
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    for item in menu.items()? {
        let Some(edit) = item.as_submenu() else {
            continue;
        };
        if edit.text()? == "Edit" {
            edit.remove_at(1)?;
            edit.remove_at(0)?;
            let undo = MenuItem::with_id(app, UNDO, "Undo", true, Some("CmdOrCtrl+Z"))?;
            let redo = MenuItem::with_id(app, REDO, "Redo", true, Some("CmdOrCtrl+Shift+Z"))?;
            edit.insert_items(&[&undo, &redo], 0)?;
        }
    }
    Ok(menu)
}
pub fn dispatch(app: &AppHandle, event: MenuEvent) {
    let command = match event.id().as_ref() {
        UNDO => "undo",
        REDO => "redo",
        _ => return,
    };
    let _ = app.emit_to("main", "edit-command", command);
}
