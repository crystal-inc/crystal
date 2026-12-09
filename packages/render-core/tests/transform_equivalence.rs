// Task 7d.1 — TS ↔ Rust transform-math equivalence (spec §14.7).
//
// THE DE-RISK GATE before gestures (7e): the formal proof that hit-test can stay
// in TS while rendering moves to Rust. The TS `@repo/engine/geometry` math drives
// HIT-TEST + selection bounds; this crate's `scene/`+`render/effects.rs` math drives
// render culling. Both compute world-space AABBs INDEPENDENTLY. The TS
// `transformEquivalence.invariants.test.ts` GENERATED `transform_corpus.json` (inputs
// + the TS-computed reference AABBs) over the constrained subspace where the two
// transform models are provably equivalent; this test reads the SAME corpus, builds
// the Rust scene mirror per case, computes the Rust bounds plus two oriented-corner
// witnesses, and asserts each ≈ the corpus's TS-expected within eps. The shared
// transform input covers the complete affine field set
// (`x/y/w/h/rotation/skew/flipHorizontal`) on ancestors, the leaf, and the live
// modifier box.
//
// The 6 pairs and their Rust counterparts:
//   1 corners+bounds (leaf)        ↔ world_aabb(leaf) [no mods]
//   2 rotated visual bounds, pad 0 ↔ world_aabb(leaf) [no mods]  (== pair 1)
//   3 world bounds, unrotated      ↔ mapped leaf centre + leaf-local extents
//   4 world translation {x,y}      ↔ parent_world_affine(leaf) mapped leaf centre
//   5 effective AABB + box override↔ world_aabb(leaf, mods) with Modifiers::set_box
//   6 stroke outset + effect pad   ↔ painted_outset(leaf)
//
// EPS: TS is f64, the Rust render-cull path is f32 — a genuine agreement diverges only
// by f32 rounding. Each AABB component is compared with |got − want| <= epsAbs +
// |want|·epsRel (epsAbs/epsRel carried in the corpus meta). A real composition bug shifts
// a component by whole units, far outside this band.

use std::fs;
use std::path::PathBuf;

use render_core::render::effects::painted_outset;
use render_core::scene::modifiers::Modifiers;
use render_core::scene::paint_data::{
    BlendMode, Effect, EffectKind, Paint as PaintData, Stroke, StrokePosition,
};
use render_core::scene::shape::{Kind, Shape};
use render_core::scene::shapes_pool::{local_affine, Aabb, ShapesPool, ROOT_PARENT};

use serde::Deserialize;

// ── Corpus wire types (mirror the TS JSON exactly) ───────────────────────────

#[derive(Deserialize)]
struct Corpus {
    meta: Meta,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Meta {
    #[serde(rename = "epsAbs")]
    eps_abs: f64,
    #[serde(rename = "epsRel")]
    eps_rel: f64,
}

#[derive(Deserialize)]
struct Case {
    inputs: CaseInputs,
    expected: CaseExpected,
}

#[derive(Deserialize, Clone, Copy)]
struct TransformSpec {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
    #[serde(rename = "flipHorizontal")]
    flip_horizontal: bool,
}

#[derive(Deserialize)]
struct StrokeSpec {
    width: f32,
    position: String,
    visible: bool,
}

#[derive(Deserialize)]
struct EffectSpec {
    radius: f32,
    spread: f32,
    #[serde(rename = "offsetX")]
    offset_x: f32,
    #[serde(rename = "offsetY")]
    offset_y: f32,
    visible: bool,
}

#[derive(Deserialize)]
struct CaseInputs {
    ancestors: Vec<TransformSpec>,
    leaf: TransformSpec,
    strokes: Vec<StrokeSpec>,
    effects: Vec<EffectSpec>,
    modifier: TransformSpec,
}

#[derive(Deserialize, Clone, Copy)]
struct JsonBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Deserialize, Clone, Copy)]
struct JsonPoint {
    x: f64,
    y: f64,
}

