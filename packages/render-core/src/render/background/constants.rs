//! Rust-owned implementation constants for the canvas background passes.

/// Dot-grid world spacing (the grid's base unit, world px).
pub(super) const DOT_SPACING: f32 = 1.0;
/// Dot radius in CSS px (multiplied by DPR at draw time).
pub(super) const DOT_RADIUS_PX: f32 = 1.0;
/// Below this on-screen dot spacing (CSS px), the LOD fold doubles the grid step.
pub(super) const DOT_LOD_THRESHOLD: f32 = 24.0;
/// Below this on-screen dot spacing (CSS px), the dot grid is hidden.
pub(super) const DOT_MIN_SPACING: f32 = 4.0;
/// Scale at which the pixel grid is fully present.
pub(super) const PIXEL_GRID_FULL: f32 = 5.0;
/// Width, in scale units, of the pixel-grid fade-in band.
pub(super) const PIXEL_GRID_FADE_SPAN: f32 = 1.0;
/// Scale at which the dot grid begins fading out.
pub(super) const DOT_FADE_START: f32 = 4.0;
/// Scale at which the dot grid is fully faded out.
pub(super) const DOT_FADE_END: f32 = 5.0;
/// Pixel-grid line alpha at full presence.
pub(super) const PIXEL_GRID_MAX_ALPHA: f32 = 0.15;
/// Hairline width in CSS px (multiplied by DPR at draw time).
pub(super) const HAIRLINE_PX: f32 = 1.0;
