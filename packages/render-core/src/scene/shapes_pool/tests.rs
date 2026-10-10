use super::*;
use crate::scene::modifiers::EffectiveLocal;
use proptest::prelude::*;
use std::collections::{BTreeMap, BTreeSet};

fn shape(id: u32, parent: u32) -> Shape {
    Shape {
        id,
        parent,
        ..Shape::default()
    }
}

fn pool_with_children() -> ShapesPool {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    pool.upsert(shape(2, 1));
    pool.upsert(shape(3, 1));
    pool.upsert(shape(4, 1));
    pool
}

#[test]
fn exhausted_sibling_order_keys_rebase_without_changing_paint_order() {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(9, ROOT_PARENT));
    pool.upsert(shape(2, ROOT_PARENT));
    pool.child_orders.insert(9, (ROOT_PARENT, usize::MAX - 1));
    pool.child_orders.insert(2, (ROOT_PARENT, usize::MAX));
    let retained = pool.pin();

    pool.upsert(shape(1, ROOT_PARENT));
    assert_eq!(pool.roots(), &[9, 2, 1]);
    assert_eq!(pool.child_order(9), Some((ROOT_PARENT, 0)));
    assert_eq!(pool.child_order(2), Some((ROOT_PARENT, 1)));
    assert_eq!(pool.child_order(1), Some((ROOT_PARENT, 2)));
    assert_eq!(pool.pinned(&retained).roots(), &[9, 2]);
}

fn kind_shape(id: u32, parent: u32, kind: Kind) -> Shape {
    Shape {
        id,
        parent,
        kind,
        ..Shape::default()
    }
}

fn effect_shape(id: u32, parent: u32, visible: bool) -> Shape {
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    Shape {
        id,
        parent,
        effects: vec![Effect {
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 4.0,
            spread: 0.0,
        }],
        ..Shape::default()
    }
}

fn image_fill_shape(id: u32, parent: u32, visible: bool) -> Shape {
    use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
    Shape {
        id,
        parent,
        fills: vec![Fill {
            visible,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Image {
                image: ImageRef {
                    asset_id: 7,
                    ..Default::default()
                },
            },
        }],
        ..Shape::default()
    }
}

#[test]
fn image_fill_bucket_tracks_visible_image_paints() {
    let mut pool = ShapesPool::new();
    pool.upsert(image_fill_shape(1, ROOT_PARENT, true));
    pool.upsert(image_fill_shape(2, ROOT_PARENT, false));
    assert_eq!(sorted(pool.image_fill_ids()), vec![1]);

    pool.upsert(image_fill_shape(1, ROOT_PARENT, false));
    pool.upsert(image_fill_shape(2, ROOT_PARENT, true));
    assert_eq!(sorted(pool.image_fill_ids()), vec![2]);

    pool.remove(2);
    assert_eq!(sorted(pool.image_fill_ids()), Vec::<u32>::new());
}

#[test]
fn per_kind_counts_track_insert_and_remove() {
    let mut pool = ShapesPool::new();
    assert_eq!(pool.text_count(), 0);
    assert_eq!(pool.image_count(), 0);
    assert_eq!(pool.instance_count(), 0);
    assert_eq!(pool.effect_node_count(), 0);

    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
    pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Instance));
    pool.upsert(kind_shape(4, ROOT_PARENT, Kind::Rect)); // a kind we don't count
    assert_eq!(pool.text_count(), 1);
    assert_eq!(pool.image_count(), 1);
    assert_eq!(pool.instance_count(), 1);

    pool.remove(2); // drop the image
    assert_eq!(pool.image_count(), 0);
    assert_eq!(pool.text_count(), 1);
    assert_eq!(pool.instance_count(), 1);

    pool.remove(1);
    pool.remove(3);
    assert_eq!(pool.text_count(), 0);
    assert_eq!(pool.instance_count(), 0);
}

#[test]
fn in_place_kind_flip_adjusts_counts() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    assert_eq!(pool.text_count(), 1);
    assert_eq!(pool.image_count(), 0);
    // Re-upsert the SAME id as an image — the old text contribution must be
    // dropped and the new image contribution added (no double-count, no leak).
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Image));
    assert_eq!(pool.text_count(), 0);
    assert_eq!(pool.image_count(), 1);
}

#[test]
fn effect_node_count_tracks_visible_effects() {
    let mut pool = ShapesPool::new();
    pool.upsert(effect_shape(1, ROOT_PARENT, true));
    pool.upsert(effect_shape(2, ROOT_PARENT, false)); // invisible effect — not counted
    assert_eq!(pool.effect_node_count(), 1);

    // Flip node 1's effect to invisible in place → count drops.
    pool.upsert(effect_shape(1, ROOT_PARENT, false));
    assert_eq!(pool.effect_node_count(), 0);

    // Flip node 2's effect to visible in place → count rises.
    pool.upsert(effect_shape(2, ROOT_PARENT, true));
    assert_eq!(pool.effect_node_count(), 1);

    pool.remove(2);
    assert_eq!(pool.effect_node_count(), 0);
}

#[test]
fn clear_resets_all_counts() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
    pool.upsert(effect_shape(3, ROOT_PARENT, true));
    pool.clear();
    assert_eq!(pool.text_count(), 0);
    assert_eq!(pool.image_count(), 0);
    assert_eq!(pool.instance_count(), 0);
    assert_eq!(pool.effect_node_count(), 0);
}

/// Collect a bucket into a sorted Vec so tests can assert exact membership.
fn sorted(ids: impl Iterator<Item = u32>) -> Vec<u32> {
    let mut v: Vec<u32> = ids.collect();
    v.sort_unstable();
    v
}

#[test]
fn per_kind_buckets_track_insert_and_remove() {
    let mut pool = ShapesPool::new();
    assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());

    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
    pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Instance));
    pool.upsert(kind_shape(4, ROOT_PARENT, Kind::Rect)); // not bucketed
    assert_eq!(sorted(pool.text_ids()), vec![1]);
    assert_eq!(sorted(pool.image_ids()), vec![2]);
    assert_eq!(sorted(pool.instance_ids()), vec![3]);

    pool.remove(2);
    assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.text_ids()), vec![1]);
    assert_eq!(sorted(pool.instance_ids()), vec![3]);
}

