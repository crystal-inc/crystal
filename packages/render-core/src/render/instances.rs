// Instance rendering (C.7, spec §14.5): a component instance paints a SNAPSHOT
// of its active variant's subtree, rendered ONCE to an offscreen SkSurface and
// shared across every instance of that variant.
//
// TS parity source: `packages/renderer/src/rendering/InstanceRenderer.ts`.
//   * snapshot — `generateTexture({ target: variantShape.container, resolution: 1 })`
//     (InstanceRenderer.ts:99-102): the variant subtree is rasterized to ONE
//     texture per variant, cached and shared across instances of that variant.
//   * placement — `new Sprite(texture)` added to the instance's childContainer
//     at its DEFAULT position (0,0) and DEFAULT scale 1 (InstanceRenderer.ts:
//     123-133): the variant image is drawn at the instance's ORIGIN, at the
//     variant's NATURAL size — NOT stretched to the instance box. The instance's
//     own world matrix (already on the canvas) carries placement, so the variant
//     content shows top-left-aligned inside the instance, 1:1.
//   * invalidation — the variant texture is regenerated when the variant OR any
//     descendant is dirty (InstanceRenderer.ts:66-80). The wasm_api cache mirrors
//     this: a touched variant subtree drops the cached Surface so the next render
//     pre-pass re-snapshots.
//
// RESOLUTION / CAP DECISION (matches TS `resolution: 1`): the snapshot is baked
// at a device factor of 1.0 — one snapshot pixel per variant LOCAL unit. This
// is the SAME blur-at-zoom tradeoff PixiJS has today (the snapshot does not
// re-bake per zoom step; an instance zoomed in shows the variant content
// upscaled/blurry). A crisper, zoom-stepped re-bake (like the C.4/effect cache
// ladder) is deferred — v1 keeps parity with the current renderer. Each
// snapshot surface dimension is capped at `MAX_SNAPSHOT_PX` (2048) so a
// pathologically large variant can't blow the GPU texture budget; an oversized
// variant is snapshotted at the cap and drawn scaled (documented v1 edge).
//
// DECODE/CTX OWNERSHIP — like `render/images.rs`, the per-tile DRAW here never
// builds a surface: it takes an already-rendered `Option<&Image>` (None → paint
// nothing). The `wasm_api` layer owns the `InstanceCache` and the snapshot
// pre-pass (which DOES need a surface factory — GPU on the device, raster in
// tests), threading a read-only `InstanceProvider` into the paint walk. This
// keeps the per-tile draw pure + unit-testable without the cache/ctx.
//
// COORDINATE SPACE: like every other body painter, the DRAW works in LOCAL space
// `(0, 0)` — the canvas matrix already carries the instance's world placement.

use std::collections::HashSet;

use skia_safe::{Canvas, Image, Matrix, Paint, Rect, SamplingOptions};

use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

/// The largest snapshot surface dimension (device px). A variant larger than
/// this in either axis is snapshotted at the cap and drawn scaled — a v1 edge,
/// not a correctness gap (the GPU texture-pool cap is 4096²; 2048 leaves head-
/// room and matches the effect-cache ceiling philosophy).
pub const MAX_SNAPSHOT_PX: i32 = 2048;

/// A read-only lookup from an interned variant id to its rendered subtree
/// snapshot. The `wasm_api` layer implements it over its `InstanceCache`
/// (snapshot-on-first-paint pre-pass); the unit tests implement it over a tiny
/// in-memory map. Threaded into the paint walk so a `Kind::Instance` node can
/// resolve its variant image without the renderer ever owning the cache.
pub trait InstanceProvider {
    /// The rendered snapshot for `variant_id`, or `None` when the variant has no
    /// snapshot (missing/unserializable variant, or a snapshot that failed to
    /// allocate) — the caller then paints nothing.
    fn variant_snapshot(&self, variant_id: u32) -> Option<&Image>;
}

/// An `InstanceProvider` with no snapshots — every lookup misses. Used by
/// paint-walk callers (and tests) that never reference an instance, so they
/// always get nothing. Cheaper than threading an empty map.
pub struct EmptyInstanceProvider;