#[derive(Deserialize)]
struct CaseExpected {
    #[serde(rename = "cornersBounds")]
    corners_bounds: JsonBounds,
    #[serde(rename = "rotatedVisualNoPad")]
    rotated_visual_no_pad: JsonBounds,
    #[serde(rename = "worldBoundsUnrotated")]
    world_bounds_unrotated: JsonBounds,
    #[serde(rename = "worldTranslation")]
    world_translation: JsonPoint,
    #[serde(rename = "modifierAabb")]
    modifier_aabb: JsonBounds,
    #[serde(rename = "committedOrientedPoint")]
    committed_oriented_point: JsonPoint,
    #[serde(rename = "modifierOrientedPoint")]
    modifier_oriented_point: JsonPoint,
    #[serde(rename = "paintedOutset")]
    painted_outset: f64,
}

// ── Mirror construction (the engine model, ancestors first) ──────────────────

const LEAF_ID: u32 = 1000;

/// Build a `ShapesPool` from a case through the production `Shape`/pool surface.
/// Ancestor ids are 1..=n, root-first; the leaf parents under the deepest ancestor
/// (or root when the chain is empty).
fn build_pool(inputs: &CaseInputs) -> ShapesPool {
    let mut pool = ShapesPool::new();

    let mut parent = ROOT_PARENT;
    for (i, anc) in inputs.ancestors.iter().enumerate() {
        let id = (i as u32) + 1;
        pool.upsert(Shape {
            id,
            parent,
            kind: Kind::Frame,
            x: anc.x,
            y: anc.y,
            w: anc.w,
            h: anc.h,
            rotation: anc.rotation,
            skew: anc.skew,
            flip_horizontal: anc.flip_horizontal,
            ..Shape::default()
        });
        parent = id;
    }

    pool.upsert(Shape {
        id: LEAF_ID,
        parent,
        kind: Kind::Rect,
        x: inputs.leaf.x,
        y: inputs.leaf.y,
        w: inputs.leaf.w,
        h: inputs.leaf.h,
        rotation: inputs.leaf.rotation,
        skew: inputs.leaf.skew,
        flip_horizontal: inputs.leaf.flip_horizontal,
        strokes: inputs.strokes.iter().map(to_stroke).collect(),
        effects: inputs.effects.iter().map(to_effect).collect(),
        ..Shape::default()
    });

    pool
}

fn to_stroke(spec: &StrokeSpec) -> Stroke {
    Stroke {
        visible: spec.visible,
        blend_mode: BlendMode::Normal,
        position: match spec.position.as_str() {
            "inside" => StrokePosition::Inside,
            "outside" => StrokePosition::Outside,
            _ => StrokePosition::Center,
        },
        cap: render_core::scene::paint_data::StrokeCap::Butt,
        opacity: 1.0,
        width: spec.width,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: PaintData::Solid { rgba: 0x000000FF },
        border_contour: None,
    }
}

fn to_effect(spec: &EffectSpec) -> Effect {
    Effect {
        program: None,
        kind: EffectKind::DropShadow,
        blend_mode: BlendMode::Normal,
        visible: spec.visible,
        rgba: 0x000000FF,
        offset: (spec.offset_x, spec.offset_y),
        radius: spec.radius,
        spread: spec.spread,
    }
}

// ── Assertions ───────────────────────────────────────────────────────────────

#[derive(Default)]
struct ErrorStats {
    max_abs: f64,
    max_relative: f64,
    max_tolerance_ratio: f64,
}

fn close(stats: &mut ErrorStats, got: f32, want: f64, eps_abs: f64, eps_rel: f64) -> bool {
    let abs = (f64::from(got) - want).abs();
    let relative = if want == 0.0 { 0.0 } else { abs / want.abs() };
    let tolerance = eps_abs + want.abs() * eps_rel;
    stats.max_abs = stats.max_abs.max(abs);
    stats.max_relative = stats.max_relative.max(relative);
    stats.max_tolerance_ratio = stats.max_tolerance_ratio.max(abs / tolerance);
    abs <= tolerance
}