#[test]
fn in_place_kind_flip_moves_id_between_buckets() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    assert_eq!(sorted(pool.text_ids()), vec![1]);
    assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
    // Flip the SAME id from text → image: it must LEAVE text and ENTER image,
    // never appear in both (the bucket-exactness invariant).
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Image));
    assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.image_ids()), vec![1]);
}

#[test]
fn effect_node_bucket_tracks_visible_effects() {
    let mut pool = ShapesPool::new();
    pool.upsert(effect_shape(1, ROOT_PARENT, true));
    pool.upsert(effect_shape(2, ROOT_PARENT, false)); // invisible — not bucketed
    assert_eq!(sorted(pool.effect_node_ids()), vec![1]);

    // Flip node 1's effect to invisible in place → leaves the bucket.
    pool.upsert(effect_shape(1, ROOT_PARENT, false));
    assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());

    // Flip node 2's effect to visible in place → enters the bucket.
    pool.upsert(effect_shape(2, ROOT_PARENT, true));
    assert_eq!(sorted(pool.effect_node_ids()), vec![2]);

    pool.remove(2);
    assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());
}

#[test]
fn buckets_clear_resets_membership() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Image));
    pool.upsert(effect_shape(3, ROOT_PARENT, true));
    pool.clear();
    assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.instance_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.effect_node_ids()), Vec::<u32>::new());
}

#[test]
fn recursive_remove_drops_descendants_from_buckets() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Frame));
    pool.upsert(kind_shape(2, 1, Kind::Text));
    pool.upsert(kind_shape(3, 2, Kind::Image));
    assert_eq!(sorted(pool.text_ids()), vec![2]);
    assert_eq!(sorted(pool.image_ids()), vec![3]);
    // Removing the frame cascades — descendants must leave their buckets too.
    pool.remove(1);
    assert_eq!(sorted(pool.text_ids()), Vec::<u32>::new());
    assert_eq!(sorted(pool.image_ids()), Vec::<u32>::new());
}

#[test]
fn bucket_count_parity_holds_across_mixed_mutations() {
    // The buckets must stay an EXACT cardinality match for the counts at all
    // times — the count is the O(1) gate, the bucket is its working set.
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(2, ROOT_PARENT, Kind::Text));
    pool.upsert(kind_shape(3, ROOT_PARENT, Kind::Image));
    pool.upsert(effect_shape(4, ROOT_PARENT, true));
    // A node that is BOTH an image kind AND carries a visible effect lands in
    // two buckets — count parity must still hold for each independently.
    let mut img_fx = kind_shape(5, ROOT_PARENT, Kind::Image);
    img_fx.effects = effect_shape(0, 0, true).effects;
    pool.upsert(img_fx);

    let check = |p: &ShapesPool| {
        assert_eq!(p.text_ids().count(), p.text_count());
        assert_eq!(p.image_ids().count(), p.image_count());
        assert_eq!(p.instance_ids().count(), p.instance_count());
        assert_eq!(p.effect_node_ids().count(), p.effect_node_count());
    };
    check(&pool);

    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Instance)); // flip text → instance
    check(&pool);
    pool.remove(3);
    check(&pool);
    pool.upsert(effect_shape(4, ROOT_PARENT, false)); // effect off
    check(&pool);
}

#[test]
fn recursive_remove_decrements_descendant_counts() {
    let mut pool = ShapesPool::new();
    pool.upsert(kind_shape(1, ROOT_PARENT, Kind::Frame));
    pool.upsert(kind_shape(2, 1, Kind::Text));
    pool.upsert(kind_shape(3, 2, Kind::Image));
    assert_eq!(pool.text_count(), 1);
    assert_eq!(pool.image_count(), 1);
    // Removing the frame cascades to its text + image descendants.
    pool.remove(1);
    assert_eq!(pool.text_count(), 0);
    assert_eq!(pool.image_count(), 0);
}

#[test]
fn reorder_children_replaces_order_and_reports_minimal_moved_set() {
    let mut pool = pool_with_children();
    assert_eq!(pool.children_of(1), &[2, 3, 4]);
    // [2,3,4] → [4,2,3] bumps the LAST child to the FRONT. Only id 4 actually
    // crossed anything — 2 and 3 kept their relative order — so the MINIMAL
    // moved set is {4}, not all three (the LIS-complement, not index-equality).
    assert_eq!(pool.reorder_children(1, &[4, 2, 3]), Some(vec![4]));
    assert_eq!(pool.children_of(1), &[4, 2, 3]);
}

#[test]
fn reorder_children_reports_only_the_moved_ids() {
    let mut pool = pool_with_children();
    // Identity: nothing moved.
    assert_eq!(pool.reorder_children(1, &[2, 3, 4]), Some(vec![]));
    // [2,3,4] → [2,4,3] swaps the tail two: 2 keeps its slot, and one of {3,4}
    // is on the kept subsequence while the other is the single mover.
    assert_eq!(pool.reorder_children(1, &[2, 4, 3]), Some(vec![4]));
}

#[test]
fn reorder_children_front_insert_moves_only_one_not_the_whole_shifted_band() {
    // The 67ms-blocker shape: a long child list with the LAST element bumped to
    // the FRONT. Every other id's ABSOLUTE index shifts by one, but their
    // RELATIVE order is unchanged, so the minimal moved set is exactly {the
    // bumped id} — NOT the whole list. This is the bound that makes the root
    // reorder O(1) instead of O(roots).
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    let n = 50u32;
    for id in 10..(10 + n) {
        pool.upsert(shape(id, 1));
    }
    let old: Vec<u32> = (10..(10 + n)).collect();
    assert_eq!(pool.children_of(1), old.as_slice());
    // Move the last (id 10+n-1) to the front.
    let mut new = vec![10 + n - 1];
    new.extend(10..(10 + n - 1));
    assert_eq!(pool.reorder_children(1, &new), Some(vec![10 + n - 1]));
}

