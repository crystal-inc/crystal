// Task 7d.1 — TS ↔ Rust transform-math equivalence (spec §14.7).
//
// THE DE-RISK GATE before gestures (7e): the formal proof that hit-test can stay
// in TS while rendering moves to Rust. The TS `@repo/engine/geometry` math drives
// HIT-TEST + selection bounds; this crate's `scene/`+`render/effects.rs` math drives
// render culling. Both compute world-space AABBs INDEPENDENTLY. The TS
// `transformEquivalence.invariants.test.ts` GENERATED `transform_corpus.json` (inputs
// + the TS-computed reference AABBs) over the constrained subspace where the two
// transform models are provably equivalent; this test reads the SAME corpus, builds
// the Rust scene mirror per case, computes the 6 Rust AABBs, and asserts each ≈ the
// corpus's TS-expected within eps.
//
// THE LOAD-BEARING CONSTRAINT (baked into the generator, re-asserted here): every
// ANCESTOR-chain rotation is 0 — TS composes ancestor transforms ADDITIVELY (rotations
// sum, child positions not rotated by ancestor rotation, scale 1), Rust composes a FULL
// hierarchical matrix, and the two agree ONLY when every ancestor rotation ≡ 0. The
// leaf's rotation is free (a rotated leaf is fine and important to test).
//
// HONEST SCOPE — what this gate does and does NOT prove: it proves TS hit-test math
// (`@repo/engine/geometry`) ↔ Rust render-cull math agree on world-space AABBs ONLY
// where the engine's `getWorldTransform` additive model is exact — i.e. when every
// ANCESTOR rotation is 0 (a rotated LEAF is covered; a rotated ANCESTOR is intentionally
// out of scope). Under a rotated ancestor, TS (additive sum) and Rust (full matrix
// composition) diverge by the documented pre-existing engine limitation — that case is
// NOT closed by this gate and remains a separate engine-fidelity item. So "hit-test
// stays TS" is licensed WITHIN this envelope, not universally.
//
// The 6 pairs and their Rust counterparts:
//   1 corners+bounds (leaf)        ↔ world_aabb(leaf) [no mods]
//   2 rotated visual bounds, pad 0 ↔ world_aabb(leaf) [no mods]  (== pair 1)
//   3 world bounds, unrotated      ↔ world_aabb(leaf) with leaf rotation 0
//   4 world translation {x,y}      ↔ parent_world_affine(leaf) translation + leaf x/y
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
use render_core::scene::shapes_pool::{Aabb, ShapesPool, ROOT_PARENT};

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
    eps_abs: f32,
    #[serde(rename = "epsRel")]
    eps_rel: f32,
}

#[derive(Deserialize)]
struct Case {
    inputs: CaseInputs,
    expected: CaseExpected,
}

#[derive(Deserialize)]
struct ChainNode {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[derive(Deserialize)]
struct Leaf {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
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
struct ModifierSpec {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
}

#[derive(Deserialize)]
struct CaseInputs {
    ancestors: Vec<ChainNode>,
    leaf: Leaf,
    strokes: Vec<StrokeSpec>,
    effects: Vec<EffectSpec>,
    modifier: ModifierSpec,
}

#[derive(Deserialize, Clone, Copy)]
struct JsonBounds {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[derive(Deserialize, Clone, Copy)]
struct JsonPoint {
    x: f32,
    y: f32,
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
    #[serde(rename = "paintedOutset")]
    painted_outset: f32,
}

// ── Mirror construction (the engine model, ancestors first) ──────────────────

const LEAF_ID: u32 = 1000;

/// Build a `ShapesPool` from a case: ancestors as plain frames (rotation 0 — the
/// load-bearing constraint), the leaf (id `LEAF_ID`) as a rect carrying the case's
/// strokes + effects. Returns the leaf id. Ancestor ids are 1..=n, root-first; the
/// leaf parents under the deepest ancestor (or root when the chain is empty).
fn build_pool(inputs: &CaseInputs, leaf_rotation: f32) -> ShapesPool {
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
            rotation: 0.0, // ancestor rotation ≡ 0 (the whole reason equivalence holds)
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
        rotation: leaf_rotation,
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

fn close(got: f32, want: f32, eps_abs: f32, eps_rel: f32) -> bool {
    (got - want).abs() <= eps_abs + want.abs() * eps_rel
}

fn assert_aabb_eq(got: Aabb, want: JsonBounds, eps_abs: f32, eps_rel: f32, ctx: &str) {
    assert!(
        close(got.x, want.x, eps_abs, eps_rel)
            && close(got.y, want.y, eps_abs, eps_rel)
            && close(got.w, want.width, eps_abs, eps_rel)
            && close(got.h, want.height, eps_abs, eps_rel),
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
    assert!(!corpus.cases.is_empty(), "empty corpus");

    let no_mods = Modifiers::new();

    for (i, case) in corpus.cases.iter().enumerate() {
        let inputs = &case.inputs;
        let expected = &case.expected;

        // Note: `build_pool` pins every ancestor rotation to 0 — the forbidden
        // (intentionally-divergent) region is unreachable from this harness.

        // ── Pair 1 — corners + bounds (leaf, free rotation). ──────────────────
        let pool = build_pool(inputs, inputs.leaf.rotation);
        let aabb = pool
            .world_aabb(LEAF_ID, &no_mods)
            .expect("leaf is in the pool");
        assert_aabb_eq(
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
            aabb,
            expected.rotated_visual_no_pad,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 2 (rotatedVisualNoPad)"),
        );

        // ── Pair 3 — world bounds, leaf unrotated. ────────────────────────────
        let pool_unrot = build_pool(inputs, 0.0);
        let aabb_unrot = pool_unrot
            .world_aabb(LEAF_ID, &no_mods)
            .expect("leaf is in the pool");
        assert_aabb_eq(
            aabb_unrot,
            expected.world_bounds_unrotated,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 3 (worldBoundsUnrotated)"),
        );

        // ── Pair 4 — world translation {x,y}. ─────────────────────────────────
        // Ancestors have rotation 0, so `parent_world_affine` is a pure
        // translation; the leaf's world origin is that translation + the leaf's
        // local x/y (mirrors TS `getWorldTransform`'s additive sum).
        let parent_affine = pool
            .parent_world_affine(LEAF_ID, &no_mods)
            .expect("leaf is in the pool");
        // `map_point` is private; map a degenerate 0×0 rect — its AABB origin IS
        // the affine's translation component (the parent world offset, pure
        // translation since every ancestor rotation is 0).
        let parent_origin = parent_affine.map_rect_aabb(0.0, 0.0);
        let world_x = parent_origin.x + inputs.leaf.x;
        let world_y = parent_origin.y + inputs.leaf.y;
        assert!(
            close(world_x, expected.world_translation.x, eps_abs, eps_rel)
                && close(world_y, expected.world_translation.y, eps_abs, eps_rel),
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
            0.0,
            false,
        );
        let aabb_mod = pool
            .world_aabb(LEAF_ID, &mods)
            .expect("leaf is in the pool");
        assert_aabb_eq(
            aabb_mod,
            expected.modifier_aabb,
            eps_abs,
            eps_rel,
            &format!("case {i} pair 5 (modifierAabb)"),
        );

        // ── Pair 6 — painted_outset = stroke outset + effect padding. ─────────
        let leaf = pool.get(LEAF_ID).expect("leaf is in the pool");
        let outset = painted_outset(leaf);
        assert!(
            close(outset, expected.painted_outset, eps_abs, eps_rel),
            "case {i} pair 6 (paintedOutset): got {outset}, want {}",
            expected.painted_outset,
        );
    }
}
