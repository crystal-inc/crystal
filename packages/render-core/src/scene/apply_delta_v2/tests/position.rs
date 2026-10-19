//! POSITION and complete UPSERT share the existing mutation/acknowledgement owners.
use crate::delta::generated_layout_v2::*;
use crate::scene::apply_delta_v2::reader;
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::dump::dump_json_v2;
use crate::scene::shapes_pool::{ShapeSource, ShapesPool};
use reader::{u16_at, u32_at};
use std::{fs, path::Path};
fn header(count: u32, bulk: bool) -> Vec<u8> {
    let mut v = Vec::new();
    v.extend_from_slice(&DELTA_MAGIC_BYTES);
    v.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    v.extend_from_slice(&count.to_le_bytes());
    v.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0 }).to_le_bytes());
    v
}
fn pos(id: u32, x: f32, y: f32) -> Vec<u8> {
    let mut v = header(1, false);
    v.extend_from_slice(&[OP_POSITION, 0, 0, 0]);
    v.extend_from_slice(&(POSITION_RECORD_SIZE as u32).to_le_bytes());
    v.extend_from_slice(&id.to_le_bytes());
    v.extend_from_slice(&x.to_le_bytes());
    v.extend_from_slice(&y.to_le_bytes());
    v
}
fn ids(pool: &ShapesPool) -> Vec<u32> {
    let mut ids: Vec<_> = pool.ids().collect();
    ids.sort();
    ids
}
fn same(a: &ShapesPool, b: &ShapesPool) {
    assert_eq!(
        dump_json_v2(a),
        dump_json_v2(b),
        "complete exact public scene f32-bit dump, all payloads+ordering"
    );
    assert_eq!(a.scene_revision(), b.scene_revision());
    assert_eq!(a.text_count(), b.text_count());
    assert_eq!(a.image_count(), b.image_count());
    assert_eq!(a.instance_count(), b.instance_count());
    assert_eq!(a.effect_node_count(), b.effect_node_count());
    let set = |it: Box<dyn Iterator<Item = u32> + '_>| {
        let mut v: Vec<_> = it.collect();
        v.sort();
        v
    };
    assert_eq!(set(Box::new(a.text_ids())), set(Box::new(b.text_ids())));
    assert_eq!(set(Box::new(a.image_ids())), set(Box::new(b.image_ids())));
    assert_eq!(
        set(Box::new(a.image_fill_ids())),
        set(Box::new(b.image_fill_ids()))
    );
    assert_eq!(
        set(Box::new(a.instance_ids())),
        set(Box::new(b.instance_ids()))
    );
    assert_eq!(
        set(Box::new(a.effect_node_ids())),
        set(Box::new(b.effect_node_ids()))
    );
    for id in ids(a) {
        assert_eq!(a.get(id), b.get(id));
        assert_eq!(a.children_of(id), b.children_of(id));
        assert_eq!(a.child_order(id), b.child_order(id));
        assert_eq!(a.version_of(id), b.version_of(id), "text input stamp {id}");
        assert_eq!(
            a.text_readback_revision(id),
            b.text_readback_revision(id),
            "writer readback ack {id}"
        );
        assert_eq!(a.instances_of(id), b.instances_of(id));
        assert_eq!(a.is_variant_key(id), b.is_variant_key(id));
        assert_eq!(a.owning_variants_of(id), b.owning_variants_of(id));
    }
}
// Convert actual committed fixture record bodies, preserving ALL sections.
// Only pure UPSERT bulk fixtures qualify; non-UPSERT fixtures are explicitly excluded.
fn shifted(full: &[u8], dx: f32, dy: f32) -> Option<(Vec<u8>, Vec<u8>)> {
    let count = u32_at(full, 6);
    let mut out = header(count, false);
    let mut patch = header(count, false);
    let mut cursor = HEADER_SIZE;
    for _ in 0..count {
        let op = full[cursor];
        let len = u32_at(full, cursor + 4) as usize;
        let start = cursor + RECORD_TAG_V2_SIZE;
        let end = start + len;
        if op != OP_UPSERT {
            return None;
        }
        let mut body = full[start..end].to_vec();
        let id = u32_at(&body, OFFSET_ID);
        let x = reader::f32_at(&body, OFFSET_X) + dx;
        let y = reader::f32_at(&body, OFFSET_Y) + dy;
        body[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
        body[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
        out.extend_from_slice(&full[cursor..start]);
        out.extend_from_slice(&body);
        patch.extend_from_slice(&pos(id, x, y)[HEADER_SIZE..]);
        cursor = end;
    }
    Some((out, patch))
}
#[test]
fn position_all_existing_cross_language_section_fixtures() {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let mut cases = 0;
    for path in fs::read_dir(fixture).unwrap() {
        let path = path.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy();
        if !name.starts_with("v2-") || !name.ends_with(".bin") {
            continue;
        }
        let bulk = fs::read(&path).unwrap();
        if bulk.len() < HEADER_SIZE || u16_at(&bulk, 10) & HEADER_FLAG_BULK == 0 {
            continue;
        }
        let Some((full, patch)) = shifted(&bulk, 0.173, -0.211) else {
            continue;
        };
        let (mut a, mut b) = (ShapesPool::new(), ShapesPool::new());
        apply_delta_v2(&mut a, &bulk).unwrap();
        apply_delta_v2(&mut b, &bulk).unwrap();
        let (pa, pb) = (a.pin(), b.pin());
        let old: Vec<_> = ids(&a)
            .into_iter()
            .map(|id| (id, a.get(id).unwrap().clone()))
            .collect();
        assert_eq!(
            apply_delta_v2(&mut a, &full).unwrap(),
            apply_delta_v2(&mut b, &patch).unwrap(),
            "{name}"
        );
        same(&a, &b);
        for (id, shape) in old {
            assert_eq!(a.pinned(&pa).get(id), Some(&shape));
            assert_eq!(b.pinned(&pb).get(id), Some(&shape));
        }
        cases += 1;
    }
    assert!(cases >= 10, "actual section fixtures {cases}");
    println!("position section fixtures {cases}");
}
#[test]
fn position_negative_admission_and_recovery() {
    let bulk =
        fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin")).unwrap();
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &bulk).unwrap();
    let unchanged = dump_json_v2(&pool);
    assert_eq!(
        apply_delta_v2(&mut pool, &pos(u32::MAX, 1., 2.)),
        Err(DeltaError::MissingPositionNode)
    );
    assert_eq!(unchanged, dump_json_v2(&pool));
    let id = pool.roots()[0];
    let mut bad = pos(id, 1., 2.);
    bad.pop();
    assert_eq!(apply_delta_v2(&mut pool, &bad), Err(DeltaError::Truncated));
    assert_eq!(unchanged, dump_json_v2(&pool));
    let mut wrong_len = pos(id, 1., 2.);
    wrong_len.extend_from_slice(&[0]);
    wrong_len[16..20].copy_from_slice(&13u32.to_le_bytes());
    assert_eq!(
        apply_delta_v2(&mut pool, &wrong_len),
        Err(DeltaError::BodyLenMismatch)
    );
    let mut bulk_patch = pos(id, 1., 2.);
    bulk_patch[10..12].copy_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    assert_eq!(
        apply_delta_v2(&mut pool, &bulk_patch),
        Err(DeltaError::UnknownOp(OP_POSITION))
    );
    assert!(pool.is_empty());
    apply_delta_v2(&mut pool, &bulk).unwrap();
    assert_eq!(unchanged, dump_json_v2(&pool));
    // Previous same-buffer UPSERT does not make POSITION legal in BULK.
    let mut same_bulk = bulk.clone();
    let count = u32_at(&same_bulk, 6) + 1;
    same_bulk[6..10].copy_from_slice(&count.to_le_bytes());
    same_bulk.extend_from_slice(&pos(id, 1., 2.)[HEADER_SIZE..]);
    assert_eq!(
        apply_delta_v2(&mut pool, &same_bulk),
        Err(DeltaError::UnknownOp(OP_POSITION))
    );
    apply_delta_v2(&mut pool, &bulk).unwrap();
    assert_eq!(unchanged, dump_json_v2(&pool));
    // Match existing partial-record application, then full recovery, not hidden rollback.
    let mut partial = pos(id, 88., 99.);
    partial[6..10].copy_from_slice(&2u32.to_le_bytes());
    partial.extend_from_slice(&pos(u32::MAX, 1., 2.)[HEADER_SIZE..]);
    assert_eq!(
        apply_delta_v2(&mut pool, &partial),
        Err(DeltaError::MissingPositionNode)
    );
    assert_eq!(pool.get(id).unwrap().x, 88.);
    apply_delta_v2(&mut pool, &bulk).unwrap();
    assert_eq!(unchanged, dump_json_v2(&pool));
}
#[test]
fn position_signed_zero_and_noop_text_ack() {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin");
    let bulk = fs::read(fixture).unwrap();
    let (mut a, mut b) = (ShapesPool::new(), ShapesPool::new());
    apply_delta_v2(&mut a, &bulk).unwrap();
    apply_delta_v2(&mut b, &bulk).unwrap();
    let text = a.text_ids().next().unwrap();
    let version = a.version_of(text);
    let ack = a.text_readback_revision(text);
    let (full, patch) = shifted(&bulk, 0., 0.).unwrap();
    assert_eq!(
        apply_delta_v2(&mut a, &full).unwrap(),
        apply_delta_v2(&mut b, &patch).unwrap()
    );
    same(&a, &b);
    assert_eq!(a.version_of(text), version);
    assert_eq!(a.text_readback_revision(text), ack + 1);
    // Normalize to +0 by a real update, then request -0 only. Baseline equality
    // keeps +0 bits; the POSITION path must make exactly the same decision.
    let mut zero = full.clone();
    let mut cursor = HEADER_SIZE;
    while cursor < zero.len() {
        let start = cursor + RECORD_TAG_V2_SIZE;
        let len = u32_at(&zero, cursor + 4) as usize;
        zero[start + OFFSET_X..start + OFFSET_X + 4].copy_from_slice(&0f32.to_le_bytes());
        zero[start + OFFSET_Y..start + OFFSET_Y + 4].copy_from_slice(&0f32.to_le_bytes());
        cursor = start + len;
    }
    apply_delta_v2(&mut a, &zero).unwrap();
    apply_delta_v2(&mut b, &zero).unwrap();
    let mut negative = zero.clone();
    let mut cursor = HEADER_SIZE;
    let mut patches = header(u32_at(&zero, 6), false);
    while cursor < negative.len() {
        let start = cursor + RECORD_TAG_V2_SIZE;
        let len = u32_at(&negative, cursor + 4) as usize;
        let id = u32_at(&negative, start + OFFSET_ID);
        negative[start + OFFSET_X..start + OFFSET_X + 4].copy_from_slice(&(-0f32).to_le_bytes());
        negative[start + OFFSET_Y..start + OFFSET_Y + 4].copy_from_slice(&(-0f32).to_le_bytes());
        patches.extend_from_slice(&pos(id, -0., -0.)[HEADER_SIZE..]);
        cursor = start + len;
    }
    assert_eq!(
        apply_delta_v2(&mut a, &negative).unwrap(),
        apply_delta_v2(&mut b, &patches).unwrap()
    );
    same(&a, &b);
    assert_eq!(a.get(text).unwrap().x.to_bits(), 0);
}

#[test]
fn position_keeps_payload_storage_and_retained_text_versions() {
    let bulk =
        fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin")).unwrap();
    for pinned in [false, true] {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &bulk).unwrap();
        let id = pool.text_ids().next().unwrap();
        let old = pool.get(id).unwrap().clone();
        let text = pool.get(id).unwrap().text.as_ref().unwrap();
        assert!(!text.paragraphs.is_empty());
        let storage = text.paragraphs.as_ptr();
        let input_version = pool.version_of(id);
        let ack = pool.text_readback_revision(id);
        let pin = pinned.then(|| pool.pin());
        for step in 1..=4 {
            let accepted = apply_delta_v2(
                &mut pool,
                &pos(id, old.x + step as f32, old.y - step as f32),
            )
            .unwrap();
            assert_eq!(accepted.upserted, vec![id]);
            assert_eq!(
                pool.get(id)
                    .unwrap()
                    .text
                    .as_ref()
                    .unwrap()
                    .paragraphs
                    .as_ptr(),
                storage,
                "XY must not allocate a replacement text payload"
            );
            assert_eq!(pool.version_of(id), input_version);
            assert_eq!(pool.text_readback_revision(id), ack + step);
            if let Some(pin) = &pin {
                assert_eq!(pool.pinned(pin).get(id), Some(&old));
            }
        }
        drop(pin);
        pool.collect_version_history();
        assert_eq!(pool.retained_version_count_for_test(), 0);
    }
}

