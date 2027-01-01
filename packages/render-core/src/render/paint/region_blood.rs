//! Tile region planning passes native clip geometry between two Blood batches.

use skia_safe::{Matrix, Rect};

use super::super::cull::BloodBounds;
use super::{
    has_wrapper, local_matrix, BlendMode, Kind, Modifiers, Paint, RegionAncestor, RegionPaintUnit,
    RegionPlanBuffers, RootPaintScope, ShapesPool, MAX_PAINTED_FRAME_SCOPE_DEPTH, ROOT_PARENT,
};
use crate::scratch::scratch_pool;

const NO_ANCESTOR: u64 = u64::MAX;

#[repr(C)]
#[derive(Default)]
struct RegionNode {
    children_start: u64,
    children_end: u64,
    id: u32,
    opacity: f32,
    visible: bool,
    container: bool,
    pass_through: bool,
    has_fills: bool,
    solid_fills: bool,
    has_other_paint: bool,
    clips: bool,
    wrapper: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Draft {
    parent: u64,
    end: u64,
    id: u32,
    native_filters: bool,
    split: bool,
    body: bool,
    wrapper: bool,
    test_clip: bool,
    needs_matrix: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Ancestor {
    parent: u64,
    id: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Unit {
    ancestor: u64,
    target: u32,
    scope: u8,
    native_filters: bool,
}

scratch_pool!(REGION_NODES: Vec<RegionNode>);
scratch_pool!(REGION_DRAFT: Vec<Draft>);
scratch_pool!(REGION_BOUNDS: Vec<BloodBounds>);
scratch_pool!(REGION_MATRICES: Vec<Matrix>);
scratch_pool!(REGION_ANCESTORS: Vec<Ancestor>);
scratch_pool!(REGION_UNITS: Vec<Unit>);

unsafe extern "C" {
    fn crystal_paint_region_draft(
        nodes: *const RegionNode,
        nodes_len: usize,
        roots_start: u64,
        roots_end: u64,
        split_solid: bool,
        depth_limit: u64,
        draft: *mut Draft,
        draft_len: usize,
    ) -> u64;
    fn crystal_paint_region_emit(
        draft: *const Draft,
        draft_len: usize,
        clips: *const BloodBounds,
        clips_len: usize,
        tile: *const BloodBounds,
        ancestors: *mut Ancestor,
        ancestors_len: usize,
        units: *mut Unit,
        units_len: usize,
        ancestor_count: *mut u64,
    ) -> u64;
}

pub(super) fn build(
    buffers: &mut RegionPlanBuffers,
    pool: &ShapesPool,
    split_solid: bool,
    clipping: Option<(Rect, &Modifiers)>,
) {
    let tree = &buffers.tree;
    let roots = tree.child_slots(ROOT_PARENT);
    if roots.is_empty() {
        return;
    }
    let mut nodes = REGION_NODES.acquire();
    nodes.extend(tree.ids().map(|id| {
        let mut row = RegionNode {
            id,
            ..RegionNode::default()
        };
        let Some(shape) = pool.get(id) else {
            return row;
        };
        let children = tree.child_slots(id);
        row.children_start = children.start as u64;
        row.children_end = children.end as u64;
        row.container = matches!(shape.kind, Kind::Frame | Kind::Section | Kind::Group);
        row.visible = shape.visible;
        row.pass_through = shape.blend_mode == BlendMode::PassThrough;
        row.opacity = shape.opacity;
        row.has_fills = !shape.fills.is_empty();
        row.solid_fills = row.container
            && shape
                .fills
                .iter()
                .all(|fill| matches!(fill.paint, Paint::Solid { .. }));
        row.has_other_paint = !shape.strokes.is_empty()
            || !shape.effects.is_empty()
            || shape.image.is_some()
            || shape.text.is_some()
            || shape.instance_variant.is_some();
        row.clips = matches!(shape.kind, Kind::Frame) && shape.clip_content;
        row.wrapper = row.container && !children.is_empty() && has_wrapper(pool, shape);
        row
    }));

    let mut draft = REGION_DRAFT.acquire();
    draft.resize(nodes.len(), Draft::default());
    // SAFETY: the initialized slices are disjoint and span their stated lengths.
    let length = crate::blood::checked(|| unsafe {
        crystal_paint_region_draft(
            nodes.as_ptr(),
            nodes.len(),
            roots.start as u64,
            roots.end as u64,
            split_solid,
            MAX_PAINTED_FRAME_SCOPE_DEPTH as u64,
            draft.as_mut_ptr(),
            draft.len(),
        )
    });
    let draft = &draft[..length as usize];

    let mut clips = REGION_BOUNDS.acquire();
    let mut tile = BloodBounds::default();
    if let Some((tile_world, modifiers)) =
        clipping.filter(|_| draft.iter().any(|row| row.test_clip))
    {
        tile = tile_world.into();
        clips.resize(draft.len(), BloodBounds::default());
        let mut matrices = REGION_MATRICES.acquire();
        matrices.resize(draft.len(), Matrix::new_identity());
        for (index, row) in draft.iter().enumerate().filter(|(_, row)| row.needs_matrix) {
            let shape = pool.get(row.id).expect("planned region ancestor");
            let eff = modifiers.effective_local(shape);
            let parent = if row.parent == NO_ANCESTOR {
                Matrix::new_identity()
            } else {
                matrices[row.parent as usize]
            };
            let world = parent * local_matrix(&eff);
            matrices[index] = world;
            if row.test_clip {
                clips[index] = world.map_rect(Rect::from_wh(eff.w, eff.h)).0.into();
            }
        }
    }

    let mut ancestors = REGION_ANCESTORS.acquire();
    let mut units = REGION_UNITS.acquire();
    ancestors.resize(draft.len(), Ancestor::default());
    units.resize(
        draft.len().checked_mul(2).expect("region unit capacity"),
        Unit::default(),
    );
    let mut ancestor_count = 0;
    // SAFETY: the live slices and scalar output are initialized and disjoint.
    let unit_count = crate::blood::checked(|| unsafe {
        crystal_paint_region_emit(
            draft.as_ptr(),
            draft.len(),
            clips.as_ptr(),
            clips.len(),
            &tile,
            ancestors.as_mut_ptr(),
            ancestors.len(),
            units.as_mut_ptr(),
            units.len(),
            &mut ancestor_count,
        )
    });
    buffers
        .ancestors
        .extend(
            ancestors[..ancestor_count as usize]
                .iter()
                .map(|row| RegionAncestor {
                    id: row.id,
                    parent: (row.parent != NO_ANCESTOR).then_some(row.parent as usize),
                }),
        );
    buffers.units.extend(
        units[..unit_count as usize]
            .iter()
            .map(|row| RegionPaintUnit {
                ancestor: (row.ancestor != NO_ANCESTOR).then_some(row.ancestor as usize),
                target: row.target,
                scope: match row.scope {
                    0 => RootPaintScope::Complete,
                    1 => RootPaintScope::BodyOnly,
                    2 => RootPaintScope::ComponentSetOutline,
                    _ => unreachable!("region paint scope"),
                },
                native_filters: row.native_filters,
            }),
    );
}