fn assert_aabb_eq(
    stats: &mut ErrorStats,
    got: Aabb,
    want: JsonBounds,
    eps_abs: f64,
    eps_rel: f64,
    ctx: &str,
) {
    let x_close = close(stats, got.x, want.x, eps_abs, eps_rel);
    let y_close = close(stats, got.y, want.y, eps_abs, eps_rel);
    let w_close = close(stats, got.w, want.width, eps_abs, eps_rel);
    let h_close = close(stats, got.h, want.height, eps_abs, eps_rel);
    assert!(
        x_close && y_close && w_close && h_close,
        "{ctx}: got ({}, {}, {}, {}), want ({}, {}, {}, {})",
        got.x,
        got.y,
        got.w,
        got.h,
        want.x,
        want.y,
        want.width,
        want.height,
    );
}

fn assert_point_eq(
    stats: &mut ErrorStats,
    got: (f32, f32),
    want: JsonPoint,
    eps_abs: f64,
    eps_rel: f64,
    ctx: &str,
) {
    let x_close = close(stats, got.0, want.x, eps_abs, eps_rel);
    let y_close = close(stats, got.1, want.y, eps_abs, eps_rel);
    assert!(
        x_close && y_close,
        "{ctx}: got ({}, {}), want ({}, {})",
        got.0,
        got.1,
        want.x,
        want.y,
    );
}

fn corpus_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("transform_corpus.json")
}

