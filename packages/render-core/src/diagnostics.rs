//! Bounded development-only text-preparation diagnostics. The entire module and every
//! collection call are compiled only in debug builds. No document data is kept.
pub mod functions;
pub(crate) mod native_interval;
pub(crate) mod tile_flush;

use std::cell::{Cell, RefCell};
use std::time::Instant;

/// Counts work performed, including repeat visits, rather than unique scene IDs.
/// Phase times are disjoint observed sections, not an exhaustive frame duration.
/// A missing override key can reflect a new scene revision; no old-key search is
/// performed to infer its cause. All storage is fixed-size and text-free.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TextPassDiagnostics {
    pub source_nodes_visited: u64,
    pub instances_visited: u64,
    pub candidates: u64,
    pub cache_checked: u64,
    pub cache_hits: u64,
    pub cache_miss_absent: u64,
    pub cache_miss_version: u64,
    pub cache_miss_box: u64,
    pub layouts: u64,
    pub deferred: u64,
    pub cache_removed: u64,
    pub reindexed: u64,
    pub invalidated_owners: u64,
    pub traversal_ms: f64,
    pub prepare_ms: f64,
    pub retain_ms: f64,
    pub layout_ms: f64,
    pub reindex_ms: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TextDiagnosticsSnapshot {
    pub base: TextPassDiagnostics,
    pub overrides: TextPassDiagnostics,
    pub functions: functions::Snapshot,
    pub(crate) longest_tile_flush: tile_flush::LongestTileFlush,
    pub(crate) compose_submit: native_interval::NativeInterval,
    #[cfg(target_os = "macos")]
    tile_flush_count: u32,
}

#[derive(Clone, Copy)]
pub(crate) enum Pass {
    Base,
    Overrides,
}

thread_local! {
    static ENABLED: Cell<bool> = const { Cell::new(false) };
    static RECORDING_GENERATION: Cell<u64> = const { Cell::new(0) };
    static ACTIVE_PASS: Cell<Option<Pass>> = const { Cell::new(None) };
    static SAMPLE: RefCell<TextDiagnosticsSnapshot> = RefCell::new(TextDiagnosticsSnapshot::default());
}

/// Call on the render thread: collection is thread-local, as are frame metrics.
pub fn set_enabled(enabled: bool) {
    ENABLED.set(enabled);
}
/// Synchronize collection with the trace recorder. A generation change is a
/// recording boundary: discard any sample that cannot belong to the new
/// capture, then collect continuously until the next presented frame drains it.
pub fn sync_recording_generation(generation: u64) {
    let changed = RECORDING_GENERATION.replace(generation) != generation;
    set_enabled(generation != 0);
    if changed {
        reset();
    }
}
/// Begin a fresh sample without changing the recording switch.
pub fn reset() {
    functions::reset();
    SAMPLE.with(|sample| *sample.borrow_mut() = TextDiagnosticsSnapshot::default());
}
pub fn snapshot() -> TextDiagnosticsSnapshot {
    let mut out = SAMPLE.with(|sample| *sample.borrow());
    out.functions = functions::snapshot();
    out
}
/// Drain exactly one presented frame's continuous sample. This includes work
/// performed after the previous presentation and before `render()` begins.
pub fn take_snapshot() -> TextDiagnosticsSnapshot {
    let out = snapshot();
    reset();
    out
}

pub(crate) struct PassGuard(Option<Pass>);
impl PassGuard {
    pub(crate) fn begin(pass: Pass) -> Self {
        Self(ACTIVE_PASS.replace(if ENABLED.get() { Some(pass) } else { None }))
    }
}
impl Drop for PassGuard {
    fn drop(&mut self) {
        ACTIVE_PASS.set(self.0);
    }
}

pub(crate) fn record(update: impl FnOnce(&mut TextPassDiagnostics)) {
    if !ENABLED.get() {
        return;
    }
    let Some(pass) = ACTIVE_PASS.get() else {
        return;
    };
    SAMPLE.with(|sample| {
        let mut sample = sample.borrow_mut();
        update(match pass {
            Pass::Base => &mut sample.base,
            Pass::Overrides => &mut sample.overrides,
        });
    });
}