#[test]
fn reorder_children_rejects_mismatched_sets_without_mutating() {
    let mut pool = pool_with_children();
    // Missing member.
    assert_eq!(pool.reorder_children(1, &[2, 3]), None);
    // Foreign member.
    assert_eq!(pool.reorder_children(1, &[2, 3, 99]), None);
    // Duplicate (same length, but not the same set).
    assert_eq!(pool.reorder_children(1, &[2, 3, 3]), None);
    assert_eq!(pool.children_of(1), &[2, 3, 4]);
}

#[test]
fn reorder_children_accepts_empty_for_childless_parent() {
    let mut pool = pool_with_children();
    assert_eq!(pool.reorder_children(2, &[]), Some(vec![]));
    // Root works too.
    assert_eq!(pool.reorder_children(ROOT_PARENT, &[1]), Some(vec![]));
}

// ── P0 #13: would_create_parent_cycle (the wire-boundary cycle guard) ────
// First principles: linking `child`'s parent to `new_parent` closes a cycle
// iff `new_parent == child` (self-parent) OR walking up `new_parent`'s
// EXISTING chain reaches `child`. An unknown ancestor (forward reference) is
// treated as root → NOT a cycle. These pin the primary defense that makes an
// adversarial buffer unable to construct a cycle in the first place.

#[test]
fn cycle_guard_flags_self_parent() {
    // Self-parent is the trivial one-hop cycle — flagged even when the id
    // isn't in the pool yet (the check is on the requested link, not state).
    let pool = ShapesPool::new();
    assert!(pool.would_create_parent_cycle(5, 5));
}

#[test]
fn cycle_guard_flags_a_direct_two_cycle_against_current_state() {
    // Pool: 2 is a child of 1 (1 at root). Requesting 1's parent = 2 would
    // close 1→2→1. Walk up from new_parent 2: 2's parent is 1 == child → cycle.
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    pool.upsert(shape(2, 1));
    assert!(pool.would_create_parent_cycle(1, 2));
}

#[test]
fn cycle_guard_flags_a_multi_hop_loop() {
    // Chain 1 ← 2 ← 3 (3 under 2 under 1). Requesting 1's parent = 3 closes
    // 1→3→2→1. Walk up from 3 reaches 1 after two hops → cycle.
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    pool.upsert(shape(2, 1));
    pool.upsert(shape(3, 2));
    assert!(pool.would_create_parent_cycle(1, 3));
}

#[test]
fn cycle_guard_allows_non_cyclic_and_forward_references() {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    pool.upsert(shape(2, ROOT_PARENT));
    // Sibling reparent (1 under 2): walking up from 2 reaches root, not 1.
    assert!(!pool.would_create_parent_cycle(1, 2));
    // Root parent is never a cycle.
    assert!(!pool.would_create_parent_cycle(1, ROOT_PARENT));
    // Forward parent reference (99 not yet in the pool) → treated as root,
    // NOT a cycle — the documented forward-reference contract is unaffected.
    assert!(!pool.would_create_parent_cycle(5, 99));
}

fn geo_shape(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent,
        x,
        y,
        w,
        h,
        ..Shape::default()
    }
}

fn no_drag() -> Modifiers {
    Modifiers::new()
}

/// f32 trig leaves tiny residue at exact right angles — compare with eps.
fn assert_aabb_close(aabb: Aabb, x: f32, y: f32, w: f32, h: f32) {
    let eps = 1e-3;
    assert!(
        (aabb.x - x).abs() < eps
            && (aabb.y - y).abs() < eps
            && (aabb.w - w).abs() < eps
            && (aabb.h - h).abs() < eps,
        "expected ({x}, {y}, {w}, {h}), got {aabb:?}"
    );
}

fn text_shape(id: u32, parent: u32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Text,
        ..Shape::default()
    }
}

#[test]
fn text_version_tracks_inputs_and_never_reuses_a_removed_identity() {
    let mut pool = ShapesPool::new();
    assert_eq!(pool.version_of(1), 0);
    let mut text = text_shape(1, ROOT_PARENT);
    pool.upsert(text.clone());
    let initial = pool.version_of(1);
    assert!(initial > 0);
    pool.upsert(text.clone());
    assert_eq!(pool.version_of(1), initial);
    text.text = Some(crate::text::doc::TextData::default());
    pool.upsert(text.clone());
    let changed = pool.version_of(1);
    assert!(changed > initial);
    pool.upsert(shape(2, ROOT_PARENT));
    assert_eq!(pool.version_of(2), 0);
    pool.remove(1);
    assert_eq!(pool.version_of(1), 0);
    pool.upsert(text.clone());
    let reinserted = pool.version_of(1);
    assert!(reinserted > changed);
    pool.clear();
    assert_eq!(pool.version_of(1), 0);
    pool.upsert(text);
    assert!(pool.version_of(1) > reinserted);
}

#[test]
fn world_aabb_unrotated_equals_world_rect() {
    let mut pool = ShapesPool::new();
    pool.upsert(geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0));
    assert_aabb_close(
        pool.world_aabb(1, &no_drag()).unwrap(),
        10.0,
        20.0,
        100.0,
        50.0,
    );
    assert!(pool.world_aabb(99, &no_drag()).is_none());
}

#[test]
fn world_aabb_rotated_matches_hand_computed_corners() {
    // 100×50 at (10,20) rotated 90° about its center (60,45): the AABB
    // swaps width/height around the (unmoved) center →
    // x ∈ [60−25, 60+25] = [35, 85], y ∈ [45−50, 45+50] = [−5, 95].
    let mut pool = ShapesPool::new();
    let mut s = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
    s.rotation = 90.0;
    pool.upsert(s);
    assert_aabb_close(
        pool.world_aabb(1, &no_drag()).unwrap(),
        35.0,
        -5.0,
        50.0,
        100.0,
    );
}

