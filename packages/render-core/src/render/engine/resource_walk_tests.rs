use super::*;
use crate::scene::shape::{PropValue, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

fn shape(id: u32, parent: u32, kind: Kind) -> Shape {
    Shape {
        id,
        parent,
        kind,
        w: 120.0,
        h: 80.0,
        ..Shape::default()
    }
}

/// A variant with 63 visible-bound children and one characters-bound caption.
/// All references have correctly typed values; every independent instance uses
/// the same source subtree but carries its own caption.
fn property_instances(instances: u32, properties: u32) -> (ShapesPool, Vec<u32>) {
    assert!(properties >= 64);
    let mut pool = ShapesPool::new();
    pool.upsert(shape(10, ROOT_PARENT, Kind::Frame));
    for child in 0..63 {
        let mut node = shape(100 + child, 10, Kind::Rect);
        node.component_prop_refs = Some([Some(7001 + child), None, None]);
        pool.upsert(node);
    }
    let mut caption = shape(163, 10, Kind::Text);
    caption.component_prop_refs = Some([None, Some(7000 + properties), None]);
    pool.upsert(caption);
    let mut roots = Vec::new();
    for offset in 0..instances {
        let id = 1000 + offset;
        let mut instance = shape(id, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(10);
        let mut values: Vec<_> = (0..properties - 1)
            .map(|property| (7001 + property, PropValue::Bool(true)))
            .collect();
        values.push((
            7000 + properties,
            PropValue::Text(format!("Instance {offset}")),
        ));
        instance.component_props = Some(values);
        pool.upsert(instance);
        roots.push(id);
    }
    (pool, roots)
}

type Occurrence = (u32, u32, Option<String>);

fn occurrences(
    mut walk: EffectiveOccurrenceResourceWalk,
    pool: &ShapesPool,
    roots: &[u32],
) -> Result<Vec<Occurrence>, SceneWalkError> {
    let mut rows = Vec::new();
    while let Some(node) = walk.next(pool, roots)? {
        rows.push((
            node.root_id,
            node.source_id,
            node.occurrence.component_text.map(str::to_owned),
        ));
    }
    Ok(rows)
}

#[test]
fn independent_live_roots_complete_with_their_own_property_values() {
    let (pool, roots) = property_instances(23, 64);
    let actual = occurrences(
        EffectiveOccurrenceResourceWalk::for_indexed_roots(),
        &pool,
        &roots,
    )
    .expect("independent bounded roots must all complete");
    let mut expected = Vec::new();
    for (offset, &root) in roots.iter().enumerate() {
        expected.push((root, root, None));
        expected.push((root, 10, None));
        for source in 100..163 {
            expected.push((root, source, None));
        }
        expected.push((root, 163, Some(format!("Instance {offset}"))));
    }
    assert_eq!(actual, expected);
}

#[test]
fn a_single_live_root_keeps_its_structural_visit_limit() {
    let mut pool = ShapesPool::new();
    let mut instance = shape(1, ROOT_PARENT, Kind::Instance);
    instance.instance_variant = Some(2);
    pool.upsert(instance);
    pool.upsert(shape(2, ROOT_PARENT, Kind::Frame));
    pool.upsert(shape(3, 2, Kind::Rect));
    pool.upsert(shape(4, 2, Kind::Rect));
    let mut walk = EffectiveOccurrenceResourceWalk::for_indexed_roots();
    walk.budget = SceneWalkBudget::with_limit(3);
    assert_eq!(occurrences(walk, &pool, &[1]), Err(SceneWalkError::Limit));
}

#[test]
fn export_walk_keeps_its_cumulative_visit_limit() {
    let mut pool = ShapesPool::new();
    for id in 1..=4 {
        pool.upsert(shape(id, ROOT_PARENT, Kind::Rect));
    }
    let mut within_limit = EffectiveOccurrenceResourceWalk::new();
    within_limit.budget = SceneWalkBudget::with_limit(3);
    assert_eq!(
        occurrences(within_limit, &pool, &[1, 2, 3]).unwrap().len(),
        3
    );
    let mut over_limit = EffectiveOccurrenceResourceWalk::new();
    over_limit.budget = SceneWalkBudget::with_limit(3);
    assert_eq!(
        occurrences(over_limit, &pool, &[1, 2, 3, 4]),
        Err(SceneWalkError::Limit)
    );
}

#[test]
fn a_live_instance_cycle_is_rejected() {
    let mut pool = ShapesPool::new();
    let mut instance = shape(1, ROOT_PARENT, Kind::Instance);
    instance.instance_variant = Some(1);
    pool.upsert(instance);
    assert_eq!(
        occurrences(
            EffectiveOccurrenceResourceWalk::for_indexed_roots(),
            &pool,
            &[1]
        ),
        Err(SceneWalkError::Cycle),
    );
}

#[test]
fn a_live_instance_chain_reaches_every_referenced_node() {
    let mut pool = ShapesPool::new();
    const LAST: u32 = 10_002;
    for id in 1..LAST {
        let mut instance = shape(id, ROOT_PARENT, Kind::Instance);
        instance.instance_variant = Some(id + 1);
        pool.upsert(instance);
    }
    pool.upsert(shape(LAST, ROOT_PARENT, Kind::Rect));
    let visited = occurrences(
        EffectiveOccurrenceResourceWalk::for_indexed_roots(),
        &pool,
        &[1],
    )
    .unwrap();
    assert_eq!(visited.len(), LAST as usize);
    assert_eq!(visited.last().map(|row| row.1), Some(LAST));
}

#[test]
fn variant_drag_keeps_instance_resource_geometry_at_the_instance_origin() {
    let mut pool = ShapesPool::new();
    let mut variant = shape(10, ROOT_PARENT, Kind::Frame);
    variant.x = 10.0;
    variant.y = 10.0;
    pool.upsert(variant);
    let mut child = shape(11, 10, Kind::Rect);
    child.x = 20.0;
    child.y = 20.0;
    pool.upsert(child);
    let mut instance = shape(20, ROOT_PARENT, Kind::Instance);
    instance.x = 200.0;
    instance.y = 200.0;
    instance.instance_variant = Some(10);
    pool.upsert(instance);
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(10, 1000.0, 700.0);
    let mut walk = EffectiveOccurrenceResourceWalk::for_indexed_roots();
    let mut seen = false;
    loop {
        match walk
            .advance_with_modifiers(&pool, &[20], Some(&modifiers))
            .expect("valid scene")
        {
            EffectiveOccurrenceResourceStep::Inspected => {}
            EffectiveOccurrenceResourceStep::Complete => break,
            EffectiveOccurrenceResourceStep::Node(node) if node.source_id == 11 => {
                assert_eq!(node.world.map_point(0.0, 0.0), (220.0, 220.0));
                seen = true;
            }
            EffectiveOccurrenceResourceStep::Node(_) => {}
        }
    }
    assert!(seen, "the instance child remains discoverable");
}

#[test]
fn variant_root_rotation_cancels_in_resource_geometry_but_child_and_instance_rotations_remain() {
    for live in [false, true] {
        for grouped in [false, true] {
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                id: 10,
                kind: Kind::Frame,
                x: 10.0,
                y: 10.0,
                w: 100.0,
                h: 80.0,
                rotation: 37.0,
                clip_content: true,
                ..Shape::default()
            });
            pool.upsert(Shape {
                id: 11,
                parent: 10,
                kind: Kind::Rect,
                x: 20.0,
                y: 10.0,
                w: 30.0,
                h: 10.0,
                rotation: 90.0,
                ..Shape::default()
            });
            pool.upsert(Shape {
                id: 20,
                kind: Kind::Instance,
                x: 200.0,
                y: 200.0,
                w: 100.0,
                h: 80.0,
                rotation: 90.0,
                instance_variant: Some(10),
                ..Shape::default()
            });
            let mut modifiers = Modifiers::new();
            if live {
                modifiers.set_box(10, 10.0, 10.0, 100.0, 80.0, 90.0, 0.0, false);
            }
            if grouped {
                modifiers.set_translation_group(&[10], 1000.0, 700.0);
            } else {
                modifiers.set_modifier(10, 1000.0, 700.0);
            }
            let mut walk = EffectiveOccurrenceResourceWalk::for_indexed_roots();
            let mut seen = false;
            loop {
                match walk
                    .advance_with_modifiers(&pool, &[20], Some(&modifiers))
                    .unwrap()
                {
                    EffectiveOccurrenceResourceStep::Inspected => {}
                    EffectiveOccurrenceResourceStep::Complete => break,
                    EffectiveOccurrenceResourceStep::Node(node) if node.source_id == 11 => {
                        let (x, y) = node.world.map_point(0.0, 0.0);
                        assert!((x - 290.0).abs() < 0.001 && (y - 230.0).abs() < 0.001,
                            "source root pose cancels (live={live}, grouped={grouped}), got {x},{y}");
                        seen = true;
                    }
                    EffectiveOccurrenceResourceStep::Node(_) => {}
                }
            }
            assert!(seen);
        }
    }
}
