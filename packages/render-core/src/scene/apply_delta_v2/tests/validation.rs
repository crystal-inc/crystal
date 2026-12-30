// Driver-level validation: reorder (moved-set reporting + BadReorder),
// truncation / body-len mismatch, header magic+version, unknown op, the
// forward-parent-reference contract, the wire-boundary cycle guard (self +
// cross-buffer), and BULK reset + remove-cascade.

use super::*;
use crate::delta::generated_layout_v2::{
    BLEND_NORMAL, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, FILL_RULE_NONZERO, KIND_ELLIPSE, KIND_FRAME,
    KIND_PATH, KIND_POLYGON, KIND_RECT, KIND_STAR, KIND_TEXT, OP_UPSERT,
    RADIAL_FLAG_HAS_INNER_RATIO, RADIAL_OFFSET_FLAGS, RADIAL_OFFSET_INNER_RATIO,
    RADIAL_OFFSET_POINT_COUNT, RADIAL_RECORD_SIZE, SECTION_BIT_FILLS, SECTION_BIT_PATH,
    SECTION_BIT_RADIAL, UPSERT_CORE_SIZE,
};
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::shapes_pool::ShapesPool;

fn radial_section(point_count: u16, flags: u8, inner_ratio: f32) -> Vec<u8> {
    let mut section = vec![0u8; RADIAL_RECORD_SIZE];
    section[RADIAL_OFFSET_POINT_COUNT..RADIAL_OFFSET_POINT_COUNT + 2]
        .copy_from_slice(&point_count.to_le_bytes());
    section[RADIAL_OFFSET_FLAGS] = flags;
    section[RADIAL_OFFSET_INNER_RATIO..RADIAL_OFFSET_INNER_RATIO + 4]
        .copy_from_slice(&inner_ratio.to_le_bytes());
    section
}

fn one_shape_buffer(kind: u8, section_mask: u16, sections: &[u8]) -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, kind);
    spec.section_mask = section_mask;
    write_upsert(&mut buf, &spec, sections);
    buf
}

#[test]
fn identical_text_upserts_advance_the_accepted_layout_revision() {
    let mut pool = ShapesPool::new();
    let buf = one_shape_buffer(KIND_TEXT, 0, &[]);

    apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(pool.text_readback_revision(1), 1);
    let input_stamp = pool.version_of(1);

    let mut incremental = Vec::new();
    write_header(&mut incremental, 2, false);
    write_upsert(&mut incremental, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
    write_upsert(&mut incremental, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
    let applied = apply_delta_v2(&mut pool, &incremental).unwrap();
    assert_eq!(pool.text_readback_revision(1), 3);
    assert_eq!(pool.version_of(1), input_stamp);
    assert!(applied.upserted.is_empty());
}

#[test]
fn reorder_reorders_children_of() {
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
    assert_eq!(pool.children_of(1), &[2, 3, 4]);

    let mut buf = Vec::new();
    write_header(&mut buf, 1, false);
    write_reorder(&mut buf, 1, &[4, 2, 3]);
    let applied = apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(pool.children_of(1), &[4, 2, 3]);
    // [2,3,4] → [4,2,3] bumps id 4 to the front; 2 and 3 keep their relative
    // order, so the MINIMAL moved set the apply reports is just {4}.
    assert_eq!(applied.reordered_moved, vec![4]);
}

#[test]
fn reorder_reports_only_the_moved_ids() {
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
    assert_eq!(pool.children_of(1), &[2, 3, 4]);

    // [2,3,4] → [2,4,3]: the wire still carries the full child list, but the
    // apply reports only the single id that crossed (the LIS-complement).
    let mut buf = Vec::new();
    write_header(&mut buf, 1, false);
    write_reorder(&mut buf, 1, &[2, 4, 3]);
    let applied = apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(pool.children_of(1), &[2, 4, 3]);
    assert_eq!(applied.reordered_moved, vec![4]);
}

#[test]
fn reorder_with_mismatched_id_set_is_bad_reorder() {
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();

    let mut buf = Vec::new();
    write_header(&mut buf, 1, false);
    write_reorder(&mut buf, 1, &[4, 2, 99]); // 99 is not a child of 1
    assert_eq!(apply_delta_v2(&mut pool, &buf), Err(DeltaError::BadReorder));
    // The pool's order is untouched.
    assert_eq!(pool.children_of(1), &[2, 3, 4]);
}

#[test]
fn truncation_inside_a_section_is_truncated() {
    let mut buf = buffer_ellipse_two_fills();
    buf.truncate(buf.len() - 6); // chop into the second fill's paint
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf),
        Err(DeltaError::Truncated)
    );

    // Also: buffer long enough, but the declared bodyLen ends INSIDE the
    // sections the mask demands → the bounded section reader runs out.
    let mut short = Vec::new();
    write_header(&mut short, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
    spec.section_mask = SECTION_BIT_FILLS;
    let sections = fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0xFF0000FF)]);
    // Declare a body 4 bytes shorter than the sections actually need,
    // and append that truncated body.
    write_tag(
        &mut short,
        OP_UPSERT,
        (UPSERT_CORE_SIZE + sections.len() - 4) as u32,
    );
    short.extend_from_slice(&spec.bytes());
    short.extend_from_slice(&sections[..sections.len() - 4]);
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &short),
        Err(DeltaError::Truncated)
    );
}

