const COMMANDS: &[&str] = &[
    "runtime_identity",
    "capabilities",
    "perform",
    "release_all",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
