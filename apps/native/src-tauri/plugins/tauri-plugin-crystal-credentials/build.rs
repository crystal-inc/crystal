const COMMANDS: &[&str] = &[
    "load_refresh_token",
    "save_refresh_token",
    "clear_refresh_token",
    "compare_exchange_refresh_token",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
