const COMMANDS: &[&str] = &["capabilities", "perform", "release_all"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