/// Classify each lookup once. Version wins over box when both changed.
pub(crate) fn cache_lookup(
    cached: impl FnOnce() -> Option<(u64, f32, f32)>,
    version: u64,
    box_w: f32,
    box_h: f32,
) {
    record(|d| {
        d.candidates = d.candidates.saturating_add(1);
        d.cache_checked = d.cache_checked.saturating_add(1);
        let count = match cached() {
            None => &mut d.cache_miss_absent,
            Some((v, _, _)) if v != version => &mut d.cache_miss_version,
            Some((_, w, h)) if w != box_w || h != box_h => &mut d.cache_miss_box,
            Some(_) => &mut d.cache_hits,
        };
        *count = count.saturating_add(1);
    });
}

#[derive(Clone, Copy)]
pub(crate) enum Phase {
    Traversal,
    Prepare,
    Retain,
    Layout,
    Reindex,
}

/// Explicitly ended before starting the next phase; phase totals are disjoint.
pub(crate) struct PhaseTimer {
    phase: Phase,
    started: Option<Instant>,
}
impl PhaseTimer {
    pub(crate) fn start(phase: Phase) -> Self {
        Self {
            phase,
            started: (ENABLED.get() && ACTIVE_PASS.get().is_some()).then(Instant::now),
        }
    }
}
impl Drop for PhaseTimer {
    fn drop(&mut self) {
        let Some(started) = self.started else {
            return;
        };
        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
        record(|d| {
            let total = match self.phase {
                Phase::Traversal => &mut d.traversal_ms,
                Phase::Prepare => &mut d.prepare_ms,
                Phase::Retain => &mut d.retain_ms,
                Phase::Layout => &mut d.layout_ms,
                Phase::Reindex => &mut d.reindex_ms,
            };
            *total = (*total + elapsed).min(f64::MAX);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_is_scoped_resettable_and_saturates_without_collecting_exports() {
        set_enabled(true);
        reset();
        record(|d| d.layouts = d.layouts.saturating_add(1));
        assert_eq!(
            snapshot(),
            TextDiagnosticsSnapshot::default(),
            "exports outside a frame pass stay uncounted"
        );
        {
            let _pass = PassGuard::begin(Pass::Overrides);
            record(|d| d.layouts = d.layouts.saturating_add(u64::MAX));
            record(|d| d.layouts = d.layouts.saturating_add(1));
        }
        assert_eq!(snapshot().overrides.layouts, u64::MAX);
        assert_eq!(snapshot().base.layouts, 0);
        reset();
        assert_eq!(snapshot(), TextDiagnosticsSnapshot::default());
        set_enabled(false);
        let _pass = PassGuard::begin(Pass::Base);
        let timer = PhaseTimer::start(Phase::Layout);
        assert!(
            timer.started.is_none(),
            "disabled recording never reads the clock"
        );
        record(|d| d.layouts = d.layouts.saturating_add(1));
        cache_lookup(
            || panic!("disabled diagnostics must not inspect the cache"),
            0,
            0.0,
            0.0,
        );
        drop(timer);
        assert_eq!(snapshot(), TextDiagnosticsSnapshot::default());
    }

    #[test]
    fn recording_generation_keeps_pre_frame_work_and_drains_it_once() {
        sync_recording_generation(7);
        drop(functions::Scope::enter(functions::Function::FrameCommit));

        // Polling the same generation must not erase work collected while the
        // render loop was handling the commit.
        sync_recording_generation(7);
        drop(functions::Scope::enter(functions::Function::Compose));
        let first = take_snapshot();
        assert_eq!(
            first.functions.functions[functions::Function::FrameCommit as usize].calls,
            1
        );
        assert_eq!(
            first.functions.functions[functions::Function::Compose as usize].calls,
            1
        );
        assert_eq!(take_snapshot(), TextDiagnosticsSnapshot::default());

        // A new capture cannot inherit unfinished work from the old one.
        drop(functions::Scope::enter(functions::Function::FrameCommit));
        sync_recording_generation(8);
        assert_eq!(take_snapshot(), TextDiagnosticsSnapshot::default());
        sync_recording_generation(0);
    }
}
