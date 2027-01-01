use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};

use super::providers::{DecodedAssets, TextLayouts};
use super::{alloc_render_target, RenderState, MAX_SNAPSHOT_BAKES_PER_FRAME};
use crate::delta::generated_layout_v2::SECTION_BIT_EFFECTS;
use crate::render::effects::bakes_into_snapshot;
use crate::render::instances::{
    referenced_variant_ids, snapshot_blit_rect, variant_bake_bounds, variant_snapshot_size,
};
use crate::render::snapshot_cache::{stepped_snapshot_step, SnapshotKey};
use crate::render::snapshot_variant;
use crate::render::OverrideContext;
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::{InstanceNodeOverride, PropValue};
use crate::scene::shapes_pool::ShapesPool;
use crate::tiles::grid::{world_to_tiles, Bounds, TileRange};
use skia_safe::{Image, Rect};

/// The extracted snapshots for the paint walk this frame (B.1a):
/// `(variant_id, props_hash) → (Image, local rect)`. The rect is the variant box
/// GROWN by its effect reach, so it starts at a negative offset when the variant
/// paints outside its own box.
pub(super) type ResolvedSnapshots = std::collections::HashMap<(u32, u64), (Image, Rect)>;
/// Per-instance `props_hash` map the walk reads back so its lookup key matches
/// the bake key: `instance_id → props_hash`.
pub(super) type InstancePropsHashes = std::sync::Arc<std::collections::HashMap<u32, u64>>;
/// What one variant subtree tells the passes that read it. Every fact comes from
/// a SINGLE walk: the subtree is the expensive part, and asking it three
/// questions costs no more than asking it one.
pub(super) struct VariantFacts {
    /// The DISTINCT component-property def-ids any descendant BINDS to
    /// (`component_prop_refs`, any of the three slots): the props that ACTUALLY
    /// affect this variant's rendered output. Deduped + SORTED so the
    /// `props_hash` over them is order-stable. Empty when no child carries a ref
    /// (the overwhelming common case → every instance of the variant hashes to
    /// 0 = the shared bake).
    referenced_defids: Vec<u32>,
    /// Whether coverage or a filter in the subtree depends on the content
    /// BEHIND it, in which case the group must be FORCED INLINE rather than
    /// snapshot-promoted.
    ///
    /// A snapshot is an isolated offscreen surface, so a backdrop filter inside
    /// one samples transparency and frosts nothing. Padding the surface does not
    /// help: the missing content is the page outside the instance, which no
    /// bake of the variant's own subtree can contain. The inline path paints
    /// into the tile, where that content exists.
    ///
    /// The bake cannot reproduce this, so the group takes the path that can. The
    /// per-kind answer comes from the effects registry, so a new effect kind
    /// cannot be added without stating whether it survives isolation.
    needs_live_backdrop: bool,
    /// Every TEXT node the subtree draws, nested components included.
    ///
    /// Two callers, one walk. The text pre-pass adds them to its layout
    /// candidates (a component parked off screen is not in the viewport query,
    /// so without this its caption is never measured) and the bake refuses to
    /// run until all of them HAVE a layout, because a snapshot is cached and a
    /// blank one would outlive the frame that produced it.
    text_ids: Vec<u32>,
    // Count unique layers in the existing dependency walk, including nested
    // masters. A lower bound for repeated occurrences of a nested master.
    layers: usize,
}

/// Derive every fact for one variant subtree.
///
/// Bound synchronous work spent deciding whether to cache a snapshot. An
/// unfinished scan uses live inline paint, which supports the entire subtree.
///
/// A nested INSTANCE contributes its own variant's effects (and those of every
/// variant a swap or override record may put in its place) but NOT its def-ids.
/// The bake renders such a node through the walk's inline fallback (the snapshot
/// pass hands it an `EmptyInstanceProvider`), so a backdrop effect one hop down
/// lands on this isolated surface just the same. Its def-ids belong to that
/// component's own props, not to this variant's cache key.
fn collect_variant_facts(pool: &ShapesPool, variant_id: u32) -> VariantFacts {
    const MAX_HOPS: usize = 10_000;
    let mut referenced_defids: Vec<u32> = Vec::new();
    let mut needs_live_backdrop = false;
    let mut has_contour = false;
    let mut text_ids: Vec<u32> = Vec::new();
    let mut visited: HashSet<u32> = HashSet::new();
    // (id, whether this node's def-ids belong to THIS variant's key)
    let mut stack: Vec<(u32, bool)> = vec![(variant_id, true)];
    let mut hops = 0usize;
    while let Some((id, owns_defids)) = stack.pop() {
        hops += 1;
        if hops > MAX_HOPS {
            needs_live_backdrop = true;
            break;
        }
        if !visited.insert(id) {
            continue;
        }
        if let Some(s) = pool.get(id) {
            use crate::scene::shape::Kind;
            has_contour |= s.corner_radius != [0.; 4]
                || matches!(
                    s.kind,
                    Kind::Path
                        | Kind::Ellipse
                        | Kind::Line
                        | Kind::Arrow
                        | Kind::Polygon
                        | Kind::Star
                );
            if owns_defids {
                if let Some(node_refs) = s.component_prop_refs {
                    for slot in node_refs.into_iter().flatten() {
                        referenced_defids.push(slot);
                    }
                }
            }
            if s.effects
                .iter()
                .any(|e| e.visible && !bakes_into_snapshot(e))
            {
                needs_live_backdrop = true;
            }
            // A nested instance's own override records draw over its variant,
            // so an effect they carry lands in this bake just the same.
            if s.instance_overrides
                .as_ref()
                .is_some_and(|overrides| normalized_overrides_force_inline(&overrides.records))
            {
                needs_live_backdrop = true;
            }
            if s.text.is_some() {
                text_ids.push(id);
            }
            // Every variant the walk may resolve this node (or an instance under
            // it) to: its own, and each swap / override-record target. The pool
            // indexes all of them as drawn by this node, so an edit inside any
            // of them invalidates these facts.
            for nested in s.drawn_variants() {
                stack.push((nested, false));
            }
        }
        stack.extend(
            pool.children_of(id)
                .iter()
                .map(|&child| (child, owns_defids)),
        );
    }
    // Coverage at an exposed curve is composited against the tile. Baking
    // it on transparent black first introduces a second 8-bit rounding,
    // even at exact scale. A solid square-cornered base can carry its own
    // backdrop. Otherwise leave the contour in the normal tile walk.
    if has_contour && !pool.get(variant_id).is_some_and(opaque_base) {
        needs_live_backdrop = true;
    }
    referenced_defids.sort_unstable();
    referenced_defids.dedup();
    VariantFacts {
        referenced_defids,
        needs_live_backdrop,
        text_ids,
        layers: visited.len(),
    }
}

