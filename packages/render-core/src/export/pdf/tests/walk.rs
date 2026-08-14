//! Bounded PDF scene-walk regressions at the emitter boundary.

use std::collections::HashMap;

use skia_safe::Matrix;

use crate::export::pdf::emitter::{
    emit_pdf_with_resource_limits, emit_pdf_with_walk_limit, emit_slice_region_pdf_with_walk_limit,
};
use crate::export::pdf::{ExportReport, NoEffects, NoImages, PdfExportError, SkiaTypefaceEmbedder};
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

use super::base_shape;

fn emit_node_with_walk_limit(
    pool: &ShapesPool,
    root_id: u32,
    max_visits: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    emit_pdf_with_walk_limit(
        pool,
        &Modifiers::new(),
        root_id,
        32.0,
        32.0,
        &Matrix::default(),
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
        max_visits,
    )
}

fn emit_region_with_walk_limit(
    pool: &ShapesPool,
    slice_id: u32,
    max_visits: usize,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    emit_slice_region_pdf_with_walk_limit(
        pool,
        &Modifiers::new(),
        slice_id,
        &Matrix::default(),
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
        max_visits,
    )
}

#[test]
fn node_pdf_rejects_a_deep_tree_beyond_the_walk_budget() {
    let mut pool = ShapesPool::new();
    for id in 1..=4 {
        let mut node = base_shape(id, Kind::Frame, 0.0, 0.0, 32.0, 32.0);
        if id > 1 {
            node.parent = id - 1;
        }
        pool.upsert(node);
    }

    assert_eq!(
        emit_node_with_walk_limit(&pool, 1, 3),
        Err(PdfExportError::SceneWalkLimit),
    );
}

#[test]
fn node_pdf_rejects_a_malformed_parent_cycle_before_the_visit_limit() {
    let mut pool = ShapesPool::new();
    let mut first = base_shape(1, Kind::Frame, 0.0, 0.0, 32.0, 32.0);
    first.parent = 2;
    pool.upsert(first);
    let mut second = base_shape(2, Kind::Frame, 0.0, 0.0, 32.0, 32.0);
    second.parent = 1;
    pool.upsert(second);

    assert_eq!(
        emit_node_with_walk_limit(&pool, 1, 8),
        Err(PdfExportError::SceneCycle),
    );
}

#[test]
fn slice_region_walk_budget_is_cumulative_across_independent_roots() {
    let mut pool = ShapesPool::new();
    pool.upsert(base_shape(1, Kind::Rect, 0.0, 0.0, 8.0, 8.0));
    pool.upsert(base_shape(2, Kind::Rect, 8.0, 0.0, 8.0, 8.0));
    pool.upsert(base_shape(3, Kind::Slice, 0.0, 0.0, 16.0, 8.0));

    assert_eq!(
        emit_region_with_walk_limit(&pool, 3, 2),
        Err(PdfExportError::SceneWalkLimit),
    );
}

#[test]
fn large_vector_pdf_is_rejected_before_exceeding_export_memory_budget() {
    let mut pool = ShapesPool::new();
    let mut path = base_shape(1, Kind::Path, 0.0, 0.0, 32.0, 32.0);
    path.path = Some(crate::scene::paint_data::PathData {
        fill_rule: crate::scene::paint_data::FillRule::NonZero,
        sub_paths: vec![crate::scene::paint_data::SubPath::new(
            true,
            (0..128)
                .map(|index| crate::scene::paint_data::PathVertex {
                    x: index as f32,
                    y: (index % 2) as f32,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: crate::scene::paint_data::VertexType::Straight,
                })
                .collect(),
        )],
    });
    pool.upsert(path);

    assert_eq!(
        emit_pdf_with_resource_limits(
            &pool,
            &Modifiers::new(),
            1,
            32.0,
            32.0,
            &Matrix::default(),
            &NoImages,
            &NoEffects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
            100,
            512,
        ),
        Err(PdfExportError::SceneWalkLimit),
    );
}
