#![cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]

use std::{collections::BTreeMap, fs, path::Path};
use tauri::{
    ipc::{Origin, RuntimeAuthority},
    utils::{
        acl::{capability::Capability, manifest::Manifest, resolved::Resolved},
        platform::Target,
    },
};

fn authority() -> RuntimeAuthority {
    let out = Path::new(env!("OUT_DIR"));
    let manifests: BTreeMap<String, Manifest> =
        serde_json::from_str(&fs::read_to_string(out.join("acl-manifests.json")).unwrap()).unwrap();
    let capabilities: BTreeMap<String, Capability> =
        serde_json::from_str(&fs::read_to_string(out.join("capabilities.json")).unwrap()).unwrap();
    let resolved = Resolved::resolve(&manifests, capabilities, Target::MacOS).unwrap();
    RuntimeAuthority::new(manifests, resolved)
}

#[test]
fn trusted_product_can_boot_and_use_native_rendering_and_services() {
    let authority = authority();
    for command in [
        "host_platform",
        "native_crash_set_identity",
        "native_crash_set_privacy_policy",
        "sync_web_content_diagnostic",
        "report_page_state",
        "native_crash_pending",
        "native_crash_upload",
        "native_crash_health",
        "hold_background_work",
        "release_background_work",
        "frame_commit",
        "offer_camera_presentation",
        "sync_camera_gesture",
        "read_screen_still",
        "register_font",
        "register_asset",
        "register_animation_clip",
        "register_resources",
        "create_canvas_output",
        "browser_create",
        "browser_update_view",
        "browser_navigate",
        "browser_back",
        "browser_forward",
        "browser_reload",
        "browser_stop",
        "browser_focus",
        "browser_close",
        "browser_list_external_apps",
        "browser_open_external_app",
        "browser_resolve_host",
        "capture_session_open",
        "capture_session_close",
        "local_ai_browser_response",
        "local_project_create",
        "local_code_project",
        "local_ai_file",
        "local_ai_user_mcp_servers",
        "local_ai_user_mcp_preferences",
        "local_ai_connect_user_mcp",
        "pick_file_entries",
        "read_clipboard_file_entries",
        "read_clipboard_html",
        "describe_dropped_file_entries",
        "local_ai_status",
        "local_ai_setup_issues",
        "local_ai_retry_setup",
        "local_ai_resume_setup",
        "local_agent_rpc",
        "local_agent_rpc_cancel",
        "local_agent_document",
        "local_agent_document_open",
        "local_agent_document_subscribe",
        "local_agent_editor_response",
        "local_agent_editor_diagnostic",
        "local_mcp_start",
        "local_mcp_authorize_host",
        "local_mcp_setup_state",
        "local_mcp_inspect_clients",
        "local_mcp_observed_clients",
        "local_mcp_apply_setup",
        "local_mcp_disconnect_client",
        "detached_renderer_create_session",
        "detached_renderer_register_program",
        "plugin_artifact_store_read",
    ] {
        assert!(
            authority
                .resolve_access(command, "main", "main", &Origin::Local)
                .is_some(),
            "trusted product cannot invoke {command}"
        );
    }
}

#[test]
fn product_commands_remain_unavailable_to_remote_and_embedded_webviews() {
    let authority = authority();
    for command in [
        "host_platform",
        "native_crash_set_identity",
        "native_crash_set_privacy_policy",
        "sync_web_content_diagnostic",
        "report_page_state",
        "native_crash_pending",
        "native_crash_upload",
        "native_crash_health",
        "hold_background_work",
        "release_background_work",
        "offer_camera_presentation",
        "sync_camera_gesture",
        "read_screen_still",
        "register_asset",
        "register_animation_clip",
        "register_resources",
        "local_mcp_start",
        "local_mcp_authorize_host",
        "local_mcp_setup_state",
        "local_mcp_inspect_clients",
        "local_mcp_observed_clients",
        "local_mcp_apply_setup",
        "local_mcp_disconnect_client",
        "local_library_io",
        "local_code_project",
        "local_ai_file",
        "local_ai_user_mcp_servers",
        "local_ai_user_mcp_preferences",
        "local_ai_connect_user_mcp",
        "pick_file_entries",
        "read_clipboard_file_entries",
        "read_clipboard_html",
        "describe_dropped_file_entries",
        "local_agent_rpc",
        "local_agent_document",
        "local_agent_document_open",
        "local_agent_editor_response",
        "local_agent_editor_diagnostic",
        "capture_session_open",
        "capture_session_close",
        "browser_create",
        "browser_update_view",
        "browser_navigate",
        "browser_back",
        "browser_forward",
        "browser_reload",
        "browser_stop",
        "browser_focus",
        "browser_close",
        "browser_list_external_apps",
        "browser_open_external_app",
    ] {
        assert!(
            authority
                .resolve_access(command, "main", "browser", &Origin::Local)
                .is_none(),
            "embedded webview can invoke {command}"
        );
        assert!(
            authority
                .resolve_access(
                    command,
                    "main",
                    "main",
                    &Origin::Remote {
                        url: "https://example.test/".parse().unwrap()
                    }
                )
                .is_none(),
            "remote page can invoke {command}"
        );
    }
}

#[test]
fn library_commands_keep_their_trusted_product_grant_without_test_or_unknown_commands() {
    let authority = authority();
    for command in [
        "local_library_verify_account",
        "local_library_open",
        "local_library_io",
        "local_close_arm",
        "local_close_progress",
        "local_close_abandon",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_some());
    }
    for command in ["local_library_test_crash_now", "unregistered_command"] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}
