// Effect-leaf caching (phase 8d.1): the FIRST consumer of the unified
// `SnapshotPool`. Targets phase-8's #1 measured perf problem — effects are
// re-painted on EVERY tile today (`render/effects.rs` builds the Skia image-filter
// chain live each tile; the 8a bench showed effects-2k p95 = 46 ms). Caching them
// as textures is the biggest single win, the same discipline the PixiJS renderer
// uses (`shapes/applyEffects.ts` `cacheAsTexture` ladder, ported to Skia
// `makeImageSnapshot`).
//
// THE MECHANISM. For a LEAF node with visible effects (and within the 4096² cap
// at the current zoom step), the render PRE-PASS bakes the node's shape+effects
// ONCE into an offscreen snapshot at `stepped_snapshot_step` resolution (covering
// the padded local box `(-reach, -reach)..(w+reach, h+reach)`), caches it in the
// `SnapshotPool`, and the per-tile paint walk BLITS that snapshot (positioned by
// the canvas's already-accumulated world matrix) instead of rebuilding the live
// filter chain in every tile the node touches. A pure pan/move reuses the snapshot
// (it translates for free at the blit); a zoom-step crossing OR a content change
// (delta touched the node's geometry/fills/strokes/effects) re-bakes.
//
// VISUAL EQUALITY (the correctness contract). A cached-then-blitted leaf must be
// VISUALLY EQUAL to the live-filtered one at the bake step — `bake_effect_leaf`
// paints the EXACT same `draw_drop_shadows` → body → `draw_inner_shadows` sequence
// the live `paint_subtree` does, just into an offscreen surface, so at the golden's
// own resolution the round-trip is byte-equivalent within tolerance.
//
// ELIGIBILITY (ported `shouldCacheShape` + the cap + a transient-gesture guard):
//   1. LEAF or CHILDLESS container — never an instance/slice. A frame/section is
//      cacheable ONLY when it has NO children (Stage 3a): a childless container's
//      body is fills+strokes (a rounded rect), with no live descendants to freeze
//      into the texture, so its layer blur bakes ONCE as a whole-shape snapshot
//      instead of the per-tile `save_layer` that seam-blobs across tiles. A
//      container WITH children stays live (its blur wraps the subtree → needs a
//      whole-subtree bake, deferred level-2 8d.2a).
//   2. ≥1 VISIBLE effect — nothing to cache otherwise.
//   3. NO active modifier (drag/resize/rotate/corner) — a gesture-in-flight changes
//      geometry per frame with NO content-version bump, so caching it would bake a
//      stale box (and re-bake every frame, defeating the cache). The live path
//      handles a gesturing leaf; the cache picks it back up on `clean_modifiers`.
//   4. (caller-checked) within the 4096² cap at the current step — else FALL BACK
//      to the live filter (`fits_cap`).

use skia_safe::{Canvas, Image, Rect, SamplingOptions};

use crate::render::effects::{
    draw_drop_shadows, draw_inner_shadows, painted_outset, push_layer_blurs,
};
use crate::render::paint::draw_shape_fills_and_strokes_for_cache;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;

/// A read-only lookup from a node id to its baked effect-leaf snapshot, handed to
/// the paint walk for one frame (mirrors `InstanceProvider` / `ImageProvider`). The
/// render pre-pass bakes every eligible visible effect leaf into the `SnapshotPool`
/// and exposes the extracted `Image`s through this; the per-tile paint walk blits a
/// HIT instead of rebuilding the live filter chain. A MISS (not baked this frame —
/// ineligible, over the 4096² cap, or a failed bake) → the walk takes the live path.
pub trait EffectSnapshotProvider {
    /// The baked snapshot for effect leaf `node_id`, or `None` (the caller paints
    /// the leaf live).
    fn effect_snapshot(&self, node_id: u32) -> Option<&Image>;
}

/// An `EffectSnapshotProvider` with no snapshots — every lookup misses. Used by
/// paint-walk callers that don't run the bake pre-pass (instance snapshots, unit
/// tests): every effect leaf takes the live path, so behavior is byte-identical to
/// before 8d.1.
pub struct EmptyEffectSnapshotProvider;