impl InstanceProvider for EmptyInstanceProvider {
    fn variant_snapshot(&self, _variant_id: u32) -> Option<&Image> {
        None
    }
}

/// Linear sampling for the variant snapshot. The snapshot is baked at factor 1
/// (resolution: 1, see the module note), so a zoomed-in instance upscales it —
/// linear keeps that upscale smooth rather than blocky. No mipmaps: the snapshot
/// is regenerated on content change, never pre-mipped (it's an intermediate, not
/// a long-lived asset).
fn snapshot_sampling() -> SamplingOptions {
    SamplingOptions::default()
}

/// Draw an instance node's body in LOCAL space: the variant snapshot at the
/// instance ORIGIN, at the snapshot's natural size (TS parity — Sprite at (0,0),
/// scale 1; NOT stretched to the instance box). `None` → paint nothing (a
/// missing/unresolved variant; an instance whose variant left the serializable
/// scene). `world_opacity` is the accumulated ancestor opacity, folded into the
/// snapshot's alpha exactly like fills/strokes/images.
pub fn draw_instance(
    canvas: &Canvas,
    variant_snapshot: Option<&Image>,
    world_opacity: f32,
) {
    let Some(image) = variant_snapshot else {
        return; // no snapshot → the instance paints nothing (no placeholder)
    };

    let dst = Rect::from_wh(image.width() as f32, image.height() as f32);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_alpha_f(world_opacity);
    canvas.draw_image_rect_with_sampling_options(
        image,
        None,
        dst,
        snapshot_sampling(),
        &paint,
    );
}

/// The base matrix that renders a variant subtree into a snapshot surface so the
/// variant's BODY lands at local `(0, 0, w, h)`. Cancels the variant's own
/// stored `(x, y)` so its `local_matrix` (`T(x+w/2,…)·R·F·T(-w/2,…)`) composes
/// down to a center-pivot placement at `(w/2, h/2)` — i.e. the variant fills the
/// surface's top-left box, and its descendants ride along in their relative
/// positions. The snapshot is baked at device factor `factor` (capped scale,
/// see `snapshot_factor`).
pub fn snapshot_base_matrix(variant_x: f32, variant_y: f32, factor: f32) -> Matrix {
    Matrix::scale((factor, factor)) * Matrix::translate((-variant_x, -variant_y))
}

/// The device factor (and the resulting surface size) for snapshotting a variant
/// of LOCAL size `(w, h)`. Factor is 1.0 (resolution: 1, TS parity) unless the
/// variant exceeds `MAX_SNAPSHOT_PX` in either axis, in which case it's scaled
/// down uniformly to fit the cap. Returns `(factor, surface_w, surface_h)`;
/// `None` when the variant box is degenerate (≤ 0 in either axis) — nothing to
/// snapshot.
pub fn snapshot_factor(w: f32, h: f32) -> Option<(f32, i32, i32)> {
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let cap = MAX_SNAPSHOT_PX as f32;
    let factor = (cap / w).min(cap / h).min(1.0);
    let surface_w = (w * factor).ceil().max(1.0) as i32;
    let surface_h = (h * factor).ceil().max(1.0) as i32;
    Some((factor, surface_w, surface_h))
}

/// The set of variant ids referenced by every `Kind::Instance` node in `pool`
/// (C.7). This is the cache key set the snapshot pre-pass bakes — distinct
/// instances pointing at the SAME variant collapse to ONE id, so one snapshot is
/// shared across them (TS parity: one texture per variant). Ctx-agnostic so the
/// `wasm_api` snapshot pre-pass and unit tests share the same collection logic.
pub fn referenced_variant_ids(pool: &ShapesPool) -> HashSet<u32> {
    pool.ids()
        .filter_map(|id| pool.get(id))
        .filter(|s| matches!(s.kind, Kind::Instance))
        .filter_map(|s| s.instance_variant)
        .collect()
}

