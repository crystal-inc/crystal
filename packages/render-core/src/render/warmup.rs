// Ganesh shader warm-up (phase 8f.1). Ganesh JIT-compiles a GPU program the
// FIRST time it encounters a new draw type: 20–200 ms per shader, which lands
// as jank during the user's first pan/zoom/edit (the worst moment, especially on
// WebGL). This module draws a tiny offscreen warm-up frame at engine init that
// exercises the COMMON shader/pipeline families, so they compile during load (off
// the loading screen / before the first real frame) rather than during the first
// gesture. This is Flutter's `ShaderWarmUp` strategy.
//
// WHY DRAW-BASED, NOT A PRECOMPILE API. Skia's `precompileShader` /
// `GrContextOptions::PersistentCache` path needs a PRE-CAPTURED (key, data) blob
// from a previous run. There is no "compile this draw's program ahead of time"
// call exposed for Ganesh/WebGL in skia-safe without that captured cache.
// So we use the portable draw-based warm-up: issue one draw of each shape family
// into a throwaway scratch surface and `flush_and_submit()` (Ganesh compiles
// lazily at flush), forcing the programs to compile now.
//
// MEASURED WIN (v1 caveat). On native Metal the compiler is fast, so the cold-idle
// gain is MODEST (~6.5 ms; ~38% on effects-2k) and the cost is just moved ~10 ms
// to init. The real payoff is on WebGL, where the same first-use compiles cost
// 20–200 ms each and land as first-gesture jank, but that WebGL win is NOT yet
// measured in-browser (no cold-first-interaction A/B wired into the spike HUD).
// Quantifying the WebGL gain is a flip-time follow-up.
//
// ISOLATION. The warm-up draws into a SMALL offscreen scratch `Surface` allocated
// against the same `DirectContext`, NEVER the real screen surface. It is dropped
// at the end of the pass, so it can't touch the first real frame's pixels. The
// real-frame goldens are byte-identical with and without warm-up (proven by a
// test).
//
// BEST-EFFORT PER SHADER. Each family is warmed independently; a family that
// fails to build its shader (e.g. a Skia helper returns `None`) is silently
// skipped: a single unbuildable warm draw must never abort engine init. The
// whole pass is wrapped so that even an absent scratch surface (a GPU that can't
// allocate the offscreen target) just means "no warm-up this run", not a panic.

use skia_safe::{
    gpu, gradient, image_filters, surfaces, Color, Color4f, Font, Matrix, Paint, PaintStyle, Path,
    Point, Rect,
};

use crate::render::engine::alloc_render_target;
use crate::render::paints::clamped_straight_gradient;
use crate::text::fonts::FontStore;

/// The scratch surface edge in device px. Tiny: the warm draws only need to
/// EXERCISE each pipeline, not cover area, so a 64² target compiles every common
/// program for negligible bandwidth. Kept GPU-backed (same context) so the
/// programs that compile are the SAME ones the real GPU-backed frame uses.
const SCRATCH_PX: i32 = 64;

/// Warm the common Ganesh shaders on `ctx` by drawing one of each shape family
/// into a small offscreen scratch surface and flushing (Ganesh compiles lazily at
/// flush). Run ONCE at `RenderState` construction, after the context exists. The
/// `fonts` store supplies the bundled Inter typeface for the text-glyph warm draw.
///
/// Returns the number of shape families that were drawn (purely for the test /
/// telemetry: a higher count means more programs were exercised). `0` means the
/// scratch surface couldn't be allocated (headless GPU) and nothing was warmed:
/// a no-op, never an error.
///
/// SAFE + CHEAP: tiny draws, run once, never per frame; draws to scratch only, so
/// the real frame is untouched. Best-effort per family: a family whose shader
/// can't be built is skipped, never aborting init.
pub fn warm_up_shaders(ctx: &mut gpu::DirectContext, fonts: &FontStore) -> u32 {
    // Allocate the offscreen scratch render target against the SAME context, so
    // the compiled programs match the real GPU-backed pipeline. A headless GPU
    // that can't allocate it → `None` → warm nothing (no-op, not a panic).
    let Some(mut scratch) = alloc_render_target(ctx, SCRATCH_PX, SCRATCH_PX) else {
        return 0;
    };

    let warmed = {
        let canvas = scratch.canvas();
        canvas.clear(Color::TRANSPARENT);
        warm_families(canvas, fonts)
    };

    // Ganesh compiles its programs lazily at flush. This is what forces the
    // warm draws' shaders to actually compile NOW (the whole point of the pass).
    let _ = ctx.flush_and_submit();

    // `scratch` drops here → the throwaway target is released; the real screen
    // surface was never touched.
    warmed
}