impl EffectSnapshotProvider for EmptyEffectSnapshotProvider {
    fn effect_snapshot(&self, _node_id: u32) -> Option<&Image> {
        None
    }
}

/// Whether `shape` is an effect-bearing LEAF eligible for the snapshot cache (the
/// `shouldCacheShape` port + the transient-gesture guard). The 4096²-cap check is
/// SEPARATE (`super::snapshot_cache::fits_cap`) because it needs the current zoom
/// step; this is the step-independent gate the pre-pass checks first.
///
/// `pool` resolves the node's children (a container is never cached) and
/// `modifiers` flags an active gesture (a gesturing leaf falls back to live).
pub fn should_cache_effect_leaf(shape: &Shape, pool: &ShapesPool, modifiers: &Modifiers) -> bool {
    // (1) INSTANCE/SLICE never cached — an instance already paints a snapshot, a
    // slice is a marker with no effects.
    //
    // IMAGE/TEXT EXCLUDED (v1): their body is NOT fills+strokes — an image leaf
    // paints its decoded asset (resolved via the per-frame `ImageProvider`), a text
    // leaf blits its cached paragraphs (resolved via the `TextLayoutProvider`). The
    // bake reproduces only fills/strokes (`draw_shape_fills_and_strokes_for_cache`),
    // so caching an image/text leaf would DROP its asset/glyphs. They stay on the
    // live path; the win is the rect/ellipse/path shadow-heavy scenes the bench
    // measures (effects-2k). Caching image/text bodies is a future tightening.
    if matches!(
        shape.kind,
        Kind::Instance | Kind::Slice | Kind::Image | Kind::Text
    ) {
        return false;
    }
    // CONTAINER gate (Stage 3a): a frame/section is cacheable ONLY when CHILDLESS.
    // A childless container's body is just fills+strokes (a rounded rect) — exactly
    // what the bake reproduces — and there are no live descendants to freeze into the
    // texture. This is what lets a blurred backdrop FRAME (the common glow case) bake
    // its layer blur ONCE as a whole-shape snapshot instead of per-tile (the per-tile
    // `save_layer` blur clipped to each tile is what produced the seam "circles").
    // A container WITH children still falls to the live path — its layer blur wraps
    // the subtree, so a correct cache needs a whole-subtree bake (deferred level-2).
    if !pool.children_of(shape.id).is_empty() {
        return false;
    }
    // (3) NO active gesture overlay — transient per-frame geometry, no content
    // version to key on; the live path serves it until the gesture ends.
    if modifiers.has_overlay(shape.id) {
        return false;
    }
    // (4) NO non-Normal fill/stroke blend (P0 audit fix). `bake_effect_leaf`
    // paints onto a TRANSPARENT offscreen surface (see the module doc's
    // ELIGIBILITY note + `bake_effect_leaf`'s own doc) — a `multiply`/`screen`/…
    // blend composited against transparent is NOT equivalent to compositing
    // against the leaf's REAL destination inside the tile (a different blend
    // result for every blend mode except the identity case). Baking it in and
    // later alpha-blitting the snapshot over the tile would silently and
    // PERMANENTLY lose that interaction — the live path recomputes the blend
    // against the true painted content beneath it every frame, so a leaf with
    // any non-Normal fill/stroke blend must stay live. Checked before the
    // effect-presence gate so an otherwise-eligible leaf still falls back
    // correctly. `PassThrough` never reaches a fill/stroke (wire contract,
    // debug-asserted in `paints::skia_blend`), so it's excluded from the
    // "non-Normal" set here defensively but is never actually seen.
    let has_non_normal_blend = shape
        .fills
        .iter()
        .any(|f| f.visible && !matches!(f.blend_mode, BlendMode::Normal | BlendMode::PassThrough))
        || shape
            .strokes
            .iter()
            .any(|st| st.visible && !matches!(st.blend_mode, BlendMode::Normal | BlendMode::PassThrough));
    if has_non_normal_blend {
        return false;
    }
    // (2) ≥1 visible effect.
    shape.effects.iter().any(|e| e.visible)
}