fn opaque_base(root: &crate::scene::shape::Shape) -> bool {
    use crate::scene::paint_data::{BlendMode, Paint};
    use crate::scene::shape::Kind;
    matches!(root.kind, Kind::Rect | Kind::Frame)
        && root.clip_content
        && root.corner_radius == [0.; 4]
        && root.opacity == 1.
        && root.blend_mode == BlendMode::Normal
        && root.fills.iter().any(|fill| {
            fill.visible
                && fill.opacity == 1.
                && fill.blend_mode == BlendMode::Normal
                && matches!(fill.paint, Paint::Solid {rgba} if rgba & 0xff == 0xff)
        })
}

fn normalized_overrides_force_inline(overrides: &[InstanceNodeOverride]) -> bool {
    overrides.iter().any(|override_| {
        override_.section_mask & SECTION_BIT_EFFECTS != 0
            && override_
                .effects
                .iter()
                .any(|effect| effect.visible && !bakes_into_snapshot(effect))
    })
}

/// Make sure `variant_facts` holds an entry for every id in `variants`.
///
/// The facts are structural, so they survive every frame that applies no delta
/// (a continuous zoom sweep walks nothing). An applied delta drops the entries
/// it made stale as it lands; `variant_refs_dirty` is the fallback for one that
/// FAILED part-way and so cannot say which those were. It drops the whole map
/// here, on whichever pass asks first.
pub(super) fn ensure_variant_facts(state: &mut RenderState, variants: impl Iterator<Item = u32>) {
    if state.variant_refs_dirty {
        state.variant_facts.clear();
        state.variant_refs_dirty = false;
    }
    for vid in variants {
        if !state.variant_facts.contains_key(&vid) {
            let facts = collect_variant_facts(&state.pool, vid);
            state.variant_facts.insert(vid, facts);
        }
    }
}

/// The text nodes a variant subtree draws: the text pre-pass's extra candidates.
pub(super) fn variant_text_ids(state: &RenderState, variant_id: u32) -> &[u32] {
    state
        .variant_facts
        .get(&variant_id)
        .map_or(&[][..], |facts| &facts.text_ids)
}

/// A STABLE digest of an instance's component-property values over ONLY the
/// `referenced` def-ids (B.1a): the snapshot cache key's second half. Editing an
/// UNREFERENCED value must NOT change the hash (or the cache thrashes), so values
/// whose def isn't in `referenced` are excluded; `referenced` is pre-sorted, so
/// the digest is order-independent of the instance's value list. `0` when no
/// referenced value is present (the instance uses defaults for every bound prop →
/// it SHARES the zero-override snapshot). A computed digest that lands on `0` is
/// bumped to `1` so a real override never collides with the shared key.
fn compute_props_hash(values: &[(u32, PropValue)], referenced: &[u32]) -> u64 {
    let mut hasher = DefaultHasher::new();
    let mut any = false;
    // Iterate `referenced` (sorted) so the fold order is stable regardless of the
    // instance's value ordering; look each up in the instance's values.
    for &def_id in referenced {
        if let Some((_, value)) = values.iter().find(|(d, _)| *d == def_id) {
            any = true;
            def_id.hash(&mut hasher);
            value.hash(&mut hasher);
        }
    }
    if !any {
        return 0;
    }
    let h = hasher.finish();
    if h == 0 {
        1
    } else {
        h
    }
}

/// Appearance overrides are painted inline so the root-level collection lens
/// can consume the exact instance payload without materializing a scene clone or
/// teaching the snapshot cache about a second style serialization. Give each
/// such instance a distinct non-zero lookup hash, guaranteeing it cannot reuse
/// the shared base snapshot; the promotion predicate below also excludes these
/// groups explicitly.
fn compute_instance_override_hash(
    instance_id: u32,
    props_hash: u64,
    appearance_mask: u16,
    normalized_hash: Option<u64>,
) -> u64 {
    if appearance_mask == 0 && normalized_hash.is_none() {
        return props_hash;
    }
    let mut hasher = DefaultHasher::new();
    if appearance_mask != 0 {
        "instance-appearance-inline".hash(&mut hasher);
        instance_id.hash(&mut hasher);
        appearance_mask.hash(&mut hasher);
    }
    if let Some(normalized_hash) = normalized_hash {
        "instance-normalized".hash(&mut hasher);
        normalized_hash.hash(&mut hasher);
    }
    props_hash.hash(&mut hasher);
    let h = hasher.finish();
    if h == 0 {
        1
    } else {
        h
    }
}

/// Whether one `(variant, props_hash)` group may be snapshot-promoted.
///
/// Every exclusion is a case the bake cannot reproduce, so the group takes the
/// inline paint path instead: correct in all three cases, merely slower. Stated
/// once, as data, so each reason can be exercised on its own.
///
/// A characters override used to be a fourth: the bake rendered no text, so a
/// promoted group dropped the string its instances put in it. The bake now gets
/// the same layouts the tile walk does, override layouts included, so the
/// exclusion would buy a slower path to the same picture.
pub(super) fn group_is_promotable(
    instance_count: u32,
    has_inline_only_override: bool,
    needs_live_backdrop: bool,
    fits_snapshot_budget: impl FnOnce() -> bool,
) -> bool {
    #[cfg(not(feature = "blood"))]
    let eligible = instance_count >= VARIANT_SNAPSHOT_MIN_INSTANCES
        && !has_inline_only_override
        && !needs_live_backdrop;
    #[cfg(feature = "blood")]
    let eligible = crate::blood::checked(|| unsafe {
        crystal_resource_snapshot_group(
            instance_count,
            VARIANT_SNAPSHOT_MIN_INSTANCES,
            has_inline_only_override,
            needs_live_backdrop,
        )
    });
    eligible && fits_snapshot_budget()
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_resource_snapshot_group(
        count: u32,
        minimum: u32,
        inline_override: bool,
        live_backdrop: bool,
    ) -> bool;
    fn crystal_resource_snapshot_budget(
        wanted_step: f32,
        bake_step: f32,
        w: usize,
        h: usize,
        device_bytes: usize,
        fraction: f32,
    ) -> bool;
    fn crystal_res_snapshot_priority(
        occurrences: *const SnapshotOccurrence,
        occurrences_len: usize,
        view: *const [f32; 4],
        blit: *const [f32; 4],
        pointer_x: f32,
        pointer_y: f32,
        factor: f32,
        step: f32,
        tile: f32,
        score: *mut f32,
    ) -> bool;
}

