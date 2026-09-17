//! Where a rendered frame lands. The render loop calls `begin_frame` before
//! `RenderState::render` and `end_frame` after — the ONLY per-frame platform
//! seam. Two implementors:
//!   * `OffscreenTarget` (here) — renders into the persistent screen surface
//!     `RenderState` already holds; `end_frame` flushes the context. Used by the
//!     tests and any bench-style headless driver.
//!   * `LayerTarget` (Task 8, `platform::metal`) — swaps a fresh `CAMetalLayer`
//!     drawable in via `RenderState::swap_screen` each `begin_frame` and presents
//!     it in `end_frame`.
//!
//! The trait is deliberately NOT `Send`: the target is constructed ON the render
//! thread inside the builder closure (a CAMetalLayer-holding target is !Send).
//! Only the BUILDER closure crosses the thread boundary (it is `Send + 'static`).

use skia_safe::gpu::DirectContext;

use crate::render::RenderState;

/// Per-frame surface lifecycle. See the module doc for the two implementors.
pub trait FrameTarget {
    /// Prepare the frame. Return `false` to skip it (e.g. no drawable available
    /// this instant); the loop then answers read-backs off the current content
    /// rather than spin. `OffscreenTarget` always returns `true`.
    fn begin_frame(&mut self, ctx: &mut DirectContext, state: &mut RenderState) -> bool;

    /// Finish the frame — flush the GPU work and (on-screen) present the drawable.
    fn end_frame(&mut self, ctx: &mut DirectContext);

    /// Finish a Full frame and call `presented` ONLY after it is actually shown
    /// on screen. Offscreen/default targets deliberately cannot issue this proof.
    fn end_frame_observed(
        &mut self,
        ctx: &mut DirectContext,
        _presented: super::PresentedFrameCallback,
    ) {
        self.end_frame(ctx);
    }
}

/// Render into the persistent screen surface `RenderState` holds. `begin_frame`
/// is a no-op (the surface is already current); `end_frame` submits the recorded
/// GPU work. This is the tests' and the bench's target.
pub struct OffscreenTarget;

#[cfg(all(feature = "metal", any(target_os = "macos", target_os = "ios")))]
impl OffscreenTarget {
    /// Build the one render-core-owned offscreen Metal target recipe.
    pub fn build_metal(width: i32, height: i32) -> Option<super::BuiltTarget> {
        if width <= 0 || height <= 0 {
            return None;
        }
        let mut metal = crate::platform::metal::make_context()?;
        let screen = crate::platform::metal::offscreen_surface(&mut metal.skia, width, height)?;
        Some(super::BuiltTarget {
            ctx: metal.skia,
            screen,
            target: Box::new(Self),
            resize: Box::new(crate::platform::metal::offscreen_surface),
        })
    }
}

impl FrameTarget for OffscreenTarget {
    fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
        true
    }

    fn end_frame(&mut self, ctx: &mut DirectContext) {
        ctx.flush_and_submit();
    }
}