#[test]
fn body_len_disagreeing_with_parsed_length_is_mismatch() {
    // bodyLen declares 4 EXTRA bytes after the sections; parsing consumes
    // CORE + fills only → cursor lands short of body_end.
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
    spec.section_mask = SECTION_BIT_FILLS;
    let sections = fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0xFF0000FF)]);
    write_tag(
        &mut buf,
        OP_UPSERT,
        (UPSERT_CORE_SIZE + sections.len() + 4) as u32,
    );
    buf.extend_from_slice(&spec.bytes());
    buf.extend_from_slice(&sections);
    buf.extend_from_slice(&[0u8; 4]); // the over-declared slack
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf),
        Err(DeltaError::BodyLenMismatch)
    );
}

#[test]
fn foreign_version_is_rejected() {
    for version in [1, DELTA_V2_VERSION - 1, DELTA_V2_VERSION + 1] {
        let mut buf = Vec::new();
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&version.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Version(version))
        );
    }
}

#[test]
fn rejects_wrong_magic_and_unknown_op() {
    let mut buf = buffer_ellipse_two_fills();
    buf[0] ^= 0xff;
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf),
        Err(DeltaError::Magic)
    );

    let mut buf2 = Vec::new();
    write_header(&mut buf2, 1, true);
    write_tag(&mut buf2, 9, 0);
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf2),
        Err(DeltaError::UnknownOp(9))
    );
}

#[test]
fn forward_parent_reference_is_legal() {
    // Incremental buffer: child (parent=1) BEFORE its parent's own UPSERT,
    // the documented forward-reference contract.
    let mut buf = Vec::new();
    write_header(&mut buf, 2, false);
    write_upsert(&mut buf, &CoreSpec::new(2, 1, KIND_RECT), &[]);
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(pool.len(), 2);
    assert_eq!(pool.children_of(1), &[2]);
    assert_eq!(pool.roots(), &[1]);
}

#[test]
fn self_parent_upsert_is_rejected_as_parent_cycle() {
    // P0 #13 wire guard: an UPSERT whose parent == its own id closes a
    // one-hop cycle and must fail fast as ParentCycle (never land in the
    // pool). Derived from the guard's `new_parent_id == child_id` rule.
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    write_upsert(&mut buf, &CoreSpec::new(1, 1, KIND_FRAME), &[]); // parent == id
    let mut pool = ShapesPool::new();
    assert_eq!(
        apply_delta_v2(&mut pool, &buf),
        Err(DeltaError::ParentCycle)
    );
    assert!(
        pool.is_empty(),
        "a rejected cycle must not land in the pool"
    );
}