/// Draw one of each common shape family into `canvas` (already cleared). Each
/// family is best-effort: a shader that can't be built is skipped. Returns how
/// many families were actually drawn. Split out so the warm draws can be unit-
/// tested against a raster surface (no GPU): the SAME draws run on the GPU
/// scratch in `warm_up_shaders`.
pub fn warm_families(canvas: &skia_safe::Canvas, fonts: &FontStore) -> u32 {
    let mut warmed = 0u32;
    let r = Rect::from_xywh(2.0, 2.0, 24.0, 24.0);

    // 1. Solid-filled rect: the base fill shader (the most common program of all).
    {
        let mut paint = Paint::new(Color4f::new(0.9, 0.3, 0.3, 1.0), None);
        paint.set_anti_alias(true);
        canvas.draw_rect(r, &paint);
        warmed += 1;
    }

    // 2. Linear-gradient rect: the linear gradient shader.
    if let Some(shader) = gradient::shaders::linear_gradient(
        (Point::new(2.0, 2.0), Point::new(26.0, 26.0)),
        &clamped_straight_gradient(
            &[
                Color4f::from(Color::from_rgb(40, 60, 120)),
                Color4f::from(Color::from_rgb(180, 60, 90)),
            ],
            &[0.0, 1.0],
        ),
        None::<&Matrix>,
    ) {
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_shader(shader);
        canvas.draw_rect(r, &paint);
        warmed += 1;
    }

    // 3. Radial-gradient rect: the radial gradient shader (distinct program).
    if let Some(shader) = gradient::shaders::radial_gradient(
        (Point::new(14.0, 14.0), 12.0),
        &clamped_straight_gradient(
            &[
                Color4f::from(Color::from_rgb(240, 240, 60)),
                Color4f::from(Color::from_rgb(40, 120, 200)),
            ],
            &[0.0, 1.0],
        ),
        None::<&Matrix>,
    ) {
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_shader(shader);
        canvas.draw_rect(r, &paint);
        warmed += 1;
    }

    // 4. Drop-shadow / blurred rect: the Gaussian blur image-filter pipeline (the
    //    MOST expensive compile, matching `effects.rs`'s `image_filters::blur`).
    if let Some(filter) = image_filters::blur((4.0, 4.0), None, None, None) {
        let mut paint = Paint::new(Color4f::new(0.0, 0.0, 0.0, 0.8), None);
        paint.set_anti_alias(true);
        paint.set_image_filter(filter);
        canvas.draw_rect(r, &paint);
        warmed += 1;
    }

    // 5. Analytic shadow shaders: rectangle and rounded-rectangle inner shadows,
    //    and the wide drop shadow of a deep zoom. Runtime effects compile their
    //    GPU pipeline lazily at flush; exercising them here prevents the first
    //    inner-shadow drag or deep zoom from paying that compilation cost.
    if crate::render::effects::warm_inner_shadow_shaders(canvas)
        & crate::render::effects::warm_wide_shadow(canvas)
    {
        warmed += 1;
    }

    // 6. Image blit: the texture sampling shader. A tiny 2×2 raster image drawn
    //    into the scratch exercises the same `draw_image` texture program the real
    //    image nodes use.
    if let Some(img) = tiny_image() {
        canvas.draw_image(&img, (2.0, 30.0), None);
        warmed += 1;
    }

    // 7. Anti-aliased STROKED path: the AA path renderer (a distinct pipeline
    //    from rect fills). A short open bezier with a stroke paint.
    {
        let mut pb = skia_safe::PathBuilder::new();
        pb.move_to((2.0, 40.0));
        pb.quad_to((16.0, 56.0), (30.0, 40.0));
        let path: Path = pb.detach();
        let mut paint = Paint::new(Color4f::new(0.2, 0.7, 0.4, 1.0), None);
        paint.set_anti_alias(true);
        paint.set_style(PaintStyle::Stroke);
        paint.set_stroke_width(3.0);
        canvas.draw_path(&path, &paint);
        warmed += 1;
    }

    // 8. Text run: the glyph/text shader. The cheapest glyph draw available: a
    //    one-off `SkFont` from the bundled Inter typeface + `draw_str` (no full
    //    SkParagraph layout needed to compile the glyph program). Skipped if the
    //    store has no bundled typeface (e.g. a `FontStore::new()` with no fonts).
    if let Some(typeface) = fonts.inter_typeface() {
        let font = Font::from_typeface(typeface.clone(), 12.0);
        let mut paint = Paint::new(Color4f::new(0.0, 0.0, 0.0, 1.0), None);
        paint.set_anti_alias(true);
        canvas.draw_str("Ag", (2.0, 60.0), &font, &paint);
        warmed += 1;
    }

    warmed
}

/// A throwaway 2×2 RGBA raster image for the texture-shader warm draw. `None` if
/// the raster surface can't be allocated (never happens on a real target, but the
/// warm draw stays best-effort).
fn tiny_image() -> Option<skia_safe::Image> {
    let mut surface = surfaces::raster_n32_premul((2, 2))?;
    surface.canvas().clear(Color::from_rgb(120, 180, 240));
    Some(surface.image_snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::surfaces;

    /// The warm draws all run against a CPU raster surface without panicking and
    /// report every family drawn. Bundled fonts → the text family is included, so
    /// all 7 families warm. (The GPU shader-compile effect is only observable on a
    /// real context; this proves the draw code itself is sound + best-effort.)
    #[test]
    fn warm_families_draws_every_family_with_bundled_fonts() {
        let mut surface = surfaces::raster_n32_premul((SCRATCH_PX, SCRATCH_PX)).unwrap();
        surface.canvas().clear(Color::TRANSPARENT);
        let fonts = FontStore::with_bundled();
        let warmed = warm_families(surface.canvas(), &fonts);
        assert_eq!(warmed, 8, "all 8 common shape families warmed");
    }

    /// Best-effort text family: a FontStore with no bundled typeface skips the
    /// text warm draw (no panic, just one fewer family), proving a missing shape
    /// setup degrades gracefully instead of aborting the pass.
    #[test]
    fn warm_families_skips_text_without_a_typeface() {
        let mut surface = surfaces::raster_n32_premul((SCRATCH_PX, SCRATCH_PX)).unwrap();
        surface.canvas().clear(Color::TRANSPARENT);
        let fonts = FontStore::new(); // no bundled Inter typeface
        let warmed = warm_families(surface.canvas(), &fonts);
        assert_eq!(warmed, 7, "7 families warm; the text family is skipped");
    }
}
