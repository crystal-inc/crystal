// Test/image-comparison helpers. Always public so the golden integration tests
// can reach it as `render_core::testing::assert_image_close`. Only depends on
// skia-safe (always present), so it compiles in every build configuration.
pub mod testing;

// Binary delta-boundary layout (TS writer ↔ Rust reader), generated from
// schema/delta-v2.json. See scripts/generate-delta-layout.ts.
pub mod delta;

// Cross-runtime causal-profiler trace contract, generated from
// schema/profiler-trace-v2.json.
pub mod trace;

// Rust scene mirror: flat shape pool + delta apply (reader half of the
// renderer-v2 delta boundary).
pub mod scene;

// Tile grid: bidirectional tile↔shape mapping + invalidation (the spatial core
// of the renderer-v2 perf hypothesis — tiling + culling + cache).
pub mod tiles;

// Render loop: the timesliced frame scheduler (Full/Partial) over scheduled
// tiles, with an injectable clock. The real Skia paint plugs in at D.5.
pub mod render;

// Text subsystem: the font registry (emscripten-safe TypefaceFontProvider path)
// every text-layout call resolves against. Layout + the doc mirror land later.
pub mod text;

// Per-frame measurement counters (phase 8a.1): the measurement harness the
// render loop bumps at its work sites and the export/bench reads once per frame.
pub mod metrics;

// Opt-in development diagnostics are absent from production artifacts.
#[cfg(debug_assertions)]
pub mod diagnostics;

// VRAM budget (phase 8b.1): the absolute GPU-memory byte ceiling, the Skia-LRU
// backstop that enforces it, and the tile-pool sub-budget derived from it.
pub mod budget;
// Per-thread recycled buffers for per-tile work.
pub(crate) mod scratch;
pub mod resource_budget;

// Per-platform surface/context creation (the ONLY place platform code lives).
// The `metal` submodule is compiled behind the `metal` feature on Apple targets.
pub mod platform;

// Native driver: the render thread owning `RenderState` behind an
// export-mirroring channel (the native analog of `wasm_api`). Gated to the
// native Metal build — it must NOT leak into the featureless or emscripten
// builds: it drives render OFF the input thread via std threads (the native
// model), which the single-threaded emscripten target neither has nor wants.
// The module itself is platform-agnostic over the `FrameTarget` trait — it does
// NOT import `platform::metal`; the concrete Metal target is supplied by the
// caller (apps/native).
#[cfg(all(feature = "metal", not(target_os = "emscripten")))]
pub mod native_api;

// Export subsystem (Task 5.3): the direct vector-PDF emitter walks the scene
// mirror + reuses the raster export's geometry helpers to emit a PDF via krilla.
// Plain `pub mod` (not cfg(test)) so it also compiles for
// wasm32-unknown-emscripten — the emscripten check keeps krilla building there.
pub mod export;

/// Deterministic identity of the compiled render-core artifact.
pub fn renderer_build_id() -> &'static str {
    env!("RENDER_CORE_COMPILED_BUILD_ID")
}

pub fn raster_smoke() -> Vec<u8> {
    use skia_safe::{surfaces, Color, Paint, Rect};
    let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
    let canvas = surface.canvas();
    canvas.clear(Color::WHITE);
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgb(255, 0, 0));
    canvas.draw_rect(Rect::from_xywh(8.0, 8.0, 48.0, 48.0), &paint);
    let image = surface.image_snapshot();
    let data = image
        .encode(None, skia_safe::EncodedImageFormat::PNG, None)
        .expect("png");
    data.as_bytes().to_vec()
}

#[cfg(test)]
mod tests {
    #[test]
    fn raster_smoke_produces_png() {
        let png = super::raster_smoke();
        assert_eq!(&png[1..4], b"PNG");
    }
}