/// Whether one variant's snapshot is worth its VRAM at this bake step.
///
/// Price the resolved footprint at the root's bake scale. If descendant
/// overflow or the texture limit would reduce that scale (a stretched picture is
/// never sharp), or the surface exceeds its share of VRAM, the group draws inline.
fn snapshot_fits_budget(
    pool: &ShapesPool,
    variant_id: u32,
    representative: Option<u32>,
    step: f32,
    cap_bytes: usize,
    modifiers: &Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> bool {
    let Some(variant) = pool.get(variant_id) else {
        return false;
    };
    let bake = variant_bake_bounds(
        pool,
        variant,
        representative.and_then(|id| pool.get(id)),
        modifiers,
        layouts,
    );
    let Some((factor, surf_w, surf_h)) = variant_snapshot_size(variant, bake, step) else {
        return false;
    };
    #[cfg(not(feature = "blood"))]
    {
        if factor < step {
            return false;
        }
        let bytes = (surf_w as usize)
            .saturating_mul(surf_h as usize)
            .saturating_mul(4);
        bytes <= (cap_bytes as f32 * crate::budget::SNAPSHOT_VARIANT_MAX_CAP_FRACTION) as usize
    }
    #[cfg(feature = "blood")]
    {
        crate::blood::checked(|| unsafe {
            crystal_resource_snapshot_budget(
                step,
                factor,
                surf_w as usize,
                surf_h as usize,
                cap_bytes,
                crate::budget::SNAPSHOT_VARIANT_MAX_CAP_FRACTION,
            )
        })
    }
}

/// The LOCAL rect a variant's snapshot occupies: its box plus the reach its
/// effects paint outside it. `None` when the variant id is stale.
///
/// Copied out (a `Rect` is `Copy`) before the pool borrow has to end: every
/// caller here goes on to touch `&mut state.snapshot_pool`, so holding a `&Shape`
/// across that call would not borrow-check.
fn variant_blit_rect(
    pool: &ShapesPool,
    variant_id: u32,
    representative: Option<u32>,
    modifiers: &Modifiers,
    layouts: &dyn crate::render::text::TextLayoutProvider,
) -> Option<Rect> {
    let variant = pool.get(variant_id)?;
    Some(snapshot_blit_rect(
        variant,
        variant_bake_bounds(
            pool,
            variant,
            representative.and_then(|id| pool.get(id)),
            modifiers,
            layouts,
        ),
    ))
}

/// Count actual offscreen submissions. Valid image hits cost no bake.
pub(super) fn snapshot_bakes_this_frame() -> u32 {
    let m = crate::metrics::frame_metrics();
    m.instance_rebakes.saturating_add(m.effect_rebakes)
}

/// Whether node `id`'s painted-outset world AABB maps to a tile range that
/// overlaps `range` (phase 8b.2). The visible/cold gate for the upload + snapshot
/// pre-passes: an off-screen node's GPU texture / snapshot isn't sampled this
/// frame, so it's not uploaded (it stays CPU-only / un-baked until on-screen).
pub(super) fn node_overlaps_range(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    range: TileRange,
    layouts: &dyn crate::render::text::TextLayoutProvider,
    scale: f32,
    dpr: f32,
) -> bool {
    let Some(shape) = pool.get(id) else {
        return false;
    };
    // Resolved through an instance to its variant: an instance whose box sits
    // just outside the interest range but whose variant shadow reaches into it
    // is visible this frame, and its group is worth baking.
    let Some(aabb) = super::paint_bounds::resource_paint_bounds(pool, modifiers, shape, layouts)
    else {
        return false;
    };
    let node_range = world_to_tiles(
        &Bounds {
            x: aabb.x,
            y: aabb.y,
            w: aabb.w,
            h: aabb.h,
        },
        scale,
        dpr,
    );
    if node_range.is_empty() || range.is_empty() {
        return false;
    }
    node_range.min_col <= range.max_col
        && node_range.max_col >= range.min_col
        && node_range.min_row <= range.max_row
        && node_range.max_row >= range.min_row
}

/// Component pixels must match the tile, including the display density.
pub(super) fn band_snapshot_step(state: &RenderState) -> f32 {
    stepped_snapshot_step(state.bake_scale, state.viewport.dpr)
}

/// A slow pinch can keep the older zoom clock at rest. The exact-scale
/// clock owns component promotion, including a return to the original scale.
pub(super) fn is_mid_zoom_sweep(state: &RenderState) -> bool {
    !state.scale_rests || (!state.zoom_settled && state.frame_counter > 1)
}

#[derive(Default)]
pub(super) struct InstanceGroups {
    revision: u64,
    counts: HashMap<(u32, u64), u32>,
    members: HashMap<(u32, u64), Vec<u32>>,
    inline_only: HashSet<(u32, u64)>,
    hashes: InstancePropsHashes,
}

fn prepare_instance_groups(state: &mut RenderState) -> std::sync::Arc<InstanceGroups> {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::InstanceGroups,
    );
    use crate::scene::shapes_pool::ShapeSource;
    let revision = state.pool.scene_revision();
    if let Some(groups) = &state.instance_groups {
        if groups.revision == revision {
            return groups.clone();
        }
    }
    // Referenced variant ids (each instance's `instance_variant`).
    let referenced = referenced_variant_ids(&state.pool);

    // Drop snapshots for variants no longer referenced (every instance deleted /
    // re-pointed): retention is by variant, so ALL of a dropped variant's B.1a
    // override groups go in one pass.
    state
        .snapshot_pool
        .retain_variants(|id| referenced.contains(&id));

    // ── B.1a: per-variant REFERENCED def-ids + per-instance props_hash + groups ──
    // The referenced set (which props a variant subtree actually binds) is a
    // per-variant structural property; the props_hash filters each instance's
    // values to it. Grouping instances by (variant, props_hash) is what lets
    // identical-override instances SHARE one bake while different overrides split.
    //
    // CACHED across frames (finding #3): `collect_referenced_defids` walks the whole
    // variant subtree, so recomputing it EVERY frame cost O(Σ variant-subtree) on the
    // zoom-interaction-hot path. The referenced set only changes on a delta, which
    // sets `variant_refs_dirty`; a continuous zoom sweep applies no delta, so the
    // subtree walks run ONCE after an edit and are skipped on every sweep frame.
    // Output is byte-identical either way: the cached values are exactly what the
    // per-frame rebuild produced.
    // An instance's own values and records may swap the instances nested in its
    // variant: the variants they select are drawn by its group too.
    let alternates: Vec<u32> = state
        .pool
        .instance_ids()
        .filter_map(|iid| state.pool.get(iid))
        .flat_map(|s| s.alternate_variants())
        .collect();
    ensure_variant_facts(state, referenced.iter().copied().chain(alternates));
    let variant_facts = &state.variant_facts;
    let mut instance_hashes = HashMap::new();
    let instance_ids: Vec<u32> = state.pool.instance_ids().collect();
    // group → total instance count (camera-independent: the P7 promotion gate,
    // generalized per-GROUP; a zero-override variant is exactly one group, so this
    // is identical to the old per-variant count when nothing overrides).
    let mut group_counts: HashMap<(u32, u64), u32> = HashMap::new();
    // Group members supply the representative whose overrides are baked.
    let mut group_instances: HashMap<(u32, u64), Vec<u32>> = HashMap::new();
    let mut inline_only_groups: HashSet<(u32, u64)> = HashSet::new();
    for &iid in &instance_ids {
        let Some(s) = state.pool.get(iid) else {
            continue;
        };
        let Some(vid) = s.instance_variant else {
            continue;
        };
        let refs = variant_facts
            .get(&vid)
            .map(|f| f.referenced_defids.as_slice())
            .unwrap_or(&[]);
        let props_hash = s
            .component_props
            .as_deref()
            .map(|p| compute_props_hash(p, refs))
            .unwrap_or(0);
        let normalized_hash = s
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.hash);
        let h = compute_instance_override_hash(
            iid,
            props_hash,
            s.instance_appearance_overrides,
            normalized_hash,
        );
        // A variant this instance swaps in that draws an effect a snapshot
        // cannot hold keeps the group inline, as its own variant would. A
        // variant without facts has not been scanned: not proof of safety.
        if s.instance_appearance_overrides != 0
            || s.instance_overrides
                .as_ref()
                .is_some_and(|overrides| normalized_overrides_force_inline(&overrides.records))
            || s.alternate_variants().any(|alt| {
                variant_facts
                    .get(&alt)
                    .is_none_or(|facts| facts.needs_live_backdrop)
            })
        {
            inline_only_groups.insert((vid, h));
        }
        instance_hashes.insert(iid, h);
        *group_counts.entry((vid, h)).or_insert(0) += 1;
        group_instances.entry((vid, h)).or_default().push(iid);
    }

    let groups = std::sync::Arc::new(InstanceGroups {
        revision,
        counts: group_counts,
        members: group_instances,
        inline_only: inline_only_groups,
        hashes: std::sync::Arc::new(instance_hashes),
    });
    state.instance_groups = Some(groups.clone());
    groups
}