/// The padded LOCAL box a cached effect leaf's snapshot covers: the shape box
/// `(0, 0, w, h)` inflated by the painted reach (`painted_outset` — stroke outset +
/// effect padding) on every side. Returns `(origin_x, origin_y, padded_w,
/// padded_h)` in LOCAL units, where the origin is the top-left of the padded box
/// (negative — the reach extends outside the box). The bake paints into this box;
/// the blit draws the snapshot back at exactly this local rect.
pub fn padded_local_box(shape: &Shape, eff: &EffectiveLocal) -> (f32, f32, f32, f32) {
    let reach = painted_outset(shape);
    (-reach, -reach, eff.w + 2.0 * reach, eff.h + 2.0 * reach)
}

/// Bake one effect leaf's shape+effects into `canvas` (an offscreen surface) so a
/// later blit reproduces the live paint. CTX-AGNOSTIC: the caller provides the
/// canvas (a GPU offscreen surface in the render pre-pass, a raster surface in
/// tests) sized `padded_w·step × padded_h·step`.
///
/// The surface is set up so LOCAL `(origin_x, origin_y)` (the padded-box top-left)
/// maps to surface `(0, 0)` at device `step`:
///   `scale(step) ∘ translate(-origin_x, -origin_y)`
/// then the EXACT live sequence runs at full opacity (`world_opacity = 1.0`): drop
/// shadows UNDER → fills/strokes (body) → inner shadows OVER. Node opacity + blend
/// are applied at BLIT time (a leaf's opacity multiplies the whole composited
/// result), so the snapshot is opacity-neutral and reusable across opacity changes
/// that don't touch geometry.
///
/// `show_shadows` matches the live LOD gate (drop/inner shadows skipped below
/// `LOD_SHADOWS`); layer blur is NOT a per-leaf effect here (it wraps the node's
/// whole scope via `save_layer` in the paint walk and is not cached by this path —
/// see the eligibility note: a layer-blur-only leaf still caches its body, and the
/// blur stays live in the walk).
pub fn bake_effect_leaf(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    show_shadows: bool,
) {
    let (origin_x, origin_y, _, _) = padded_local_box(shape, eff);
    // The caller cleared the surface to transparent and sized it; we set the
    // local→surface transform and paint.
    canvas.save();
    canvas.translate((-origin_x, -origin_y));
    // LAYER BLUR baked IN (the per-tile-blur fix). A layer blur used to be applied
    // LIVE per tile (`push_layer_blurs` in `paint.rs`), which clipped the Gaussian
    // to each tile's clip — so a blur spanning tiles came out as hard rectangular
    // blobs AND cost a `save_layer`+filter per tile (the 3.3ms/tile flush). Baking
    // it into the WHOLE-shape snapshot (the padded box already includes the blur
    // reach via `painted_outset`) computes the blur ONCE over the full silhouette;
    // the paint walk then just blits it (and skips its own `push_layer_blurs` for a
    // cached leaf). The bake canvas carries the `step` scale, so the local sigma
    // (radius/2) lands at `sigma·step` here and the blit re-projects it to the live
    // factor — identical to the live path. Only LEAVES are cached (no children to
    // wrap), so this matches `push_layer_blurs`' whole-scope semantics.
    let blur_layers = push_layer_blurs(canvas, shape);
    // Drop shadows UNDER the body (live parity — paint_subtree order).
    if show_shadows {
        draw_drop_shadows(canvas, shape, eff, 1.0);
    }
    // Body: fills + strokes (the leaf's own drawable). Images/text/instances are
    // NOT part of an effect-leaf bake in v1 — an image/text leaf with effects
    // still caches via the body+effects path through the shared draw helper, which
    // paints its fills/strokes; the image/text body itself stays on the live path
    // (it's not an effect, and the snapshot would need the asset/layout providers).
    // The eligibility gate keeps image/text leaves with effects on the live path by
    // returning their fills/strokes here only — acceptable for v1 (the win is the
    // rect/ellipse/path shadow-heavy scenes the bench measures).
    draw_shape_fills_and_strokes_for_cache(canvas, shape, eff);
    // Inner shadows OVER the body (live parity).
    if show_shadows {
        draw_inner_shadows(canvas, shape, eff, 1.0);
    }
    // Pop the layer-blur save_layer(s) (applies the Gaussian to the baked body+
    // shadows) BEFORE the outer restore.
    for _ in 0..blur_layers {
        canvas.restore();
    }
    canvas.restore();
}

