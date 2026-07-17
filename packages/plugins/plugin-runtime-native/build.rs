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
        "rquickjs = 0.12.1",
        "rquickjs_sys = 0.12.1",
        "quickjs_ng = 0.15.1",
        "quickjs_ng_commit = fd0a0210b7be00957751871e7e01b8291268fc29",
    ] {
        assert!(
            actual.lines().any(|line| line == required),
            "missing engine pin: {required}"
        );
    }
}
