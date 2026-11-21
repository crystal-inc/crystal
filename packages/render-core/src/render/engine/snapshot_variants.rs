use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};

use super::providers::{DecodedAssets, TextLayouts};
use super::tiles::update_subtree_tiles;
use super::{alloc_render_target, RenderState, MAX_SNAPSHOT_BAKES_PER_FRAME};
use crate::delta::generated_layout_v2::SECTION_BIT_EFFECTS;
use crate::render::effects::bakes_into_snapshot;
use crate::render::instances::{
    referenced_variant_ids, subtree_painted_outset, variant_bake_bounds, snapshot_blit_rect,
    variant_snapshot_size,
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
    /// (`component_prop_refs`, any of the three slots) — the props that ACTUALLY
    /// affect this variant's rendered output. Deduped + SORTED so the
    /// `props_hash` over them is order-stable. Empty when no child carries a ref
    /// (the overwhelming common case → every instance of the variant hashes to
    /// 0 = the shared bake).
    referenced_defids: Vec<u32>,
    /// Whether anything in the subtree paints an effect that reads the content
    /// BEHIND it, in which case the group must be FORCED INLINE rather than
    /// snapshot-promoted.
    ///
    /// A snapshot is an isolated offscreen surface, so a backdrop filter inside
    /// one samples transparency and frosts nothing. Padding the surface does not
    /// help — the missing content is the page outside the instance, which no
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
    /// candidates — a component parked off screen is not in the viewport query,
    /// so without this its caption is never measured — and the bake refuses to
    /// run until all of them HAVE a layout, because a snapshot is cached and a
    /// blank one would outlive the frame that produced it.
    text_ids: Vec<u32>,
}

/// Derive every fact for one variant subtree.
///
/// Bound synchronous work spent deciding whether to cache a snapshot. An
/// unfinished scan uses live inline paint, which supports the entire subtree.
///
/// A nested INSTANCE contributes its own variant's effects — and those of every
/// variant a swap or override record may put in its place — but NOT its def-ids.
/// The bake renders such a node through the walk's inline fallback (the snapshot
/// pass hands it an `EmptyInstanceProvider`), so a backdrop effect one hop down
/// lands on this isolated surface just the same. Its def-ids belong to that
/// component's own props, not to this variant's cache key.
fn collect_variant_facts(pool: &ShapesPool, variant_id: u32) -> VariantFacts {
    const MAX_HOPS: usize = 10_000;
    let mut referenced_defids: Vec<u32> = Vec::new();
    let mut needs_live_backdrop = false;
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
    referenced_defids.sort_unstable();
    referenced_defids.dedup();
    VariantFacts {
        referenced_defids,
        needs_live_backdrop,
        text_ids,
    }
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
/// FAILED part-way and so cannot say which those were — it drops the whole map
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

/// The text nodes a variant subtree draws — the text pre-pass's extra candidates.
pub(super) fn variant_text_ids(state: &RenderState, variant_id: u32) -> &[u32] {
    state
        .variant_facts
        .get(&variant_id)
        .map_or(&[][..], |facts| &facts.text_ids)
}

/// A STABLE digest of an instance's component-property values over ONLY the
/// `referenced` def-ids (B.1a) — the snapshot cache key's second half. Editing an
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
/// inline paint path instead — correct in all three cases, merely slower. Stated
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
    instance_count >= VARIANT_SNAPSHOT_MIN_INSTANCES
        && !has_inline_only_override
        && !needs_live_backdrop
        && fits_snapshot_budget()
}

/// Whether one variant's snapshot is worth its VRAM at this bake step.
///
/// Price the resolved footprint at the root's bake scale. If descendant
/// overflow would reduce that scale, or the surface exceeds its share of
/// VRAM, the group draws inline.
fn snapshot_fits_budget(pool: &ShapesPool, variant_id: u32, representative: Option<u32>, step: f32, cap_bytes: usize, modifiers: &Modifiers, layouts: &dyn crate::render::text::TextLayoutProvider) -> bool {
    let Some(variant) = pool.get(variant_id) else {
        return false;
    };
    let bake = variant_bake_bounds(pool, variant, representative.and_then(|id| pool.get(id)), modifiers, layouts);
    let Some((_, surf_w, surf_h)) = variant_snapshot_size(variant, bake, step) else {
        return false;
    };
    let bytes = (surf_w as usize)
        .saturating_mul(surf_h as usize)
        .saturating_mul(4);
    bytes <= (cap_bytes as f32 * crate::budget::SNAPSHOT_VARIANT_MAX_CAP_FRACTION) as usize
}

