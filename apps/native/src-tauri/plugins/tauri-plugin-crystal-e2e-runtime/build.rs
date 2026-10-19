const COMMANDS: &[&str] = &[
    "runtime_identity",
    "capabilities",
    "activate_main_window",
    "perform",
    "begin_held",
    "release_all",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