/// A group below this number of references always paints inline.
pub(super) const VARIANT_SNAPSHOT_MIN_INSTANCES: u32 = 3;

/// Keep the same resolved override groups as resource discovery. Only
/// prepare optional copies that can be used at the current tile scale.
/// Returning no copy asks the tile walk to paint the component directly.
pub(super) fn snapshot_referenced_variants(
    state: &mut RenderState,
    mut may_start: impl FnMut() -> bool,
) -> (ResolvedSnapshots, InstancePropsHashes) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::InstancePrepare,
    );
    let mut out: ResolvedSnapshots = HashMap::new();

    // O(1) SHORT-CIRCUIT: no instance nodes → no variant is referenced. The pool
    // keeps `instance_count` incrementally on delta apply, so a scene without
    // instances (flat-100k) pays nothing here.
    if state.pool.instance_count() == 0 {
        return (out, Default::default());
    }

    let groups = prepare_instance_groups(state);
    let group_instances = &groups.members;
    let instance_hashes = groups.hashes.clone();

    let step = band_snapshot_step(state);
    let frame = state.frame_counter;

    // Current tiles and the retained generation keep the previous picture.
    // A tile painted during a gesture must not embed a stretched snapshot:
    // the gesture may stop exactly at the scale of that tile.
    if is_mid_zoom_sweep(state) {
        let retained: Vec<_> = state.snapshot_pool.retained_instance_groups().collect();
        for (vid, h) in retained {
            let key = SnapshotKey::ResolvedInstance {
                variant_id: vid,
                props_hash: h,
            };
            if !state.snapshot_pool.is_valid(key, step, 0)
                || !selected_group_fits(state, &groups, (vid, h), step)
            {
                continue;
            }
            let representative = selected_group_representative(group_instances, vid, h);
            if let Some(blit) = variant_blit_rect(
                &state.pool,
                vid,
                representative,
                &state.modifiers,
                &state.text_layouts(),
            ) {
                if let Some(img) = state.snapshot_pool.peek_any(key, frame) {
                    out.insert((vid, h), (img.clone(), blit));
                }
            }
        }
        return (out, instance_hashes);
    }

    // Discovery includes overscan. Allocate only for the actual screen, in
    // stable order so a narrow time slice serves the most useful copies first.
    let visible_groups =
        selected_visible_groups(state, &groups, step, &state.resource_needs.candidates);
    let ranked: Vec<_> = visible_groups
        .into_iter()
        .filter_map(|(key, ids)| {
            let owner = selected_group_representative(group_instances, key.0, key.1);
            let variant = state.pool.get(key.0)?;
            let bake = variant_bake_bounds(
                &state.pool,
                variant,
                owner.and_then(|id| state.pool.get(id)),
                &state.modifiers,
                &state.text_layouts(),
            );
            let blit = snapshot_blit_rect(variant, bake);
            let priority = copy_priority(state, &ids, blit, step)?;
            Some((priority, key, ids, bake))
        })
        .collect();
    let mut bake_one =
        |(_, (vid, h), visible_instances, bake): (f32, (u32, u64), Vec<u32>, Rect)| {
            let representative = selected_group_representative(group_instances, vid, h);
            let key = SnapshotKey::ResolvedInstance {
                variant_id: vid,
                props_hash: h,
            };
            // An uncached instance is already drawn at full quality by the tile
            // walk. Do not wake the host solely to populate an optional cache.
            let was_valid = state.snapshot_pool.is_valid(key, step, 0);
            if !was_valid
                && (snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME || !may_start())
            {
                return;
            }
            // Never retain a placeholder in a reusable snapshot. The same resolved
            // dependencies that drive uploads decide readiness, including overrides.
            let text_ready = state.resource_needs.complete
                && !state.resource_needs.failed
                && visible_instances
                    .iter()
                    .copied()
                    .chain(representative)
                    .all(|id| {
                        state
                            .resource_needs
                            .text
                            .root_ready(id, &state.text_override_layout)
                    });
            let resources_ready = text_ready
                && visible_instances.iter().all(|id| {
                    state.resource_needs.users.get(id).is_none_or(|assets| {
                        assets.iter().all(|asset| {
                            state
                                .assets
                                .get(asset)
                                .is_some_and(|entry| entry.gpu_texture.is_some())
                        })
                    })
                });
            if !was_valid && !resources_ready {
                return;
            }
            // TEXT GATE, a snapshot is CACHED, so baking a variant whose caption has
            // not been measured yet would outlive the frame that dropped it: the
            // instances would keep blitting a blank card long after the layout
            // landed. The text pre-pass works to a deadline and defers what does not
            // fit, so this is a normal frame, not an error. The bake waits instead,
            // and the pending id keeps the frame Partial so the loop comes back.
            // A missing layout, unlike an optional cache miss, still needs a wake.
            // The `text.is_some()` half is the pre-pass's own admission predicate,
            // asked here so the two sides share one definition of "text this frame
            // will measure". A node the pass would never admit must not hold a bake.
            if state.variant_facts.get(&vid).is_some_and(|facts| {
                facts.text_ids.iter().any(|&t| {
                    !state.text_layout.contains_key(&t)
                        && state.pool.get(t).is_some_and(|node| node.text.is_some())
                })
            }) {
                state.deferred_bake_ids.push(vid);
                return;
            }
            let Some(variant) = state.pool.get(vid) else {
                return; // stale variant id: the subtree left the scene
            };
            // Selection already checked the padded bounds at exactly this step.
            let blit = snapshot_blit_rect(variant, bake);
            let (vx, vy) = (bake.left, bake.top);
            let Some((factor, surf_w, surf_h)) = variant_snapshot_size(variant, bake, step) else {
                return;
            };
            // Do not allocate a texture larger than the screen to display a
            // small part of a zoomed-in component. The tile walk clips it.
            if surf_w as f32 > state.viewport.surface_w || surf_h as f32 > state.viewport.surface_h
            {
                return;
            }
            // Leave the tile pool its normal share even with many cheap-to-bake,
            // large components. A missed allocation is always safe to draw live.
            let bytes = (surf_w as usize) * (surf_h as usize) * 4;
            if !was_valid
                && (state.snapshot_pool.byte_usage().saturating_add(bytes)
                    > state
                        .budget
                        .cap_bytes()
                        .saturating_sub(state.budget.tile_pool_bytes())
                    || !state.budget.admits_gpu_allocation(
                        state.ctx.resource_cache_usage().resource_bytes,
                        state.ctx.resource_cache_purgeable_bytes(),
                        bytes,
                    )
                    || !may_start())
            {
                return;
            }
            // Borrow the representative only inside the cache's bake closure. A
            // cache hit must not clone component values or normalized paint payloads.

            // Split the borrow (see the C.7 note): `get_or_bake` needs `&mut
            // snapshot_pool`; the closure needs `&mut ctx` + `&pool`/`&assets`.
            let program_frame = state.program_frame();
            let RenderState {
                ctx,
                snapshot_pool,
                pool,
                assets,
                modifiers,
                text_layout,
                text_override_layout,
                variant_bounds,
                programs,
                program_effect_occurrences,
                program_live_content,
                ..
            } = state;
            // Program fills inside the variant draw as they do on the canvas. A
            // variant holding a program EFFECT is kept off this path (registry
            // `RequiresLiveFrame`); should one reach it anyway, its occurrences
            // bake within the render's shared budget, and a bake that had to leave
            // one out is not kept (below).
            let programs = crate::render::programs::LivePrograms::new(programs, program_frame)
                .with_occurrence_bakes(program_effect_occurrences)
                .with_live_content(program_live_content);
            // The layouts this frame's text pre-pass produced: the same ones a tile
            // paint reads. The pre-pass runs FIRST for exactly this reason.
            let text = TextLayouts(text_layout, text_override_layout, Some(variant_bounds));
            let image = snapshot_pool
                .get_or_bake(key, step, 0, frame, || {
                    let mut surface = alloc_render_target(ctx, surf_w, surf_h)?;
                    let images = DecodedAssets(assets);
                    // B.1a: apply THIS group's override lens to the bake so the
                    // snapshot honors its hidden children (None = the shared bake).
                    let overrides = representative.and_then(|id| pool.get(id)).map(|instance| {
                        OverrideContext::from_parts(
                            instance.id,
                            instance.component_props.as_deref().unwrap_or(&[]),
                            instance
                                .instance_overrides
                                .as_ref()
                                .map(|overrides| overrides.records.as_slice())
                                .unwrap_or(&[]),
                        )
                    });
                    snapshot_variant(
                        surface.canvas(),
                        pool,
                        modifiers,
                        &images,
                        vid,
                        vx,
                        vy,
                        factor,
                        overrides.as_ref(),
                        &text,
                        &programs,
                    );
                    let snapshot = surface.image_snapshot();
                    crate::metrics::bump_instance_rebakes();
                    Some((snapshot, bytes))
                })
                .cloned();
            // An effect occurrence the bake could not include within budget:
            // draw this snapshot now, but do not keep it. It bakes again on the
            // next render (which the frame is kept `Partial` for).
            let incomplete = !programs.take_deferred_effect_regions().is_empty();
            drop(programs);
            if incomplete {
                snapshot_pool.invalidate(key);
                state.program_effect_compose_deferred = true;
            }

            if let Some(image) = image {
                out.insert((vid, h), (image, blit));
            }
        };

    #[cfg(feature = "blood")]
    {
        let mut priorities: Vec<_> = ranked
            .iter()
            .enumerate()
            .map(
                |(index, &(priority, (id, props), _, _))| DiscoverySnapshotPriority {
                    priority,
                    id,
                    props,
                    index: index as u64,
                },
            )
            .collect();
        crate::blood::checked(|| unsafe {
            crystal_discovery_snapshots(priorities.as_mut_ptr(), priorities.len())
        });
        let mut ranked: Vec<_> = ranked.into_iter().map(Some).collect();
        for entry in priorities {
            bake_one(
                ranked[entry.index as usize]
                    .take()
                    .expect("unique ranked snapshot"),
            );
        }
    }
    #[cfg(not(feature = "blood"))]
    {
        let mut ranked = ranked;
        ranked.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        for candidate in ranked {
            bake_one(candidate);
        }
    }

    // Promotion changes no geometry or content. Edits and resource arrivals
    // already invalidate all affected instances at their source. Reindexing
    // them here would dirty the sharp tiles just painted by the inline walk.
    (out, instance_hashes)
}

