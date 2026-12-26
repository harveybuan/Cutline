use super::Result;
use std::path::Path;

#[cfg(target_os = "macos")]
pub(super) fn draw(
    path: &Path,
    text: &str,
    rgb: u32,
    size: u32,
    canvas: (u32, u32),
    center: (f64, f64),
) -> Result<()> {
    use std::ffi::{c_char, CString};
    unsafe extern "C" {
        fn cutline_render_title(
            path: *const c_char,
            text: *const c_char,
            rgb: u32,
            size: u32,
            width: u32,
            height: u32,
            x: f64,
            y: f64,
        ) -> i32;
    }
    let path = CString::new(path.to_str().ok_or("Invalid temporary path.")?)
        .map_err(|_| "Invalid temporary path.")?;
    let text = CString::new(text).map_err(|_| "A title contains a null character.")?;
    // SAFETY: both UTF-8 strings are terminated and live through this call.
    // The AppKit adapter copies them, retains no pointers, and returns a C int.
    let ok = unsafe {
        cutline_render_title(
            path.as_ptr(),
            text.as_ptr(),
            rgb,
            size,
            canvas.0,
            canvas.1,
            center.0,
            center.1,
        )
    };
    if ok == 0 {
        Err("Could not draw a title.".into())
    } else {
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
pub(super) fn draw(_: &Path, _: &str, _: u32, _: u32, _: (u32, u32), _: (f64, f64)) -> Result<()> {
    Err("Title export requires macOS.".into())
}
