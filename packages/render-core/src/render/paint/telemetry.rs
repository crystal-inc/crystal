//! Per-frame `save_layer` tally + paint-kind attribution (observability, not a
//! render-correctness signal). Reset per frame by `wasm_api::render`.

use std::cell::Cell;

use skia_safe::{canvas::SaveLayerRec, Canvas, Paint};

use crate::scene::shape::Kind;

// ── Step 1b telemetry: save_layer counter ────────────────────────────────────
// A per-thread tally of how many `save_layer` calls the paint walk made this
// frame — the spike HUD reads it to surface group-composition cost (a high
// count means many isolated/flattened subtrees, the thing tiling is meant to
// keep cheap). Counts the D2 alpha-flatten layers, the D4 container-blend
// layers, AND the C.1 layer-blur layers (all routed through `tracked_save_layer`
// / the post-`push_layer_blurs` bump below). NOT a render correctness signal —
// purely observability, reset per frame by `wasm_api::render`.
thread_local! {
    static SAVE_LAYER_COUNT: Cell<u32> = const { Cell::new(0) };
}

/// Reset the per-frame `save_layer` tally to 0. Called by `wasm_api::render` at
/// frame start (before the tile walk) so the count reflects ONE frame's work.
pub fn reset_save_layer_count() {
    SAVE_LAYER_COUNT.with(|c| c.set(0));
}

/// Read the current per-frame `save_layer` tally (the HUD getter behind the
/// wasm `saved_layer_count` export).
pub fn save_layer_count() -> u32 {
    SAVE_LAYER_COUNT.with(|c| c.get())
}

/// Add `n` to the per-frame `save_layer` tally. `push_layer_blurs` returns its
/// pushed count so the blur layers fold into the same tally as the D2/D4 ones.
///
/// PHASE 8a.1: also folds the same `n` into `FrameMetrics.save_layers`, so the
/// generalized per-frame metrics carry the save-layer count without a second
/// counting site. The legacy `save_layer_count()` getter (behind the wasm
/// `saved_layer_count` export) stays the source of truth for the HUD; this keeps
/// the two in lockstep by construction.
#[inline]
pub(super) fn bump_save_layer_count(n: u32) {
    SAVE_LAYER_COUNT.with(|c| c.set(c.get().saturating_add(n)));
    crate::metrics::bump_save_layers(n);
}

/// Tally one painted node into the per-frame `PaintBreakdown` by its `Kind` — the
/// "what made this tile-paint expensive" attribution. Called once per node that
/// paints its body into a tile (so per-(node, tile), matching the cost).
#[inline]
pub(super) fn bump_paint_kind(kind: &Kind) {
    crate::metrics::with_paint(|p| {
        let c = match kind {
            Kind::Rect => &mut p.rect,
            Kind::Frame => &mut p.frame,
            Kind::Ellipse => &mut p.ellipse,
            Kind::Line => &mut p.line,
            Kind::Arrow => &mut p.arrow,
            // Polygon / star (task 4.3) paint through the path silhouette — they
            // attribute to the same `path` cost bucket (observability only).
            Kind::Path | Kind::Polygon | Kind::Star => &mut p.path,
            Kind::Slice => &mut p.slice,
            Kind::Section => &mut p.section,
            Kind::Image => &mut p.image,
            Kind::Instance => &mut p.instance,
            Kind::Text => &mut p.text,
            Kind::Group => &mut p.group,
        };
        *c = c.saturating_add(1);
    });
}

/// Push one tracked `save_layer` carrying `paint` (the telemetry counterpart of
/// a bare `canvas.save_layer`) — the D2 alpha-flatten and D4 container-blend
/// layers go through here so they're counted. Returns nothing; the caller pairs
/// it with a `canvas.restore()`.
#[inline]
pub(super) fn tracked_save_layer(canvas: &Canvas, paint: &Paint) {
    canvas.save_layer(&SaveLayerRec::default().paint(paint));
    bump_save_layer_count(1);
}

/// Preserve the current frame even if command recording unwinds. This scope
/// only owns the draw snapshot; pending input attribution belongs to render().
struct BodyMetricsGuard {
    frame: crate::metrics::FrameMetrics,
    layers: u32,
}
impl Drop for BodyMetricsGuard {
    fn drop(&mut self) {
        crate::metrics::with_metrics(|m| *m = self.frame);
        SAVE_LAYER_COUNT.with(|c| c.set(self.layers));
    }
}

/// Record preparation without adding it to the frame's draw tally. The caller
/// replays captured operation counters when these commands actually paint.
pub(super) fn capture_body_metrics<T>(
    draw: impl FnOnce() -> T,
) -> (T, crate::metrics::FrameMetrics) {
    let restore = BodyMetricsGuard {
        frame: crate::metrics::frame_metrics(),
        layers: save_layer_count(),
    };
    // reset_frame_metrics also consumes input work pending for the next render;
    // intrinsic recording must leave that attribution untouched.
    crate::metrics::with_metrics(|m| *m = Default::default());
    SAVE_LAYER_COUNT.with(|c| c.set(0));
    let out = draw();
    let captured = crate::metrics::frame_metrics();
    drop(restore);
    (out, captured)
}

#[cfg(test)]
mod retained_metrics_tests {
    use super::*;

    #[test]
    fn retained_body_capture_preserves_frame_and_pending_input_attribution() {
        crate::metrics::reset_frame_metrics();
        reset_save_layer_count();
        bump_save_layer_count(3);
        crate::metrics::with_metrics(|m| m.total_frame_us = 123);
        let frame = crate::metrics::frame_metrics();
        crate::metrics::record_pending_delta_apply_us(17);
        let (answer, captured) = capture_body_metrics(|| {
            bump_save_layer_count(2);
            bump_paint_kind(&Kind::Text);
            42
        });
        assert_eq!(answer, 42);
        assert_eq!(captured.save_layers, 2);
        assert_eq!(captured.paint.text, 1);
        assert_eq!(captured.total_frame_us, 0);
        assert_eq!(captured.delta_apply_us, 0);
        assert_eq!(crate::metrics::frame_metrics(), frame);
        assert_eq!(save_layer_count(), 3);
        crate::metrics::reset_frame_metrics();
        assert_eq!(crate::metrics::frame_metrics().delta_apply_us, 17);
        reset_save_layer_count();
    }

    #[test]
    fn retained_body_capture_restores_metrics_during_unwind() {
        crate::metrics::reset_frame_metrics();
        reset_save_layer_count();
        bump_save_layer_count(3);
        let frame = crate::metrics::frame_metrics();
        let result = std::panic::catch_unwind(|| {
            capture_body_metrics(|| {
                bump_save_layer_count(9);
                panic!("recording failed");
            })
        });
        assert!(result.is_err());
        assert_eq!(crate::metrics::frame_metrics(), frame);
        assert_eq!(save_layer_count(), 3);
        reset_save_layer_count();
    }
}
