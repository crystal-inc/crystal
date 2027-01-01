//! The frame's program-effect pre-pass, and the bookkeeping it reads.
//!
//! A node whose effects include a program is drawn from a node-local image of
//! its subtree (`paint::program_effect`). For the canvas occurrence of such a
//! node, the one tiles draw, this pre-pass bakes that image ONCE per change,
//! before the tile walk, and keeps it in the budgeted `SnapshotPool`
//! (`SnapshotKey::ProgramEffect`): a pan that paints new tiles of the node, or a
//! second tile of the same frame, samples the same bake.
//!
//! A bake is valid while three things hold:
//! - its **content stamp**: bumped whenever anything in the node's subtree is
//!   re-projected into the tile grid (an edit, a removal, a resource that
//!   arrived, a gesture), see [`note_projected`];
//! - its **density**: the bake factor × the node's world scale, capped so no
//!   side exceeds the state side limit;
//! - for a node that is **live this logical frame** (its own effect, or a live
//!   program anywhere under it, reads the clock or the pointer) the logical
//!   frame id, so it is baked again every frame while it is visible.
//!
//! The declared bleed of a program effect is the definition's, not the wire's,
//! so it is stamped onto the node's `ProgramUse` here ([`stamp_program_bleed`])
//! whenever the node or the definition changes; the node's painted reach, what
//! schedules its tiles, then reads it off the shape like any other reach.

use std::collections::HashSet;

use super::paint_bounds::{ContextMemo, ProjectedNode};
use super::providers::{DecodedAssets, RenderedInstances, TextLayouts};
use super::snapshot_variants::{InstancePropsHashes, ResolvedSnapshots};
use super::tile_space::visible_interest_rects;
use super::tiles::projected_paint_bounds;
use super::{alloc_render_target, RenderState};
use crate::render::programs::EffectContent;
use crate::render::snapshot_cache::SnapshotKey;
use crate::scene::paint_data::Effect;
use crate::scene::shape::Shape;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_program_effect_content_version(stamp: u64, frame: u64, live: bool) -> u64;
}

/// Stamp node `id`'s program effects (its own and its override records') with
/// the bleed their definitions declare. Writes only when a value changes.
pub(super) fn stamp_program_bleed(state: &mut RenderState, id: u32) {
    let Some(shape) = state.pool.get(id) else {
        return;
    };
    let programs = &state.programs;
    let stale = |effects: &[Effect]| {
        effects.iter().any(|e| {
            e.program.as_ref().is_some_and(|p| {
                p.bleed.to_bits() != programs.effect_bleed(p.wire_id).unwrap_or(0.0).to_bits()
            })
        })
    };
    let stale_shape = stale(&shape.effects)
        || shape
            .instance_overrides
            .as_ref()
            .is_some_and(|o| o.records.iter().any(|r| stale(&r.effects)));
    if !stale_shape {
        return;
    }
    let mut next: Shape = shape.clone();
    let stamp = |effects: &mut [Effect]| {
        for program in effects.iter_mut().filter_map(|e| e.program.as_mut()) {
            program.bleed = programs.effect_bleed(program.wire_id).unwrap_or(0.0);
        }
    };
    stamp(&mut next.effects);
    if let Some(overrides) = next.instance_overrides.as_mut() {
        for record in &mut overrides.records {
            stamp(&mut record.effects);
        }
    }
    state.pool.upsert(next);
}

/// Program-effect nodes among `roots`' ANCESTORS: a change below such a node
/// changes everything its effect may draw, so the node itself is re-projected
/// (its whole output re-painted) and its bake is stale.
#[cfg(not(feature = "blood"))]
pub(super) fn program_effect_ancestors(state: &RenderState, roots: &[u32]) -> Vec<u32> {
    if !state.program_users.has_effect_hosts() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for &root in roots {
        let mut current = state.pool.get(root).map(|s| s.parent);
        while let Some(id) = current {
            if id == crate::scene::shapes_pool::ROOT_PARENT || !seen.insert(id) {
                break;
            }
            if state.program_users.is_effect_host(id) {
                out.push(id);
            }
            current = state.pool.get(id).map(|s| s.parent);
        }
    }
    out
}

