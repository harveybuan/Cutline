#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod host;
mod modules;
mod shared;
fn main() {
    host::run()
}
