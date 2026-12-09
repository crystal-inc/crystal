// Export subsystem. `pdf` is the direct vector-PDF emitter (Task 5.3) — it walks
// the render-core scene mirror and emits a resolution-independent PDF via krilla,
// reusing the raster export's traversal + geometry helpers (no display-list wire).
pub(crate) mod framing;
pub mod pdf;
