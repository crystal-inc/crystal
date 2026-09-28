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

use crate::tiles::grid::TILE_SIZE;
use skia_safe::{
    canvas::SrcRectConstraint, BlendMode, Canvas, Color, FilterMode, Paint, Rect, SamplingOptions,
    Surface,
};

/// The historical fixed per-side bleed margin, in device pixels — now the MID
/// bucket of the adaptive ladder (see `bleed_bucket_for`). Kept as the default
/// the correctness probes (phantom / unit tests) bake with.
pub const EFFECT_BLEED_PX: i32 = 128;

/// Edge length of the 128-bucket scratch surface, in device pixels: one tile
/// (`TILE_SIZE`) plus an `EFFECT_BLEED_PX` margin on each of the two opposing
/// sides → 512 + 2 × 128 = 768.
pub const BLEED_SURFACE_PX: i32 = TILE_SIZE as i32 + 2 * EFFECT_BLEED_PX;

/// ADAPTIVE BLEED (audit BLOK 4 / P1). Only the BLUR kinds actually sample the
/// scratch's rendered pixels — a layer blur's `save_layer` wraps the painted
/// subtree, and a background blur's backdrop filter reads what is beneath it —
/// drop/inner shadows are GEOMETRIC image filters Skia evaluates from the
/// path, so they land correctly however far the geometry sits outside the
/// scratch (pinned by `far_reaching_shadow_tail_paints_past_the_tile_boundary`).
/// The per-tile margin therefore has to cover the largest blur SAMPLE extent:
/// the visible 3σ tail plus the source's own 3σ access radius, or 6σ =
/// 3·radius in device px, among the nodes whose subtree touches the tile:
///
///   * `0` — no layer blur in reach → paint STRAIGHT into the tile surface
///     (no scratch, no copy-back; the overwhelmingly common tile).
///   * `64 / 128` — the smallest bucket covering the need; one lazily
///     allocated scratch per bucket. Need > 128 CLAMPS to 128 (the historical
///     fixed margin): a layer blur whose 6σ sample extent exceeds 128 device px
///     may still seam faintly at a tile edge — the pre-adaptive status quo,
///     accepted v1 limit. A 256 bucket (1024² scratch) was measured TWICE and
///     REJECTED both times — the second run (2026-07-04) with a properly
///     POOLED third slot, which EXPLAINED the once-mysterious cliff: the cost
///     is the QUADRATIC painted-area growth, not a Skia anomaly. The padded
///     relevant re-query at margin 256 paints (512+2·256)²/(512+2·128)² ≈
///     1.78× the pixels of the 128 scratch — content paint AND the blur pass
///     both scale with that area, compounding on dense scenes (heavy-mixed
///     ZOOM: 2.7× per-tile, Δp95 +61% on effects-2k). All that buys is a
///     faint seam fix for blurs whose 6σ exceeds 128 device px — where the
///     tile is one smear anyway, so the clamp stays.
pub const BLEED_BUCKETS: [i32; 2] = [64, 128];

/// The smallest bleed bucket covering `need_px` (a layer-blur sample extent in
/// device px): `0` when no blur is in reach, else 64/128/256 (clamped).
///
/// SUB-DEVICE-PIXEL GATE: a need below one device pixel cannot produce a
/// visible seam, and returning a bucket for it is actively harmful — the walk
/// pad is `bucket / factor` WORLD units, so at deep zoom-out (factor 0.02) a
/// 64-bucket pad balloons to thousands of world units and every tile's
/// relevant set becomes the whole scene (a measured 7× tile-paint blow-up on
/// heavy-mixed).
pub fn bleed_bucket_for(need_px: f32) -> i32 {
    if need_px < 1.0 {
        return 0;
    }
    for bucket in BLEED_BUCKETS {
        if need_px <= bucket as f32 {
            return bucket;
        }
    }
    BLEED_BUCKETS[BLEED_BUCKETS.len() - 1]
}