#[test]
fn world_aabb_child_under_rotated_parent_matches_paint_model_d10() {
    // The EXACT scene of paint.rs's D10 pixel test: parent frame (0,0)
    // 100×100 rotated 90°, child (150,0) 80×20. Paint puts the child's
    // world center at (90,190) rotated 90° → AABB x ∈ [80,100],
    // y ∈ [150,230]. This pins the hand-rolled affine to the Skia matrix
    // path — the two must produce the same numbers.
    let mut pool = ShapesPool::new();
    let mut parent = geo_shape(1, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0);
    parent.rotation = 90.0;
    pool.upsert(parent);
    pool.upsert(geo_shape(2, 1, 150.0, 0.0, 80.0, 20.0));
    assert_aabb_close(
        pool.world_aabb(2, &no_drag()).unwrap(),
        80.0,
        150.0,
        20.0,
        80.0,
    );
}

#[test]
fn world_aabb_inherits_ancestor_drag_translation() {
    // Drag overlay on the parent shifts the child's world AABB too — the
    // translation composes BEFORE the parent's local matrix (D10 mirror of
    // the paint walk's modifier handling).
    let mut pool = ShapesPool::new();
    pool.upsert(geo_shape(1, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0));
    pool.upsert(geo_shape(2, 1, 10.0, 10.0, 30.0, 30.0));
    let mut drag = Modifiers::new();
    drag.set_modifier(1, 200.0, 0.0);
    assert_aabb_close(pool.world_aabb(2, &drag).unwrap(), 210.0, 10.0, 30.0, 30.0);
    assert_aabb_close(pool.world_aabb(1, &drag).unwrap(), 200.0, 0.0, 100.0, 100.0);
}

#[test]
fn world_aabb_flip_horizontal_keeps_rect_bounds() {
    // A center-pivot horizontal flip mirrors geometry in place — the AABB
    // of the plain rect is unchanged.
    let mut pool = ShapesPool::new();
    let mut s = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
    s.flip_horizontal = true;
    pool.upsert(s);
    assert_aabb_close(
        pool.world_aabb(1, &no_drag()).unwrap(),
        10.0,
        20.0,
        100.0,
        50.0,
    );
}

// ── skew: the local frame's axes (`Shape::skew` convention) ─────────────────

/// Map ONE local point through an `Affine`. `map_point` is private; a
/// degenerate rect's AABB origin IS the mapped point (same idiom as
/// `tests/transform_equivalence.rs`), so the probe stays on the public surface.
fn map_local_point(m: &Affine, x: f32, y: f32) -> (f32, f32) {
    let p = m.map_rect_aabb_ltrb(x, y, x, y);
    (p.x, p.y)
}

/// Direction of `(dx, dy)` in degrees, wrapped into `[-180, 180)`.
fn direction_deg(dx: f32, dy: f32) -> f32 {
    let deg = dy.atan2(dx).to_degrees();
    ((deg + 180.0).rem_euclid(360.0)) - 180.0
}

fn assert_angle_close(got: f32, want: f32, ctx: &str) {
    let delta = (((got - want) + 180.0).rem_euclid(360.0)) - 180.0;
    assert!(delta.abs() < 1e-3, "{ctx}: got {got}°, want {want}°");
}

#[test]
fn local_affine_axes_follow_the_skew_convention() {
    // The convention itself (`Shape::skew`), asserted on the AXES rather than
    // on a downstream AABB: the mapped X edge is `w · (cos θ, sin θ)` and the
    // mapped Y edge is `h · (cos(θ + 90° − s), sin(θ + 90° − s))`.
    //
    // Length and direction are pinned SEPARATELY, and that is the whole point:
    // a CSS-style `skewX`/`skewY` shear tilts an axis by STRETCHING it, so it
    // would pass a direction-only check while making `w`/`h` stop being the
    // parallelogram's side lengths. Here both axes stay exactly `w` / `h` long.
    for &rotation in &[0.0f32, 30.0, 90.0, -125.0] {
        for &skew in &[0.0f32, 25.0, -52.5, 80.0] {
            let mut s = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
            s.rotation = rotation;
            s.skew = skew;
            let eff = EffectiveLocal::from_shape(&s);
            let m = local_affine(&eff);

            let origin = map_local_point(&m, 0.0, 0.0);
            let x_end = map_local_point(&m, s.w, 0.0);
            let y_end = map_local_point(&m, 0.0, s.h);
            let x_axis = (x_end.0 - origin.0, x_end.1 - origin.1);
            let y_axis = (y_end.0 - origin.0, y_end.1 - origin.1);

            let ctx = format!("rotation {rotation}° skew {skew}°");
            assert_angle_close(direction_deg(x_axis.0, x_axis.1), rotation, &ctx);
            assert_angle_close(
                direction_deg(y_axis.0, y_axis.1),
                rotation + 90.0 - skew,
                &ctx,
            );
            let x_len = x_axis.0.hypot(x_axis.1);
            let y_len = y_axis.0.hypot(y_axis.1);
            assert!(
                (x_len - s.w).abs() < 1e-3 && (y_len - s.h).abs() < 1e-3,
                "{ctx}: side lengths must stay ({}, {}), got ({x_len}, {y_len})",
                s.w,
                s.h,
            );
        }
    }
}