/// The LOCAL rect a variant's snapshot occupies — its box plus the reach its
/// effects paint outside it. `None` when the variant id is stale.
///
/// Copied out (a `Rect` is `Copy`) before the pool borrow has to end: every
/// caller here goes on to touch `&mut state.snapshot_pool`, so holding a `&Shape`
/// across that call would not borrow-check.
fn variant_blit_rect(pool: &ShapesPool, variant_id: u32, representative: Option<u32>, modifiers: &Modifiers, layouts: &dyn crate::render::text::TextLayoutProvider) -> Option<Rect> {
    let variant = pool.get(variant_id)?;
    Some(snapshot_blit_rect(variant, variant_bake_bounds(pool, variant, representative.and_then(|id| pool.get(id)), modifiers, layouts)))
}

/// Snapshot bakes performed SO FAR this frame, across BOTH pre-passes (variant
/// snapshots + effect leaves). Read off the per-frame metrics — each ACTUAL bake
/// bumps `instance_rebakes` / `effect_rebakes` (a cache hit / blit does not), and
/// the counters are reset at frame start — so their sum is the live bake tally the
/// `MAX_SNAPSHOT_BAKES_PER_FRAME` budget gates on. The variant pre-pass runs first,
/// so by the time `bake_effect_leaves` reads this the variant bakes are already
/// counted, giving the two pre-passes one SHARED budget.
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
    let Some(aabb) = pool.world_aabb(id, modifiers) else {
        return false;
    };
    // Resolved through an instance to its variant: an instance whose box sits
    // just outside the interest range but whose variant shadow reaches into it
    // is visible this frame, and its group is worth baking.
    let aabb = aabb.outset(subtree_painted_outset(pool, shape, modifiers, layouts));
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

/// The DEBOUNCED snapshot bake step — `stepped_snapshot_step` of the EXACT
/// settled `bake_scale` (the SAME anchor tiles bake at after a settle re-tile),
/// NOT the live scale and NOT a ladder band. A continuous zoom sweep keeps every
/// snapshot at its current step (`bake_scale` only moves on settle / the
/// mid-sweep stretch cap; the blit stretches + the canvas matrix re-projects to
/// the live scale) and a mass re-bake fires once the zoom settles + the grid
/// re-tiles — at which point the snapshot is exactly as sharp as the tiles
/// around it. (The old ladder band left an intra-band settle — e.g. zoom 1.5 on
/// the [1,2) band — baked at 1.0 and stretched 1.5×: visibly soft against
/// pixel-exact tiles, snapping sharp only at a band crossing — the reported
/// instances-1k sharpness pulsing.)
pub(super) fn band_snapshot_step(state: &RenderState) -> f32 {
    stepped_snapshot_step(state.bake_scale, state.viewport.dpr)
}