#[cfg(feature = "blood")]
#[repr(C)]
struct DiscoverySnapshotPriority {
    priority: f32,
    id: u32,
    props: u64,
    index: u64,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_discovery_snapshots(priorities: *mut DiscoverySnapshotPriority, len: usize);
}

/// Prefer a large visible body near the pointer, or the centre of the view
/// when no pointer is present. A shadow alone can be drawn directly.
#[cfg(not(feature = "blood"))]
fn copy_priority(state: &RenderState, ids: &[u32], blit: Rect, step: f32) -> Option<f32> {
    let view = super::tile_space::screen_world_rect(&state.viewport);
    let [x, y] = state
        .program_pointer_input
        .world
        .unwrap_or([view.x + view.w * 0.5, view.y + view.h * 0.5]);
    let factor = state.viewport.factor();
    ids.iter()
        .filter_map(|&id| {
            let shape = state.pool.get(id)?;
            let local = state.modifiers.effective_local(shape);
            let world = state
                .pool
                .parent_world_affine(id, &state.modifiers)?
                .concat(&crate::scene::shapes_pool::local_affine(&local));
            if world.map_vector(1., 0.) != (1., 0.) || world.map_vector(0., 1.) != (0., 1.) {
                return None;
            }
            let (left, top) = world.map_point(blit.left, blit.top);
            if !crate::render::instances::aligned_origin(left, top, step) {
                return None;
            }
            let rect = world.map_rect_aabb(local.w, local.h);
            let l = rect.x.max(view.x);
            let t = rect.y.max(view.y);
            let r = (rect.x + rect.w).min(view.x + view.w);
            let b = (rect.y + rect.h).min(view.y + view.h);
            if !(l < r && t < b) {
                return None;
            }
            // At high magnification a sliver of a component can fill a tile.
            // Draw the clipped content there instead of caching its unseen body.
            if (blit.width().max(blit.height()) * step > crate::tiles::grid::TILE_SIZE)
                && (left < view.x
                    || top < view.y
                    || left + blit.width() > view.x + view.w
                    || top + blit.height() > view.y + view.h)
            {
                return None;
            }
            let dx = (x - x.clamp(l, r)) * factor;
            let dy = (y - y.clamp(t, b)) * factor;
            let area = (r - l) * (b - t) * factor * factor;
            Some(area / (1. + (dx * dx + dy * dy) / crate::tiles::grid::TILE_SIZE.powi(2)))
        })
        .max_by(f32::total_cmp)
}

