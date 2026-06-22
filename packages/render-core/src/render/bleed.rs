// Margin-bleed scratch surface geometry (stage A1, infra).
//
// Node effects (blur / drop & inner shadow) are about to bake INTO the tile via
// a shared scratch surface instead of a per-element snapshot cache. A blur that
// touches a tile EDGE must sample real neighbor content past that edge — if it
// sampled blank, the blurred fringe would stop dead at the tile boundary and a
// visible seam would appear where two tiles meet. To avoid that, we paint the
// tile PLUS a margin of surrounding content into an oversized scratch surface,
// run the effect filter over the whole thing so the blur reads real pixels on
// every side, then copy back only the central tile-sized region. The margin is
// the "bleed": extra content drawn around the tile purely so edge-touching
// effects sample correctly.
//
// `EFFECT_BLEED_PX` is that per-side margin; `BLEED_SURFACE_PX` is the single
// reused scratch dimension — one tile plus a bleed margin on each of the two
// opposing sides (so `tile + 2 × bleed`).

use crate::tiles::grid::{Tile, TILE_SIZE};
use skia_safe::{
    canvas::SrcRectConstraint, Canvas, Color, FilterMode, Paint, Rect, SamplingOptions, Surface,
};

/// Per-side bleed margin, in device pixels: how far past a tile's edge the
/// scratch surface reaches so an edge-touching blur/shadow samples real
/// neighbor content rather than blank space (no tile-seam fringe).
pub const EFFECT_BLEED_PX: i32 = 128;

/// Edge length of the reused square scratch surface, in device pixels: one tile
/// (`TILE_SIZE`) plus an `EFFECT_BLEED_PX` margin on each of the two opposing
/// sides → 512 + 2 × 128 = 768.
pub const BLEED_SURFACE_PX: i32 = TILE_SIZE as i32 + 2 * EFFECT_BLEED_PX;

