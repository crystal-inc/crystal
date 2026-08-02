#[allow(dead_code)]
#[path = "../build.rs"]
mod build_script;

use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn scratch(name: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!(
        "render-core-{name}-{}-{suffix}",
        std::process::id()
    ))
}

#[test]
fn compiled_identity_is_lowercase_sha256_and_ignores_native_override() {
    let id = render_core::renderer_build_id();
    assert_eq!(id.len(), 64);
    assert!(id
        .bytes()
        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)));
    assert_ne!(
        id,
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    );
}

#[test]
fn manifest_is_sorted_deterministic_and_binds_content_and_environment() {
    let inputs = vec![
        build_script::ManifestEntry::new("z", b"last"),
        build_script::ManifestEntry::new("a", b"first"),
    ];
    let reversed = vec![inputs[1].clone(), inputs[0].clone()];
    let env = vec![("target", "aarch64-apple-darwin"), ("profile", "debug")];
    let first = build_script::hash_manifest(&inputs, &env);
    assert_eq!(first, build_script::hash_manifest(&reversed, &env));
    assert_eq!(first.len(), 64);
    assert_ne!(
        first,
        build_script::hash_manifest(&inputs, &[("target", "other")])
    );
    assert_ne!(
        first,
        build_script::hash_manifest(&[build_script::ManifestEntry::new("a", b"changed")], &env),
    );
}

#[test]
fn active_consumer_lock_is_stable_across_checkout_paths_and_fail_closed_for_metal() {
    let left = scratch("left");
    let right = scratch("right");
    for root in [&left, &right] {
        fs::create_dir_all(root.join("packages/render-core/src/text/text_fonts")).unwrap();
        fs::create_dir_all(root.join("apps/native/src-tauri")).unwrap();
        fs::write(
            root.join("packages/render-core/Cargo.toml"),
            "dependency = 1\n",
        )
        .unwrap();
        fs::write(root.join("packages/render-core/Cargo.lock"), "locked = 1\n").unwrap();
        fs::write(root.join("packages/render-core/build.rs"), "fn main() {}\n").unwrap();
        fs::write(
            root.join("packages/render-core/src/lib.rs"),
            "pub fn x() {}\n",
        )
        .unwrap();
        fs::write(
            root.join("packages/render-core/src/text/text_fonts/Inter-Regular.ttf"),
            b"fixture-font-v1",
        )
        .unwrap();
        fs::write(
            root.join("apps/native/src-tauri/Cargo.lock"),
            "active = 1\n",
        )
        .unwrap();
    }
    let environment = build_script::NativeEnvironment::fixture();
    let left_id =
        build_script::native_manifest_id(&left.join("packages/render-core"), true, &environment)
            .unwrap();
    let right_id =
        build_script::native_manifest_id(&right.join("packages/render-core"), true, &environment)
            .unwrap();
    assert_eq!(left_id, right_id);
    fs::write(
        right.join("apps/native/src-tauri/Cargo.lock"),
        "active = 2\n",
    )
    .unwrap();
    assert_ne!(
        left_id,
        build_script::native_manifest_id(&right.join("packages/render-core"), true, &environment)
            .unwrap(),
    );
    fs::write(
        right.join("apps/native/src-tauri/Cargo.lock"),
        "active = 1\n",
    )
    .unwrap();
    fs::write(
        right.join("packages/render-core/src/text/text_fonts/Inter-Regular.ttf"),
        b"fixture-font-v2",
    )
    .unwrap();
    assert_ne!(
        left_id,
        build_script::native_manifest_id(&right.join("packages/render-core"), true, &environment)
            .unwrap(),
        "changing compiled include_bytes font input must advance native identity",
    );
    fs::remove_file(right.join("apps/native/src-tauri/Cargo.lock")).unwrap();
    assert_eq!(
        build_script::native_manifest_id(&right.join("packages/render-core"), true, &environment)
            .unwrap_err(),
        "render-core build identity: active native consumer lock is unavailable",
    );
    let _ = fs::remove_dir_all(left);
    let _ = fs::remove_dir_all(right);
}