/// Scratch surface edge for a non-zero `bucket`: tile + a margin per side.
pub fn bleed_surface_px(bucket: i32) -> i32 {
    TILE_SIZE as i32 + 2 * bucket
}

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
/// transform.
pub fn bake_tile_with_bleed(
    scratch: &mut Surface,
    tile_surface: &mut Surface,
    margin_px: i32,
    paint_into: impl FnOnce(&Canvas),
) {
    bake_region_with_bleed(scratch, margin_px, 1, 1, paint_into, |_, _, image, src| {
        copy_bleed_cell(image, src, tile_surface)
    });
}

/// Bake one rectangular tile group through one shared bleed scratch, then hand
/// every TILE_SIZE² cell to the caller. This is the single ownership point for
/// scratch clear/transform/slicing, used by both ordinary 1×1 tiles and 2×2
/// metatiles so their pixel semantics cannot drift.
pub fn bake_region_with_bleed(
    scratch: &mut Surface,
    margin_px: i32,
    tiles_w: u32,
    tiles_h: u32,
    paint_into: impl FnOnce(&Canvas),
    copy_cell: impl FnMut(u32, u32, &skia_safe::Image, Rect),
) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileBleed,
    );

    prepare_region_with_bleed(scratch, margin_px, true);
    paint_into(scratch.canvas());

    copy_region_with_bleed(scratch, margin_px, tiles_w, tiles_h, copy_cell);
}

/// Reset the scratch transform to the bleed origin. The first slice clears the
/// whole surface; resumable slices preserve its pixels and only restore the base
/// matrix before appending more authored-order roots.
pub(crate) fn prepare_region_with_bleed(scratch: &mut Surface, margin_px: i32, clear: bool) {
    let canvas = scratch.canvas();
    canvas.reset_matrix();
    if clear {
        canvas.clear(Color::TRANSPARENT);
    }
    // ONLY the +margin device translate — the bleed base. Region painting
    // composes its own tile transform on top, so applying it here would map twice.
    canvas.translate((margin_px as f32, margin_px as f32));
}

/// Publish every completed cell from a region scratch. Keeping publication out
/// of the slice loop means an unfinished multi-frame bake can never expose a
/// mixture of old and new cells.
pub(crate) fn copy_region_with_bleed(
    scratch: &mut Surface,
    margin_px: i32,
    tiles_w: u32,
    tiles_h: u32,
    mut copy_cell: impl FnMut(u32, u32, &skia_safe::Image, Rect),
) {
    // Copy every tile-sized cell (skipping the outer bleed margin).
    #[cfg(debug_assertions)]
    let _slice_scope = (tiles_w > 1 || tiles_h > 1).then(|| {
        crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::MetatileSlice,
        )
    });
    let img = scratch.image_snapshot();
    for col in 0..tiles_w {
        for row in 0..tiles_h {
            let src = Rect::from_xywh(
                margin_px as f32 + col as f32 * TILE_SIZE,
                margin_px as f32 + row as f32 * TILE_SIZE,
                TILE_SIZE,
                TILE_SIZE,
            );
            copy_cell(col, row, &img, src);
        }
    }
}

