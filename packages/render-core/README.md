# @repo/render-core

Read-only Rust render core for renderer-v2 (Skia via `skia-safe`/Ganesh). Consumes
binary scene deltas from the TS shell; builds to WASM (web, via Emscripten/WebGL) and
native (Metal). Crate skeleton — full architecture lands in later tasks (README is
expanded in task A.4).