#[test]
fn local_affine_flip_negates_the_x_axis_and_leaves_the_skewed_y_axis_alone() {
    // The shear sits BETWEEN the rotation and the flip. That ordering is what
    // makes a flip mirror the X axis while the Y axis — the one the skew tilts
    // — is untouched, so flipping a skewed node preserves its shear instead of
    // reflecting it. Composing the flip BEFORE the shear passes every
    // unskewed test and fails exactly here.
    let mut plain = geo_shape(1, ROOT_PARENT, 10.0, 20.0, 100.0, 50.0);
    plain.rotation = 30.0;
    plain.skew = 40.0;
    let mut flipped = plain.clone();
    flipped.flip_horizontal = true;

    let axes = |s: &Shape| {
        let m = local_affine(&EffectiveLocal::from_shape(s));
        let origin = map_local_point(&m, 0.0, 0.0);
        let x_end = map_local_point(&m, s.w, 0.0);
        let y_end = map_local_point(&m, 0.0, s.h);
        (
            (x_end.0 - origin.0, x_end.1 - origin.1),
            (y_end.0 - origin.0, y_end.1 - origin.1),
        )
    };
    let (plain_x, plain_y) = axes(&plain);
    let (flipped_x, flipped_y) = axes(&flipped);

    assert!(
        (flipped_x.0 + plain_x.0).abs() < 1e-3 && (flipped_x.1 + plain_x.1).abs() < 1e-3,
        "flip must NEGATE the X axis: {plain_x:?} → {flipped_x:?}"
    );
    assert!(
        (flipped_y.0 - plain_y.0).abs() < 1e-3 && (flipped_y.1 - plain_y.1).abs() < 1e-3,
        "flip must leave the skewed Y axis alone: {plain_y:?} → {flipped_y:?}"
    );
}

// ── reverse variant→instances index (#2/#3) ────────────────────────────────

fn instance_shape(id: u32, parent: u32, variant: Option<u32>) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Instance,
        instance_variant: variant,
        ..Shape::default()
    }
}

#[test]
fn variant_index_links_instances_to_their_variant_root() {
    // Two instances of variant 10, one of variant 20. The reverse index resolves
    // each variant to exactly its instances (the #2/#3 repaint fan-out).
    let mut pool = ShapesPool::new();
    pool.upsert(shape(10, ROOT_PARENT)); // variant root
    pool.upsert(shape(20, ROOT_PARENT)); // another variant root
    pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
    pool.upsert(instance_shape(101, ROOT_PARENT, Some(10)));
    pool.upsert(instance_shape(102, ROOT_PARENT, Some(20)));

    assert!(pool.is_variant_key(10));
    assert!(pool.is_variant_key(20));
    assert!(!pool.is_variant_key(999));
    let mut of_10 = pool.instances_of(10);
    of_10.sort_unstable();
    assert_eq!(of_10, vec![100, 101]);
    assert_eq!(pool.instances_of(20), vec![102]);
}

#[test]
fn owning_variants_of_walks_up_to_the_variant_root() {
    // Variant 10 → child 11 → grandchild 12, with one instance of 10. Editing the
    // GRANDCHILD resolves up to variant 10 (the whole subtree is snapshotted); an
    // UNRELATED root resolves to nothing. (Re-homed from the deleted
    // `invalidated_variant_ids` tests — the ancestor walk lives on the pool now.)
    let mut pool = ShapesPool::new();
    pool.upsert(shape(10, ROOT_PARENT));
    pool.upsert(shape(11, 10));
    pool.upsert(shape(12, 11));
    pool.upsert(shape(30, ROOT_PARENT)); // unrelated
    pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));

    assert_eq!(pool.owning_variants_of(12), vec![10]);
    assert_eq!(pool.owning_variants_of(11), vec![10]);
    assert_eq!(pool.owning_variants_of(10), vec![10]); // a variant root edited directly
    assert!(pool.owning_variants_of(30).is_empty());
}

#[test]
fn variant_index_prunes_when_the_last_instance_leaves() {
    // Removing the only instance drops the variant key entirely — no phantom that
    // would make `is_variant_key` lie after the instance is gone.
    let mut pool = ShapesPool::new();
    pool.upsert(shape(10, ROOT_PARENT));
    pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
    assert!(pool.is_variant_key(10));
    pool.remove(100);
    assert!(!pool.is_variant_key(10));
    assert!(pool.instances_of(10).is_empty());
}

#[test]
fn variant_index_follows_an_in_place_relink() {
    // An in-place upsert that re-points an instance from variant 10 to 20 moves it
    // between buckets (old link removed, new added) — no stale entry under 10.
    let mut pool = ShapesPool::new();
    pool.upsert(shape(10, ROOT_PARENT));
    pool.upsert(shape(20, ROOT_PARENT));
    pool.upsert(instance_shape(100, ROOT_PARENT, Some(10)));
    assert_eq!(pool.instances_of(10), vec![100]);
    pool.upsert(instance_shape(100, ROOT_PARENT, Some(20)));
    assert!(pool.instances_of(10).is_empty());
    assert!(!pool.is_variant_key(10));
    assert_eq!(pool.instances_of(20), vec![100]);
}

fn versioned_shape(id: u32, parent: u32, value: i16) -> Shape {
    Shape {
        id,
        parent,
        x: f32::from(value),
        ..Shape::default()
    }
}

#[test]
fn pin_before_upsert_reads_the_pre_mutation_shape() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    let pin = pool.pin();

    pool.upsert(versioned_shape(1, ROOT_PARENT, 20));

    assert_eq!(pool.pinned(&pin).get(1).map(|shape| shape.x), Some(10.0));
    assert_eq!(pool.get(1).map(|shape| shape.x), Some(20.0));
}

#[test]
fn pin_before_remove_keeps_the_removed_subtree_visible() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, 1, 20));
    let pin = pool.pin();

    pool.remove(1);

    let pinned = pool.pinned(&pin);
    assert_eq!(pinned.roots(), &[1]);
    assert_eq!(pinned.children_of(1), &[2]);
    assert!(pinned.get(1).is_some());
    assert!(pinned.get(2).is_some());
    assert!(pool.is_empty());
}

#[test]
fn pin_before_reparent_reads_old_root_and_parent_lists() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, ROOT_PARENT, 20));
    let pin = pool.pin();

    pool.upsert(versioned_shape(2, 1, 20));

    let pinned = pool.pinned(&pin);
    assert_eq!(pinned.get(2).map(|shape| shape.parent), Some(ROOT_PARENT));
    assert_eq!(pinned.roots(), &[1, 2]);
    assert!(pinned.children_of(1).is_empty());
    assert_eq!(pool.roots(), &[1]);
    assert_eq!(pool.children_of(1), &[2]);
}