#[cfg(feature = "blood")]
pub(super) fn program_effect_ancestors(state: &RenderState, roots: &[u32]) -> Vec<u32> {
    blood_traversal::hosts(state, roots, None)
}

#[cfg(feature = "blood")]
pub(super) fn live_effect_hosts(
    state: &RenderState,
    users: &HashSet<u32>,
    is_live: fn(&crate::render::programs::ProgramStore, u32) -> bool,
) -> HashSet<u32> {
    if !state.program_users.has_effect_hosts() {
        return HashSet::new();
    }
    let users: Vec<_> = users.iter().copied().collect();
    blood_traversal::hosts(state, &users, Some(is_live))
        .into_iter()
        .collect()
}

/// Node `id` was re-projected: if it carries a program effect, its bake is
/// stale.
pub(super) fn note_projected(state: &mut RenderState, id: u32) {
    if state.program_users.is_effect_host(id) {
        state.program_effect_epoch = state.program_effect_epoch.wrapping_add(1);
        state
            .program_effect_stamps
            .insert(id, state.program_effect_epoch);
    }
}

/// A delta removed this host or replaced its program effect. Retire both
/// owners of the image immediately, even if this view never renders again.
pub(super) fn forget_host(state: &mut RenderState, id: u32) {
    state.program_effect_stamps.remove(&id);
    state.program_effect_extents.remove(&id);
    state.program_effect_frame_bakes.remove(&id);
    state
        .snapshot_pool
        .invalidate(SnapshotKey::ProgramEffect { node_id: id });
}

/// Program-effect nodes at or above `id` (bounded walk).
#[cfg(not(feature = "blood"))]
pub(super) fn effect_hosts_at_or_above(state: &RenderState, id: u32) -> Vec<u32> {
    let mut out = Vec::new();
    if !state.program_users.has_effect_hosts() {
        return out;
    }
    for shape in crate::scene::shapes_pool::parent_chain(&state.pool, id) {
        if state.program_users.is_effect_host(shape.id) {
            out.push(shape.id);
        }
    }
    out
}

#[cfg(feature = "blood")]
mod blood_traversal {
    use super::{content_draws_live_program, RenderState};
    use crate::blood::CallbackHost;
    use crate::render::programs::ProgramStore;
    use crate::scene::shapes_pool::ROOT_PARENT;

    type IsLive = fn(&ProgramStore, u32) -> bool;

