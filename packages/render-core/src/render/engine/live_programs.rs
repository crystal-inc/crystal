//! Project native shape records once and lend plain spans to the live-program
//! planner. The second pass only measures paint extents for eligible drawers.
use super::frame::shown_with_ancestors;
use super::live_drawers::LiveDrawers;
use super::paint_bounds::ContextMemo;
use super::tiles::projected_paint_bounds;
use super::RenderState;
use crate::blood::checked;
use crate::render::Viewport;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{Affine, ShapesPool};
use crate::tiles::grid::{Bounds, Tile, TileRange};
use std::collections::HashSet;

#[repr(C)]
struct Geometry {
    world: Affine,
    width: f32,
    height: f32,
}

#[repr(C)]
struct Footprint {
    bounds: Bounds,
    id: u32,
    variant: u32,
    instance: bool,
    content: bool,
}

#[derive(Clone, Copy)]
#[repr(C)]
struct Repaint {
    range: TileRange,
    id: u32,
    variant: u32,
    invalidate: bool,
    rebake: bool,
}

#[repr(C)]
struct Dependency {
    owner: u32,
    root: u32,
    previous: u64,
}

unsafe extern "C" {
    fn crystal_live_geometry(
        geometry: *const Geometry,
        count: usize,
        device: f32,
        minimum: f32,
        indices: *mut u64,
        capacity: usize,
    ) -> u64;
    fn crystal_live_repaints(
        nodes: *const Footprint,
        count: usize,
        visible: &TileRange,
        scale: f32,
        dpr: f32,
        repaint: bool,
        output: *mut Repaint,
        capacity: usize,
    ) -> u64;
    fn crystal_live_variant_closure(
        edges: *mut Dependency,
        edge_count: usize,
        roots: *mut u32,
        capacity: usize,
        seeds: u64,
    ) -> u64;
}

pub(super) fn project(
    state: &mut RenderState,
    plan: &LiveDrawers,
    drawers: Vec<u32>,
    visible: &TileRange,
    bake_vp: &Viewport,
    repaint: bool,
    minimum: f32,
) -> (usize, Vec<Tile>, HashSet<u32>) {
    let committed = Modifiers::default();
    let modifiers = if state.compositor_translation.is_some() {
        &committed
    } else {
        &state.modifiers
    };
    let mut memo = ContextMemo::new(&state.pool, modifiers);
    let mut nodes = Vec::with_capacity(drawers.len());
    let mut geometry = Vec::with_capacity(drawers.len());
    for id in drawers {
        if !shown_with_ancestors(&state.pool, id) {
            continue;
        }
        let Some(node) = memo.projected_node(id) else {
            continue;
        };
        geometry.push(Geometry {
            world: node.world,
            width: node.local.w,
            height: node.local.h,
        });
        nodes.push(node);
    }
    let mut indices = vec![0; nodes.len()];
    // SAFETY: An eligible index occurs at most once, and the inputs remain
    // immutable for the synchronous call.
    let eligible = checked(|| unsafe {
        crystal_live_geometry(
            geometry.as_ptr(),
            geometry.len(),
            state.viewport.factor(),
            minimum,
            indices.as_mut_ptr(),
            indices.len(),
        )
    }) as usize;
    let footprints: Vec<_> = indices[..eligible]
        .iter()
        .map(|&i| {
            let node = &nodes[i as usize];
            let variant = state
                .pool
                .get(node.id)
                .and_then(|shape| shape.instance_variant);
            Footprint {
                bounds: projected_paint_bounds(state, node, modifiers),
                id: node.id,
                variant: variant.unwrap_or_default(),
                instance: variant.is_some(),
                content: plan.content.contains(&node.id),
            }
        })
        .collect();
    let mut output = vec![
        Repaint {
            range: TileRange::empty(),
            id: 0,
            variant: 0,
            invalidate: false,
            rebake: false,
        };
        if repaint { eligible } else { 0 }
    ];
    // SAFETY: Each eligible footprint produces at most one command. A count
    // query with repaint disabled writes nothing to the empty output span.
    let count = checked(|| unsafe {
        crystal_live_repaints(
            footprints.as_ptr(),
            footprints.len(),
            visible,
            bake_vp.scale,
            bake_vp.dpr,
            repaint,
            output.as_mut_ptr(),
            output.len(),
        )
    }) as usize;
    let mut tiles = Vec::new();
    let mut variants = HashSet::new();
    for cmd in output.iter().take(count) {
        if cmd.invalidate {
            variants.insert(cmd.variant);
        }
        if cmd.rebake {
            state.program_live_hosts.insert(cmd.id);
        }
        tiles.extend(cmd.range.tiles());
    }
    (count, tiles, variants)
}

pub(super) fn live_variant_closure(
    pool: &ShapesPool,
    seeds: HashSet<u32>,
    live_roots: &HashSet<u32>,
) -> Vec<u32> {
    let mut output: Vec<_> = seeds.into_iter().collect();
    if output.is_empty() || live_roots.is_empty() {
        return output;
    }
    let mut edges = Vec::new();
    for &root in live_roots {
        for instance in pool.instances_of(root) {
            for owner in pool.owning_variants_of(instance) {
                edges.push(Dependency {
                    owner,
                    root,
                    previous: 0,
                });
            }
        }
    }
    let count = output.len();
    output.resize(count + live_roots.len(), 0);
    // SAFETY: each extra entry is a distinct member of live_roots.
    let written = checked(|| unsafe {
        crystal_live_variant_closure(
            edges.as_mut_ptr(),
            edges.len(),
            output.as_mut_ptr(),
            output.len(),
            count as u64,
        )
    });
    output.truncate(written as usize);
    output
}