#[test]
fn pin_before_root_and_nested_reorder_reads_both_old_orders() {
    let mut pool = ShapesPool::new();
    pool.upsert(shape(1, ROOT_PARENT));
    pool.upsert(shape(2, ROOT_PARENT));
    pool.upsert(shape(3, 1));
    pool.upsert(shape(4, 1));
    let pin = pool.pin();

    assert!(pool.reorder_children(ROOT_PARENT, &[2, 1]).is_some());
    assert!(pool.reorder_children(1, &[4, 3]).is_some());

    let pinned = pool.pinned(&pin);
    assert_eq!(pinned.roots(), &[1, 2]);
    assert_eq!(pinned.children_of(1), &[3, 4]);
}

#[test]
fn creation_after_pin_is_absent_from_shapes_and_hierarchy() {
    let mut pool = ShapesPool::new();
    let pin = pool.pin();

    pool.upsert(versioned_shape(7, ROOT_PARENT, 70));

    let pinned = pool.pinned(&pin);
    assert!(pinned.get(7).is_none());
    assert!(pinned.roots().is_empty());
    assert_eq!(pool.roots(), &[7]);
}

#[test]
fn clear_after_pin_keeps_the_complete_pinned_scene() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, 1, 20));
    pool.upsert(versioned_shape(3, 1, 30));
    let pin = pool.pin();

    pool.clear();

    let pinned = pool.pinned(&pin);
    assert_eq!(pinned.roots(), &[1]);
    assert_eq!(pinned.children_of(1), &[2, 3]);
    assert_eq!(pinned.get(2).map(|shape| shape.x), Some(20.0));
    assert!(pool.is_empty());
}

#[test]
fn two_pins_across_mutations_keep_independent_revisions() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    let older = pool.pin();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 20));
    let newer = pool.pin();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 30));

    assert_eq!(pool.pinned(&older).get(1).map(|shape| shape.x), Some(10.0));
    assert_eq!(pool.pinned(&newer).get(1).map(|shape| shape.x), Some(20.0));
    assert_eq!(pool.get(1).map(|shape| shape.x), Some(30.0));
}

#[test]
fn dropping_one_same_revision_pin_does_not_release_the_other() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    let first = pool.pin();
    let second = pool.pin();
    drop(first);

    pool.upsert(versioned_shape(1, ROOT_PARENT, 20));

    assert_eq!(pool.pinned(&second).get(1).map(|shape| shape.x), Some(10.0));
}

#[test]
fn history_collection_follows_the_oldest_live_pin() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    let older = pool.pin();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 20));
    let newer = pool.pin();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 30));
    assert_eq!(pool.history_entry_count_for_test(), 2);

    drop(older);
    assert_eq!(pool.history_entry_count_for_test(), 1);
    assert_eq!(pool.pinned(&newer).get(1).map(|shape| shape.x), Some(20.0));

    drop(newer);
    assert_eq!(pool.history_entry_count_for_test(), 0);
}

#[test]
fn retained_history_captures_each_needed_value_once_between_pins() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, ROOT_PARENT, 20));
    for id in 3..=14 {
        pool.upsert(versioned_shape(id, 1, id as i16));
    }
    let older = pool.pin();
    let revision = pool.pin_registry().revision();

    for id in 3..=14 {
        pool.upsert(versioned_shape(id, 2, id as i16 + 100));
    }
    for id in 3..=14 {
        pool.upsert(versioned_shape(id, 2, id as i16 + 200));
    }
    // Twelve changed shapes and the two changed child lists have one value
    // each that the single retained snapshot can read. Later edits cannot
    // require additional copies until another revision is pinned.
    assert_eq!(pool.history_entry_count_for_test(), 14);
    assert_eq!(pool.pin_registry().revision(), revision + 24);
    let old = pool.pinned(&older);
    assert_eq!(old.roots(), &[1, 2]);
    assert_eq!(old.children_of(1), &(3..=14).collect::<Vec<_>>());
    assert!(old.children_of(2).is_empty());
    for id in 3..=14 {
        assert_eq!(
            old.get(id).map(|shape| (shape.parent, shape.x)),
            Some((1, id as f32))
        );
    }

    let newer = pool.pin();
    pool.upsert(versioned_shape(3, 2, 303));
    pool.upsert(versioned_shape(4, 1, 304));
    assert_eq!(pool.history_entry_count_for_test(), 18);
    let recent = pool.pinned(&newer);
    assert!(recent.children_of(1).is_empty());
    assert_eq!(recent.children_of(2), &(3..=14).collect::<Vec<_>>());
    assert_eq!(
        recent.get(3).map(|shape| (shape.parent, shape.x)),
        Some((2, 203.0))
    );
    assert_eq!(
        recent.get(4).map(|shape| (shape.parent, shape.x)),
        Some((2, 204.0))
    );

    drop(older);
    assert_eq!(pool.history_entry_count_for_test(), 4);
    assert_eq!(
        pool.pinned(&newer).get(4).map(|shape| shape.parent),
        Some(2)
    );
    drop(newer);
    assert_eq!(pool.history_entry_count_for_test(), 0);
}

