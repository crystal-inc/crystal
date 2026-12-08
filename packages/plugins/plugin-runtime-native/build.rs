use std::{env, fs, path::Path};

const EXPECTED_ENGINE_LOCK: &str = include_str!("ENGINE.lock");

fn main() {
    println!("cargo:rerun-if-changed=ENGINE.lock");
    let path =
        Path::new(&env::var("CARGO_MANIFEST_DIR").expect("manifest dir")).join("ENGINE.lock");
    let actual = fs::read_to_string(path).expect("ENGINE.lock must be readable");
    assert_eq!(
        actual, EXPECTED_ENGINE_LOCK,
        "ENGINE.lock changed during the build"
    );
    for required in [
        "schema = 1",
        "rquickjs = 0.15.0",
        "rquickjs_sys = 0.15.0",
        "quickjs_ng = 0.18.0",
        "quickjs_ng_commit = d06a85c11f3cb8827be25414bcfe14eca40faf4e",
    ] {
        assert!(
            actual.lines().any(|line| line == required),
            "missing engine pin: {required}"
        );
    }
}