#[test]
fn two_buffer_cycle_is_rejected_at_the_closing_upsert() {
    // Buffer 1 establishes 1←2 (2 under 1). Buffer 2 tries to reparent 1
    // under 2, closing 1→2→1. The guard walks 2's EXISTING chain (2→1),
    // reaches child id 1, and rejects. Pins the cross-buffer case the
    // doc comment claims but no test exercised.
    let mut b1 = Vec::new();
    write_header(&mut b1, 2, true);
    write_upsert(&mut b1, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
    write_upsert(&mut b1, &CoreSpec::new(2, 1, KIND_FRAME), &[]);
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &b1).unwrap();
    assert_eq!(pool.children_of(1), &[2]);

    let mut b2 = Vec::new();
    write_header(&mut b2, 1, false);
    write_upsert(&mut b2, &CoreSpec::new(1, 2, KIND_FRAME), &[]); // 1 under 2 → cycle
    assert_eq!(apply_delta_v2(&mut pool, &b2), Err(DeltaError::ParentCycle));
    // The pool's structure is untouched (the rejected upsert never applied).
    assert_eq!(pool.children_of(1), &[2]);
}

#[test]
fn bulk_resets_pool_and_remove_cascades() {
    let mut pool = ShapesPool::new();
    // Seed, then re-bulk: the old shape disappears.
    apply_delta_v2(&mut pool, &buffer_ellipse_two_fills()).unwrap();
    let applied = apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
    assert!(applied.bulk);
    assert_eq!(applied.upserted, vec![1, 2, 3, 4]);
    assert_eq!(pool.len(), 4);

    // REMOVE the frame → children cascade, all reported.
    let mut buf = Vec::new();
    write_header(&mut buf, 1, false);
    write_remove(&mut buf, 1);
    let applied = apply_delta_v2(&mut pool, &buf).unwrap();
    let mut removed = applied.removed;
    removed.sort_unstable();
    assert_eq!(removed, vec![1, 2, 3, 4]);
    assert!(pool.is_empty());
}

#[test]
fn valid_polygon_and_star_decode_radial_without_path() {
    let polygon = radial_section(5, 0, 0.0);
    let mut polygon_pool = ShapesPool::new();
    apply_delta_v2(
        &mut polygon_pool,
        &one_shape_buffer(KIND_POLYGON, SECTION_BIT_RADIAL, &polygon),
    )
    .unwrap();
    let polygon_shape = polygon_pool.get(1).unwrap();
    assert_eq!(polygon_shape.radial.unwrap().point_count, 5);
    assert_eq!(polygon_shape.radial.unwrap().inner_ratio, None);
    assert!(polygon_shape.path.is_none());

    let star = radial_section(6, RADIAL_FLAG_HAS_INNER_RATIO, 0.382);
    let mut star_pool = ShapesPool::new();
    apply_delta_v2(
        &mut star_pool,
        &one_shape_buffer(KIND_STAR, SECTION_BIT_RADIAL, &star),
    )
    .unwrap();
    let star_shape = star_pool.get(1).unwrap();
    assert_eq!(star_shape.radial.unwrap().point_count, 6);
    assert_eq!(star_shape.radial.unwrap().inner_ratio, Some(0.382));
    assert!(star_shape.path.is_none());
}