#[test]
fn history_admission_preserves_absence_across_delete_and_recreate() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, 1, 20));
    let original = pool.pin();
    pool.upsert(versioned_shape(2, 1, 21));
    pool.upsert(versioned_shape(2, 1, 22));
    pool.remove(1);
    let absent = pool.pin();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 30));
    pool.upsert(versioned_shape(2, 1, 40));
    pool.upsert(versioned_shape(2, 1, 41));

    let old = pool.pinned(&original);
    assert_eq!(old.roots(), &[1]);
    assert_eq!(old.children_of(1), &[2]);
    assert_eq!(old.get(1).map(|shape| shape.x), Some(10.0));
    assert_eq!(old.get(2).map(|shape| shape.x), Some(20.0));
    let removed = pool.pinned(&absent);
    assert!(removed.roots().is_empty());
    assert!(removed.children_of(1).is_empty());
    assert!(removed.get(1).is_none());
    assert!(removed.get(2).is_none());

    drop(original);
    pool.collect_version_history();
    let removed = pool.pinned(&absent);
    assert!(removed.roots().is_empty());
    assert!(removed.get(1).is_none());
    assert!(removed.get(2).is_none());
    drop(absent);
    assert_eq!(pool.history_entry_count_for_test(), 0);
    assert_eq!(pool.get(2).map(|shape| shape.x), Some(41.0));
}

#[test]
fn repeated_scene_resets_keep_only_values_the_old_pin_can_read() {
    let mut pool = ShapesPool::new();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 10));
    pool.upsert(versioned_shape(2, 1, 20));
    let original = pool.pin();
    pool.clear();
    pool.upsert(versioned_shape(1, ROOT_PARENT, 30));
    pool.upsert(versioned_shape(2, 1, 40));
    pool.clear();

    // Two original shapes, the root list, and the frame's child list are the
    // complete retained scene. Its intermediate replacement is unobserved.
    assert_eq!(pool.history_entry_count_for_test(), 4);
    let old = pool.pinned(&original);
    assert_eq!(old.roots(), &[1]);
    assert_eq!(old.children_of(1), &[2]);
    assert_eq!(old.get(1).map(|shape| shape.x), Some(10.0));
    assert_eq!(old.get(2).map(|shape| shape.x), Some(20.0));
    assert!(pool.is_empty());
    drop(original);
    assert_eq!(pool.history_entry_count_for_test(), 0);
}

#[derive(Clone, Debug, Default)]
struct ReferenceScene {
    shapes: BTreeMap<u32, (u32, i16)>,
    children: BTreeMap<u32, Vec<u32>>,
}

impl ReferenceScene {
    fn upsert(&mut self, id: u32, parent: u32, value: i16) {
        if let Some((old_parent, _)) = self.shapes.get(&id).copied() {
            if old_parent != parent {
                self.unlink(old_parent, id);
                self.children.entry(parent).or_default().push(id);
            }
        } else {
            self.children.entry(parent).or_default().push(id);
        }
        self.shapes.insert(id, (parent, value));
    }

    fn reparent(&mut self, id: u32, parent: u32) {
        let Some((_, value)) = self.shapes.get(&id).copied() else {
            return;
        };
        self.upsert(id, parent, value);
    }

    fn remove(&mut self, id: u32) {
        let Some((parent, _)) = self.shapes.get(&id).copied() else {
            return;
        };
        let mut victims = Vec::new();
        let mut visited = BTreeSet::new();
        let mut stack = vec![id];
        while let Some(current) = stack.pop() {
            if !visited.insert(current) {
                continue;
            }
            victims.push(current);
            if let Some(children) = self.children.get(&current) {
                stack.extend(children.iter().copied());
            }
        }
        self.unlink(parent, id);
        for victim in victims {
            self.children.remove(&victim);
            self.shapes.remove(&victim);
        }
    }

    fn unlink(&mut self, parent: u32, id: u32) {
        if let Some(children) = self.children.get_mut(&parent) {
            if let Some(index) = children.iter().position(|child| *child == id) {
                children.remove(index);
            }
        }
    }

    fn clear(&mut self) {
        self.shapes.clear();
        self.children.clear();
    }

    fn reordered_children(&self, parent: u32, hint: u8) -> Vec<u32> {
        let mut order = self.children.get(&parent).cloned().unwrap_or_default();
        if order.len() > 1 {
            let shift = usize::from(hint) % order.len();
            order.rotate_left(shift);
            if hint & 1 == 1 {
                order.reverse();
            }
        }
        order
    }

    fn nested_parent(&self, hint: u8) -> Option<u32> {
        let parents: Vec<u32> = self
            .children
            .iter()
            .filter(|(parent, children)| **parent != ROOT_PARENT && children.len() > 1)
            .map(|(parent, _)| *parent)
            .collect();
        (!parents.is_empty()).then(|| parents[usize::from(hint) % parents.len()])
    }

    fn reorder(&mut self, parent: u32, order: Vec<u32>) {
        if !order.is_empty() {
            self.children.insert(parent, order);
        }
    }
}

#[derive(Clone, Debug)]
enum VersionedOp {
    Pin,
    Release(u8),
    Upsert {
        id: u32,
        parent_hint: u8,
        value: i16,
    },
    Remove(u32),
    Reparent {
        id: u32,
        parent_hint: u8,
    },
    ReorderRoot(u8),
    ReorderNested {
        parent_hint: u8,
        order_hint: u8,
    },
    Clear,
    Read,
}

fn parent_from_hint(id: u32, hint: u8) -> u32 {
    if id <= 1 {
        ROOT_PARENT
    } else {
        u32::from(hint) % id
    }
}

fn versioned_op() -> impl Strategy<Value = VersionedOp> {
    prop_oneof![
        2 => Just(VersionedOp::Pin),
        2 => any::<u8>().prop_map(VersionedOp::Release),
        5 => (1u32..=6, any::<u8>(), -100i16..=100).prop_map(|(id, parent_hint, value)| VersionedOp::Upsert { id, parent_hint, value }),
        3 => (1u32..=6).prop_map(VersionedOp::Remove),
        4 => (1u32..=6, any::<u8>()).prop_map(|(id, parent_hint)| VersionedOp::Reparent { id, parent_hint }),
        2 => any::<u8>().prop_map(VersionedOp::ReorderRoot),
        2 => (any::<u8>(), any::<u8>()).prop_map(|(parent_hint, order_hint)| VersionedOp::ReorderNested { parent_hint, order_hint }),
        1 => Just(VersionedOp::Clear),
        1 => Just(VersionedOp::Read),
    ]
}