/// The set of cached variant ids whose snapshot is invalidated by a change to
/// any id in `touched` (C.7). A snapshot is stale when the variant itself OR any
/// descendant changed — so for each touched id, walk its ancestor chain (self →
/// root) and collect every id along the way; the intersection with the live
/// cache keys is what the caller drops. A hop cap guards malformed parent
/// cycles. A touched id absent from the pool (a removal) still contributes
/// ITSELF (so a removed variant's own entry drops) — its surviving ancestors are
/// walked from the pool. Ctx-agnostic twin of `wasm_api::invalidate_instance_caches`.
pub fn invalidated_variant_ids(pool: &ShapesPool, touched: &[u32]) -> HashSet<u32> {
    const MAX_HOPS: usize = 1024;
    let mut out = HashSet::new();
    for &start in touched {
        out.insert(start); // a removed id contributes itself even when gone
        let mut cur = start;
        let mut hops = 0;
        while hops < MAX_HOPS {
            let Some(shape) = pool.get(cur) else {
                break;
            };
            out.insert(cur);
            if shape.parent == 0 {
                break;
            }
            cur = shape.parent;
            hops += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;
    use skia_safe::{surfaces, Color, Surface};

    fn paint_to_surface(
        surf_w: i32,
        surf_h: i32,
        image: Option<&Image>,
        world_opacity: f32,
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((surf_w, surf_h)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        draw_instance(surface.canvas(), image, world_opacity);
        surface
    }

    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    fn assert_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(d <= tol, "{ctx}: channel {i} got {got:?} want {want:?}");
        }
    }

    /// A solid `w`×`h` snapshot of one RGB color (stands in for a rendered
    /// variant subtree).
    fn solid_snapshot(w: i32, h: i32, color: Color) -> Image {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster snapshot");
        surface.canvas().clear(color);
        surface.image_snapshot()
    }

    #[test]
    fn instance_paints_the_variant_snapshot_at_the_origin() {
        // A 60×40 green snapshot drawn into a larger 100×100 surface lands at the
        // ORIGIN at its NATURAL size — pixels inside [0,60)×[0,40) are green, and
        // a pixel outside that box (but inside the surface) stays the white clear
        // (NOT stretched to fill the surface). TS parity: Sprite at (0,0) scale 1.
        let snap = solid_snapshot(60, 40, Color::from_rgb(0, 200, 0));
        let mut surface = paint_to_surface(100, 100, Some(&snap), 1.0);
        assert_close(read_px(&mut surface, 30, 20), [0, 200, 0, 255], 4, "snapshot interior");
        assert_close(read_px(&mut surface, 80, 80), [255, 255, 255, 255], 4, "outside the natural box stays clear");
    }

    #[test]
    fn missing_variant_paints_nothing() {
        // No snapshot → the instance paints nothing (the surface stays its white
        // clear everywhere). No panic, no placeholder.
        let mut surface = paint_to_surface(50, 50, None, 1.0);
        assert_close(read_px(&mut surface, 25, 25), [255, 255, 255, 255], 0, "no snapshot → untouched");
    }

    #[test]
    fn world_opacity_fades_the_snapshot() {
        // Green snapshot at opacity 0.5 over white composites to ~[128,228,128].
        let snap = solid_snapshot(50, 50, Color::from_rgb(0, 200, 0));
        let mut surface = paint_to_surface(50, 50, Some(&snap), 0.5);
        let px = read_px(&mut surface, 25, 25);
        assert!(px[0] > 100 && px[0] < 160, "opacity-blended R, got {px:?}");
        assert!(px[1] > 200, "green still high, got {px:?}");
    }

    #[test]
    fn snapshot_factor_is_one_below_the_cap() {
        // A modest 200×150 variant snapshots 1:1 (resolution: 1 parity).
        let (factor, w, h) = snapshot_factor(200.0, 150.0).expect("factor");
        assert_eq!(factor, 1.0);
        assert_eq!((w, h), (200, 150));
    }

    #[test]
    fn snapshot_factor_caps_an_oversized_variant() {
        // A 4096×1024 variant exceeds the 2048 cap on the wide axis → factor
        // 2048/4096 = 0.5, surface 2048×512.
        let (factor, w, h) = snapshot_factor(4096.0, 1024.0).expect("factor");
        assert!((factor - 0.5).abs() < 1e-6, "factor {factor}");
        assert_eq!((w, h), (2048, 512));
    }

    #[test]
    fn snapshot_factor_rejects_a_degenerate_variant() {
        assert!(snapshot_factor(0.0, 100.0).is_none());
        assert!(snapshot_factor(100.0, -1.0).is_none());
    }

    #[test]
    fn snapshot_base_lands_the_variant_body_at_the_origin() {
        // A variant stored at (300, 200) with factor 1 → base = scale(1)·T(-300,-200).
        // Its local matrix center-pivot places its body at (w/2,h/2) in surface
        // space, i.e. occupying (0,0,w,h). We probe the base by mapping the
        // variant's stored top-left (300,200) → it must land at the surface
        // origin (0,0).
        let base = snapshot_base_matrix(300.0, 200.0, 1.0);
        let mapped = base.map_point((300.0, 200.0));
        assert!((mapped.x).abs() < 1e-3 && (mapped.y).abs() < 1e-3, "mapped {mapped:?}");
    }

    #[test]
    fn empty_provider_misses_every_lookup() {
        let p = EmptyInstanceProvider;
        assert!(p.variant_snapshot(0).is_none());
        assert!(p.variant_snapshot(42).is_none());
    }

    // ── cache-key collection + invalidation (ctx-agnostic, wasm_api twins) ────

    fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            x,
            y,
            w,
            h,
            ..Shape::default()
        }
    }

    fn instance(id: u32, parent: u32, variant: Option<u32>) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Instance,
            w: 50.0,
            h: 50.0,
            instance_variant: variant,
            ..Shape::default()
        }
    }

    #[test]
    fn two_instances_of_one_variant_share_a_single_cache_key() {
        // A variant (10) with a child, plus TWO instances both pointing at it.
        // The referenced-variant set has exactly ONE entry → one shared snapshot
        // (TS parity: one texture per variant, not per instance).
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0, 0.0, 0.0, 80.0, 80.0)); // variant
        pool.upsert(frame(11, 10, 5.0, 5.0, 20.0, 20.0)); // variant child
        pool.upsert(instance(20, 0, Some(10)));
        pool.upsert(instance(21, 0, Some(10)));

        let refs = referenced_variant_ids(&pool);
        assert_eq!(refs.len(), 1, "two instances of one variant → one cache key");
        assert!(refs.contains(&10));
    }

    #[test]
    fn an_instance_with_no_variant_contributes_no_cache_key() {
        let mut pool = ShapesPool::new();
        pool.upsert(instance(20, 0, None));
        assert!(referenced_variant_ids(&pool).is_empty());
    }

    #[test]
    fn editing_a_variant_descendant_invalidates_the_variant_snapshot() {
        // Variant 10 → child 11 → grandchild 12. Touching the GRANDCHILD must
        // invalidate variant 10's snapshot (the snapshot bakes the whole
        // subtree), so both the variant AND every instance of it repaint.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0, 0.0, 0.0, 80.0, 80.0));
        pool.upsert(frame(11, 10, 5.0, 5.0, 40.0, 40.0));
        pool.upsert(frame(12, 11, 2.0, 2.0, 10.0, 10.0));

        let stale = invalidated_variant_ids(&pool, &[12]);
        assert!(stale.contains(&10), "ancestor variant must be invalidated");
        assert!(stale.contains(&11));
        assert!(stale.contains(&12));
    }

    #[test]
    fn editing_an_unrelated_node_does_not_invalidate_the_variant() {
        // Variant 10 and an unrelated root rect 30. Touching 30 must NOT mark
        // variant 10 stale.
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0, 0.0, 0.0, 80.0, 80.0));
        pool.upsert(frame(30, 0, 200.0, 0.0, 50.0, 50.0));
        let stale = invalidated_variant_ids(&pool, &[30]);
        assert!(!stale.contains(&10));
        assert!(stale.contains(&30));
    }

    #[test]
    fn a_removed_variant_id_invalidates_itself_even_when_gone() {
        // A removed variant id is no longer in the pool, but it must still be
        // reported stale so its cache entry drops.
        let pool = ShapesPool::new(); // empty — the id 10 was removed
        let stale = invalidated_variant_ids(&pool, &[10]);
        assert!(stale.contains(&10));
    }

    // ── full integration: snapshot_variant → draw_instance shows variant pixels ─

    use crate::render::paint::{paint_tile, snapshot_variant, Viewport};
    use crate::render::EmptyImageProvider;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{BlendMode, Fill, Paint as PaintData};

    /// A `HashMap`-backed `InstanceProvider` for the integration test (the
    /// wasm_api cache's role, minus the GPU surfaces — here raster).
    struct MapInstances(std::collections::HashMap<u32, Image>);
    impl InstanceProvider for MapInstances {
        fn variant_snapshot(&self, variant_id: u32) -> Option<&Image> {
            self.0.get(&variant_id)
        }
    }

    fn solid_fill(rgba: u32) -> Vec<Fill> {
        vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }]
    }

    #[test]
    fn instance_renders_the_variant_pixels_through_the_full_walk() {
        // A variant subtree (a green box) is snapshotted via `snapshot_variant`
        // into a raster surface (the ctx-agnostic snapshot path the wasm_api GPU
        // pre-pass mirrors). An instance placed ELSEWHERE references it; painting
        // the tile through `paint_tile` + the `InstanceProvider` must show the
        // variant's GREEN pixels inside the instance box at the instance's world
        // position — proving the wire variant id → snapshot → draw_instance path.
        let mut pool = ShapesPool::new();
        // Variant frame at (0,0) 60×60, solid green, with NO own fill needed —
        // give it a green fill so the snapshot has recognizable content.
        let mut variant = frame(10, 0, 0.0, 0.0, 60.0, 60.0);
        variant.fills = solid_fill(0x33CC66FF);
        pool.upsert(variant.clone());
        // The instance at world (200,100) 60×60.
        pool.upsert(instance(20, 0, Some(10)));
        // Move the instance to (200,100): instance() defaults x/y to 0; set them.
        if let Some(s) = pool.get(20) {
            let mut moved = s.clone();
            moved.x = 200.0;
            moved.y = 100.0;
            moved.w = 60.0;
            moved.h = 60.0;
            pool.upsert(moved);
        }

        // Snapshot the variant subtree into a 60×60 raster surface (factor 1).
        let (factor, sw, sh) = snapshot_factor(60.0, 60.0).expect("factor");
        let mut snap_surface = surfaces::raster_n32_premul((sw, sh)).expect("snap surface");
        snapshot_variant(
            snap_surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            &crate::text::fonts::FontStore::new(),
            10,
            variant.x,
            variant.y,
            factor,
        );
        let snap_image = snap_surface.image_snapshot();
        let mut map = std::collections::HashMap::new();
        map.insert(10u32, snap_image);
        let instances = MapInstances(map);

        // Paint tile (0,0) — the instance at (200,100) lands in it at scale 1.
        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        // `paint_tile` clears the tile to TRANSPARENT itself (the compose blit
        // composites it over the screen), so the tile background is [0,0,0,0].
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &vp,
            &EmptyImageProvider,
            &instances,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            // Full detail at scale 1.0 (no hysteresis on the test seed).
            crate::render::lod::lod_flags_for(vp.scale),
            None,
        );

        // Inside the instance box (world 200..260, 100..160) → variant green.
        assert_close(read_px(&mut surface, 230, 130), [0x33, 0xCC, 0x66, 255], 4, "instance shows variant green");
        // Outside the instance box → transparent (variant content didn't leak).
        assert_close(read_px(&mut surface, 100, 100), [0, 0, 0, 0], 4, "outside instance stays clear");
    }

    #[test]
    fn instance_with_a_missing_snapshot_paints_nothing_no_panic() {
        // An instance whose variant has no snapshot in the provider → the tile
        // shows only the white clear where the instance is (no panic, no
        // placeholder).
        let mut pool = ShapesPool::new();
        let mut inst = instance(20, 0, Some(99)); // variant 99 never snapshotted
        inst.x = 100.0;
        inst.y = 100.0;
        pool.upsert(inst);

        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        // `paint_tile` clears to transparent; a missing snapshot paints nothing,
        // so the instance's box stays transparent (no panic, no placeholder).
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("tile surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &vp,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            // Full detail at scale 1.0 (no hysteresis on the test seed).
            crate::render::lod::lod_flags_for(vp.scale),
            None,
        );
        assert_close(read_px(&mut surface, 130, 130), [0, 0, 0, 0], 0, "missing snapshot → nothing painted");
    }
}