#[test]
fn radial_semantics_fail_closed_before_upsert() {
    let empty_path = path_section(FILL_RULE_NONZERO, true, &[]);
    let polygon = radial_section(5, 0, 0.0);
    let star = radial_section(5, RADIAL_FLAG_HAS_INNER_RATIO, 0.5);
    let cases = [
        (KIND_POLYGON, 0, Vec::new()),
        (
            KIND_POLYGON,
            SECTION_BIT_RADIAL,
            radial_section(5, RADIAL_FLAG_HAS_INNER_RATIO, 0.5),
        ),
        (KIND_STAR, SECTION_BIT_RADIAL, radial_section(5, 0, 0.0)),
        (
            KIND_POLYGON,
            SECTION_BIT_RADIAL,
            radial_section(5, RADIAL_FLAG_HAS_INNER_RATIO << 1, 0.0),
        ),
        (KIND_POLYGON, SECTION_BIT_RADIAL, radial_section(2, 0, 0.0)),
        (KIND_POLYGON, SECTION_BIT_RADIAL, radial_section(61, 0, 0.0)),
        (
            KIND_POLYGON,
            SECTION_BIT_RADIAL,
            radial_section(5, 0, f32::NAN),
        ),
        (
            KIND_STAR,
            SECTION_BIT_RADIAL,
            radial_section(5, RADIAL_FLAG_HAS_INNER_RATIO, -0.01),
        ),
        (
            KIND_STAR,
            SECTION_BIT_RADIAL,
            radial_section(5, RADIAL_FLAG_HAS_INNER_RATIO, 1.01),
        ),
        (KIND_RECT, SECTION_BIT_RADIAL, polygon.clone()),
        (KIND_POLYGON, SECTION_BIT_PATH, empty_path.clone()),
        (
            KIND_POLYGON,
            SECTION_BIT_PATH | SECTION_BIT_RADIAL,
            [empty_path, polygon].concat(),
        ),
        (KIND_PATH, SECTION_BIT_RADIAL, star),
    ];

    for (kind, mask, sections) in cases {
        let mut pool = ShapesPool::new();
        assert_eq!(
            apply_delta_v2(&mut pool, &one_shape_buffer(kind, mask, &sections)),
            Err(DeltaError::InvalidGeometry)
        );
        assert!(pool.get(1).is_none(), "invalid kind {kind} landed in pool");
    }
}

#[test]
fn invalid_second_record_preserves_prior_apply_and_requires_bulk_recovery() {
    let mut buf = Vec::new();
    write_header(&mut buf, 2, false);
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_RECT), &[]);
    write_upsert(&mut buf, &CoreSpec::new(2, 0, KIND_STAR), &[]);

    let mut pool = ShapesPool::new();
    assert_eq!(
        apply_delta_v2(&mut pool, &buf),
        Err(DeltaError::InvalidGeometry)
    );
    assert!(
        pool.get(1).is_some(),
        "the valid prior record remains applied"
    );
    assert!(
        pool.get(2).is_none(),
        "the invalid record must not be upserted"
    );
}

#[test]
fn invalid_geometry_appends_status_without_renumbering_existing_errors() {
    assert_eq!(DeltaError::Magic.code(), -1);
    assert_eq!(DeltaError::Version(5).code(), -2);
    assert_eq!(DeltaError::UnknownOp(9).code(), -3);
    assert_eq!(DeltaError::UnknownKind(255).code(), -4);
    assert_eq!(DeltaError::Truncated.code(), -5);
    assert_eq!(DeltaError::BadReorder.code(), -6);
    assert_eq!(DeltaError::BodyLenMismatch.code(), -7);
    assert_eq!(DeltaError::ParentCycle.code(), -8);
    assert_eq!(DeltaError::InvalidGeometry.code(), -10);
    assert_eq!(DeltaError::MissingPositionNode.code(), -11);
    assert_eq!(
        DeltaError::MissingPositionNode.name(),
        "MissingPositionNode"
    );
    assert_eq!(DeltaError::InvalidGeometry.name(), "InvalidGeometry");
}

#[test]
fn reparenting_keeps_the_original_chain_when_an_old_ancestor_also_moves() {
    let mut pool = ShapesPool::new();
    let mut initial = Vec::new();
    write_header(&mut initial, 5, true);
    for (id, parent) in [(10, 0), (11, 10), (12, 11), (20, 0), (30, 0)] {
        write_upsert(&mut initial, &CoreSpec::new(id, parent, KIND_FRAME), &[]);
    }
    apply_delta_v2(&mut pool, &initial).unwrap();
    let mut edits = Vec::new();
    write_header(&mut edits, 2, false);
    write_upsert(&mut edits, &CoreSpec::new(12, 20, KIND_FRAME), &[]);
    write_upsert(&mut edits, &CoreSpec::new(11, 30, KIND_FRAME), &[]);
    let applied = apply_delta_v2(&mut pool, &edits).unwrap();
    assert_eq!(pool.get(12).unwrap().parent, 20);
    assert_eq!(pool.get(11).unwrap().parent, 30);
    assert!(
        applied.previous_ancestors.contains(&10),
        "the original owner is no longer reachable through either edited node"
    );
    assert!(applied.previous_ancestors.contains(&11));

    let no_change = apply_delta_v2(&mut pool, &edits).unwrap();
    assert!(
        no_change.previous_ancestors.is_empty(),
        "replayed unchanged UPSERTs must not create ownership work"
    );
}