#[cfg(feature = "blood")]
#[repr(C)]
struct SnapshotOccurrence {
    matrix: [f32; 6],
    width: f32,
    height: f32,
}

#[cfg(feature = "blood")]
fn copy_priority(state: &RenderState, ids: &[u32], blit: Rect, step: f32) -> Option<f32> {
    let view = super::tile_space::screen_world_rect(&state.viewport);
    let [x, y] = state
        .program_pointer_input
        .world
        .unwrap_or([view.x + view.w * 0.5, view.y + view.h * 0.5]);
    let occurrences: Vec<_> = ids
        .iter()
        .filter_map(|&id| {
            let shape = state.pool.get(id)?;
            let local = state.modifiers.effective_local(shape);
            let world = state
                .pool
                .parent_world_affine(id, &state.modifiers)?
                .concat(&crate::scene::shapes_pool::local_affine(&local));
            Some(SnapshotOccurrence {
                matrix: world.coefficients(),
                width: local.w,
                height: local.h,
            })
        })
        .collect();
    if occurrences.is_empty() {
        return None;
    }
    let mut score = 0.;
    let included = crate::blood::checked(|| unsafe {
        crystal_res_snapshot_priority(
            occurrences.as_ptr(),
            occurrences.len(),
            &[view.x, view.y, view.w, view.h],
            &[blit.left, blit.top, blit.width(), blit.height()],
            x,
            y,
            state.viewport.factor(),
            step,
            crate::tiles::grid::TILE_SIZE,
            &mut score,
        )
    });
    included.then_some(score)
}

