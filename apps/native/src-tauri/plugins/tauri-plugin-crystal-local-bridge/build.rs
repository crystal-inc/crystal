const COMMANDS: &[&str] = &[
    "local_bridge_start",
    "local_bridge_stop",
    "local_bridge_issue_pairing_code",
    "local_bridge_send",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