#[test]
fn text_readback_revision_resets_at_kind_changes_removal_and_bulk() {
    let mut pool = ShapesPool::new();
    let bulk = one_shape_buffer(KIND_TEXT, 0, &[]);
    apply_delta_v2(&mut pool, &bulk).unwrap();
    let initial_stamp = pool.version_of(1);

    let mut transitions = Vec::new();
    write_header(&mut transitions, 3, false);
    write_upsert(&mut transitions, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
    write_upsert(&mut transitions, &CoreSpec::new(1, 0, KIND_RECT), &[]);
    write_upsert(&mut transitions, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
    apply_delta_v2(&mut pool, &transitions).unwrap();
    assert_eq!(pool.text_readback_revision(1), 1);
    assert!(pool.version_of(1) > initial_stamp);

    let before_removal = pool.version_of(1);
    let mut reinsert = Vec::new();
    write_header(&mut reinsert, 2, false);
    write_remove(&mut reinsert, 1);
    write_upsert(&mut reinsert, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
    apply_delta_v2(&mut pool, &reinsert).unwrap();
    assert_eq!(pool.text_readback_revision(1), 1);
    assert!(pool.version_of(1) > before_removal);

    let before_bulk = pool.version_of(1);
    apply_delta_v2(&mut pool, &bulk).unwrap();
    assert_eq!(pool.text_readback_revision(1), 1);
    assert!(pool.version_of(1) > before_bulk);
}

#[test]
fn recursive_removal_discards_descendant_readback_revisions() {
    let mut pool = ShapesPool::new();
    let mut initial = Vec::new();
    write_header(&mut initial, 2, true);
    write_upsert(&mut initial, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
    write_upsert(&mut initial, &CoreSpec::new(2, 1, KIND_TEXT), &[]);
    apply_delta_v2(&mut pool, &initial).unwrap();
    assert_eq!(pool.text_readback_revision(1), 0);
    assert_eq!(pool.text_readback_revision(2), 1);
    let old_stamp = pool.version_of(2);

    let mut remove = Vec::new();
    write_header(&mut remove, 1, false);
    write_remove(&mut remove, 1);
    apply_delta_v2(&mut pool, &remove).unwrap();
    assert_eq!(pool.text_readback_revision(2), 0);
    apply_delta_v2(&mut pool, &initial).unwrap();
    assert_eq!(pool.text_readback_revision(2), 1);
    assert!(pool.version_of(2) > old_stamp);
}

#[test]
fn every_record_reports_what_it_changed_merged_per_id() {
    use crate::scene::shape::NodeChange as C;
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
    let mut buf = Vec::new();
    write_header(&mut buf, 6, false);
    let mut moved = CoreSpec::new(2, 1, KIND_RECT);
    moved.x = 4.;
    write_upsert(&mut buf, &moved, &[]);
    let mut painted = CoreSpec::new(3, 1, KIND_RECT);
    painted.section_mask = SECTION_BIT_FILLS;
    let fills = fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1., 0x336699ff)]);
    write_upsert(&mut buf, &painted, &fills);
    painted.opacity = 0.5;
    write_upsert(&mut buf, &painted, &fills);
    write_upsert(&mut buf, &CoreSpec::new(5, 4, KIND_RECT), &[]);
    write_reorder(&mut buf, 1, &[4, 2, 3]);
    write_remove(&mut buf, 4);
    let applied = apply_delta_v2(&mut pool, &buf).unwrap();
    let expected = [
        (2, C::PLACEMENT),
        (3, C::BODY | C::SCOPE),
        (4, C::ORDER | C::HIERARCHY),
        (5, C::HIERARCHY | C::BODY),
    ];
    assert_eq!(applied.changes, expected.into_iter().collect());
    let bulk = apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
    assert!(
        bulk.changes.is_empty(),
        "a bulk replaces everything and reports nothing"
    );
}
