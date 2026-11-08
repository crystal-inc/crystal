// Prevents an additional console window on Windows in release. DO NOT REMOVE.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "macos")]
    let _native_crash = crystal_native_lib::initialize_native_crash();
    crystal_native_lib::run();
}