#[test]
fn transform_equivalence_matches_ts_corpus() {
    let path = corpus_path();
    let raw = fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "read {} ({e}) — generate it with `UPDATE_FIXTURES=1 pnpm --filter @repo/renderer \
             test transformEquivalence`",
            path.display()
        )
    });
    let corpus: Corpus =
        serde_json::from_str(&raw).expect("transform_corpus.json parses into the corpus schema");

    let eps_abs = corpus.meta.eps_abs;
    let eps_rel = corpus.meta.eps_rel;
    let mut error_stats = ErrorStats::default();
    assert!(!corpus.cases.is_empty(), "empty corpus");

    let no_mods = Modifiers::new();

    for (i, case) in corpus.cases.iter().enumerate() {
        let inputs = &case.inputs;
        let expected = &case.expected;

        // ── Pair 1 — corners + bounds (leaf, free rotation). ──────────────────
        let pool = build_pool(inputs);
        let aabb = pool
            .world_aabb(LEAF_ID, &no_mods)
            .expect("leaf is in the pool");
        assert_aabb_eq(
            &mut error_stats,
            aabb,
            expected.corners_bounds,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 1 (cornersBounds)"),
        );

        // ── Pair 2 — rotated visual bounds, pad 0 (== pair 1). ────────────────
        // The Rust `world_aabb` already excludes painted reach (the tile indexer
        // applies `painted_outset` separately via `Aabb::outset`), so the
        // un-padded world AABB is exactly pair 1 — assert against the corpus's
        // own pair-2 value (which TS forced to pad 0).
        assert_aabb_eq(
            &mut error_stats,
            aabb,
            expected.rotated_visual_no_pad,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 2 (rotatedVisualNoPad)"),
        );

        // ── Pairs 3/4 — unrotated world box + world translation. ─────────────
        let parent_affine = pool
            .parent_world_affine(LEAF_ID, &no_mods)
            .expect("leaf is in the pool");
        let leaf = pool.get(LEAF_ID).expect("leaf is in the pool");
        let committed_local = no_mods.effective_local(leaf);
        let committed_world = parent_affine.concat(&local_affine(&committed_local));
        let committed_top_right =
            committed_world.map_rect_aabb_ltrb(committed_local.w, 0.0, committed_local.w, 0.0);
        assert_point_eq(
            &mut error_stats,
            (committed_top_right.x, committed_top_right.y),
            expected.committed_oriented_point,
            eps_abs,
            eps_rel,
            &format!("case {i} committed oriented point"),
        );
        // The node's centre is invariant under its own rotation/skew/mirror.
        // Mapping a degenerate rect at that point exposes the public affine's
        // mapped point without duplicating the matrix formula in this test.
        let local_center_x = inputs.leaf.x + inputs.leaf.w * 0.5;
        let local_center_y = inputs.leaf.y + inputs.leaf.h * 0.5;
        let world_center = parent_affine.map_rect_aabb_ltrb(
            local_center_x,
            local_center_y,
            local_center_x,
            local_center_y,
        );
        let world_x = world_center.x - inputs.leaf.w * 0.5;
        let world_y = world_center.y - inputs.leaf.h * 0.5;

        // Pair 3 deliberately compares the engine's unrotated transform box,
        // not render-core's rotated cull AABB. Its origin comes from the same
        // composed parent affine as pair 4 and its extents stay leaf-local.
        assert_aabb_eq(
            &mut error_stats,
            Aabb {
                x: world_x,
                y: world_y,
                w: inputs.leaf.w,
                h: inputs.leaf.h,
            },
            expected.world_bounds_unrotated,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 3 (worldBoundsUnrotated)"),
        );

        assert!(
            close(
                &mut error_stats,
                world_x,
                expected.world_translation.x,
                eps_abs,
                eps_rel,
            ) && close(
                &mut error_stats,
                world_y,
                expected.world_translation.y,
                eps_abs,
                eps_rel,
            ),
            "case {i} pair 4 (worldTranslation): got ({world_x}, {world_y}), want ({}, {})",
            expected.world_translation.x,
            expected.world_translation.y,
        );

        // ── Pair 5 — effective AABB under a full-box override. ────────────────
        // The corpus's modifier box x/y are LOCAL (presence-style); TS adds the
        // parent world offset. The Rust `set_box` stores local x/y and
        // `world_aabb` composes `parent_world_affine · local_affine(box)`, so the
        // same local box lands at the same world AABB. Fed the SAME box both sides.
        let mut mods = Modifiers::new();
        mods.set_box(
            LEAF_ID,
            inputs.modifier.x,
            inputs.modifier.y,
            inputs.modifier.w,
            inputs.modifier.h,
            inputs.modifier.rotation,
            inputs.modifier.skew,
            inputs.modifier.flip_horizontal,
        );
        let aabb_mod = pool
            .world_aabb(LEAF_ID, &mods)
            .expect("leaf is in the pool");
        assert_aabb_eq(
            &mut error_stats,
            aabb_mod,
            expected.modifier_aabb,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 5 (modifierAabb)"),
        );
        let modifier_local = mods.effective_local(leaf);
        let modifier_world = pool
            .parent_world_affine(LEAF_ID, &mods)
            .expect("leaf is in the pool")
            .concat(&local_affine(&modifier_local));
        let modifier_top_right =
            modifier_world.map_rect_aabb_ltrb(modifier_local.w, 0.0, modifier_local.w, 0.0);
        assert_point_eq(
            &mut error_stats,
            (modifier_top_right.x, modifier_top_right.y),
            expected.modifier_oriented_point,
            eps_abs,
            eps_rel,
            &format!("case {i} modifier oriented point"),
        );

        // ── Pair 6 — painted_outset = stroke outset + effect padding. ─────────
        let outset = painted_outset(leaf);
        assert!(
            close(
                &mut error_stats,
                outset,
                expected.painted_outset,
                eps_abs,
                eps_rel,
            ),
            "case {i} pair 6 (paintedOutset): got {outset}, want {}",
            expected.painted_outset,
        );
    }

    eprintln!(
        "max f64/f32 error: abs={:.9}, relative={:.9}, tolerance_ratio={:.9}",
        error_stats.max_abs, error_stats.max_relative, error_stats.max_tolerance_ratio,
    );
}
