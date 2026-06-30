//! `Viewport` — the camera state the paint + compose steps read. A cross-cutting
//! render-layer type (the paint walk, tiling, chrome, background, effects, the wasm
//! compose step all read it), so it lives on its own rather than inside the paint walk.

/// Viewport state the paint + compose steps read. Pan (`tx`, `ty`) is in WORLD
/// units; `scale` is the zoom factor; `dpr` the device-pixel ratio; `surface_w`
/// / `surface_h` the backing surface size in device pixels.
///
/// NOTE: `paint_tile` uses ONLY `scale` + `dpr` (the device factor) — pan is
/// deliberately absent from the per-tile transform so a cached tile stays valid
/// across pans. Pan is consumed by the compose/blit step in `wasm_api`.
#[derive(Clone, Copy, Debug)]
pub struct Viewport {
    /// Pan translation in WORLD units (applied at compose/blit time, not here).
    pub tx: f32,
    /// Pan translation in WORLD units.
    pub ty: f32,
    /// Zoom factor (world → screen scale before dpr).
    pub scale: f32,
    /// Device-pixel ratio.
    pub dpr: f32,
    /// Backing surface width in device pixels.
    pub surface_w: f32,
    /// Backing surface height in device pixels.
    pub surface_h: f32,
}

impl Viewport {
    /// The world→device scale factor (`scale × dpr`). Both the tile grid and the
    /// per-tile paint transform use this; pan is separate.
    pub fn factor(&self) -> f32 {
        self.scale * self.dpr
    }
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 0.0,
            surface_h: 0.0,
        }
    }
}
