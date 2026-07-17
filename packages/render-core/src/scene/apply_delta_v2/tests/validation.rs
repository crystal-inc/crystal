// Driver-level validation: reorder (moved-set reporting + BadReorder),
// truncation / body-len mismatch, header magic+version, unknown op, the
// forward-parent-reference contract, the wire-boundary cycle guard (self +
// cross-buffer), and BULK reset + remove-cascade.

use super::*;
use crate::delta::generated_layout_v2::{
    BLEND_NORMAL, DELTA_MAGIC_BYTES, KIND_ELLIPSE, KIND_FRAME, KIND_RECT, OP_UPSERT,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::shapes_pool::ShapesPool;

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
    assert_eq!(
        apply_delta_v2(&mut pool, &buf),
        Err(DeltaError::BadReorder)
    );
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
    short.extend_from_slice(&core_bytes(&spec));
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
    buf.extend_from_slice(&core_bytes(&spec));
    buf.extend_from_slice(&sections);
    buf.extend_from_slice(&[0u8; 4]); // the over-declared slack
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf),
        Err(DeltaError::BodyLenMismatch)
    );
}

#[test]
fn foreign_version_is_rejected() {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&1u16.to_le_bytes()); // not DELTA_V2_VERSION
    buf.extend_from_slice(&0u32.to_le_bytes());
    buf.extend_from_slice(&0u16.to_le_bytes());
    assert_eq!(
        apply_delta_v2(&mut ShapesPool::new(), &buf),
        Err(DeltaError::Version(1))
    );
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
    // Incremental buffer: child (parent=1) BEFORE its parent's own UPSERT —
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
    assert_eq!(apply_delta_v2(&mut pool, &buf), Err(DeltaError::ParentCycle));
    assert!(pool.is_empty(), "a rejected cycle must not land in the pool");
}

#[test]
fn two_buffer_cycle_is_rejected_at_the_closing_upsert() {
    // Buffer 1 establishes 1←2 (2 under 1). Buffer 2 tries to reparent 1
    // under 2 — closing 1→2→1. The guard walks 2's EXISTING chain (2→1),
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
