//! Bounded, development-only nested function measurements. Enabled by the
//! existing recording switch; no strings, allocation, or per-call log output.
use std::cell::RefCell;
use std::time::Instant;

pub const COUNT: usize = 49;
const MAX_DEPTH: usize = 32;

#[repr(usize)]
#[derive(Clone, Copy)]
pub enum Function {
    ResourcePrepare,
    ResourceRebuild,
    RegionQuery,
    GridQuery,
    AncestorClosure,
    BleedBucket,
    ResourceVisibility,
    ResourceSort,
    ResourceWalk,
    TextPrepare,
    VariantText,
    TextBatch,
    TilePaint,
    InstancePrepare,
    InstanceGroups,
    Footprints,
    TilePhase,
    TileBatch,
    TileWork,
    TileSurfaceAcquire,
    SurfaceAllocate,
    TileRaster,
    TileFingerprint,
    TileFlush,
    Compose,
    ComposeVisible,
    ComposeChrome,
    ComposeSubmit,
    TileSchedule,
    TileRetile,
    TileBleed,
    TileEviction,
    FrameCommit,
    FrameRecords,
    DeltaApply,
    DeltaModel,
    DeltaTextInvalidate,
    DeltaGridRemove,
    DeltaGridUpdate,
    DeltaTextureInvalidate,
    DeltaVariantInvalidate,
    ModifierSet,
    ModifierBox,
    ModifierCorner,
    ModifierFlush,
    ModifierClean,
    SubtreeIndex,
    // Append-only: profiler metric IDs are derived from this discriminant.
    // New functions must stay after every already-published entry.
    MetatilePaint,
    MetatileSlice,
}

pub const NAMES: [&str; COUNT] = [
    "resource_prepare",
    "resource_rebuild",
    "region_query",
    "grid_query",
    "ancestor_closure",
    "bleed_bucket",
    "resource_visibility",
    "resource_sort",
    "resource_walk",
    "text_prepare",
    "variant_text",
    "text_batch",
    "tile_paint",
    "instance_prepare",
    "instance_groups",
    "footprints",
    "tile_phase",
    "tile_batch",
    "tile_work",
    "tile_surface_acquire",
    "surface_allocate",
    "tile_raster",
    "tile_fingerprint",
    "tile_flush",
    "compose",
    "compose_visible",
    "compose_chrome",
    "compose_submit",
    "tile_schedule",
    "tile_retile",
    "tile_bleed",
    "tile_eviction",
    "frame_commit",
    "frame_records",
    "delta_apply",
    "delta_model",
    "delta_text_invalidate",
    "delta_grid_remove",
    "delta_grid_update",
    "delta_texture_invalidate",
    "delta_variant_invalidate",
    "modifier_set",
    "modifier_box",
    "modifier_corner",
    "modifier_flush",
    "modifier_clean",
    "subtree_index",
    "metatile_paint",
    "metatile_slice",
];

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Measurement {
    pub calls: u64,
    pub inclusive_ns: u64,
    pub self_ns: u64,
    pub max_ns: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Snapshot {
    pub functions: [Measurement; COUNT],
    pub dropped_scopes: u64,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            functions: [Measurement::default(); COUNT],
            dropped_scopes: 0,
        }
    }
}

#[derive(Default)]
struct Collector {
    snapshot: Snapshot,
    children_ns: [u64; MAX_DEPTH],
    depth: usize,
    epoch: u64,
}

impl Collector {
    fn enter(&mut self) -> Option<(usize, u64)> {
        if self.depth == MAX_DEPTH {
            self.snapshot.dropped_scopes = self.snapshot.dropped_scopes.saturating_add(1);
            return None;
        }
        let depth = self.depth;
        self.children_ns[depth] = 0;
        self.depth += 1;
        Some((depth, self.epoch))
    }

    fn finish(&mut self, function: Function, depth: usize, epoch: u64, elapsed: u64) {
        if epoch != self.epoch {
            return;
        }
        if self.depth != depth + 1 {
            self.snapshot.dropped_scopes = self.snapshot.dropped_scopes.saturating_add(1);
            return;
        }
        self.depth = depth;
        let m = &mut self.snapshot.functions[function as usize];
        m.calls = m.calls.saturating_add(1);
        m.inclusive_ns = m.inclusive_ns.saturating_add(elapsed);
        m.self_ns = m
            .self_ns
            .saturating_add(elapsed.saturating_sub(self.children_ns[depth]));
        m.max_ns = m.max_ns.max(elapsed);
        if depth > 0 {
            self.children_ns[depth - 1] = self.children_ns[depth - 1].saturating_add(elapsed);
        }
    }
}

thread_local! { static COLLECTOR: RefCell<Collector> = RefCell::new(Collector::default()); }

pub fn reset() {
    COLLECTOR.with(|c| {
        let mut c = c.borrow_mut();
        let epoch = c.epoch.wrapping_add(1);
        *c = Collector {
            epoch,
            ..Collector::default()
        };
    });
}

pub fn snapshot() -> Snapshot {
    COLLECTOR.with(|c| c.borrow().snapshot)
}

pub struct Scope {
    function: Function,
    active: Option<(Instant, usize, u64)>,
    _thread: std::marker::PhantomData<std::rc::Rc<()>>,
}

impl Scope {
    pub fn enter(function: Function) -> Self {
        let active = if super::ENABLED.get() {
            COLLECTOR
                .with(|c| c.borrow_mut().enter())
                .map(|(depth, epoch)| (Instant::now(), depth, epoch))
        } else {
            None
        };
        Self {
            function,
            active,
            _thread: std::marker::PhantomData,
        }
    }
}

impl Drop for Scope {
    fn drop(&mut self) {
        if let Some((started, depth, epoch)) = self.active {
            let elapsed = started.elapsed().as_nanos().min(u64::MAX as u128) as u64;
            COLLECTOR.with(|c| c.borrow_mut().finish(self.function, depth, epoch, elapsed));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_and_recursive_calls_subtract_only_direct_children() {
        let mut c = Collector::default();
        let (a, epoch) = c.enter().unwrap();
        let (b, _) = c.enter().unwrap();
        let (recursive, _) = c.enter().unwrap();
        c.finish(Function::GridQuery, recursive, epoch, 10);
        c.finish(Function::GridQuery, b, epoch, 40);
        c.finish(Function::RegionQuery, a, epoch, 100);
        assert_eq!(
            c.snapshot.functions[Function::GridQuery as usize],
            Measurement {
                calls: 2,
                inclusive_ns: 50,
                self_ns: 40,
                max_ns: 40,
            }
        );
        assert_eq!(
            c.snapshot.functions[Function::RegionQuery as usize].self_ns,
            60
        );
        assert_eq!(c.depth, 0);
    }

    #[test]
    fn nesting_is_bounded_and_old_guards_cannot_pollute_a_new_frame() {
        let mut c = Collector::default();
        for _ in 0..MAX_DEPTH {
            assert!(c.enter().is_some());
        }
        assert!(c.enter().is_none());
        assert_eq!(c.snapshot.dropped_scopes, 1);
        c.epoch += 1;
        c.finish(Function::GridQuery, MAX_DEPTH - 1, 0, 100);
        assert_eq!(c.snapshot.functions, [Measurement::default(); COUNT]);
    }

    #[test]
    fn disabled_recording_collects_nothing() {
        super::super::set_enabled(false);
        reset();
        drop(Scope::enter(Function::GridQuery));
        assert_eq!(snapshot(), Snapshot::default());
    }
}
