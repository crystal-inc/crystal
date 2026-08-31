const COMMANDS: &[&str] = &["begin", "append", "finish"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