/// Whether the zoom is still MOVING — a continuous sweep past the cold first frame.
/// The bake pre-passes do NOT bake new snapshots while this holds (a fast zoom that
/// brings many nodes on-screen at once would be a bake storm); they blit the existing
/// stretched snapshots and re-bake once the zoom SETTLES. Render-driven, shared by
/// the variant + effect-leaf pre-passes.
pub(super) fn is_mid_zoom_sweep(state: &RenderState) -> bool {
    !state.zoom_settled && state.frame_counter > 1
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
    // re-pointed) — retention is by variant, so ALL of a dropped variant's B.1a
    // override groups go in one pass.
    state
        .snapshot_pool
        .retain_variants(|id| referenced.contains(&id));

    // ── B.1a — per-variant REFERENCED def-ids + per-instance props_hash + groups ──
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
    // Output is byte-identical either way — the cached values are exactly what the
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
    // group → total instance count (camera-independent — the P7 promotion gate,
    // generalized per-GROUP; a zero-override variant is exactly one group, so this
    // is identical to the old per-variant count when nothing overrides).
    let mut group_counts: HashMap<(u32, u64), u32> = HashMap::new();
    // group → its instance ids (drives the post-bake instance repaint).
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

/// VARIANT-SNAPSHOT PRE-PASS (C.7 + ZOOM-STEPPED 8d.3): walk the pool for
/// `Kind::Instance` nodes and bake any referenced-but-missing/stale VARIANT subtree
/// into the unified `SnapshotPool` keyed `SnapshotKey::Variant(id)`, SHARED across
/// every instance of that variant (TS parity: one texture per variant). Runs ONCE
/// per `render()` before the tile walk (AFTER the image decode pre-pass, so a
/// variant containing images snapshots them too). Returns the extracted
/// `variant_id → (Image, local_w, local_h)` map the paint walk's `RenderedInstances`
/// provider blits — the local `(w, h)` rides alongside because the bake is now
/// zoom-stepped, so the snapshot's PIXEL size (`box × step`) differs from the box.
///
/// ZOOM-STEPPED (8d.3, supersedes the C.7 flat-1.0 bake). The snapshot bakes at
/// `snapshot_factor_stepped(box, step)` where `step = stepped_snapshot_step` of the
/// DEBOUNCED tile band — so an instance zoomed to a higher band is SHARP, the step is
/// constant within a band (no per-band re-bake), and the cap (`MAX_SNAPSHOT_PX`,
/// 4096) lowers the step for a large variant rather than exceeding the texture limit.
///
/// RE-BAKE TRIGGERS: a zoom-STEP crossing (the `step` is part of the pool key, like
/// effect leaves) bakes sharper; a CONTENT change is invalidated by `apply_deltas`
/// (`invalidate_variant_snapshots` drops the variant's key when it OR a descendant is
/// touched); a pure pan/within-band zoom REUSES the snapshot (blitted stretched).
///
/// Mirrors `bake_effect_leaves`: an O(1) instance-count short-circuit, a mid-sweep
/// skip (blit existing stretched, don't bake during a continuous zoom), a
/// visible-only gate (off-screen variants aren't baked/LRU-stamped), and the same
/// debounced step. A variant id with no live pool shape (a stale `_reserved` id
/// whose variant left the scene) is skipped → its instances paint nothing.
/// P7 promotion threshold: a variant is snapshot-baked (paint once, blit per
/// instance) only when at least this many VISIBLE instances reference it.
/// Below it the instances paint the variant subtree inline (see the walk's
/// INLINE FALLBACK) — sharper at zoom and cheaper in VRAM for the common
/// used-once-or-twice component.
pub(super) const VARIANT_SNAPSHOT_MIN_INSTANCES: u32 = 3;

pub(super) fn snapshot_referenced_variants(
    state: &mut RenderState,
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
    let variant_facts = &state.variant_facts;

    // DEBOUNCED BAKE STEP (mirrors the tile re-tiling debounce): derived from the
    // settled `bake_scale`, not the live scale — a continuous zoom sweep keeps each
    // snapshot at its current step and the blit stretches it; a mass re-bake fires
    // on settle, landing the snapshot exactly as sharp as the surrounding tiles.
    let step = band_snapshot_step(state);
    let frame = state.frame_counter;

    // MID-ZOOM-SWEEP SKIP (mirrors the C.7 path): never bake mid-sweep — a fast
    // zoom bringing many instances on-screen would be a bake storm. Blit whatever
    // step each promoted group last baked (`peek_any` — soft fallback, never BLANK).
    if is_mid_zoom_sweep(state) {
        let retained: Vec<_> = state.snapshot_pool.retained_instance_groups().collect();
        for (vid, h) in retained {
            if !selected_group_fits(state, &groups, (vid, h), step) { continue; }
            let representative = selected_group_representative(group_instances, vid, h);
            let Some(blit) = variant_blit_rect(&state.pool, vid, representative, &state.modifiers, &state.text_layouts()) else {
                continue;
            };
            if let Some(img) = state.snapshot_pool.peek_any(
                SnapshotKey::ResolvedInstance {
                    variant_id: vid,
                    props_hash: h,
                },
                frame,
            ) {
                out.insert((vid, h), (img.clone(), blit));
            }
        }
        return (out, instance_hashes);
    }

    // VISIBLE gate (phase 8b.2): only bake a promoted group with ≥ 1 VISIBLE
    // instance this frame — an off-screen group's snapshot isn't sampled, so baking
    // it would just be re-evicted. (Promotion above is camera-INDEPENDENT; this only
    // decides WHICH promoted groups bake this frame.)
    let visible_groups =
        selected_visible_groups(state, &groups, step, &state.resource_needs.candidates);

    // Groups whose snapshot ACTUALLY (re)baked this frame — their instances repaint.
    let mut baked_now: Vec<(u32, u64)> = Vec::new();
    for ((vid, h), visible_instances) in visible_groups {
        let representative = selected_group_representative(group_instances, vid, h);
        let key = SnapshotKey::ResolvedInstance {
            variant_id: vid,
            props_hash: h,
        };
        // SETTLE-BAKE BUDGET (shared with `bake_effect_leaves`). Over budget → blit
        // only an already-valid snapshot (peek_any); defer a needed re-bake.
        if snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME {
            let Some(blit) = variant_blit_rect(&state.pool, vid, representative, &state.modifiers, &state.text_layouts()) else {
                continue;
            };
            if !state.snapshot_pool.is_valid(key, step, 0) {
                state.deferred_bake_ids.push(vid);
            }
            if let Some(img) = state.snapshot_pool.peek_any(key, frame) {
                out.insert((vid, h), (img.clone(), blit));
            }
            continue;
        }
        // Never retain a placeholder in a reusable snapshot. The same resolved
        // dependencies that drive uploads decide readiness, including overrides.
        let was_valid = state.snapshot_pool.is_valid(key, step, 0);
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
            continue;
        }
        // TEXT GATE — a snapshot is CACHED, so baking a variant whose caption has
        // not been measured yet would outlive the frame that dropped it: the
        // instances would keep blitting a blank card long after the layout
        // landed. The text pre-pass works to a deadline and defers what does not
        // fit, so this is a normal frame, not an error. The bake waits instead,
        // and the pending id keeps the frame Partial so the loop comes back.
        // Meanwhile the instances show the PREVIOUS snapshot if there is one
        // (`peek_any`, one frame of an older caption) and paint inline if there
        // is not — never a card with a hole where the caption goes.
        // The `text.is_some()` half is the pre-pass's own admission predicate,
        // asked here so the two sides share one definition of "text this frame
        // will measure". A node the pass would never admit must not hold a bake.
        if variant_facts.get(&vid).is_some_and(|facts| {
            facts.text_ids.iter().any(|&t| {
                !state.text_layout.contains_key(&t)
                    && state.pool.get(t).is_some_and(|node| node.text.is_some())
            })
        }) {
            state.deferred_bake_ids.push(vid);
            if let Some((img, blit)) = state
                .snapshot_pool
                .peek_any(key, frame)
                .cloned()
                .zip(variant_blit_rect(&state.pool, vid, representative, &state.modifiers, &state.text_layouts()))
            {
                out.insert((vid, h), (img, blit));
            }
            continue;
        }
        let Some(variant) = state.pool.get(vid) else {
            continue; // stale variant id — the subtree left the scene
        };
        // The surface covers the variant's box GROWN by what its effects paint
        // outside it, and the bake origin moves with it. The blit rect carries
        // the same offset back, so the variant's own box still lands at the
        // instance origin and only the margin extends past it.
        let bake = variant_bake_bounds(&state.pool, variant, representative.and_then(|id| state.pool.get(id)), &state.modifiers, &state.text_layouts());
        let blit = snapshot_blit_rect(variant, bake);
        let (vx, vy) = (bake.left, bake.top);
        let Some((factor, surf_w, surf_h)) = variant_snapshot_size(variant, bake, step) else {
            continue;
        };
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
        // The layouts this frame's text pre-pass produced — the same ones a tile
        // paint reads. The pre-pass runs FIRST for exactly this reason.
        let text = TextLayouts(text_layout, text_override_layout, Some(variant_bounds));
        let image = snapshot_pool
            .get_or_bake(key, step, 0, frame, || {
                let surface = alloc_render_target(ctx, surf_w, surf_h);
                let mut surface = surface?;
                let images = DecodedAssets(assets);
                // B.1a — apply THIS group's override lens to the bake so the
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
                let bytes = (surf_w as usize) * (surf_h as usize) * 4;
                Some((snapshot, bytes))
            })
            .cloned();
        // An effect occurrence the bake could not include within budget:
        // draw this snapshot now, but do not keep it — it bakes again on the
        // next render (which the frame is kept `Partial` for).
        let incomplete = !programs.take_deferred_effect_regions().is_empty();
        drop(programs);
        if incomplete {
            snapshot_pool.invalidate(key);
            state.program_effect_compose_deferred = true;
        }

        if let Some(image) = image {
            out.insert((vid, h), (image, blit));
            if !was_valid {
                baked_now.push((vid, h));
            }
        }
    }

    // A group that JUST (re)baked has NEW pixels its instances must show. The
    // instances sit elsewhere on the canvas, so dirty them HERE (before `render`
    // builds the tile schedule) so the SAME frame repaints them (mirrors C.7 #1).
    for (vid, h) in baked_now {
        let ids = group_instances.get(&(vid, h)).cloned().unwrap_or_default();
        for inst in ids {
            update_subtree_tiles(state, inst);
        }
    }

    (out, instance_hashes)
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
    fn a_variant_carrying_a_backdrop_effect_is_kept_off_the_snapshot_path() {
        // A snapshot is an isolated surface, so this effect would sample
        // transparency and frost nothing. The group has to take the inline path.
        let mut pool = ShapesPool::new();
        let mut variant = node(10, 0);
        variant.effects = vec![visible_effect(
            crate::scene::paint_data::EffectKind::BackgroundBlur,
        )];
        pool.upsert(variant);

        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn a_backdrop_effect_on_a_descendant_also_forces_the_group_inline() {
        // The scan is over the whole subtree: the snapshot bakes descendants
        // too, so a frosted child is just as unreproducible as a frosted root.
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0));
        let mut child = node(11, 10);
        child.effects = vec![visible_effect(
            crate::scene::paint_data::EffectKind::BackgroundBlur,
        )];
        pool.upsert(child);

        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn shadows_and_layer_blur_still_bake() {
        // The padded surface reproduces these faithfully, so they must NOT cost
        // the group its snapshot — that is the case the optimization exists for.
        let mut pool = ShapesPool::new();
        let mut variant = node(10, 0);
        variant.effects = vec![
            visible_effect(crate::scene::paint_data::EffectKind::DropShadow),
            visible_effect(crate::scene::paint_data::EffectKind::InnerShadow),
            visible_effect(crate::scene::paint_data::EffectKind::Blur),
        ];
        pool.upsert(variant);

        assert!(!collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn a_hidden_backdrop_effect_does_not_force_the_group_inline() {
        // An invisible effect paints nothing, so it must not cost every instance
        // of the component its shared bake.
        let mut pool = ShapesPool::new();
        let mut variant = node(10, 0);
        let mut hidden = visible_effect(crate::scene::paint_data::EffectKind::BackgroundBlur);
        hidden.visible = false;
        variant.effects = vec![hidden];
        pool.upsert(variant);

        assert!(!collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn a_backdrop_effect_inside_a_nested_instance_forces_the_group_inline() {
        // The bake hands nested instances an empty provider, so such a node takes
        // the walk's INLINE fallback and paints its own variant's subtree — onto
        // this isolated surface. A scan that only followed pool children would
        // clear the outer variant for isolation while the bake still pushes a
        // backdrop layer one hop down.
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0)); // outer variant, plain
        let mut nested = node(11, 10);
        nested.kind = Kind::Instance;
        nested.instance_variant = Some(20);
        pool.upsert(nested);
        let mut inner_variant = node(20, 0); // lives elsewhere in the pool
        inner_variant.effects = vec![visible_effect(
            crate::scene::paint_data::EffectKind::BackgroundBlur,
        )];
        pool.upsert(inner_variant);

        assert!(collect_variant_facts(&pool, 10).needs_live_backdrop);
    }

    #[test]
    fn a_nested_instance_does_not_contribute_its_own_def_ids() {
        // Its props belong to that component's key, not to this variant's, or two
        // unrelated components would thrash each other's snapshot cache.
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0));
        let mut nested = node(11, 10);
        nested.kind = Kind::Instance;
        nested.instance_variant = Some(20);
        pool.upsert(nested);
        let mut inner_variant = node(20, 0);
        inner_variant.component_prop_refs = Some([Some(77), None, None]);
        pool.upsert(inner_variant);

        assert_eq!(
            collect_variant_facts(&pool, 10).referenced_defids,
            Vec::<u32>::new()
        );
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

        // Terminates at all — the visited set is what stops it.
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
        // One case per reason, each with everything else satisfied — so removing
        // any single clause from the rule turns exactly one of these red.
        let shared = VARIANT_SNAPSHOT_MIN_INSTANCES;
        assert!(
            !group_is_promotable(shared - 1, false, false, || panic!("a singleton must not measure a texture")),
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
            snapshot_fits_budget(&pool, 10, None, 2.0, cap, &Default::default(), &crate::render::text::EmptyTextLayoutProvider),
            "an everyday component fits"
        );

        // The same box carrying an effect whose reach dwarfs it. The texture cap
        // alone does not refuse this — both dimensions stay under 4096.
        let mut vast = node(11, 0);
        (vast.w, vast.h) = (320.0, 200.0);
        let mut wide = visible_effect(crate::scene::paint_data::EffectKind::Blur);
        wide.radius = 1000.0;
        vast.effects = vec![wide];
        pool.upsert(vast);
        assert!(
            !snapshot_fits_budget(&pool, 11, None, 2.0, cap, &Default::default(), &crate::render::text::EmptyTextLayoutProvider),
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
            // At 2x the root already needs the dimension cap. Keep that
            // existing factor if possible, or use inline paint.
            (8000., 400., false, true),
            (8000., 9000., false, false),
            (0., 400., false, false),
        ] {
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                w: width,
                h: 100.,
                clip_content: clipped,
                ..node(10, 0)
            });
            pool.upsert(Shape { x: child_x, ..node(11, 10) });
            assert_eq!(
                group_is_promotable(3, false, false, || snapshot_fits_budget(
                    &pool, 10, None, 2., cap, &Modifiers::default(),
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

    // ── compute_props_hash — referenced-only, order-stable, zero fast-path ──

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
        // UNREFERENCED value (def 99) → SAME hash (no cache thrash — the task's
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

    // ── collect_referenced_defids — subtree walk, deduped + sorted ──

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
        pool.upsert(child_visible(11, 10, 8)); // binds def 8
        pool.upsert(child_visible(12, 10, 8)); // binds def 8 (dup)
        pool.upsert(child_visible(13, 10, 3)); // binds def 3
        assert_eq!(
            collect_variant_facts(&pool, 10).referenced_defids,
            vec![3, 8]
        );
    }

    #[test]
    fn variant_facts_have_no_refs_when_no_child_binds() {
        let mut pool = ShapesPool::new();
        pool.upsert(frame(10, 0));
        pool.upsert(frame(11, 10));
        assert!(collect_variant_facts(&pool, 10)
            .referenced_defids
            .is_empty());
    }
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
        state.variant_facts.get(&variant).is_none_or(|facts| facts.needs_live_backdrop),
        || snapshot_fits_budget(
            &state.pool, variant, selected_group_representative(&groups.members, variant, hash),
            step, state.budget.cap_bytes(), &state.modifiers, &state.text_layouts(),
        ),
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
        if groups.counts.get(&(vid, hash)).is_some_and(|&n| n >= VARIANT_SNAPSHOT_MIN_INSTANCES) {
            visible_groups.entry((vid, hash)).or_default().push(id);
        }
    }
    visible_groups.retain(|&key, _| selected_group_fits(state, groups, key, step));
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
