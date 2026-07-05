// Entrypoint for the emscripten glue; unused on native.
// KEY: wasm_api is declared in the BINARY crate (pattern from rust-skia/wasm-example) —
// a bin that does not reference its lib does NOT link it, so the #[no_mangle] exports
// from lib.rs would be stripped from the .wasm (symptom: "Module._init_gl is not a
// function" in spike #0a). The module file (src/wasm_api.rs) is added in task A.3;
// under a native build this cfg is false, so the missing file is not an error.
#[cfg(target_os = "emscripten")]
mod wasm_api;

fn main() {}