fn assert_pinned_scene(pool: &ShapesPool, pin: &ScenePin, expected: &ReferenceScene) {
    let pinned = pool.pinned(pin);
    for id in 1..=6 {
        let actual = pinned.get(id).map(|shape| (shape.parent, shape.x as i16));
        assert_eq!(actual, expected.shapes.get(&id).copied(), "shape {id}");
    }
    for parent in ROOT_PARENT..=6 {
        let expected_children = expected
            .children
            .get(&parent)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        assert_eq!(
            pinned.children_of(parent),
            expected_children,
            "parent {parent}"
        );
    }
    let expected_roots = expected
        .children
        .get(&ROOT_PARENT)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    assert_eq!(pinned.roots(), expected_roots);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn every_live_pin_matches_a_copied_reference_snapshot(
        ops in prop::collection::vec(versioned_op(), 1..=40)
    ) {
        let mut pool = ShapesPool::new();
        let mut reference = ReferenceScene::default();
        let mut pins: Vec<(ScenePin, ReferenceScene)> = Vec::new();

        for op in ops {
            match op {
                VersionedOp::Pin => pins.push((pool.pin(), reference.clone())),
                VersionedOp::Release(hint) => {
                    if !pins.is_empty() {
                        let index = usize::from(hint) % pins.len();
                        pins.remove(index);
                    }
                }
                VersionedOp::Upsert { id, parent_hint, value } => {
                    let parent = parent_from_hint(id, parent_hint);
                    pool.upsert(versioned_shape(id, parent, value));
                    reference.upsert(id, parent, value);
                }
                VersionedOp::Remove(id) => {
                    pool.remove(id);
                    reference.remove(id);
                }
                VersionedOp::Reparent { id, parent_hint } => {
                    let parent = parent_from_hint(id, parent_hint);
                    if let Some(shape) = pool.get(id).cloned() {
                        pool.upsert(Shape { parent, ..shape });
                    }
                    reference.reparent(id, parent);
                }
                VersionedOp::ReorderRoot(order_hint) => {
                    let order = reference.reordered_children(ROOT_PARENT, order_hint);
                    assert!(pool.reorder_children(ROOT_PARENT, &order).is_some());
                    reference.reorder(ROOT_PARENT, order);
                }
                VersionedOp::ReorderNested { parent_hint, order_hint } => {
                    if let Some(parent) = reference.nested_parent(parent_hint) {
                        let order = reference.reordered_children(parent, order_hint);
                        assert!(pool.reorder_children(parent, &order).is_some());
                        reference.reorder(parent, order);
                    }
                }
                VersionedOp::Clear => {
                    pool.clear();
                    reference.clear();
                }
                VersionedOp::Read => {}
            }

            for (pin, snapshot) in &pins {
                assert_pinned_scene(&pool, pin, snapshot);
            }
        }
    }
}

#[test]
fn text_layout_version_ignores_world_placement_and_compositing_changes() {
    let mut pool = ShapesPool::new();
    let mut text = text_shape(1, ROOT_PARENT);
    text.text = Some(crate::text::doc::TextData::default());
    pool.upsert(text.clone());
    let version = pool.version_of(1);
    for edit in 0..5 {
        match edit {
            0 => text.x = 40.0,
            1 => text.rotation = 0.4,
            2 => text.opacity = 0.5,
            3 => text.parent = 2,
            _ => text.visible = false,
        }
        pool.upsert(text.clone());
        assert_eq!(
            pool.version_of(1),
            version,
            "edit {edit} cannot invalidate local text layout"
        );
    }
    text.text.as_mut().unwrap().vertical_align = crate::scene::paint_data::VerticalAlign::Bottom;
    pool.upsert(text);
    assert_ne!(
        pool.version_of(1),
        version,
        "a changed text input still invalidates"
    );
}

#[test]
fn position_equality_witness_follows_dense_storage_and_owner_lifecycle() {
    let mut pool = ShapesPool::new();
    let check = |pool: &ShapesPool| {
        assert_eq!(pool.position_reflexive.len(), pool.shapes.len());
        for (idx, shape) in pool.shapes.iter().enumerate() {
            assert_eq!(
                pool.position_reflexive[idx],
                shape.eq(shape),
                "id {}",
                shape.id
            );
            assert_eq!(pool.id_to_idx.get(&shape.id), Some(&idx));
        }
    };
    for id in 1..=40 {
        pool.upsert(Shape {
            id,
            opacity: if id % 3 == 0 { f32::NAN } else { 1.0 },
            ..Default::default()
        });
    }
    check(&pool);
    let pin = pool.pin();
    for step in 0..300 {
        let id = 1 + (step * 17) % 40;
        if step % 9 == 0 {
            pool.upsert(Shape {
                id,
                opacity: if step % 18 == 0 { f32::NAN } else { 1.0 },
                ..Default::default()
            });
        }
        let x = match step % 7 {
            0 => f32::NAN,
            1 => f32::INFINITY,
            2 => -0.0,
            _ => step as f32,
        };
        pool.update_position(id, x, step as f32 * 1.5);
        check(&pool);
        if step % 11 == 0 {
            pool.remove(id);
            check(&pool);
            pool.upsert(Shape {
                id,
                ..Default::default()
            });
            check(&pool);
        }
    }
    drop(pin);
    let old_x = pool.get(1).unwrap().x.to_bits();
    let retained = pool.pin();
    pool.clear();
    check(&pool);
    assert_eq!(pool.position_reflexive.capacity(), 0);
    assert_eq!(pool.pinned(&retained).get(1).unwrap().x.to_bits(), old_x);
    pool.upsert(Shape {
        id: 1,
        ..Default::default()
    });
    assert_eq!(pool.update_position(1, 7.0, 9.0), Some(true));
    check(&pool);
    assert_eq!(pool.pinned(&retained).get(1).unwrap().x.to_bits(), old_x);
    drop(retained);
    pool.collect_version_history();
    assert_eq!(pool.history_entry_count_for_test(), 0);
}
