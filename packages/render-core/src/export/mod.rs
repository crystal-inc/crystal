// Export subsystem. `pdf` is the direct vector-PDF emitter (Task 5.3). It walks
// the render-core scene mirror and emits a resolution-independent PDF via krilla,
// reusing the raster export's traversal + geometry helpers (no display-list wire).
pub(crate) mod framing;
pub mod pdf;

#[cfg(feature = "blood")]
pub(crate) mod blood;