/// Replace one cached tile with one TILE_SIZE² source cell from a freshly
/// painted bleed image. `Src` overwrites transparent pixels as well as color.
pub fn copy_bleed_cell(image: &skia_safe::Image, src: Rect, tile_surface: &mut Surface) {
    let dst = Rect::from_xywh(0.0, 0.0, TILE_SIZE, TILE_SIZE);
    // REPLACE the tile with the freshly-baked center — a `Src` blend overwrites
    // EVERY destination pixel, INCLUDING the regions the new content leaves
    // transparent. The old direct `paint_tile` cleared the tile at the start of
    // every bake; routing the bake through the scratch (A3b) moved that clear to the
    // SCRATCH and lost it for the tile, so a REUSED tile surface (the cache-HIT
    // in-place re-bake a drag/pan does every frame) retained pixels from the
    // previous bake under the now-transparent regions — the drag-trail ("ślad") bug.
    // `Src` restores "the bake fully owns the tile" in ONE op (no separate clear +
    // source-over). On a FRESH/transparent tile (every golden + the byte-identical
    // test) `Src` and `SrcOver` produce identical pixels, so goldens are unchanged.
    let mut copy_paint = Paint::default();
    copy_paint.set_blend_mode(BlendMode::Src);
    tile_surface.canvas().draw_image_rect_with_sampling_options(
        image,
        Some((&src, SrcRectConstraint::Strict)),
        dst,
        SamplingOptions::from(FilterMode::Nearest),
        &copy_paint,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::grid::Tile;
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
        bake_tile_with_bleed(&mut scratch, &mut tile_surface, EFFECT_BLEED_PX, |canvas| {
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

    // Read one pixel (RGBA) from a tile surface at device (x, y).
    fn pixel_at(surface: &mut Surface, x: i32, y: i32) -> (u8, u8, u8, u8) {
        let bytes = read_tile_bytes(surface);
        let i = (y as usize * TILE_SIZE as usize + x as usize) * 4;
        (bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])
    }

    /// THE DRAG-TRAIL REGRESSION (the live "ślad" bug). A cached tile that is
    /// re-baked IN PLACE (the drag/pan case: `paint_one_tile`'s cache-HIT path
    /// reuses the resident surface WITHOUT clearing it) must not retain pixels from
    /// the PREVIOUS bake. `bake_tile_with_bleed` copies the center extract onto the
    /// tile surface with a source-over `draw_image_rect`; if it doesn't clear the
    /// tile first, a region the new content no longer covers keeps the old opaque
    /// pixels → a trail. The byte-identical test above misses this because it uses a
    /// FRESH tile surface each call; production reuses pooled surfaces across frames.
    ///
    /// Bake FULL-tile RED, then re-bake a SMALL BLUE rect into the SAME surface. A
    /// pixel that was RED but is OUTSIDE the blue rect must now be TRANSPARENT, not
    /// still RED. Fails with the missing clear (proves the root cause).
    #[test]
    fn in_place_rebake_does_not_leave_a_trail() {
        let mut scratch =
            surfaces::raster_n32_premul((BLEED_SURFACE_PX, BLEED_SURFACE_PX)).expect("scratch");
        let mut tile = surfaces::raster_n32_premul((TILE_SIZE as i32, TILE_SIZE as i32))
            .expect("tile surface");

        // Bake 1: fill the whole tile RED (a node fully covering this tile).
        bake_tile_with_bleed(&mut scratch, &mut tile, EFFECT_BLEED_PX, |canvas| {
            let mut p = Paint::default();
            p.set_color(Color::RED);
            canvas.draw_rect(Rect::from_xywh(0.0, 0.0, TILE_SIZE, TILE_SIZE), &p);
        });
        assert_eq!(
            pixel_at(&mut tile, 400, 400).0,
            255,
            "bake 1 must paint RED"
        );

        // Bake 2 (in-place re-bake of the SAME surface): a SMALL blue rect in the
        // top-left only (the node moved away from (400,400)).
        bake_tile_with_bleed(&mut scratch, &mut tile, EFFECT_BLEED_PX, |canvas| {
            let mut p = Paint::default();
            p.set_color(Color::BLUE);
            canvas.draw_rect(Rect::from_xywh(0.0, 0.0, 80.0, 80.0), &p);
        });

        // (400,400) is OUTSIDE the new blue rect → it must be TRANSPARENT now, NOT
        // the leftover RED from bake 1. A non-zero alpha here is the trail.
        let (r, _g, _b, a) = pixel_at(&mut tile, 400, 400);
        assert_eq!(
            a, 0,
            "in-place re-bake left a trail: device (400,400) retained alpha={a} (r={r}) from \
             the previous bake — `bake_tile_with_bleed` must clear the tile surface before \
             compositing the center extract (the clear the direct `paint_tile` path had)."
        );
    }
}
