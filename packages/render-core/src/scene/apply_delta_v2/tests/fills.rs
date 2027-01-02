//! FILLS leaves a node exactly as its complete UPSERT with those fills does.
use super::position::{ids, same};
use crate::delta::generated_layout_v2::*;
use crate::scene::apply_delta_v2::reader::{u16_at, u32_at, Cursor};
use crate::scene::apply_delta_v2::sections::parse_fills;
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::dump::dump_json_v2;
use crate::scene::shapes_pool::ShapesPool;
use crate::testing::delta::*;
use std::{fs, path::Path};

fn fills_record(id: u32, section: &[u8]) -> Vec<u8> {
    let mut record = Vec::new();
    write_tag(&mut record, OP_FILLS, (4 + section.len()) as u32);
    record.extend_from_slice(&id.to_le_bytes());
    record.extend_from_slice(section);
    record
}

fn repaint(id: u32, section: &[u8]) -> Vec<u8> {
    delta(false, &[fills_record(id, section)])
}

/// The records of `full` with every fills section replaced by `section`, as
/// complete UPSERTs and as FILLS. `None` for a buffer that holds other ops.
/// Texts stay out: their UPSERT carries the fills of every span as well.
fn repainted(full: &[u8], section: &[u8]) -> Option<(Vec<u8>, Vec<u8>)> {
    let (mut upserts, mut fills) = (Vec::new(), Vec::new());
    let mut cursor = HEADER_SIZE;
    for _ in 0..u32_at(full, 6) {
        if full[cursor] != OP_UPSERT {
            return None;
        }
        let start = cursor + RECORD_TAG_V2_SIZE;
        let end = start + u32_at(full, cursor + 4) as usize;
        cursor = end;
        let mask = u16_at(full, start + OFFSET_SECTIONMASK);
        if mask & SECTION_BIT_FILLS == 0 || mask & SECTION_BIT_TEXT != 0 {
            continue;
        }
        // Fills are the first section after CORE.
        let mut old = Cursor::new(full, start + UPSERT_CORE_SIZE, end);
        parse_fills(&mut old).unwrap();
        let mut record = Vec::new();
        let rest = &full[old.pos..end];
        write_tag(
            &mut record,
            OP_UPSERT,
            (UPSERT_CORE_SIZE + section.len() + rest.len()) as u32,
        );
        record.extend_from_slice(&full[start..start + UPSERT_CORE_SIZE]);
        record.extend_from_slice(section);
        record.extend_from_slice(rest);
        upserts.push(record);
        fills.push(fills_record(u32_at(full, start + OFFSET_ID), section));
    }
    Some((delta(false, &upserts), delta(false, &fills)))
}

#[test]
fn fills_equal_complete_upserts_on_every_fixture() {
    let sections = [
        solid_fills(0x336699ff),
        fills_section(&[
            fill_solid_bytes(false, BLEND_NORMAL, 0.25, 0x11223344),
            fill_linear_bytes(0.5, &[(0., 0xff0000ff), (1., 0x0000ffff)], 30.),
        ]),
        fills_section(&[]),
    ];
    let mut cases = 0;
    for path in fs::read_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")).unwrap()
    {
        let path = path.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy();
        if !name.starts_with("v2-") || !name.ends_with(".bin") {
            continue;
        }
        let bulk = fs::read(&path).unwrap();
        if bulk.len() < HEADER_SIZE || u16_at(&bulk, 10) & HEADER_FLAG_BULK == 0 {
            continue;
        }
        let (mut a, mut b) = (ShapesPool::new(), ShapesPool::new());
        apply_delta_v2(&mut a, &bulk).unwrap();
        apply_delta_v2(&mut b, &bulk).unwrap();
        let pin = b.pin();
        let old: Vec<_> = ids(&b)
            .into_iter()
            .map(|id| (id, b.get(id).unwrap().clone()))
            .collect();
        for section in &sections {
            let Some((upserts, fills)) = repainted(&bulk, section) else {
                continue;
            };
            assert_eq!(
                apply_delta_v2(&mut a, &upserts).unwrap(),
                apply_delta_v2(&mut b, &fills).unwrap(),
                "{name}"
            );
            same(&a, &b);
            cases += usize::from(u32_at(&fills, 6) > 0);
        }
        for (id, shape) in old {
            assert_eq!(b.pinned(&pin).get(id), Some(&shape));
        }
    }
    assert!(cases >= 20, "repainted fixtures {cases}");
}

#[test]
fn fills_repaint_every_span_of_a_text() {
    let text = |bulk, rgba| {
        let mut sections = solid_fills(rgba);
        sections.extend_from_slice(&solid_text_section("Crystal", 7, 14., rgba, 3));
        let core = CoreSpec::boxed(
            1,
            0,
            KIND_TEXT,
            0.,
            0.,
            80.,
            60.,
            SECTION_BIT_FILLS | SECTION_BIT_TEXT,
        );
        delta(bulk, &[upsert_record(&core, &sections)])
    };
    let (mut a, mut b) = (ShapesPool::new(), ShapesPool::new());
    for pool in [&mut a, &mut b] {
        apply_delta_v2(pool, &text(true, 0xff0000ff)).unwrap();
    }
    for rgba in [0x00ff00ff, 0x00ff00ff, 0x0000ffff] {
        assert_eq!(
            apply_delta_v2(&mut a, &text(false, rgba)).unwrap(),
            apply_delta_v2(&mut b, &repaint(1, &solid_fills(rgba))).unwrap()
        );
        same(&a, &b);
    }
}

#[test]
fn fills_refuse_what_they_cannot_repaint() {
    let bulk = buffer_ellipse_two_fills();
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &bulk).unwrap();
    let id = pool.roots()[0];
    let unchanged = dump_json_v2(&pool);
    let section = solid_fills(0x336699ff);
    assert_eq!(
        apply_delta_v2(&mut pool, &repaint(u32::MAX, &section)),
        Err(DeltaError::MissingPositionNode)
    );
    let mut truncated = repaint(id, &section);
    truncated.pop();
    assert_eq!(
        apply_delta_v2(&mut pool, &truncated),
        Err(DeltaError::Truncated)
    );
    let mut trailing = section.clone();
    trailing.push(0);
    assert_eq!(
        apply_delta_v2(&mut pool, &repaint(id, &trailing)),
        Err(DeltaError::BodyLenMismatch)
    );
    assert_eq!(unchanged, dump_json_v2(&pool));
    // A bulk replaces the scene, so nothing in it may lean on the old one.
    assert_eq!(
        apply_delta_v2(&mut pool, &delta(true, &[fills_record(id, &section)])),
        Err(DeltaError::UnknownOp(OP_FILLS))
    );
    apply_delta_v2(&mut pool, &bulk).unwrap();
    assert_eq!(unchanged, dump_json_v2(&pool));
}