/// Bake one tile through the bleed scratch: run `paint_into` over a
/// (TILE_SIZE + 2·EFFECT_BLEED_PX)² surface pre-translated +EFFECT_BLEED_PX on each
/// axis, then copy the center TILE_SIZE² region into `tile_surface`. The margin gives
/// a tile-edge effect (blur/shadow) real neighbour content to sample → no seam. For
/// NON-effect content the center is byte-identical to a direct tile bake (integer
/// offset, nearest 1:1 copy).
///
/// TRANSFORM OWNERSHIP (A3b): the helper owns ONLY the +EFFECT_BLEED_PX device
/// translate (the bleed offset) and the clear — it does NOT apply the per-tile
/// `translate(-col·TILE_SIZE) ∘ scale(factor)` mapping. `paint_into` owns that: the
/// production closure is `paint_tile`, which `save()`s and composes its own tile
/// transform ON TOP of the bleed base (relative `translate`/`scale`, never
/// `set_matrix`). So the net CTM the closure draws under is
/// `T(+bleed) ∘ T(-col·TILE_SIZE, -row·TILE_SIZE) ∘ S(factor)` — the bleed-shifted
/// twin of a direct tile bake — without the helper double-applying the tile
/// transform. `tile` / `factor` are unused by the helper now (kept on the signature
/// so the call site reads as "bake THIS tile at THIS factor"); the `_` bindings make
/// that explicit.
pub fn bake_tile_with_bleed(
    scratch: &mut Surface,
    tile_surface: &mut Surface,
    tile: Tile,
    factor: f32,
    paint_into: impl FnOnce(&Canvas),
) {
    let _ = (tile, factor); // owned by `paint_into` (the tile transform), see doc above.

    {
        let canvas = scratch.canvas();
        // Drop any stale CTM first, then clear in identity space so the whole
        // scratch (including the bleed margin) starts transparent.
        canvas.reset_matrix();
        canvas.clear(Color::TRANSPARENT);
        // ONLY the +EFFECT_BLEED_PX device translate — the bleed base. `paint_into`
        // (`paint_tile`) composes its own per-tile transform on top of this, so the
        // helper must NOT pre-apply it (that would double-map → every golden breaks).
        canvas.translate((EFFECT_BLEED_PX as f32, EFFECT_BLEED_PX as f32));
        paint_into(canvas);
    }

    // Copy the center tile-sized region (skipping the bleed margin) into the tile.
    let img = scratch.image_snapshot();
    let src = Rect::from_xywh(
        EFFECT_BLEED_PX as f32,
        EFFECT_BLEED_PX as f32,
        TILE_SIZE,
        TILE_SIZE,
    );
    let dst = Rect::from_xywh(0.0, 0.0, TILE_SIZE, TILE_SIZE);
    tile_surface.canvas().draw_image_rect_with_sampling_options(
        &img,
        Some((&src, SrcRectConstraint::Strict)),
        dst,
        SamplingOptions::from(FilterMode::Nearest),
        &Paint::default(),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::surfaces;

    #[test]
    fn bleed_surface_is_tile_plus_two_margins() {
        assert_eq!(EFFECT_BLEED_PX, 128);
        assert_eq!(BLEED_SURFACE_PX, 768); // 512 tile + 2×128 margin
    }

    // Read a full 512² tile surface back as RGBA8888 bytes (deterministic raster).
    fn read_tile_bytes(surface: &mut Surface) -> Vec<u8> {
        let size = TILE_SIZE as i32;
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (size, size),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let row_bytes = (size as usize) * 4;
        let mut bytes = vec![0u8; row_bytes * size as usize];
        assert!(image.read_pixels(
            &info,
            &mut bytes,
            row_bytes,
            (0, 0),
            skia_safe::image::CachingHint::Allow,
        ));
        bytes
    }

    // Paint one solid opaque red rect in world space — non-effect content.
    fn paint_red_rect(canvas: &Canvas) {
        let mut paint = Paint::default();
        paint.set_color(Color::RED);
        canvas.draw_rect(Rect::from_xywh(40.0, 40.0, 200.0, 200.0), &paint);
    }

    // Direct bake: the transform a direct tile bake uses, into a 512² tile surface.
    fn direct_tile(tile: Tile, factor: f32) -> Vec<u8> {
        let (col, row) = tile;
        let size = TILE_SIZE as i32;
        let mut surface = surfaces::raster_n32_premul((size, size)).expect("direct tile surface");
        {
            let canvas = surface.canvas();
            canvas.clear(Color::TRANSPARENT);
            canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
            canvas.scale((factor, factor));
            paint_red_rect(canvas);
        }
        read_tile_bytes(&mut surface)
    }

    // Bleed bake: through the 768² scratch → 512² tile via `bake_tile_with_bleed`.
    // A3b: the helper owns ONLY the +bleed offset; the closure owns the per-tile
    // transform (mirroring `paint_tile`, which `save()`s + composes its tile
    // translate/scale on top of the bleed base). So the closure here applies the
    // SAME `translate(-col·TILE_SIZE) ∘ scale(factor)` a direct tile bake uses.
    fn bleed_tile(tile: Tile, factor: f32) -> Vec<u8> {
        let (col, row) = tile;
        let size = TILE_SIZE as i32;
        let mut scratch =
            surfaces::raster_n32_premul((BLEED_SURFACE_PX, BLEED_SURFACE_PX)).expect("scratch");
        let mut tile_surface =
            surfaces::raster_n32_premul((size, size)).expect("bleed tile surface");
        bake_tile_with_bleed(&mut scratch, &mut tile_surface, tile, factor, |canvas| {
            canvas.save();
            canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
            canvas.scale((factor, factor));
            paint_red_rect(canvas);
            canvas.restore();
        });
        read_tile_bytes(&mut tile_surface)
    }

    #[test]
    fn bleed_center_extract_byte_identical_to_direct_bake() {
        // Origin tile: net transform reduces to identity here.
        assert_eq!(direct_tile((0, 0), 1.0), bleed_tile((0, 0), 1.0));
        // Non-origin tile: exercises the per-tile translate.
        assert_eq!(direct_tile((1, 1), 1.0), bleed_tile((1, 1), 1.0));
    }
}
