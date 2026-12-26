#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod host;
mod modules;
mod shared;
fn main() {
    // An agent starts this same program to talk to the open editor.
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == host::agent::HELPER) {
        let done = args.next().map(|p| host::agent::relay(p.as_ref()));
        std::process::exit(i32::from(!matches!(done, Some(Ok(())))));
    }
    host::run()
}