/// Blit a cached effect-leaf `snapshot` into `canvas` (whose matrix already carries
/// the tile transform AND the leaf's world matrix) at the padded LOCAL box, folding
/// `world_opacity` into the blit alpha (a leaf's opacity scales the whole composited
/// snapshot — live parity). The snapshot was baked at device `step` over the padded
/// box, so it's drawn into the local dst rect `(origin_x, origin_y, padded_w,
/// padded_h)` — Skia scales the `step`-resolution image down to local units, then
/// the canvas matrix re-projects to the current viewport (a within-band zoom shows
/// it slightly soft — the accepted PixiJS tradeoff).
pub fn blit_effect_leaf(
    canvas: &Canvas,
    snapshot: &Image,
    shape: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
) {
    let (origin_x, origin_y, padded_w, padded_h) = padded_local_box(shape, eff);
    let dst = Rect::from_xywh(origin_x, origin_y, padded_w, padded_h);
    let mut paint = skia_safe::Paint::default();
    paint.set_anti_alias(true);
    paint.set_alpha_f(world_opacity);
    canvas.draw_image_rect_with_sampling_options(
        snapshot,
        None,
        dst,
        SamplingOptions::default(),
        &paint,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, Fill, Paint as PaintData, StrokePosition,
    };
    use skia_safe::{surfaces, Color, Surface};

    const BLACK: u32 = 0x000000FF;
    const RED: u32 = 0xFF0000FF;

    fn solid_fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }
    }

    fn drop_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    fn layer_blur(radius: f32) -> Effect {
        Effect {
            kind: EffectKind::Blur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    fn shadowed_rect() -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x: 100.0,
            y: 100.0,
            w: 100.0,
            h: 100.0,
            fills: vec![solid_fill(RED)],
            effects: vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 0.0)],
            ..Shape::default()
        }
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

    // ── eligibility (shouldCacheShape port) ──────────────────────────────────

    #[test]
    fn leaf_with_visible_shadow_is_eligible() {
        let mut pool = ShapesPool::new();
        pool.upsert(shadowed_rect());
        let shape = pool.get(1).unwrap();
        assert!(should_cache_effect_leaf(shape, &pool, &Modifiers::new()));
    }

    #[test]
    fn childless_frame_with_effect_caches_but_not_with_children() {
        // Stage 3a: a CHILDLESS container's body is fills+strokes (a rounded rect)
        // with no descendants to freeze, so it caches — this is what lets a blurred
        // backdrop frame bake its layer blur ONCE (whole-shape) instead of per-tile
        // (the seam "circles"). A frame WITH children stays live (blur wraps subtree).
        let mut pool = ShapesPool::new();
        let mut f = shadowed_rect();
        f.kind = Kind::Frame;
        pool.upsert(f);
        let shape = pool.get(1).unwrap();
        assert!(
            should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
            "a childless frame with an effect must cache (whole-shape effect bake)"
        );

        // Give it a child → no longer cacheable (a live descendant must not freeze).
        let mut child = shadowed_rect();
        child.id = 2;
        child.parent = 1;
        pool.upsert(child);
        let shape = pool.get(1).unwrap();
        assert!(
            !should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
            "a frame WITH children must stay on the live path"
        );
    }

    #[test]
    fn instance_and_slice_and_image_and_text_are_never_cached() {
        // Instance paints its own snapshot; slice is a marker. Image/text bodies
        // aren't fills+strokes (asset/glyph providers), so the bake can't reproduce
        // them — they stay on the live path in v1. (Section, like Frame, now caches
        // when childless — see `childless_frame_with_effect_caches_but_not_with_children`.)
        for kind in [Kind::Instance, Kind::Slice, Kind::Image, Kind::Text] {
            let mut pool = ShapesPool::new();
            let mut s = shadowed_rect();
            s.kind = kind.clone();
            pool.upsert(s);
            let shape = pool.get(1).unwrap();
            assert!(
                !should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
                "{kind:?} must never be cached"
            );
        }
    }

    #[test]
    fn leaf_with_children_is_treated_as_a_container() {
        // Defense in depth: a non-container kind that somehow has children is not
        // cached (its descendants must not freeze into the texture).
        let mut pool = ShapesPool::new();
        pool.upsert(shadowed_rect());
        let mut child = shadowed_rect();
        child.id = 2;
        child.parent = 1;
        pool.upsert(child);
        let shape = pool.get(1).unwrap();
        assert!(!should_cache_effect_leaf(shape, &pool, &Modifiers::new()));
    }

    #[test]
    fn leaf_without_visible_effects_is_not_cached() {
        let mut pool = ShapesPool::new();
        let mut s = shadowed_rect();
        s.effects.clear();
        pool.upsert(s);
        let shape = pool.get(1).unwrap();
        assert!(!should_cache_effect_leaf(shape, &pool, &Modifiers::new()));
        // A hidden effect doesn't count either.
        let mut s2 = shadowed_rect();
        s2.id = 2;
        s2.effects[0].visible = false;
        pool.upsert(s2);
        let shape2 = pool.get(2).unwrap();
        assert!(!should_cache_effect_leaf(shape2, &pool, &Modifiers::new()));
    }

    // P0 AUDIT FIX #4: a leaf with a non-Normal fill/stroke blend must never be
    // cached — `bake_effect_leaf` paints onto a TRANSPARENT surface, so a
    // multiply/screen/… blend baked in there is NOT equivalent to the same
    // blend composited live against the leaf's real destination inside the
    // tile (only the identity/Normal case is destination-independent).

    #[test]
    fn leaf_with_a_multiply_fill_is_not_cached() {
        let mut pool = ShapesPool::new();
        let mut s = shadowed_rect();
        s.fills[0].blend_mode = BlendMode::Multiply;
        pool.upsert(s);
        let shape = pool.get(1).unwrap();
        assert!(
            !should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
            "a multiply-blend fill must fall back to the live path"
        );
    }

    #[test]
    fn leaf_with_a_screen_stroke_is_not_cached() {
        let mut pool = ShapesPool::new();
        let mut s = shadowed_rect();
        s.strokes = vec![crate::scene::paint_data::Stroke {
            visible: true,
            blend_mode: BlendMode::Screen,
            position: StrokePosition::Outside,
            opacity: 1.0,
            width: 4.0,
            paint: PaintData::Solid { rgba: RED },
        }];
        pool.upsert(s);
        let shape = pool.get(1).unwrap();
        assert!(
            !should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
            "a screen-blend stroke must fall back to the live path"
        );
    }

    #[test]
    fn leaf_with_a_hidden_non_normal_fill_is_still_cached() {
        // An INVISIBLE fill's blend can't affect what's painted, so it must not
        // block caching — only VISIBLE non-Normal fills/strokes count.
        let mut pool = ShapesPool::new();
        let mut s = shadowed_rect();
        s.fills.push(Fill {
            visible: false,
            blend_mode: BlendMode::Multiply,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: BLACK },
        });
        pool.upsert(s);
        let shape = pool.get(1).unwrap();
        assert!(
            should_cache_effect_leaf(shape, &pool, &Modifiers::new()),
            "a hidden non-Normal fill must not block caching"
        );
    }

    #[test]
    fn leaf_with_active_gesture_falls_back_to_live() {
        // A drag/resize overlay changes geometry per frame with no content-version
        // bump → not cached (live path serves it until the gesture ends).
        let mut pool = ShapesPool::new();
        pool.upsert(shadowed_rect());
        let mut modifiers = Modifiers::new();
        modifiers.set_modifier(1, 10.0, 0.0);
        let shape = pool.get(1).unwrap();
        assert!(!should_cache_effect_leaf(shape, &pool, &modifiers));
    }

    #[test]
    fn layer_blur_only_leaf_is_still_eligible_for_its_body() {
        // A leaf whose only effect is a layer blur is still an effect leaf (the
        // body is cacheable); the blur itself stays live in the walk. The gate only
        // requires a visible effect, so this returns true.
        let mut pool = ShapesPool::new();
        let mut s = shadowed_rect();
        s.effects = vec![layer_blur(8.0)];
        pool.upsert(s);
        let shape = pool.get(1).unwrap();
        assert!(should_cache_effect_leaf(shape, &pool, &Modifiers::new()));
    }

    // ── bake → blit visual equality vs the live path ────────────────────────

    /// Paint the leaf's shadow LIVE into a 384² surface at the leaf's world
    /// position (the same `shadow_surface` contract the effects tests use, plus the
    /// body): drop shadows under, then the body fill.
    fn live_surface(shape: &Shape) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        draw_drop_shadows(surface.canvas(), shape, &eff, 1.0);
        draw_shape_fills_and_strokes_for_cache(surface.canvas(), shape, &eff);
        draw_inner_shadows(surface.canvas(), shape, &eff, 1.0);
        surface.canvas().restore();
        surface
    }

    /// Bake the leaf into a `step`-resolution offscreen, then blit it back into a
    /// 384² surface at the leaf's world position — the cached path the paint walk
    /// takes.
    fn cached_surface(shape: &Shape, step: f32) -> Surface {
        let eff = EffectiveLocal::from_shape(shape);
        let (_, _, padded_w, padded_h) = padded_local_box(shape, &eff);
        let sw = (padded_w * step).ceil().max(1.0) as i32;
        let sh = (padded_h * step).ceil().max(1.0) as i32;
        // Bake.
        let mut bake_surface = surfaces::raster_n32_premul((sw, sh)).expect("bake surface");
        bake_surface.canvas().clear(Color::TRANSPARENT);
        bake_surface.canvas().scale((step, step));
        bake_effect_leaf(bake_surface.canvas(), shape, &eff, true);
        let snapshot = bake_surface.image_snapshot();
        // Blit.
        let mut out = surfaces::raster_n32_premul((384, 384)).expect("out surface");
        out.canvas().clear(Color::TRANSPARENT);
        out.canvas().save();
        out.canvas().translate((shape.x, shape.y));
        blit_effect_leaf(out.canvas(), &snapshot, shape, &eff, 1.0);
        out.canvas().restore();
        out
    }

    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(d <= tol, "{ctx}: channel {i} got {got:?} want {want:?}");
        }
    }

    #[test]
    fn cached_blit_is_visually_equal_to_live_at_step_one() {
        // The correctness contract: a cached-then-blitted leaf must match the
        // live-filtered one. Baked at step 1 (the golden's resolution), the
        // round-trip is byte-equivalent within ±2 per channel.
        let s = shadowed_rect();
        let mut live = live_surface(&s);
        let mut cached = cached_surface(&s, 1.0);

        // Probe a set of pixels covering body interior, shadow falloff, and outside.
        for &(x, y, ctx) in &[
            (150, 150, "body interior"),
            (99, 150, "shadow near edge"),
            (95, 150, "shadow falloff"),
            (87, 150, "shadow tail"),
            (50, 50, "outside everything"),
        ] {
            let l = read_px(&mut live, x, y);
            let c = read_px(&mut cached, x, y);
            assert_px_close(c, l, 2, ctx);
        }
    }

    #[test]
    fn cached_blit_matches_live_for_a_rrect_with_spread_and_offset() {
        // A richer leaf (rrect, offset shadow, geometric spread) round-trips equal.
        let mut s = shadowed_rect();
        s.corner_radius = [12.0; 4];
        s.effects = vec![drop_shadow(BLACK, (8.0, 8.0), 6.0, 4.0)];
        let mut live = live_surface(&s);
        let mut cached = cached_surface(&s, 1.0);
        for &(x, y, ctx) in &[
            (150, 150, "body"),
            (210, 160, "offset shadow band"),
            (50, 50, "outside"),
        ] {
            let l = read_px(&mut live, x, y);
            let c = read_px(&mut cached, x, y);
            assert_px_close(c, l, 2, ctx);
        }
    }

    #[test]
    fn cached_blit_folds_world_opacity() {
        // The snapshot is baked opacity-neutral; the blit folds world_opacity. A
        // half-opacity blit of a red body reads ~128 alpha at the core.
        let s = shadowed_rect();
        let eff = EffectiveLocal::from_shape(&s);
        let (_, _, padded_w, padded_h) = padded_local_box(&s, &eff);
        let mut bake = surfaces::raster_n32_premul((
            padded_w.ceil() as i32,
            padded_h.ceil() as i32,
        ))
        .expect("bake");
        bake.canvas().clear(Color::TRANSPARENT);
        bake_effect_leaf(bake.canvas(), &s, &eff, true);
        let snapshot = bake.image_snapshot();

        let mut out = surfaces::raster_n32_premul((384, 384)).expect("out");
        out.canvas().clear(Color::TRANSPARENT);
        out.canvas().save();
        out.canvas().translate((s.x, s.y));
        blit_effect_leaf(out.canvas(), &snapshot, &s, &eff, 0.5);
        out.canvas().restore();
        // Body core was opaque red; at 0.5 it composites to ~128 alpha.
        let px = read_px(&mut out, 150, 150);
        assert_px_close(px, [255, 0, 0, 128], 6, "world opacity folded at blit");
    }

    #[test]
    fn cached_leaf_bakes_layer_blur_into_the_snapshot() {
        // THE per-tile-blur fix: a layer blur must be baked INTO the effect-leaf
        // snapshot (it used to be applied LIVE per tile, where it clipped to each
        // tile's clip → hard rectangular blobs + a save_layer+filter per tile).
        // Proof: after bake + blit the blurred fill BLEEDS OUTSIDE the rect's
        // geometry (non-zero alpha beyond the edge). If the blur were absent the
        // snapshot would be a sharp rect and just-outside would be transparent.
        let mut s = shadowed_rect();
        s.effects = vec![layer_blur(24.0)]; // blur only, no shadow, to isolate it
        let eff = EffectiveLocal::from_shape(&s);
        let (_, _, padded_w, padded_h) = padded_local_box(&s, &eff);
        let mut bake =
            surfaces::raster_n32_premul((padded_w.ceil() as i32, padded_h.ceil() as i32))
                .expect("bake");
        bake.canvas().clear(Color::TRANSPARENT);
        bake_effect_leaf(bake.canvas(), &s, &eff, true);
        let snapshot = bake.image_snapshot();

        let mut out = surfaces::raster_n32_premul((384, 384)).expect("out");
        out.canvas().clear(Color::TRANSPARENT);
        out.canvas().save();
        out.canvas().translate((s.x, s.y));
        blit_effect_leaf(out.canvas(), &snapshot, &s, &eff, 1.0);
        out.canvas().restore();

        // Rect geometry is (100,100)-(200,200). 8px OUTSIDE the left edge — inside
        // the 24px blur reach — must carry blurred-out red (the blur is baked in).
        let outside = read_px(&mut out, 92, 150);
        assert!(
            outside[3] > 10 && outside[0] > 10,
            "layer blur bled outside the rect (baked into snapshot), got {outside:?}"
        );
        // The core stays substantially red (the blur softens, doesn't erase it).
        let center = read_px(&mut out, 150, 150);
        assert!(center[0] > 120, "rect core stays red under the blur, got {center:?}");
    }

    #[test]
    fn padded_box_covers_the_shadow_reach() {
        // The padded box must extend by painted_outset on every side so the bake
        // captures the full shadow. radius 8 → reach 8 (no stroke/offset).
        let mut s = shadowed_rect();
        s.strokes = vec![crate::scene::paint_data::Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Outside,
            opacity: 1.0,
            width: 4.0,
            paint: PaintData::Solid { rgba: RED },
        }];
        let eff = EffectiveLocal::from_shape(&s);
        let reach = painted_outset(&s); // stroke outset 4 + effect padding 8 = 12
        let (ox, oy, pw, ph) = padded_local_box(&s, &eff);
        assert_eq!((ox, oy), (-reach, -reach));
        assert_eq!((pw, ph), (100.0 + 2.0 * reach, 100.0 + 2.0 * reach));
    }
}