fn reference_position(pool: &mut ShapesPool, id: u32, x: f32, y: f32) -> Vec<u32> {
    let mut shape = pool.get(id).unwrap().clone();
    shape.x = x;
    shape.y = y;
    pool.acknowledge_text_upsert(id, matches!(shape.kind, crate::scene::shape::Kind::Text));
    if pool.get(id) == Some(&shape) {
        return vec![];
    }
    pool.upsert(shape);
    vec![id]
}

#[test]
fn position_preserves_non_reflexive_payload_and_float_bit_semantics() {
    let bulk =
        fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin")).unwrap();
    for invalid_field in ["none", "width", "font"] {
        let mut a = ShapesPool::new();
        let mut b = ShapesPool::new();
        apply_delta_v2(&mut a, &bulk).unwrap();
        apply_delta_v2(&mut b, &bulk).unwrap();
        let id = a.text_ids().next().unwrap();
        let mut source = a.get(id).unwrap().clone();
        match invalid_field {
            "width" => source.w = f32::from_bits(0x7fc01234),
            "font" => {
                source.text.as_mut().unwrap().paragraphs[0].spans[0].font_size =
                    f32::from_bits(0x7fc01234)
            }
            _ => {}
        }
        a.upsert(source.clone());
        b.upsert(source);
        for (x, y) in [
            (0., 0.),
            (-0., -0.),
            (f32::NAN, 1.),
            (2., f32::NEG_INFINITY),
            (2., 3.),
            (2., 3.),
        ] {
            let expected = reference_position(&mut a, id, x, y);
            assert_eq!(
                apply_delta_v2(&mut b, &pos(id, x, y)).unwrap().upserted,
                expected
            );
            assert_eq!(dump_json_v2(&a), dump_json_v2(&b));
            assert_eq!(a.scene_revision(), b.scene_revision());
            assert_eq!(a.version_of(id), b.version_of(id));
            assert_eq!(a.text_readback_revision(id), b.text_readback_revision(id));
            assert_eq!(a.text_count(), b.text_count());
            assert_eq!(a.children_of(0), b.children_of(0));
        }
    }
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(64))]
    #[test]
    fn position_sequences_match_the_original_mutation_owner(
        bits in proptest::collection::vec((proptest::prelude::any::<u32>(),proptest::prelude::any::<u32>()),1..40)
    ) {
        let bulk = fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2-text.bin")).unwrap();
        let mut a=ShapesPool::new(); let mut b=ShapesPool::new();
        apply_delta_v2(&mut a,&bulk).unwrap(); apply_delta_v2(&mut b,&bulk).unwrap();
        let id=a.text_ids().next().unwrap(); let old=a.get(id).unwrap().clone();
        let pa=a.pin(); let pb=b.pin();
        for (x,y) in bits {
            let x=f32::from_bits(x); let y=f32::from_bits(y);
            let expected=reference_position(&mut a,id,x,y);
            proptest::prop_assert_eq!(apply_delta_v2(&mut b,&pos(id,x,y)).unwrap().upserted,expected);
            proptest::prop_assert_eq!(dump_json_v2(&a),dump_json_v2(&b));
            proptest::prop_assert_eq!(a.scene_revision(),b.scene_revision());
            proptest::prop_assert_eq!(a.version_of(id),b.version_of(id));
            proptest::prop_assert_eq!(a.text_readback_revision(id),b.text_readback_revision(id));
            proptest::prop_assert_eq!(a.pinned(&pa).get(id),Some(&old));
            proptest::prop_assert_eq!(b.pinned(&pb).get(id),Some(&old));
        }
        drop((pa,pb)); a.collect_version_history(); b.collect_version_history();
        proptest::prop_assert_eq!(a.retained_version_count_for_test(),0);
        proptest::prop_assert_eq!(b.retained_version_count_for_test(),0);
    }
}