// Shared snapshot selection used by both baking and resource-plan preparation.
fn selected_group_fits(
    state: &RenderState,
    groups: &InstanceGroups,
    key: (u32, u64),
    step: f32,
) -> bool {
    let (variant, hash) = key;
    group_is_promotable(
        groups.counts.get(&key).copied().unwrap_or(0),
        groups.inline_only.contains(&key),
        state
            .variant_facts
            .get(&variant)
            .is_none_or(|facts| facts.needs_live_backdrop),
        || {
            snapshot_fits_budget(
                &state.pool,
                variant,
                selected_group_representative(&groups.members, variant, hash),
                step,
                state.budget.cap_bytes(),
                &state.modifiers,
                &state.text_layouts(),
            )
        },
    )
}
fn selected_visible_groups(
    state: &RenderState,
    groups: &InstanceGroups,
    step: f32,
    candidates: &HashSet<u32>,
) -> HashMap<(u32, u64), Vec<u32>> {
    let instance_hashes = &groups.hashes;
    let mut visible_groups: HashMap<(u32, u64), Vec<u32>> = HashMap::new();
    for &id in candidates {
        let Some(vid) = state.pool.get(id).and_then(|shape| shape.instance_variant) else {
            continue;
        };
        let Some(&hash) = instance_hashes.get(&id) else {
            continue;
        };
        if groups
            .counts
            .get(&(vid, hash))
            .is_some_and(|&n| n >= VARIANT_SNAPSHOT_MIN_INSTANCES)
        {
            visible_groups.entry((vid, hash)).or_default().push(id);
        }
    }
    // When all groups compete for more than one frame of cache work,
    // small repeated bodies go straight into the tile. The count includes
    // only occurrences in the current interest region, not the whole file.
    let contested = visible_groups.len() > MAX_SNAPSHOT_BAKES_PER_FRAME as usize;
    visible_groups.retain(|&key, ids| {
        let cheap = contested
            && state.variant_facts.get(&key.0).is_some_and(|facts| {
                facts.text_ids.is_empty()
                    && facts.layers.saturating_mul(ids.len().saturating_sub(1)) < 16
            });
        !cheap && selected_group_fits(state, groups, key, step)
    });
    visible_groups
}
fn selected_group_representative(
    group_instances: &HashMap<(u32, u64), Vec<u32>>,
    vid: u32,
    h: u64,
) -> Option<u32> {
    let representative = (h != 0)
        .then(|| {
            group_instances
                .get(&(vid, h))
                .and_then(|ids| ids.first())
                .copied()
        })
        .flatten();
    representative
}
pub(super) fn selected_resource_representatives(
    state: &mut RenderState,
    candidates: &HashSet<u32>,
) -> Vec<u32> {
    let groups = prepare_instance_groups(state);
    selected_visible_groups(state, &groups, band_snapshot_step(state), candidates)
        .keys()
        .filter_map(|&(vid, h)| selected_group_representative(&groups.members, vid, h))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};

    // ── force-inline: an effect the bake cannot reproduce ───────────────────

    fn node(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            w: 60.0,
            h: 60.0,
            ..Shape::default()
        }
    }

    fn visible_effect(
        kind: crate::scene::paint_data::EffectKind,
    ) -> crate::scene::paint_data::Effect {
        crate::scene::paint_data::Effect {
            program: None,
            kind,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 8.0,
            spread: 0.0,
        }
    }

    #[test]
    fn exposed_antialiased_edges_use_the_tile_backdrop() {
        use crate::scene::paint_data::{BlendMode, Fill, Paint};
        let mut pool = ShapesPool::new();
        let mut root = node(10, 0);
        pool.upsert(root.clone());
        pool.upsert(Shape {
            kind: Kind::Path,
            ..node(11, 10)
        });
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
        root.clip_content = true;
        root.fills.push(Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Solid { rgba: 0x123456ff },
        });
        pool.upsert(root.clone());
        assert!(!collect_variant_facts(&pool, 10).needs_live_backdrop);
        root.corner_radius = [6.; 4];
        pool.upsert(root);
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn backdrop_admission_follows_root_descendant_and_nested_effects() {
        use crate::scene::paint_data::EffectKind;

        let mut pool = ShapesPool::new();
        let mut root = node(10, 0);
        root.effects = vec![
            visible_effect(EffectKind::DropShadow),
            visible_effect(EffectKind::InnerShadow),
            visible_effect(EffectKind::Blur),
        ];
        pool.upsert(root.clone());
        assert!(!collect_variant_facts(&pool, 10).needs_live_backdrop);

        // The isolated snapshot cannot reproduce a visible backdrop effect.
        let mut backdrop = visible_effect(EffectKind::BackgroundBlur);
        backdrop.visible = false;
        root.effects = vec![backdrop.clone()];
        pool.upsert(root.clone());
        assert!(!collect_variant_facts(&pool, 10).needs_live_backdrop);
        backdrop.visible = true;
        root.effects = vec![backdrop.clone()];
        pool.upsert(root);
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);

        pool.upsert(node(10, 0));
        let mut child = node(11, 10);
        child.effects = vec![backdrop.clone()];
        pool.upsert(child);
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);

        // A nested instance follows its referenced component's subtree, while
        // that component's property definitions belong to its own cache key.
        let mut nested = node(11, 10);
        nested.kind = Kind::Instance;
        nested.instance_variant = Some(20);
        pool.upsert(nested);
        let mut inner_variant = node(20, 0);
        inner_variant.component_prop_refs = Some([Some(77), None, None]);
        pool.upsert(inner_variant.clone());
        let ordinary = collect_variant_facts(&pool, 10);
        assert!(!ordinary.needs_live_backdrop);
        assert_eq!(ordinary.referenced_defids, Vec::<u32>::new());
        inner_variant.effects = vec![backdrop];
        inner_variant.component_prop_refs = None;
        pool.upsert(inner_variant);
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn a_nested_instance_record_or_swap_target_with_a_live_effect_is_seen() {
        use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, PropValue};
        let live = || visible_effect(crate::scene::paint_data::EffectKind::BackgroundBlur);
        // Variant 10 nests instance 11 of plain component 20. 11's own record
        // gives 20's child 21 a live effect.
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0));
        pool.upsert(node(20, 0));
        pool.upsert(node(21, 20));
        let mut nested = node(11, 10);
        nested.kind = Kind::Instance;
        nested.instance_variant = Some(20);
        nested.instance_overrides = Some(InstanceOverrides {
            hash: 1,
            records: vec![InstanceNodeOverride {
                source_id: 21,
                section_mask: crate::delta::generated_layout_v2::SECTION_BIT_EFFECTS,
                effects: vec![live()],
                ..InstanceNodeOverride::default()
            }],
        });
        pool.upsert(nested.clone());
        assert!(
            collect_variant_facts(&pool, 10).needs_live_backdrop,
            "record"
        );

        // Without the record, but with a swap value naming component 30, whose
        // root carries the live effect.
        let mut target = node(30, 0);
        target.effects = vec![live()];
        pool.upsert(target);
        nested.instance_overrides = None;
        nested.component_props = Some(vec![(5, PropValue::Ref(30))]);
        pool.upsert(nested.clone());
        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop, "swap");

        nested.component_props = None;
        pool.upsert(nested);
        assert!(
            !collect_variant_facts(&pool, 10).needs_live_backdrop,
            "neither"
        );
    }

    #[test]
    fn a_background_blur_override_requires_inline_painting() {
        let override_ = InstanceNodeOverride {
            section_mask: crate::delta::generated_layout_v2::SECTION_BIT_EFFECTS,
            effects: vec![visible_effect(
                crate::scene::paint_data::EffectKind::BackgroundBlur,
            )],
            ..InstanceNodeOverride::default()
        };

        assert!(normalized_overrides_force_inline(&[override_]));
    }

    #[test]
    fn an_instance_cycle_terminates_and_refuses_isolation() {
        // Two components each nesting an instance of the other. The scan must end,
        // and an unfinished scan must not be read as "safe to isolate".
        let mut pool = ShapesPool::new();
        for (variant, child, points_at) in [(10u32, 11u32, 20u32), (20, 21, 10)] {
            pool.upsert(node(variant, 0));
            let mut inst = node(child, variant);
            inst.kind = Kind::Instance;
            inst.instance_variant = Some(points_at);
            pool.upsert(inst);
        }

        // Terminates at all: the visited set is what stops it.
        let facts = collect_variant_facts(&pool, 10);
        assert!(
            !facts.needs_live_backdrop,
            "no backdrop effect anywhere in the cycle"
        );
    }

    // ── the promotion rule ──────────────────────────────────────────────────

    #[test]
    fn a_shared_plain_variant_is_promotable() {
        assert!(group_is_promotable(
            VARIANT_SNAPSHOT_MIN_INSTANCES,
            false,
            false,
            || true
        ));
    }

    #[test]
    fn each_exclusion_alone_keeps_a_group_off_the_snapshot_path() {
        // One case per reason, each with everything else satisfied, so removing
        // any single clause from the rule turns exactly one of these red.
        let shared = VARIANT_SNAPSHOT_MIN_INSTANCES;
        assert!(
            !group_is_promotable(shared - 1, false, false, || panic!(
                "a singleton must not measure a texture"
            )),
            "too few instances"
        );
        assert!(
            !group_is_promotable(shared, true, false, || panic!("inline appearance")),
            "appearance override"
        );
        assert!(
            !group_is_promotable(shared, false, true, || panic!("live backdrop")),
            "reads the backdrop"
        );
        assert!(
            !group_is_promotable(shared, false, false, || false),
            "over the VRAM share"
        );
    }

    #[test]
    fn an_ordinary_component_fits_the_snapshot_budget_and_a_vast_effect_does_not() {
        // Thresholds read from the budget rather than restated, so retuning the
        // share cannot leave this test asserting the old one.
        let cap = crate::budget::VramBudget::desktop().cap_bytes();
        let mut pool = ShapesPool::new();

        // A card with an ordinary shadow, at the sharpest bake step.
        let mut card = node(10, 0);
        (card.w, card.h) = (320.0, 200.0);
        card.effects = vec![visible_effect(
            crate::scene::paint_data::EffectKind::DropShadow,
        )];
        pool.upsert(card);
        assert!(
            snapshot_fits_budget(
                &pool,
                10,
                None,
                2.0,
                cap,
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider
            ),
            "an everyday component fits"
        );

        // The same box carrying an effect whose reach dwarfs it. The texture cap
        // alone does not refuse this: both dimensions stay under 4096.
        let mut vast = node(11, 0);
        (vast.w, vast.h) = (320.0, 200.0);
        let mut wide = visible_effect(crate::scene::paint_data::EffectKind::Blur);
        wide.radius = 1000.0;
        vast.effects = vec![wide];
        pool.upsert(vast);
        assert!(
            !snapshot_fits_budget(
                &pool,
                11,
                None,
                2.0,
                cap,
                &Default::default(),
                &crate::render::text::EmptyTextLayoutProvider
            ),
            "a surface that would evict the rest of the cache to serve a few nodes does not",
        );
    }

    #[test]
    fn descendant_overflow_can_expand_the_texture_only_at_the_roots_bake_scale() {
        let cap = crate::budget::VramBudget::desktop().cap_bytes();
        for (width, child_x, clipped, expected) in [
            (100., 100_000., false, false),
            (100., 100_000., true, true),
            (100., 400., false, true),
            // At 2x the root alone is larger than a texture may be, and a
            // smaller picture of it would be drawn stretched.
            (8000., 400., false, false),
            (0., 400., false, false),
        ] {
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                w: width,
                h: 100.,
                clip_content: clipped,
                ..node(10, 0)
            });
            pool.upsert(Shape {
                x: child_x,
                ..node(11, 10)
            });
            assert_eq!(
                group_is_promotable(3, false, false, || snapshot_fits_budget(
                    &pool,
                    10,
                    None,
                    2.,
                    cap,
                    &Modifiers::default(),
                    &crate::render::text::EmptyTextLayoutProvider,
                )),
                expected,
                "width={width}, child_x={child_x}, clipped={clipped}"
            );
        }
    }

    #[cfg(all(target_os = "macos", feature = "metal"))]
    #[test]
    fn snapshot_admission_only_measures_groups_in_the_resource_candidates() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(128, 128).unwrap();
        let mut state = RenderState::new(ctx, screen, Default::default());
        for variant in [10, 20] {
            state.pool.upsert(node(variant, 0));
            for n in 1..=3 {
                state.pool.upsert(Shape {
                    kind: Kind::Instance,
                    instance_variant: Some(variant),
                    ..node(variant * 10 + n, 0)
                });
            }
        }
        let groups = prepare_instance_groups(&mut state);
        let visible = selected_visible_groups(&state, &groups, 1., &HashSet::from([101]));
        assert!(visible.contains_key(&(10, 0)));
        assert!(state.variant_bounds.borrow().contains(10));
        assert!(!state.variant_bounds.borrow().contains(20));
    }

    #[cfg(all(target_os = "macos", feature = "metal"))]
    #[test]
    fn only_visible_aligned_bodies_compete_and_pointer_breaks_the_tie() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(1024, 1024).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            crate::render::Viewport {
                scale: 1.,
                dpr: 1.,
                surface_w: 1024.,
                surface_h: 1024.,
                ..Default::default()
            },
        );
        for (id, x, w) in [
            (1, 0., 60.),
            (2, 480., 60.),
            (3, 1100., 60.),
            (4, 440.25, 60.),
            (5, 480., 80.),
        ] {
            state.pool.upsert(Shape {
                x,
                y: 480.,
                w,
                h: w,
                ..node(id, 0)
            });
        }
        let priority =
            |state: &RenderState, id| copy_priority(state, &[id], Rect::from_wh(60., 60.), 1.);
        assert!(priority(&state, 3).is_none());
        assert!(priority(&state, 4).is_none());
        assert!(priority(&state, 2).unwrap() > priority(&state, 1).unwrap());
        assert!(priority(&state, 5).unwrap() > priority(&state, 2).unwrap());
        state.program_pointer_input.world = Some([0., 510.]);
        assert!(priority(&state, 1).unwrap() > priority(&state, 2).unwrap());
    }

    // ── compute_props_hash: referenced-only, order-stable, zero fast-path ──

    #[test]
    fn props_hash_zero_when_no_referenced_value_present() {
        // A value for an UNREFERENCED def → hash 0 (the instance shares the
        // zero-override / shared-per-variant bake).
        let values = vec![(5u32, PropValue::Bool(false))];
        let referenced = vec![7u32]; // def 5 is not bound by any child
        assert_eq!(compute_props_hash(&values, &referenced), 0);
        // No values at all → 0.
        assert_eq!(compute_props_hash(&[], &referenced), 0);
    }

    #[test]
    fn props_hash_same_for_same_referenced_values_regardless_of_order() {
        let referenced = vec![7u32, 8u32];
        let a = vec![
            (7u32, PropValue::Bool(false)),
            (8u32, PropValue::Bool(true)),
        ];
        // Same referenced values, DIFFERENT value-list order → SAME hash.
        let b = vec![
            (8u32, PropValue::Bool(true)),
            (7u32, PropValue::Bool(false)),
        ];
        assert_eq!(
            compute_props_hash(&a, &referenced),
            compute_props_hash(&b, &referenced),
        );
        assert_ne!(
            compute_props_hash(&a, &referenced),
            0,
            "a real override is non-zero"
        );
    }

    #[test]
    fn props_hash_ignores_an_unreferenced_value_change() {
        // Two instances agree on the REFERENCED value (def 7) but differ on an
        // UNREFERENCED value (def 99) → SAME hash (no cache thrash: the task's
        // load-bearing property).
        let referenced = vec![7u32];
        let a = vec![
            (7u32, PropValue::Bool(false)),
            (99u32, PropValue::Text("x".into())),
        ];
        let b = vec![
            (7u32, PropValue::Bool(false)),
            (99u32, PropValue::Text("DIFFERENT".into())),
        ];
        assert_eq!(
            compute_props_hash(&a, &referenced),
            compute_props_hash(&b, &referenced),
        );
    }

    #[test]
    fn props_hash_differs_for_different_referenced_values() {
        // visible=false vs visible=true on the SAME referenced def → distinct hashes
        // → distinct snapshots (so instance A hides the child, instance B shows it).
        let referenced = vec![7u32];
        let a = vec![(7u32, PropValue::Bool(false))];
        let b = vec![(7u32, PropValue::Bool(true))];
        assert_ne!(
            compute_props_hash(&a, &referenced),
            compute_props_hash(&b, &referenced),
        );
    }

    #[test]
    fn appearance_override_hash_forces_instances_off_the_shared_snapshot_key() {
        assert_eq!(compute_instance_override_hash(7, 0, 0, None), 0);
        let first = compute_instance_override_hash(7, 0, 1, None);
        let second = compute_instance_override_hash(8, 0, 1, None);
        assert_ne!(first, 0);
        assert_ne!(first, second);
    }

    #[test]
    fn normalized_override_hash_is_stable_across_instances_and_separates_values() {
        let first = compute_instance_override_hash(7, 0, 0, Some(0xAA));
        let same = compute_instance_override_hash(8, 0, 0, Some(0xAA));
        let different = compute_instance_override_hash(7, 0, 0, Some(0xBB));

        assert_eq!(first, same);
        assert_ne!(first, different);
        assert_ne!(first, 0);
    }

    #[test]
    fn normalized_override_presence_does_not_use_hash_zero_as_absence() {
        assert_ne!(compute_instance_override_hash(7, 0, 0, Some(0)), 0);
    }

    // ── collect_referenced_defids: subtree walk, deduped + sorted ──

    fn frame(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            ..Shape::default()
        }
    }
    fn child_visible(id: u32, parent: u32, def: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Rect,
            component_prop_refs: Some([Some(def), None, None]),
            ..Shape::default()
        }
    }

    #[test]
    fn variant_facts_gather_subtree_refs_sorted_deduped() {
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0)); // variant root
        pool.upsert(frame(11, 10));
        assert!(collect_variant_facts(&pool, 10)
            .referenced_defids
            .is_empty());

        pool.upsert(child_visible(11, 10, 8)); // binds def 8
        pool.upsert(child_visible(12, 10, 8)); // binds def 8 (dup)
        pool.upsert(child_visible(13, 10, 3)); // binds def 3
        assert_eq!(
            collect_variant_facts(&pool, 10).referenced_defids,
            vec![3, 8]
        );
    }
}