    struct SceneProbe<'a> {
        state: &'a RenderState,
        is_live: Option<IsLive>,
        hosts: Vec<u32>,
    }

    unsafe extern "C" {
        fn crystal_program_effect_ancestors(handle: u64, roots: *const u32, len: usize, root: u32);
        fn crystal_program_live_effect_hosts(handle: u64, users: *const u32, len: usize, root: u32);
    }

    pub(super) fn hosts(state: &RenderState, roots: &[u32], is_live: Option<IsLive>) -> Vec<u32> {
        if !state.program_users.has_effect_hosts() {
            return Vec::new();
        }
        let mut probe = CallbackHost::new(SceneProbe {
            state,
            is_live,
            hosts: Vec::new(),
        });
        let handle = std::ptr::from_mut(&mut probe).expose_provenance() as u64;
        // SAFETY: the topology callbacks borrow this probe only while the
        // export runs. No Skia or scene mutation crosses the ABI.
        if is_live.is_some() {
            crate::blood::checked(|| unsafe {
                crystal_program_live_effect_hosts(handle, roots.as_ptr(), roots.len(), ROOT_PARENT)
            });
        } else {
            crate::blood::checked(|| unsafe {
                crystal_program_effect_ancestors(handle, roots.as_ptr(), roots.len(), ROOT_PARENT)
            });
        }
        probe.finish().hosts
    }

    // SAFETY: every callback uses the probe lent by the same synchronous export.
    unsafe fn probe<'a>(handle: u64) -> &'a mut CallbackHost<SceneProbe<'a>> {
        unsafe { &mut *std::ptr::with_exposed_provenance_mut(handle as usize) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_program_scene_parent(
        handle: u64,
        node: u32,
        parent: *mut u32,
    ) -> bool {
        unsafe { probe(handle) }.invoke(|probe| {
            let Some(shape) = probe.state.pool.get(node) else {
                return false;
            };
            unsafe { *parent = shape.parent };
            true
        })
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_program_scene_effect_host(handle: u64, node: u32) -> bool {
        unsafe { probe(handle) }.invoke(|probe| probe.state.program_users.is_effect_host(node))
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_program_scene_live_content(handle: u64, node: u32) -> bool {
        unsafe { probe(handle) }.invoke(|probe| {
            let is_live = probe.is_live.expect("live program query");
            content_draws_live_program(probe.state, node, |wire| {
                is_live(&probe.state.programs, wire)
            })
        })
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_program_scene_add_host(handle: u64, node: u32) {
        unsafe { probe(handle) }.invoke(|probe| probe.hosts.push(node));
    }
}

/// Whether node `id` draws a program `is_live` accepts INTO its own effect
/// content: through its fills or an override record (its program effects are
/// its output).
pub(super) fn content_draws_live_program(
    state: &RenderState,
    id: u32,
    is_live: impl Fn(u32) -> bool,
) -> bool {
    let Some(shape) = state.pool.get(id) else {
        return false;
    };
    let live_fill = |fills: &[crate::scene::paint_data::Fill]| {
        fills.iter().any(|fill| match &fill.paint {
            crate::scene::paint_data::Paint::Program { wire_id, .. } => is_live(*wire_id),
            _ => false,
        })
    };
    let live_effect = |effects: &[Effect]| {
        effects
            .iter()
            .any(|e| e.program.as_ref().is_some_and(|p| is_live(p.wire_id)))
    };
    live_fill(&shape.fills)
        || shape.instance_overrides.as_ref().is_some_and(|o| {
            o.records
                .iter()
                .any(|r| live_fill(&r.fills) || live_effect(&r.effects))
        })
}

/// Bake every program-effect node whose output reaches the interest range
/// (visible tiles and the ring the schedule pre-bakes) and whose bake is not
/// valid any more. A node the pre-pass cannot bake is left to the walk, which
/// bakes it on demand or draws the subtree without the effect, diagnosed.
///
/// The bakes are left in `state.program_effect_frame_bakes` for every paint
/// of this render; the returned regions belong to bakes left incomplete (an
/// effect occurrence inside could not be baked within budget) and must be
/// painted again.
pub(super) fn bake_program_effects(
    state: &mut RenderState,
    instance_images: &ResolvedSnapshots,
    instance_hashes: &InstancePropsHashes,
) -> Vec<crate::tiles::grid::Bounds> {
    let mut out = std::mem::take(&mut state.program_effect_frame_bakes);
    out.clear();
    if !state.program_users.has_effect_hosts() {
        state.program_effect_frame_bakes = out;
        return Vec::new();
    }
    let bake_vp = state.bake_viewport();
    let (_, interest) = visible_interest_rects(&bake_vp);
    let all = state.program_users.effect_hosts();
    let mut hosts: Vec<u32> =
        match super::resource_needs::indexed_candidates(state, interest, bake_vp.factor()) {
            Some(nearby) => all.intersection(nearby).copied().collect(),
            None => all.iter().copied().collect(),
        };
    hosts.sort_unstable();
    let committed = crate::scene::modifiers::Modifiers::default();
    let modifiers = if state.compositor_translation.is_some() {
        &committed
    } else {
        &state.modifiers
    };
    // Decide what to bake before baking: the decisions read the pool, the
    // bakes need it mutably borrowed alongside the GPU context.
    struct Plan {
        id: u32,
        density: f32,
        size: (i32, i32),
        version: u64,
        world: skia_safe::Matrix,
        extent: skia_safe::Rect,
        reduced: bool,
        bounds: crate::tiles::grid::Bounds,
    }
    let mut plans = Vec::new();
    let max_side = state.ctx.max_texture_size();
    let mut measured: Vec<(u32, u64, skia_safe::Rect, bool)> = Vec::new();
    {
        let mut memo = ContextMemo::new(&state.pool, modifiers);
        let text = TextLayouts(
            &state.text_layout,
            &state.text_override_layout,
            Some(&state.variant_bounds),
        );
        for id in hosts {
            if !super::frame::shown_with_ancestors(&state.pool, id) {
                continue;
            }
            let Some(shape) = state.pool.get(id) else {
                continue;
            };
            let uses: Vec<_> = crate::render::paint::program_effects_of(shape);
            if !uses
                .iter()
                .any(|p| state.programs.effect_bleed(p.wire_id).is_some())
            {
                continue;
            }
            let Some(context) = memo.context(id) else {
                continue;
            };
            let local = modifiers.effective_local(shape);
            let node = ProjectedNode {
                id,
                local,
                world: context.world,
                ancestor_filter_support: context.parent_bounds_support,
            };
            let bounds = projected_paint_bounds(state, &node, modifiers);
            let range = crate::tiles::grid::world_to_tiles(&bounds, bake_vp.scale, bake_vp.dpr);
            if range.intersection(&interest).is_empty() {
                continue;
            }
            let (ox, oy) = context.world.map_point(0.0, 0.0);
            let (xx, xy) = context.world.map_vector(1.0, 0.0);
            let (yx, yy) = context.world.map_vector(0.0, 1.0);
            // The node's own local → world (its own transform included), as
            // the walk composes it: the bake aims for the walk's pixel density.
            let world = skia_safe::Matrix::new_all(xx, yx, ox, xy, yy, oy, 0.0, 0.0, 1.0);
            let world_scale = crate::render::paint::program_effect_linear_scale(&world);
            let stamp = state.program_effect_stamps.get(&id).copied().unwrap_or(0);
            // What the node paints is measured once per content stamp.
            let extent = match state.program_effect_extents.get(&id) {
                Some(&(at, extent)) if at == stamp => extent,
                _ => {
                    let (extent, truncated) = crate::render::paint::program_effect_content_extent(
                        &state.pool,
                        modifiers,
                        &text,
                        None,
                        shape,
                        &local,
                    );
                    measured.push((id, stamp, extent, truncated));
                    extent
                }
            };
            let Some(size) = crate::render::paint::program_effect_bake_density(
                extent.width(),
                extent.height(),
                bake_vp.factor() * world_scale,
                max_side,
            ) else {
                continue;
            };
            let live = state.program_live_hosts.contains(&id);
            #[cfg(feature = "blood")]
            let version = crate::blood::checked(|| unsafe {
                crystal_program_effect_content_version(stamp, state.program_frame_id, live)
            });
            #[cfg(not(feature = "blood"))]
            let version = if live {
                // Mixed so a live frame never equals any content stamp.
                stamp ^ (state.program_frame_id << 32) ^ 0x8000_0000_0000_0000
            } else {
                stamp
            };
            plans.push(Plan {
                id,
                density: size.density,
                size: (size.iw, size.ih),
                version,
                world,
                extent,
                reduced: size.reduced,
                bounds,
            });
        }
    }
    for (id, stamp, extent, truncated) in measured {
        state.program_effect_extents.insert(id, (stamp, extent));
        if truncated {
            if let Some(wire_id) = state.pool.get(id).and_then(|s| {
                crate::render::paint::program_effects_of(s)
                    .first()
                    .map(|p| p.wire_id)
            }) {
                state.programs.report(
                    wire_id,
                    format!("node {id}: its painted extent was measured over part of its subtree"),
                );
            }
        }
    }

    let frame = state.frame_counter;
    let program_frame = state.program_frame();
    let RenderState {
        ctx,
        snapshot_pool,
        pool,
        assets,
        modifiers: state_modifiers,
        text_layout,
        text_override_layout,
        variant_bounds,
        programs,
        compositor_translation,
        program_effect_occurrences,
        program_live_content,
        ..
    } = state;
    let modifiers = if compositor_translation.is_some() {
        &committed
    } else {
        &*state_modifiers
    };
    let images = DecodedAssets(assets);
    let instances = RenderedInstances(instance_images, instance_hashes);
    let text = TextLayouts(text_layout, text_override_layout, Some(variant_bounds));
    let mut failed: Vec<(u32, (i32, i32))> = Vec::new();
    let mut reduced: Vec<u32> = Vec::new();
    let mut incomplete: Vec<crate::tiles::grid::Bounds> = Vec::new();
    {
        let programs = crate::render::programs::LivePrograms::new(programs, program_frame)
            .with_occurrence_bakes(program_effect_occurrences)
            .with_live_content(program_live_content);
        for plan in &plans {
            let key = SnapshotKey::ProgramEffect { node_id: plan.id };
            let (iw, ih) = plan.size;
            let mut baked = false;
            let image = snapshot_pool
                .get_or_bake_program_effect(plan.id, plan.density, plan.version, frame, || {
                    baked = true;
                    let mut surface = alloc_render_target(ctx, iw, ih)?;
                    let contains_component_set_outline =
                        crate::render::paint::bake_program_effect_content(
                            surface.canvas(),
                            pool,
                            modifiers,
                            &images,
                            &instances,
                            &text,
                            &programs,
                            plan.id,
                            &plan.world,
                            plan.extent,
                            plan.density,
                        );
                    crate::metrics::bump_program_effect_bakes();
                    Some((
                        surface.image_snapshot(),
                        (iw as usize) * (ih as usize) * 4,
                        contains_component_set_outline,
                    ))
                })
                .map(|(image, contains_component_set_outline)| {
                    (image.clone(), contains_component_set_outline)
                });
            // An effect occurrence inside this content that could not be baked
            // within the budget makes the bake incomplete: it is drawn this
            // frame but not kept for its content stamp, and its tiles repaint.
            if !programs.take_deferred_effect_regions().is_empty() {
                snapshot_pool.invalidate(key);
                incomplete.push(plan.bounds);
            }
            if baked && plan.reduced {
                crate::metrics::bump_program_effect_density_reductions();
                reduced.push(plan.id);
            }
            match image {
                Some((image, contains_component_set_outline)) => {
                    out.insert(
                        plan.id,
                        EffectContent {
                            image,
                            density: plan.density,
                            origin: [plan.extent.left, plan.extent.top],
                            contains_component_set_outline,
                        },
                    );
                }
                None => failed.push((plan.id, plan.size)),
            }
        }
    }
    for id in reduced {
        if let Some(wire_id) = state.pool.get(id).and_then(|s| {
            crate::render::paint::program_effects_of(s)
                .first()
                .map(|p| p.wire_id)
        }) {
            state.programs.report(
                wire_id,
                crate::render::paint::program_effect_density_message(id),
            );
        }
    }
    for (id, (iw, ih)) in failed {
        if let Some(wire_id) = state.pool.get(id).and_then(|s| {
            crate::render::paint::program_effects_of(s)
                .first()
                .map(|p| p.wire_id)
        }) {
            state.programs.report(
                wire_id,
                format!("node {id}: a {iw}x{ih} effect bake could not be allocated"),
            );
        }
    }
    state.program_effect_frame_bakes = out;
    incomplete
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod extent_tests {
    use super::super::RenderState;
    use crate::delta::generated_layout_v2::{
        DELTA_MAGIC_BYTES, DELTA_V2_VERSION, OP_REMOVE, REMOVE_SIZE,
    };
    use crate::render::Viewport;
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;

    /// An incremental delta removing `id`.
    fn remove(id: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
        bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&[OP_REMOVE, 0, 0, 0]);
        bytes.extend_from_slice(&(REMOVE_SIZE as u32).to_le_bytes());
        bytes.extend_from_slice(&id.to_le_bytes());
        bytes
    }

    #[test]
    fn an_incremental_removal_forgets_the_nodes_measured_extent() {
        let (ctx, surface) =
            crate::platform::metal::offscreen_pair(64, 64).expect("real Metal device required");
        let mut state = RenderState::new(ctx, surface, Viewport::default());
        for id in [5, 6] {
            state.pool.upsert(Shape {
                id,
                parent: ROOT_PARENT,
                kind: Kind::Rect,
                w: 10.0,
                h: 10.0,
                ..Default::default()
            });
            state
                .program_effect_extents
                .insert(id, (0, skia_safe::Rect::from_wh(10.0, 10.0)));
        }
        assert_eq!(state.apply_deltas(&remove(5)), 0);
        assert!(!state.program_effect_extents.contains_key(&5));
        assert!(
            state.program_effect_extents.contains_key(&6),
            "only the removed node"
        );
    }
}
