use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use skia_safe::gpu::DirectContext;

use crate::render::pipeline_warmup::{WarmupGate, PROCESS_WARMUP};
use crate::render::{Clock, FrameType, InstantClock, RenderState};
use crate::trace::generated_schema_v2::CompactFrameContextV2;
#[cfg(debug_assertions)]
use crate::trace::generated_schema_v2::{
    TRACE_ACTION_DROP, TRACE_ACTION_PRESENT, TRACE_ACTION_PROCESS, TRACE_PRIORITY_CORRECTNESS,
    TRACE_PRIORITY_HEALTH, TRACE_PRIORITY_PERFORMANCE, TRACE_REASON_BROKEN_CAUSAL_LINEAGE,
    TRACE_REASON_MANUAL, TRACE_REASON_RECORDS_DROPPED, TRACE_RECORD_KIND_CANVAS_EVENT,
    TRACE_RECORD_KIND_FRAME_SUMMARY, TRACE_RECORD_KIND_PROFILER_HEALTH,
    TRACE_RECORD_KIND_RECORDS_DROPPED, TRACE_SUBJECT_COMMIT, TRACE_SUBJECT_FRAME,
    TRACE_SUBJECT_PRESENT, TRACE_V2_MAX_CAUSE_REFS, TRACE_V2_MAX_JSON_SAFE_INTEGER,
};
use crate::trace::{FrameCommitOutcome, FrameCommitReply, PresentedVisualIdentity};
#[cfg(debug_assertions)]
use crate::trace::{NativeTraceRuntime, NumericSample, TraceBatch, TraceRecord, TraceRef};

use super::animation_pacing::{frame_demand, AnimationPacing, FrameAdmission, FrameDemand};
use super::export_replies::ExportReplies;
use super::frame_commit;
use super::frame_target::{FramePresentOutcome, FrameTarget};
use super::gpu_metrics::{GpuRecorder, NATIVE_GPU_METRICS_BYTES};
use super::host::{
    control_state, RegistrationAckHook, RenderDrivePolicy, RenderHostControl, RenderSettleError,
    RenderSettleEvidence, RenderSettleStatus, ResizeFn,
};
use super::messages::{Msg, ReadDependency, Reply};
use super::present_metrics::{PresentRecorder, NATIVE_PRESENT_METRICS_BYTES};
use super::presentation::{PresentationSnapshot, PresentationTracker};
use super::surface_reads::SurfaceReads;

#[cfg(feature = "blood")]
#[path = "loop_blood.rs"]
mod blood_control;
#[cfg(feature = "blood")]
use blood_control::{drain_until_full, drive_frame_cycle, receive_between_idle_steps};

#[cfg(feature = "blood")]
#[path = "queue_blood.rs"]
mod blood_queue;

/// Quiet time (ms) after the last motion before an autonomously driven loop treats
/// a zoom, drag or pan as settled. Above the measured gap between viewport commits
/// of a zoom on a loaded machine (p95 84–94 ms). Cached scene pixels can be
/// presented throughout this window.
const AUTONOMOUS_SETTLE_QUIET_MS: f64 = 100.0;

// A large effect can leave more than a desktop cache of reusable surfaces.
// Keep them through brief pauses between gestures. One interruptible idle
// wait lets submitted work finish without a CPU/GPU fence or polling.
const SCRATCH_IDLE: Duration = Duration::from_secs(5);

/// Hiding is reversible. Only teardown of the owner of the last bulk can
/// retire a scene. A fresh bulk cancels even before its layer is visible.
#[derive(Default)]
struct SceneRetirement {
    lease: u128,
    due: Option<Instant>,
    step: RetirementStep,
}

#[derive(Default)]
#[cfg_attr(feature = "blood", derive(Clone, Copy))]
#[cfg_attr(feature = "blood", repr(u8))]
enum RetirementStep {
    #[default]
    Detach,
    DiscardDerived,
    Trim,
}

impl SceneRetirement {
    fn replace(&mut self, lease: u128) {
        *self = Self {
            lease,
            ..Self::default()
        };
    }

    fn activity(&mut self, active: bool, retired: Option<u128>) {
        self.step = RetirementStep::Detach;
        self.due = (!active && self.lease != 0 && retired == Some(self.lease))
            .then(|| Instant::now() + SCRATCH_IDLE);
    }
}

#[test]
fn only_disposal_of_the_last_bulk_owner_can_retire_a_scene() {
    let mut scene = SceneRetirement::default();
    scene.replace(41);
    scene.activity(false, None);
    assert!(scene.due.is_none());
    scene.activity(false, Some(41));
    assert!(scene.due.is_some());
    scene.activity(true, None);
    assert!(scene.due.is_none());
    scene.activity(false, Some(41));
    scene.replace(42);
    assert!(scene.due.is_none());
    scene.activity(false, Some(41));
    assert!(scene.due.is_none());
    scene.activity(false, Some(42));
    assert!(scene.due.is_some());
    scene.replace(0);
    scene.activity(false, Some(42));
    assert!(scene.due.is_none(), "late close after the next open began");
    scene.activity(false, Some(0));
    assert!(scene.due.is_none());
}

/// When a frame that found no drawable is tried again, whatever messages come until then.
const DRAWABLE_RETRY_INTERVAL: Duration = Duration::from_millis(16);
const EXPORT_STEP_BUDGET_MS: f64 = 4.0;
const MAX_SAFE_FRAME_ID: u64 = 9_007_199_254_740_991;

#[cfg(feature = "blood")]
use super::present_clock::ClockTime;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_opening_generation(granted: u64, current: u64, displayed: u64) -> bool;
    fn crystal_metal_owed_work(attempt: u8, fresh: bool) -> u8;
    fn crystal_metal_warmup_may_run(
        demand: bool,
        exporting: bool,
        reads: bool,
        active: bool,
    ) -> bool;
    fn crystal_metal_autonomous_frame(active: bool, autonomous: bool) -> bool;
    fn crystal_metal_next_work_wake(
        settle: *const ClockTime,
        read: *const ClockTime,
        checked_ms: f64,
        now: f64,
        seconds: *mut f64,
    ) -> bool;
    #[cfg(test)]
    fn crystal_metal_receive_strategy(
        frame_due: bool,
        exporting: bool,
        background: bool,
        drawable_wait: bool,
        work_wait: bool,
    ) -> u8;

}

#[repr(C)]
struct DriveState {
    dirty: bool,
    fresh: bool,
    resource_active: bool,
    window_seen: bool,
}

#[cfg(feature = "blood")]
#[repr(u8)]
enum DriveEvent {
    Discard,
    Purge,
    Activity,
    Visibility,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_native_drive_event(state: &mut DriveState, event: u8, value: bool) -> u8;
    fn crystal_native_drive_edit(
        state: &mut DriveState,
        changed: bool,
        prepared: bool,
        claims_input: bool,
    ) -> u8;
    fn crystal_native_drive_read(
        state: &mut DriveState,
        background: bool,
        scene: u64,
        displayed: u64,
        covered: bool,
    ) -> bool;
    fn crystal_native_accept_ticket(
        contained: &mut u64,
        input: u64,
        complete: bool,
        visual: bool,
    ) -> u8;
    fn crystal_native_frame_id(next: &mut u64, progress: &mut bool, limit: u64) -> u64;
}

#[cfg(feature = "blood")]
impl DriveState {
    fn event(&mut self, kind: DriveEvent, value: bool, retry: &mut Option<Instant>) {
        match crate::blood::checked(|| unsafe {
            crystal_native_drive_event(self, kind as u8, value)
        }) {
            0 => {}
            1 => {
                retry.get_or_insert_with(|| Instant::now() + DRAWABLE_RETRY_INTERVAL);
            }
            2 => *retry = None,
            _ => unreachable!("invalid drawable retry action"),
        }
    }
}

struct PendingPresentation {
    reply: Reply<FrameCommitReply>,
    status: i32,
    input_seq: u64,
    scene_revision: u64,
    viewport_revision: u64,
}

struct PendingPresentations {
    /// Only the opening watcher can authorize hidden passes: for this scene, and
    /// for what replaces it before a display has shown either.
    covered_generation: Option<u64>,
    covered_until: Option<Instant>,
    /// A covered pass finished tiles that have yet to reach a drawable.
    private_progress: bool,
    pending: Option<PendingPresentation>,
    next_frame_id: u64,
    /// Highest input sequence applied so far: what the next frame contains.
    contained_input_seq: u64,
    /// The autonomous loop's reason for the frame being started, if any.
    demand: Option<FrameDemand>,
}

impl Default for PendingPresentations {
    fn default() -> Self {
        Self {
            covered_generation: None,
            covered_until: None,
            private_progress: false,
            pending: None,
            next_frame_id: 1,
            contained_input_seq: 0,
            demand: None,
        }
    }
}

impl PendingPresentations {
    /// The opening's cover still hides the canvas: it goes with the first display
    /// of the scene it was granted for, or of a newer one, and at its deadline.
    fn covered(&self, shown: &PresentationSnapshot) -> bool {
        #[cfg(not(feature = "blood"))]
        let current = self.covered_generation.is_some_and(|granted| {
            granted <= shown.scene_generation
                && shown
                    .presented_scene_generation
                    .is_none_or(|presented| presented < granted)
        });
        #[cfg(feature = "blood")]
        let current = self.covered_generation.is_some_and(|granted| {
            crate::blood::checked(|| unsafe {
                crystal_metal_opening_generation(
                    granted,
                    shown.scene_generation,
                    shown.presented_scene_generation.unwrap_or(0),
                )
            })
        });
        current
            && self
                .covered_until
                .is_some_and(|deadline| Instant::now() < deadline)
    }

    #[cfg(feature = "blood")]
    fn accept(
        &mut self,
        reply: Reply<FrameCommitReply>,
        status: i32,
        context: Option<&CompactFrameContextV2>,
        has_visual_work: bool,
    ) {
        let input = context.and_then(|c| c.input_seq);
        let identity =
            context.and_then(|c| Some((c.input_seq?, c.scene_revision?, c.viewport_revision?)));
        let action = crate::blood::checked(|| unsafe {
            crystal_native_accept_ticket(
                &mut self.contained_input_seq,
                input.unwrap_or(0),
                identity.is_some(),
                has_visual_work,
            )
        });
        if action != 0 {
            self.supersede();
        }
        let outcome = match action {
            0 => FrameCommitOutcome::Unpainted,
            1 => FrameCommitOutcome::Unsupported,
            2 => {
                let (input_seq, scene_revision, viewport_revision) =
                    identity.expect("accepted ticket has a complete identity");
                self.pending = Some(PendingPresentation {
                    reply,
                    status,
                    input_seq,
                    scene_revision,
                    viewport_revision,
                });
                return;
            }
            _ => unreachable!("invalid presentation ticket action"),
        };
        let _ = reply.send(FrameCommitReply::terminal(status, outcome));
    }

    #[cfg(not(feature = "blood"))]
    fn accept(
        &mut self,
        reply: Reply<FrameCommitReply>,
        status: i32,
        context: Option<&CompactFrameContextV2>,
        has_visual_work: bool,
    ) {
        if let Some(input_seq) = context.and_then(|context| context.input_seq) {
            self.contained_input_seq = self.contained_input_seq.max(input_seq);
        }
        if !has_visual_work {
            let _ = reply.send(FrameCommitReply::terminal(
                status,
                FrameCommitOutcome::Unpainted,
            ));
            return;
        }
        self.supersede();
        let Some(context) = context else {
            let _ = reply.send(FrameCommitReply::terminal(
                status,
                FrameCommitOutcome::Unsupported,
            ));
            return;
        };
        let (Some(input_seq), Some(scene_revision), Some(viewport_revision)) = (
            context.input_seq,
            context.scene_revision,
            context.viewport_revision,
        ) else {
            let _ = reply.send(FrameCommitReply::terminal(
                status,
                FrameCommitOutcome::Unsupported,
            ));
            return;
        };
        self.pending = Some(PendingPresentation {
            reply,
            status,
            input_seq,
            scene_revision,
            viewport_revision,
        });
    }

    fn supersede(&mut self) {
        if let Some(previous) = self.pending.take() {
            let _ = previous.reply.send(FrameCommitReply::terminal(
                previous.status,
                FrameCommitOutcome::Superseded,
            ));
        }
    }

    #[cfg(feature = "blood")]
    fn next_successful_frame_id(&mut self) -> u64 {
        crate::blood::checked(|| unsafe {
            crystal_native_frame_id(
                &mut self.next_frame_id,
                &mut self.private_progress,
                MAX_SAFE_FRAME_ID,
            )
        })
    }

    #[cfg(not(feature = "blood"))]
    fn next_successful_frame_id(&mut self) -> u64 {
        self.private_progress = false;
        let frame_id = self.next_frame_id;
        if frame_id <= MAX_SAFE_FRAME_ID {
            self.next_frame_id += 1;
        }
        frame_id
    }

    /// Bind the ticket to this drawable before submission. Later commits can
    /// supersede only work that has not yet been handed to a drawable.
    fn observe_display(
        &mut self,
        generation: Option<super::PresentedFrameCallback>,
    ) -> Option<super::PresentedFrameCallback> {
        let demand = self.demand.take();
        let Some(pending) = self.pending.take() else {
            return generation;
        };
        let frame_id = self.next_frame_id;
        let composition = FrameComposition {
            demand,
            contained_input_seq: self.contained_input_seq.max(pending.input_seq),
        };
        let mut receipt = DrawableReceipt(Some(pending));
        Some(Box::new(move |time| {
            if time.is_finite() && time > 0. {
                if let Some(generation) = generation {
                    generation(time);
                }
                if frame_id <= MAX_SAFE_FRAME_ID {
                    receipt.displayed(frame_id, time * 1000., composition);
                }
            }
        }))
    }
}

/// What a presented frame contained, fixed when it was bound to its drawable.
#[derive(Clone, Copy)]
struct FrameComposition {
    demand: Option<FrameDemand>,
    contained_input_seq: u64,
}

/// Unsupported targets, failed submits and discarded drawables release their
/// callback without presenting. Always terminate the ticket for its waiter.
struct DrawableReceipt(Option<PendingPresentation>);

impl DrawableReceipt {
    fn displayed(&mut self, frame_id: u64, presented_at_ms: f64, composition: FrameComposition) {
        let Some(pending) = self.0.take() else {
            return;
        };
        let _ = pending.reply.send(FrameCommitReply {
            status: pending.status,
            outcome: FrameCommitOutcome::Presented,
            presented: Some(PresentedVisualIdentity {
                frame_id,
                input_seq: pending.input_seq,
                scene_revision: pending.scene_revision,
                viewport_revision: pending.viewport_revision,
                presented_at_ms,
                demand: composition.demand,
                contained_input_seq: composition.contained_input_seq,
            }),
            ticket: None,
            program_pointer_live: false,
        });
    }
}

impl Drop for DrawableReceipt {
    fn drop(&mut self) {
        if let Some(pending) = self.0.take() {
            let _ = pending.reply.send(FrameCommitReply::terminal(
                pending.status,
                FrameCommitOutcome::Unsupported,
            ));
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PresentAttempt {
    PrivateRaster,
    Presented(FrameType),
    MissingDrawable,
    SubmitFailed,
}

/// What the autonomous loop still owes the screen between attempts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct OwedWork {
    dirty: bool,
    fresh: bool,
    retry_at: Option<Instant>,
}

impl OwedWork {
    #[cfg(not(feature = "blood"))]
    fn after(self, attempt: PresentAttempt) -> Self {
        match attempt {
            PresentAttempt::PrivateRaster => Self {
                dirty: true,
                fresh: false,
                retry_at: None,
            },
            // Owed work is the frame's result, not what started it: a settle
            // frame begins with `dirty` false and may still end Partial.
            PresentAttempt::Presented(frame_type) => Self {
                dirty: frame_type != FrameType::Full,
                fresh: false,
                retry_at: None,
            },
            // Rendering may have consumed the demand (a settle, a tile slice)
            // that the display has not shown yet.
            PresentAttempt::MissingDrawable | PresentAttempt::SubmitFailed => Self {
                dirty: true,
                fresh: self.fresh,
                retry_at: Some(Instant::now() + DRAWABLE_RETRY_INTERVAL),
            },
        }
    }

    #[cfg(feature = "blood")]
    fn after(self, attempt: PresentAttempt) -> Self {
        let attempt = match attempt {
            PresentAttempt::Presented(FrameType::Full) => 0,
            PresentAttempt::PrivateRaster | PresentAttempt::Presented(_) => 1,
            PresentAttempt::MissingDrawable | PresentAttempt::SubmitFailed => 2,
        };
        let owed =
            crate::blood::checked(|| unsafe { crystal_metal_owed_work(attempt, self.fresh) });
        Self {
            dirty: owed & 1 != 0,
            fresh: owed & 2 != 0,
            retry_at: (owed & 4 != 0).then(|| Instant::now() + DRAWABLE_RETRY_INTERVAL),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg(any(test, not(feature = "blood")))]
pub(crate) enum ReceiveStrategy {
    Block,
    Poll,
    /// Receive until a message or the timeout, whichever comes first.
    Wait(Duration),
}

#[cfg(debug_assertions)]
const TRACE_SCOPE_FRAME_COMMIT: u16 = 2;
#[cfg(debug_assertions)]
const TRACE_SCOPE_RENDER_FRAME: u16 = 3;
#[cfg(debug_assertions)]
const TRACE_SCOPE_PRESENT: u16 = 4;
#[cfg(debug_assertions)]
const TRACE_SITE_NATIVE_FRAME_COMMIT: u16 = 5;
#[cfg(debug_assertions)]
const TRACE_SITE_RENDER_FRAME: u16 = 6;
#[cfg(debug_assertions)]
const TRACE_SITE_RENDER_PRESENT: u16 = 7;
#[cfg(debug_assertions)]
const TRACE_SITE_CAUSAL_OVERFLOW: u16 = 12;
#[cfg(debug_assertions)]
const TRACE_SITE_FRAME_ID_EXHAUSTED: u16 = 13;
#[cfg(debug_assertions)]
const TRACE_DRAIN_BYTES: usize = TraceBatch::HEADER_BYTES + TraceBatch::WIRE_RECORD_BYTES * 4;
#[cfg(debug_assertions)]
const CAUSAL_DIGEST_MASK: u64 = (1_u64 << 53) - 1;
#[cfg(debug_assertions)]
const CAUSAL_DIGEST_MULTIPLIER: u64 = 1_099_511_628_211;
#[cfg(debug_assertions)]
const CAUSAL_DIGEST_SEED: u64 = 14_695_981_039_346_656_037 & CAUSAL_DIGEST_MASK;

#[cfg(debug_assertions)]
struct PendingFrameContributors {
    refs: [TraceRef; TRACE_V2_MAX_CAUSE_REFS],
    count: u8,
    total: u64,
    unknown: u64,
    digest: u64,
    degraded: bool,
}

#[cfg(debug_assertions)]
impl Default for PendingFrameContributors {
    fn default() -> Self {
        Self {
            refs: [TraceRef::default(); TRACE_V2_MAX_CAUSE_REFS],
            count: 0,
            total: 0,
            unknown: 0,
            digest: CAUSAL_DIGEST_SEED,
            degraded: false,
        }
    }
}

#[cfg(debug_assertions)]
impl PendingFrameContributors {
    fn push_known(&mut self, contributor: TraceRef) -> bool {
        if !self.increment_total() {
            return false;
        }
        if (self.count as usize) < self.refs.len() {
            self.refs[self.count as usize] = contributor;
            self.count += 1;
        }
        self.extend_digest([contributor.producer_id as u64, contributor.producer_seq]);
        true
    }

    fn push_unknown(&mut self) -> bool {
        if !self.increment_total() {
            return false;
        }
        self.unknown += 1;
        // Zero is not a valid producer identity, so the pair is an unambiguous
        // fixed-width marker for an accepted contributor with unknown lineage.
        self.extend_digest([0, 0]);
        true
    }

    fn increment_total(&mut self) -> bool {
        if self.total == TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return false;
        }
        self.total += 1;
        true
    }

    fn extend_digest(&mut self, values: [u64; 2]) {
        for value in values {
            self.digest =
                (self.digest ^ value).wrapping_mul(CAUSAL_DIGEST_MULTIPLIER) & CAUSAL_DIGEST_MASK;
        }
    }

    fn known_omitted(&self) -> u64 {
        self.total
            .saturating_sub(self.unknown)
            .saturating_sub(u64::from(self.count))
    }

    fn has_pending(&self) -> bool {
        self.total != 0
    }

    fn incomplete(&self) -> bool {
        self.unknown != 0 || self.degraded
    }

    fn copy_to(&self, record: &mut TraceRecord) {
        record.cause_count = self.count;
        record.cause_refs[..self.count as usize].copy_from_slice(&self.refs[..self.count as usize]);
        record.sample_total = clamp_u32(self.total);
        record.sample_digest = self.digest;
    }

    #[cfg(test)]
    fn seed_aggregate_for_test(&mut self, total: u64, unknown: u64, digest: u64) {
        assert!(total <= TRACE_V2_MAX_JSON_SAFE_INTEGER);
        assert!(unknown + u64::from(self.count) <= total);
        assert!(digest <= CAUSAL_DIGEST_MASK);
        self.total = total;
        self.unknown = unknown;
        self.digest = digest;
    }
}

#[cfg(debug_assertions)]
struct RenderTraceState {
    runtime: NativeTraceRuntime,
    context: Option<CompactFrameContextV2>,
    contributors: PendingFrameContributors,
}

#[cfg(debug_assertions)]
impl RenderTraceState {
    fn new(runtime: NativeTraceRuntime) -> Self {
        Self {
            runtime,
            context: None,
            contributors: PendingFrameContributors::default(),
        }
    }

    fn observe_commit(&mut self, context: Option<CompactFrameContextV2>) {
        match context {
            Some(context) => {
                let accepted = self.contributors.push_known(TraceRef {
                    producer_id: context.commit_ref.producer_id,
                    producer_seq: context.commit_ref.producer_seq,
                });
                if !accepted {
                    self.contributors.degraded = true;
                    self.record_causal_overflow(0, 1, Some(&context));
                }
                let mut record = TraceRecord::new(
                    TRACE_RECORD_KIND_CANVAS_EVENT,
                    TRACE_PRIORITY_CORRECTNESS,
                    TRACE_SCOPE_FRAME_COMMIT,
                );
                record.site_id = TRACE_SITE_NATIVE_FRAME_COMMIT;
                record.action_id = TRACE_ACTION_PROCESS;
                record.subject_id = TRACE_SUBJECT_COMMIT;
                record.reason_id = TRACE_REASON_MANUAL;
                copy_commit_context(&mut record, &context);
                let _ = self.runtime.record(record);
                self.context = Some(context);
            }
            None => {
                let accepted = self.contributors.push_unknown();
                if !accepted {
                    self.contributors.degraded = true;
                    self.record_causal_overflow(0, 1, None);
                }
                self.context = None;
                let exact_unknown = if accepted {
                    self.contributors.unknown
                } else {
                    1
                };
                self.record_broken_lineage(0, exact_unknown);
            }
        }
        let _ = self.runtime.drain_point(TRACE_DRAIN_BYTES);
    }

    fn record_frame_diagnostics(
        &mut self,
        frame_id: u64,
        duration_us: u32,
        metrics: &crate::metrics::FrameMetrics,
        text: &crate::diagnostics::TextDiagnosticsSnapshot,
        present: &super::present_metrics::NativePresentMetrics,
    ) {
        use super::frame_diagnostics::{frame_diagnostic_samples, METRIC_COUNT, SCOPE_ID, SITE_ID};
        // Stop can race the render. Never start a new detailed record set after it.
        if !self.runtime.control().is_recording_active()
            || frame_id > TRACE_V2_MAX_JSON_SAFE_INTEGER
        {
            return;
        }
        let samples = frame_diagnostic_samples(metrics, text, present, duration_us);
        for (index, chunk) in samples
            .chunks(crate::trace::generated_schema_v2::TRACE_V2_MAX_SUBJECT_SAMPLES)
            .enumerate()
        {
            let mut record = TraceRecord::new(
                TRACE_RECORD_KIND_CANVAS_EVENT,
                TRACE_PRIORITY_PERFORMANCE,
                SCOPE_ID,
            );
            record.site_id = SITE_ID;
            record.action_id = TRACE_ACTION_PROCESS;
            record.subject_id = TRACE_SUBJECT_FRAME;
            record.reason_id = TRACE_REASON_MANUAL;
            record.native_frame_id = frame_id;
            record.count = (index + 1) as u32;
            record.sample_count = chunk.len() as u8;
            record.samples[..chunk.len()].copy_from_slice(chunk);
            record.sample_total = METRIC_COUNT as u32;
            record.cause_count = self.contributors.count;
            record.cause_refs[..record.cause_count as usize]
                .copy_from_slice(&self.contributors.refs[..record.cause_count as usize]);
            if let Some(context) = self.context.as_ref() {
                copy_scalar_context(&mut record, context);
            }
            let _ = self.runtime.record(record);
        }
        // Derive the bounded drain from this catalog, with the same four-record
        // causal/loss allowance. A fixed 16-record budget strands the last shard
        // once diagnostics grow, especially on frames without a new commit.
        let records = METRIC_COUNT
            .div_ceil(crate::trace::generated_schema_v2::TRACE_V2_MAX_SUBJECT_SAMPLES)
            + 4;
        let _ = self
            .runtime
            .drain_point(TraceBatch::HEADER_BYTES + TraceBatch::WIRE_RECORD_BYTES * records);
    }

    fn presented(&mut self, native_frame_id: u64, duration_us: u32, frame_type: FrameType) {
        if !self.contributors.has_pending() {
            return;
        }
        let context = self.context.clone();
        if native_frame_id > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            if self.contributors.unknown > 0 {
                self.record_broken_lineage(0, self.contributors.unknown);
            }
            self.record_frame_id_exhausted(duration_us, context.as_ref());
            let _ = self.runtime.drain_point(TRACE_DRAIN_BYTES);
            if frame_type == FrameType::Full {
                self.reset_pending();
            }
            return;
        }

        let mut summary = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            TRACE_SCOPE_RENDER_FRAME,
        );
        summary.site_id = TRACE_SITE_RENDER_FRAME;
        summary.action_id = TRACE_ACTION_PROCESS;
        summary.subject_id = TRACE_SUBJECT_FRAME;
        summary.reason_id = if self.contributors.incomplete() {
            TRACE_REASON_BROKEN_CAUSAL_LINEAGE
        } else {
            TRACE_REASON_MANUAL
        };
        summary.native_frame_id = native_frame_id;
        summary.duration_us = duration_us;
        self.contributors.copy_to(&mut summary);
        if let Some(context) = context.as_ref() {
            copy_scalar_context(&mut summary, context);
        }

        let omitted = self.contributors.known_omitted();
        if omitted > 0 {
            self.record_causal_overflow(native_frame_id, omitted, context.as_ref());
        }
        if self.contributors.unknown > 0 {
            self.record_broken_lineage(native_frame_id, self.contributors.unknown);
        }
        let _ = self.runtime.record(summary);

        let mut present = TraceRecord::new(
            TRACE_RECORD_KIND_CANVAS_EVENT,
            TRACE_PRIORITY_PERFORMANCE,
            TRACE_SCOPE_PRESENT,
        );
        present.site_id = TRACE_SITE_RENDER_PRESENT;
        present.action_id = TRACE_ACTION_PRESENT;
        present.subject_id = TRACE_SUBJECT_PRESENT;
        present.reason_id = summary.reason_id;
        present.native_frame_id = native_frame_id;
        present.duration_us = duration_us;
        self.contributors.copy_to(&mut present);
        if let Some(context) = context.as_ref() {
            copy_scalar_context(&mut present, context);
        }
        let _ = self.runtime.record(present);
        let _ = self.runtime.drain_point(TRACE_DRAIN_BYTES);

        if frame_type == FrameType::Full {
            self.reset_pending();
        }
    }

    fn reset_pending(&mut self) {
        self.context = None;
        self.contributors = PendingFrameContributors::default();
    }

    fn record_causal_overflow(
        &mut self,
        native_frame_id: u64,
        omitted: u64,
        context: Option<&CompactFrameContextV2>,
    ) {
        let mut loss = TraceRecord::new(
            TRACE_RECORD_KIND_RECORDS_DROPPED,
            TRACE_PRIORITY_HEALTH,
            TRACE_SCOPE_RENDER_FRAME,
        );
        loss.site_id = TRACE_SITE_CAUSAL_OVERFLOW;
        loss.action_id = TRACE_ACTION_DROP;
        loss.subject_id = TRACE_SUBJECT_COMMIT;
        loss.reason_id = TRACE_REASON_RECORDS_DROPPED;
        loss.native_frame_id = native_frame_id;
        loss.count = clamp_u32(omitted);
        self.contributors.copy_to(&mut loss);
        set_exact_commit_sample(&mut loss, omitted);
        if let Some(context) = context {
            copy_scalar_context(&mut loss, context);
        }
        self.runtime.count_causal_overflow(omitted);
        let _ = self.runtime.record(loss);
    }

    fn record_broken_lineage(&mut self, native_frame_id: u64, exact_unknown: u64) {
        let mut health = TraceRecord::new(
            TRACE_RECORD_KIND_PROFILER_HEALTH,
            TRACE_PRIORITY_HEALTH,
            TRACE_SCOPE_FRAME_COMMIT,
        );
        health.site_id = TRACE_SITE_NATIVE_FRAME_COMMIT;
        health.action_id = TRACE_ACTION_PROCESS;
        health.subject_id = TRACE_SUBJECT_COMMIT;
        health.reason_id = TRACE_REASON_BROKEN_CAUSAL_LINEAGE;
        health.native_frame_id = native_frame_id;
        health.count = clamp_u32(exact_unknown);
        self.contributors.copy_to(&mut health);
        set_exact_commit_sample(&mut health, exact_unknown);
        let _ = self.runtime.record(health);
    }

    fn record_frame_id_exhausted(
        &mut self,
        duration_us: u32,
        context: Option<&CompactFrameContextV2>,
    ) {
        let mut loss = TraceRecord::new(
            TRACE_RECORD_KIND_RECORDS_DROPPED,
            TRACE_PRIORITY_HEALTH,
            TRACE_SCOPE_PRESENT,
        );
        loss.site_id = TRACE_SITE_FRAME_ID_EXHAUSTED;
        loss.action_id = TRACE_ACTION_DROP;
        loss.subject_id = TRACE_SUBJECT_FRAME;
        loss.reason_id = TRACE_REASON_RECORDS_DROPPED;
        loss.count = 2;
        loss.duration_us = duration_us;
        self.contributors.copy_to(&mut loss);
        if let Some(context) = context {
            copy_scalar_context(&mut loss, context);
        }
        let _ = self.runtime.record(loss);
    }
}

#[cfg(debug_assertions)]
fn clamp_u32(value: u64) -> u32 {
    value.min(u64::from(u32::MAX)) as u32
}

#[cfg(debug_assertions)]
fn set_exact_commit_sample(record: &mut TraceRecord, value: u64) {
    debug_assert!(value <= TRACE_V2_MAX_JSON_SAFE_INTEGER);
    record.sample_count = 1;
    record.samples[0] = NumericSample {
        subject_id: u64::from(TRACE_SUBJECT_COMMIT),
        score: i64::try_from(value).expect("JSON-safe trace count fits i64"),
    };
}

#[cfg(debug_assertions)]
fn copy_commit_context(record: &mut TraceRecord, context: &CompactFrameContextV2) {
    record.cause_count = 1;
    record.cause_refs[0] = TraceRef {
        producer_id: context.commit_ref.producer_id,
        producer_seq: context.commit_ref.producer_seq,
    };
    copy_scalar_context(record, context);
}

#[cfg(debug_assertions)]
fn copy_scalar_context(record: &mut TraceRecord, context: &CompactFrameContextV2) {
    for (flag, source, target) in [
        (1, context.scene_revision, &mut record.scene_revision),
        (2, context.viewport_revision, &mut record.viewport_revision),
        (4, context.input_seq, &mut record.input_seq),
        (8, context.gesture_seq, &mut record.gesture_seq),
        (16, context.scenario_step_seq, &mut record.scenario_step_seq),
    ] {
        if let Some(value) = source {
            record.context_flags |= flag;
            *target = value;
        }
    }
}

/// Nothing owed: the screen holds settled pixels a read-back may sample.
fn at_rest(dirty: bool, state: &RenderState) -> bool {
    !dirty && state.settle_due_ms().is_none()
}

/// The idle pipeline warm-up may take its next step: nothing for the screen
/// is owed now (no fresh state, animation or continuation), no export is
/// stepping, no read is parked, and the canvas is shown.
pub(crate) fn warmup_may_run(
    demand: Option<FrameDemand>,
    pending_export: bool,
    parked_reads: bool,
    resource_active: bool,
) -> bool {
    #[cfg(feature = "blood")]
    {
        crate::blood::checked(|| unsafe {
            crystal_metal_warmup_may_run(
                demand.is_some(),
                pending_export,
                parked_reads,
                resource_active,
            )
        })
    }
    #[cfg(not(feature = "blood"))]
    {
        demand.is_none() && !pending_export && !parked_reads && resource_active
    }
}

pub(crate) fn autonomous_frame(
    demand: Option<FrameDemand>,
    admit: impl FnOnce(FrameDemand) -> FrameAdmission,
    resource_active: bool,
    drive: RenderDrivePolicy,
) -> FrameAdmission {
    let active = drive == RenderDrivePolicy::Autonomous;
    #[cfg(feature = "blood")]
    let admitted = crate::blood::checked(|| unsafe {
        crystal_metal_autonomous_frame(resource_active, active)
    });
    #[cfg(not(feature = "blood"))]
    let admitted = resource_active && active;
    demand
        .filter(|_| admitted)
        .map_or(FrameAdmission::Wait, admit)
}

#[cfg(not(feature = "blood"))]
fn next_wake_in(
    settle_due_ms: Option<f64>,
    read_due_ms: Option<f64>,
    stale_drawable_in: Option<Duration>,
    demand_checked_ms: f64,
    now_ms: f64,
) -> Option<Duration> {
    // An already-checked settle is frame demand, which can be waiting for a
    // display credit. A settle crossed since that check, or any remaining
    // parked read, still needs a wake even if its deadline has just passed.
    settle_due_ms
        .filter(|due| *due > demand_checked_ms)
        .into_iter()
        .chain(read_due_ms)
        .map(|due| Duration::from_secs_f64((due - now_ms).max(0.) / 1000.))
        .chain(stale_drawable_in)
        .min()
}

#[cfg(feature = "blood")]
fn next_wake_in(
    settle_due_ms: Option<f64>,
    read_due_ms: Option<f64>,
    stale_drawable_in: Option<Duration>,
    demand_checked_ms: f64,
    now_ms: f64,
) -> Option<Duration> {
    let settle = settle_due_ms.into();
    let read = read_due_ms.into();
    let mut seconds = 0.;
    let wake = crate::blood::checked(|| unsafe {
        crystal_metal_next_work_wake(&settle, &read, demand_checked_ms, now_ms, &mut seconds)
    });
    wake.then(|| Duration::from_secs_f64(seconds))
        .into_iter()
        .chain(stale_drawable_in)
        .min()
}

/// `wake_in`: time until owed work falls due with no message (a settle window
/// closing). Without it, a loop with no frame due sleeps until a message.
#[cfg(not(feature = "blood"))]
pub(crate) fn receive_strategy(
    frame_due: bool,
    pending_export: bool,
    has_background: bool,
    retry_in: Option<Duration>,
    wake_in: Option<Duration>,
) -> ReceiveStrategy {
    if pending_export {
        ReceiveStrategy::Poll
    } else if has_background && frame_due {
        retry_in
            .filter(|wait| !wait.is_zero())
            .map_or(ReceiveStrategy::Poll, ReceiveStrategy::Wait)
    } else if let Some(wake_in) = wake_in.filter(|_| has_background) {
        ReceiveStrategy::Wait(wake_in)
    } else {
        ReceiveStrategy::Block
    }
}

#[cfg(all(test, feature = "blood"))]
pub(crate) fn receive_strategy(
    frame_due: bool,
    pending_export: bool,
    has_background: bool,
    retry_in: Option<Duration>,
    wake_in: Option<Duration>,
) -> ReceiveStrategy {
    let strategy = crate::blood::checked(|| unsafe {
        crystal_metal_receive_strategy(
            frame_due,
            pending_export,
            has_background,
            retry_in.is_some_and(|wait| !wait.is_zero()),
            wake_in.is_some(),
        )
    });
    match strategy {
        0 => ReceiveStrategy::Block,
        1 => ReceiveStrategy::Poll,
        2 => ReceiveStrategy::Wait(retry_in.expect("drawable timeout was supplied")),
        3 => ReceiveStrategy::Wait(wake_in.expect("work timeout was supplied")),
        _ => unreachable!("invalid native receive strategy {strategy}"),
    }
}

/// ONE turn of the render thread's cycle, timed end to end.
///
/// Every frame this thread produces goes through here (the autonomous canvas
/// loop, the read-back drain, and the explicit settle) so the canvas's own frame
/// rate is measured wherever a frame is actually produced rather than only on the
/// path someone remembered to instrument.
///
/// The timed region deliberately spans `begin_frame` through `end_frame` and not
/// just `RenderState::render`. `nextDrawable()` blocks on swapchain backpressure
/// and lives inside `acquire_presentation`, AFTER render so it overlaps the GPU;
/// the copy + present live inside `end_frame`. Timing only render would report a
/// fast renderer on a thread that is spending its frame waiting for the display.
///
/// GPU time is the one phase no clock read on this thread can reach: `end_frame`
/// returns once the commands are SUBMITTED. The target brackets its own frame
/// (see `FrameTarget`'s GPU seam) and the completed measurements are drained here,
/// once per presented frame, so the two instruments stay one cycle apart at most.
///
/// Returns `MissingDrawable` when nothing could show the frame. It was not
/// presented, and the caller keeps its work armed.
trait FrameCycle {
    fn supports_gpu_timing(&self) -> bool {
        false
    }

    fn set_gpu_timing_enabled(&mut self, _enabled: bool) {}

    fn begin_frame(&mut self) -> bool;

    fn render(&mut self, budget_ms: f64, clock: &InstantClock) -> FrameType;

    /// The new tile is still in scratch, with no pixels published this pass.
    fn private_raster(&self) -> bool {
        false
    }
    fn finish_private_raster(&mut self) -> bool {
        false
    }
    fn submit_scene(&mut self) -> bool {
        true
    }

    fn acquire_presentation(&mut self) -> bool {
        true
    }

    fn end_frame(&mut self) -> FramePresentOutcome;

    /// End a frame under observation: `presented` runs only once the
    /// target has actually shown it. A target that cannot prove that drops the
    /// callback uncalled and ends the frame as usual.
    fn end_frame_observed(
        &mut self,
        presented: super::PresentedFrameCallback,
    ) -> FramePresentOutcome {
        drop(presented);
        self.end_frame()
    }

    fn drain_gpu_timing(&mut self) -> super::gpu_metrics::GpuTimingDrain {
        super::gpu_metrics::GpuTimingDrain::default()
    }
}

struct RenderFrameCycle<'a> {
    target: &'a mut dyn FrameTarget,
    pacing: Option<&'a Arc<AnimationPacing>>,
    ctx: &'a mut DirectContext,
    state: &'a mut RenderState,
    /// Whether the frame drew time-driven pixels (incl. a terminal pose).
    animated: bool,
    resuming: bool,
}

impl FrameCycle for RenderFrameCycle<'_> {
    fn supports_gpu_timing(&self) -> bool {
        self.target.supports_gpu_timing()
    }

    fn set_gpu_timing_enabled(&mut self, enabled: bool) {
        self.target.set_gpu_timing_enabled(enabled);
    }

    fn begin_frame(&mut self) -> bool {
        self.target.begin_frame(self.ctx, self.state)
    }

    fn render(&mut self, budget_ms: f64, clock: &InstantClock) -> FrameType {
        self.animated = self.state.needs_animation_frame(clock.now_ms());
        self.resuming = self.state.has_unpublished_metatile();
        // Animate for the moment these pixels reach the screen, not the
        // moment rendering starts: the start varies, the display does not.
        if let Some(lead_ms) = self.pacing.and_then(|pacing| pacing.present_lead_ms()) {
            self.state.set_animation_present_lead_ms(lead_ms);
        }
        self.state.render(budget_ms, clock)
    }

    fn private_raster(&self) -> bool {
        self.resuming
            && self.state.has_unpublished_metatile()
            && self.state.settle_due_ms().is_none()
            && crate::metrics::frame_metrics().tiles_painted == 0
    }

    fn finish_private_raster(&mut self) -> bool {
        let Some(pacing) = self.pacing else {
            return false;
        };
        // Block only on work that made progress. A missing resource, image hold
        // or animation by itself must never cause a private busy loop.
        if self.animated
            || (!self.state.has_unpublished_metatile()
                && crate::metrics::frame_metrics().tiles_painted == 0)
        {
            return false;
        }
        self.target
            .finish_private_raster(self.ctx, pacing.raster_credit())
    }

    fn submit_scene(&mut self) -> bool {
        self.target.submit_scene(self.ctx)
    }

    fn acquire_presentation(&mut self) -> bool {
        self.target.acquire_presentation(self.ctx, self.state)
    }

    fn end_frame(&mut self) -> FramePresentOutcome {
        match self.pacing {
            Some(pacing) => self
                .target
                .end_frame_observed(self.ctx, pacing.observe(None, self.animated)),
            None => self.target.end_frame(self.ctx),
        }
    }

    fn end_frame_observed(
        &mut self,
        presented: super::PresentedFrameCallback,
    ) -> FramePresentOutcome {
        let observer = match self.pacing {
            Some(pacing) => pacing.observe(Some(presented), self.animated),
            None => presented,
        };
        self.target.end_frame_observed(self.ctx, observer)
    }

    fn drain_gpu_timing(&mut self) -> super::gpu_metrics::GpuTimingDrain {
        self.target.drain_gpu_timing()
    }
}

#[allow(clippy::too_many_arguments)]
#[cfg(not(feature = "blood"))]
fn drive_frame_cycle(
    cycle: &mut dyn FrameCycle,
    budget_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    mut presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> PresentAttempt {
    #[cfg(debug_assertions)]
    let diagnostics_generation = trace
        .as_ref()
        .map_or(0, |trace| trace.runtime.control().recording_generation());
    #[cfg(debug_assertions)]
    let diagnostics_active = diagnostics_generation != 0;
    #[cfg(debug_assertions)]
    crate::diagnostics::sync_recording_generation(diagnostics_generation);
    let started_ms = clock.now_ms();
    recorder.cycle_started(started_ms);
    gpu.set_supported(cycle.supports_gpu_timing());
    let measuring = gpu.is_armed(started_ms);
    cycle.set_gpu_timing_enabled(measuring);
    if !cycle.begin_frame() {
        recorder.drawable_missed();
        return PresentAttempt::MissingDrawable;
    }
    let frame_type = cycle.render(budget_ms, clock);
    if !cycle.submit_scene() {
        recorder.drawable_missed();
        return PresentAttempt::MissingDrawable;
    }
    recorder.render_returned(clock.now_ms());
    // A continuation can consume a private metatile slice without making
    // a drawable, and nobody sees an unfinished pass under an opening's cover.
    // Keep visible input, clocks, readbacks and the first Full on the original
    // path. Never consume a ticket or manufacture a presentation.
    let private = frame_type == FrameType::Partial
        && presentations.as_ref().is_some_and(|p| {
            let covered = || presentation.is_some_and(|tracker| p.covered(&tracker.snapshot()));
            p.pending.is_none()
                && match p.demand {
                    Some(FrameDemand::Continuation) => {
                        (cycle.private_raster() && !p.private_progress) || covered()
                    }
                    Some(FrameDemand::Fresh) => covered(),
                    _ => false,
                }
        });
    if private && cycle.finish_private_raster() {
        if let Some(p) = presentations {
            p.private_progress |= !cycle.private_raster();
        }
        return PresentAttempt::PrivateRaster;
    }
    if !cycle.acquire_presentation() {
        recorder.drawable_missed();
        return PresentAttempt::MissingDrawable;
    }
    recorder.drawable_acquired(clock.now_ms());
    // Scene readiness requires a Full frame. The profiler also needs to know
    // when a Partial drawable was actually shown during a gesture.
    let full = frame_type == FrameType::Full;
    let generation = presentation
        .filter(|_| full)
        .map(PresentationTracker::completion);
    let mut observer = generation;
    if let Some(pending) = presentations.as_deref_mut() {
        observer = pending.observe_display(observer);
    }
    if measuring {
        observer = Some(recorder.observe_display(full, observer));
    }
    let outcome = match observer {
        Some(observer) => cycle.end_frame_observed(observer),
        None => cycle.end_frame(),
    };
    if outcome == FramePresentOutcome::Failed {
        return PresentAttempt::SubmitFailed;
    }
    let presented_ms = clock.now_ms();
    recorder.presented(presented_ms);
    let _frame_id = presentations.map(PendingPresentations::next_successful_frame_id);
    gpu.record(
        cycle.drain_gpu_timing(),
        recorder.snapshot().presented_frames,
    );
    #[cfg(debug_assertions)]
    if let Some(trace) = trace {
        let duration_us =
            ((presented_ms - started_ms).max(0.0) * 1_000.0).min(u32::MAX as f64) as u32;
        if diagnostics_active
            && trace.runtime.control().recording_generation() == diagnostics_generation
        {
            let diagnostics = crate::diagnostics::take_snapshot();
            trace.record_frame_diagnostics(
                _frame_id.expect("runtime trace requires the shared presentation sequence"),
                duration_us,
                &crate::metrics::frame_metrics(),
                &diagnostics,
                &recorder.snapshot(),
            );
        }
        trace.presented(
            _frame_id.expect("runtime trace requires the shared presentation sequence"),
            duration_us,
            frame_type,
        );
        crate::diagnostics::sync_recording_generation(
            trace.runtime.control().recording_generation(),
        );
    }
    PresentAttempt::Presented(frame_type)
}

#[allow(clippy::too_many_arguments)]
fn present_one_frame(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    budget_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    pacing: Option<&Arc<AnimationPacing>>,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> PresentAttempt {
    drive_frame_cycle(
        &mut RenderFrameCycle {
            target,
            ctx,
            state,
            pacing,
            animated: false,
            resuming: false,
        },
        budget_ms,
        clock,
        recorder,
        gpu,
        presentations,
        presentation,
        #[cfg(debug_assertions)]
        trace,
    )
}

/// Input wins over idle work. A read-only message keeps the same deadline;
/// a new full frame replaces it. Never hold a work guard while sleeping.
fn receive_at_rest(
    rx: &Receiver<Msg>,
    control: &Arc<RenderHostControl>,
    _target: &mut dyn FrameTarget,
    state: &mut RenderState,
    scratch_deadline: &mut Option<Instant>,
) -> Option<Msg> {
    #[cfg(all(feature = "blood", desktop_zoom_preview))]
    if let Some(result) = blood_control::drain_idle_overview(rx, control, _target, state) {
        return result;
    }
    #[cfg(all(not(feature = "blood"), desktop_zoom_preview))]
    while state.idle_zoom_overview_pose().is_some() {
        match rx.try_recv() {
            Ok(message) => return Some(message),
            Err(mpsc::TryRecvError::Disconnected) => return None,
            Err(mpsc::TryRecvError::Empty) => {}
        }
        let Some(_work) = RenderWorkGuard::try_start(control) else {
            break;
        };
        if !_target.prepare_idle_zoom_overview(state) {
            break;
        }
    }
    receive_between_idle_steps(rx, scratch_deadline, || {
        let Some(_work) = RenderWorkGuard::try_start(control) else {
            return false;
        };
        state.trim_idle_cache_step()
    })
}

/// The deadline survives harmless reads. New demand wins even when it races
/// the timeout. A message arriving during a step waits for that step only.
/// No guard spans a channel operation and no timer runs once trimming stalls.
#[cfg(not(feature = "blood"))]
fn receive_between_idle_steps<T>(
    rx: &Receiver<T>,
    deadline: &mut Option<Instant>,
    mut step: impl FnMut() -> bool,
) -> Option<T> {
    if let Some(due) = *deadline {
        match rx.recv_timeout(due.saturating_duration_since(Instant::now())) {
            Ok(message) => return Some(message),
            Err(RecvTimeoutError::Disconnected) => return None,
            Err(RecvTimeoutError::Timeout) => {}
        }
        loop {
            match rx.try_recv() {
                Ok(message) => return Some(message),
                Err(mpsc::TryRecvError::Disconnected) => return None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
            if !step() {
                *deadline = None;
                break;
            }
        }
    }
    rx.recv().ok()
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn run_thread(
    state: RenderState,
    ctx: DirectContext,
    target: Box<dyn FrameTarget>,
    mut resize: ResizeFn,
    budget_ms: f64,
    render_drive: RenderDrivePolicy,
    registration_ack: RegistrationAckHook,
    rx: Receiver<Msg>,
    display_wake: Option<mpsc::Sender<Msg>>,
    control: Arc<RenderHostControl>,
    #[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>,
) {
    // Keep the device owner alive until all Skia resources have dropped,
    // including on early return and unwind.
    let (mut target, mut ctx, mut state) = (target, ctx, state);
    let clock = InstantClock::new();
    if render_drive == RenderDrivePolicy::Autonomous {
        // This loop renders on its own thread, back to back while tiles are owed,
        // independently of when the next viewport commit arrives. Its frames say
        // nothing about the user pausing, under main-thread load commits arrive
        // 50–100 ms apart, so a pause is measured in time, and the loop wakes for
        // it rather than presenting frames to count it.
        state.set_settle_quiet_ms(AUTONOMOUS_SETTLE_QUIET_MS);
    } else {
        state.set_effect_retirement_wake(control.effect_retirement_wake());
    }
    let mut present = PresentRecorder::new();
    target.set_camera_presentation_observer(present.camera_display_observer());
    let mut gpu = GpuRecorder::new();
    // Capability belongs to the target, even before its first render cycle.
    gpu.set_supported(target.supports_gpu_timing());
    // Fresh state starts ahead of work waiting for display credit.
    let mut drive = DriveState {
        dirty: false,
        fresh: false,
        resource_active: true,
        window_seen: true,
    };
    let mut retry_at: Option<Instant> = None;
    let mut export_replies = ExportReplies::new();
    let mut surface_reads = SurfaceReads::default();
    let mut presentations = PendingPresentations::default();
    let mut presentation = PresentationTracker::new();
    let pacing = display_wake
        .filter(|_| target.observes_display() && render_drive == RenderDrivePolicy::Autonomous)
        .map(AnimationPacing::new);
    if let (Some(pacing), Some(camera)) = (&pacing, target.camera_presentation()) {
        pacing.attach_camera(camera);
        let pacing = Arc::clone(pacing);
        target.set_camera_admission(Arc::new(move |moved, observer| {
            pacing.observe_camera(moved, observer)
        }));
    }
    #[cfg(debug_assertions)]
    let mut trace = trace.map(RenderTraceState::new);
    // First-use GPU pipeline compiles move to a warm-up of their own, fed
    // only while this loop is idle (see `render::pipeline_warmup`).
    let mut warmup = (render_drive == RenderDrivePolicy::Autonomous)
        .then(|| Arc::new(WarmupGate::new()))
        .filter(|gate| target.start_pipeline_warmup(Arc::clone(gate)));

    let mut retirement = SceneRetirement::default();
    let mut scratch_deadline: Option<Instant> = None;
    while target.terminal_error().is_none() {
        if pacing.as_ref().is_some_and(|p| p.take_discard()) {
            // A skipped drawable uses the same interruptible wait as failed acquisition.
            // The terminal pose may have no further animation of its own.
            // A window nobody sees drops every drawable, and its return draws anew.
            #[cfg(feature = "blood")]
            drive.event(DriveEvent::Discard, false, &mut retry_at);
            #[cfg(not(feature = "blood"))]
            {
                drive.dirty |= drive.window_seen;
                if drive.window_seen {
                    retry_at.get_or_insert_with(|| Instant::now() + DRAWABLE_RETRY_INTERVAL);
                }
            }
        }
        if surface_reads.has_parked() {
            let rest = !drive.resource_active || at_rest(drive.dirty, &state);
            for read in surface_reads.take_due(rest, clock.now_ms()) {
                handle(
                    read,
                    &mut state,
                    &mut resize,
                    &mut export_replies,
                    registration_ack.as_deref(),
                    &clock,
                    &present,
                    &mut gpu,
                    &mut presentations,
                    #[cfg(debug_assertions)]
                    trace.as_mut(),
                );
            }
        }
        let covered = presentations.covered(&presentation.snapshot());
        let settle_due = state.settle_due_ms();
        // An animation nobody sees asks for no frame. Its time is the clock's,
        // so it goes on without one.
        let animates =
            |now_ms, state: &RenderState| drive.window_seen && state.needs_animation_frame(now_ms);
        // The demand of the frame the loop may start now, if any.
        let due_demand = |now_ms, state: &RenderState| {
            let settle_owed = settle_due.is_some_and(|due| now_ms >= due);
            let demand = frame_demand(
                drive.fresh,
                || animates(now_ms, state),
                drive.dirty || settle_owed,
            );
            autonomous_frame(
                demand,
                |demand| {
                    pacing.as_ref().map_or(FrameAdmission::Ready(demand), |p| {
                        p.admission(demand, covered)
                    })
                },
                drive.resource_active,
                render_drive,
            )
        };
        let demand_checked_ms = clock.now_ms();
        let admission = due_demand(demand_checked_ms, &state);
        let stale_drawable_in = match admission {
            FrameAdmission::WaitUntil(at) => {
                Some(at.saturating_duration_since(std::time::Instant::now()))
            }
            _ => None,
        };
        let wake_in = next_wake_in(
            settle_due
                .filter(|_| drive.resource_active && render_drive == RenderDrivePolicy::Autonomous),
            surface_reads.next_deadline_ms(),
            stale_drawable_in,
            demand_checked_ms,
            clock.now_ms(),
        );
        #[cfg(debug_assertions)]
        crate::diagnostics::sync_recording_generation(
            trace
                .as_ref()
                .map_or(0, |trace| trace.runtime.control().recording_generation()),
        );
        if PROCESS_WARMUP.completed() {
            warmup = None;
        }
        if let Some(gate) = &warmup {
            let now_ms = clock.now_ms();
            let demand = frame_demand(
                drive.fresh,
                || animates(now_ms, &state),
                drive.dirty || settle_due.is_some_and(|due| now_ms >= due),
            );
            gate.set_idle(warmup_may_run(
                demand,
                export_replies.has_pending(),
                surface_reads.has_parked(),
                drive.resource_active,
            ));
        }
        #[cfg(feature = "blood")]
        let next = match blood_queue::receive_render_event(
            &rx,
            &control,
            &mut *target,
            &mut state,
            &mut scratch_deadline,
            &mut retirement,
            &mut presentations,
            &mut presentation,
            drive.dirty,
            drive.fresh,
            drive.window_seen,
            drive.resource_active,
            render_drive == RenderDrivePolicy::Autonomous,
            admission.ready().is_some(),
            export_replies.has_pending(),
            surface_reads.has_parked(),
            demand_checked_ms,
            retry_at,
            wake_in,
        ) {
            Ok(next) => next,
            Err(()) => break,
        };
        #[cfg(not(feature = "blood"))]
        let next = match receive_strategy(
            admission.ready().is_some(),
            export_replies.has_pending(),
            state.has_background(),
            retry_at.map(|at| at.saturating_duration_since(Instant::now())),
            wake_in,
        ) {
            ReceiveStrategy::Poll => match rx.try_recv() {
                Ok(message) => Some(message),
                Err(mpsc::TryRecvError::Empty) => None,
                Err(mpsc::TryRecvError::Disconnected) => break,
            },
            ReceiveStrategy::Wait(timeout) => match rx.recv_timeout(timeout) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            },
            ReceiveStrategy::Block
                if drive.resource_active
                    && !drive.fresh
                    && at_rest(drive.dirty, &state)
                    && render_drive == RenderDrivePolicy::Autonomous
                    && !surface_reads.has_parked()
                    && !animates(demand_checked_ms, &state) =>
            {
                let Some(message) = receive_at_rest(
                    &rx,
                    &control,
                    &mut *target,
                    &mut state,
                    &mut scratch_deadline,
                ) else {
                    break;
                };
                Some(message)
            }
            ReceiveStrategy::Block
                if !drive.resource_active
                    && retirement.due.is_some()
                    && !export_replies.has_pending()
                    && !surface_reads.has_parked() =>
            {
                // Recheck the channel between phases, as with open-canvas
                // scratch trimming. The scene and its presentations must be
                // invalidated in a single turn, before any read or new bulk.
                let Some(message) = receive_between_idle_steps(&rx, &mut retirement.due, || {
                    let Some(_work) = RenderWorkGuard::try_start(&control) else {
                        return false;
                    };
                    match retirement.step {
                        RetirementStep::Detach => {
                            if !state.retire_closed_scene() {
                                return false;
                            }
                            target.discard_derived_resources();
                            presentations.supersede();
                            presentation.advance();
                            // Activation marks the next frame fresh and dirty.
                            retirement.step = RetirementStep::DiscardDerived;
                            true
                        }
                        RetirementStep::DiscardDerived => {
                            state.clear_derived_resources();
                            retirement.step = RetirementStep::Trim;
                            true
                        }
                        RetirementStep::Trim => state.trim_cache_step(0),
                    }
                }) else {
                    break;
                };
                Some(message)
            }
            ReceiveStrategy::Block => match rx.recv() {
                Ok(message) => Some(message),
                Err(_) => break,
            },
        };

        // A message or a timeout wake (settle, parked-read deadline) may render;
        // the next pass re-opens the gate once nothing is owed.
        if let Some(gate) = &warmup {
            gate.set_idle(false);
        }
        match next {
            Some(Msg::Shutdown) => break,
            Some(Msg::AnimationDisplayAvailable) => continue,
            Some(Msg::ClaimResourceBudget { generation, reply }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let result = host_resource_budget(
                    state.claim_resource_budget(generation),
                    presentation.snapshot().host_instance,
                    target.as_ref(),
                );
                let _ = reply.send(result);
            }
            Some(Msg::SetResourceBudget {
                generation,
                revision,
                cap_bytes,
                reply,
            }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let result = host_resource_budget(
                    state.apply_resource_budget(generation, revision, cap_bytes),
                    presentation.snapshot().host_instance,
                    target.as_ref(),
                );
                let _ = reply.send(result);
            }
            Some(Msg::ReadResourceBudget { generation, reply }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let result = host_resource_budget(
                    state.read_resource_budget(generation),
                    presentation.snapshot().host_instance,
                    target.as_ref(),
                );
                let _ = reply.send(result);
            }
            Some(Msg::DiscardDerivedResources { generation, reply }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                // A queued hidden-cache request may arrive AFTER a visible return.
                // Validate ownership in either case, but never clear a visible
                // working set or override its actual render admission.
                let result = if drive.resource_active {
                    state.read_resource_budget(generation)
                } else {
                    state.discard_derived_resources(generation)
                };
                if result.is_ok() && !drive.resource_active {
                    target.discard_derived_resources();
                    #[cfg(feature = "blood")]
                    drive.event(DriveEvent::Purge, false, &mut retry_at);
                    #[cfg(not(feature = "blood"))]
                    {
                        retry_at = None;
                        drive.dirty = true;
                    }
                }
                let _ = reply.send(host_resource_budget(
                    result,
                    presentation.snapshot().host_instance,
                    target.as_ref(),
                ));
            }
            Some(Msg::CancelSceneRetirement) => retirement.replace(0),
            Some(Msg::SetResourceActive { active, retired }) => {
                retirement.activity(active, retired);
                #[cfg(feature = "blood")]
                drive.event(DriveEvent::Activity, active, &mut retry_at);
                #[cfg(not(feature = "blood"))]
                {
                    drive.resource_active = active;
                    retry_at = None;
                    if active {
                        drive.dirty = true;
                        drive.fresh = true;
                    }
                }
            }
            Some(Msg::ReadPresentationState {
                covered_until,
                reply,
            }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let snapshot = presentation.snapshot();
                if let Some(deadline) = covered_until {
                    presentations.covered_generation = Some(snapshot.scene_generation);
                    presentations.covered_until = Some(deadline);
                    // A pass nobody sees needs no drawable: do not wait for one.
                    #[cfg(not(feature = "blood"))]
                    {
                        retry_at = retry_at.filter(|_| !presentations.covered(&snapshot));
                    }
                }
                // A drawable/command buffer may have been unavailable at the
                // previous attempt. Re-arm painting; the read is never itself proof.
                #[cfg(feature = "blood")]
                if crate::blood::checked(|| unsafe {
                    crystal_native_drive_read(
                        &mut drive,
                        state.has_background(),
                        snapshot.scene_generation,
                        snapshot.presented_scene_generation.unwrap_or(0),
                        covered_until.is_some()
                            && retry_at.is_some()
                            && presentations.covered(&snapshot),
                    )
                }) {
                    retry_at = None;
                }
                #[cfg(not(feature = "blood"))]
                if state.has_background()
                    && snapshot.scene_generation > 0
                    && snapshot.presented_scene_generation != Some(snapshot.scene_generation)
                {
                    drive.dirty = true;
                }
                let _ = reply.send(snapshot);
            }
            Some(Msg::SetWindowSeen { seen }) => {
                #[cfg(feature = "blood")]
                drive.event(DriveEvent::Visibility, seen, &mut retry_at);
                #[cfg(not(feature = "blood"))]
                {
                    if seen && !drive.window_seen {
                        // The picture in the window is the one it was left with.
                        drive.dirty = true;
                        drive.fresh = true;
                        retry_at = None;
                    }
                    drive.window_seen = seen;
                }
            }
            Some(Msg::WaitUntilFull {
                max_frames,
                max_wall_time_ms,
                reply,
            }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                if !drive.resource_active {
                    let _ = reply.send(Err(super::RenderSettleError::Cancelled));
                    continue;
                }
                let result = wait_explicit_until_full(
                    &mut *target,
                    &mut ctx,
                    &mut state,
                    &mut drive.dirty,
                    budget_ms,
                    max_frames,
                    max_wall_time_ms,
                    &clock,
                    &mut present,
                    &mut gpu,
                    Some(&mut presentations),
                    Some(&presentation),
                    &control,
                    render_drive,
                    #[cfg(debug_assertions)]
                    trace.as_mut(),
                );
                let _ = reply.send(result);
            }
            Some(message) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(message);
                    continue;
                };
                let dependency = message.read_dependency();
                let message = if state.has_background() {
                    message
                } else {
                    let Some(message) = reply_empty_to_unready_readback(message) else {
                        continue;
                    };
                    message
                };
                let prepared = match dependency {
                    ReadDependency::Text(id) => state.prepare_text_read(id),
                    _ => false,
                };
                // Settled pixels are owed: park the read and keep serving
                // messages; the loop's own frames reach rest (or its deadline).
                if drive.resource_active
                    && render_drive == RenderDrivePolicy::Autonomous
                    && dependency == ReadDependency::Surface
                    && !at_rest(drive.dirty, &state)
                {
                    surface_reads.park(message, clock.now_ms());
                    continue;
                }
                match &message {
                    Msg::FrameCommitPresented {
                        replacement_lease: Some(lease),
                        ..
                    } => {
                        retirement.replace(*lease);
                    }
                    Msg::FrameCommit { .. } | Msg::ApplyDeltas { .. } => retirement.replace(0),
                    _ => {}
                }
                let claims_input = matches!(&message, Msg::FrameCommitPresented { .. });
                let changed = handle(
                    message,
                    &mut state,
                    &mut resize,
                    &mut export_replies,
                    registration_ack.as_deref(),
                    &clock,
                    &present,
                    &mut gpu,
                    &mut presentations,
                    #[cfg(debug_assertions)]
                    trace.as_mut(),
                );
                #[cfg(feature = "blood")]
                {
                    let edit = crate::blood::checked(|| unsafe {
                        crystal_native_drive_edit(&mut drive, changed, prepared, claims_input)
                    });
                    if edit == 2 {
                        presentations.supersede();
                    }
                    if edit != 0 {
                        presentation.advance();
                    }
                }
                #[cfg(not(feature = "blood"))]
                {
                    if changed || prepared {
                        if changed && !claims_input {
                            presentations.supersede();
                        }
                        presentation.advance();
                        drive.dirty = true;
                        drive.fresh = true;
                    }
                }
                export_replies.publish_ready(&mut state);
            }
            None => {
                if let Some(demand) = due_demand(clock.now_ms(), &state).ready() {
                    debug_assert!(state.has_background());
                    presentations.demand = Some(demand);
                    let attempt = present_one_frame(
                        &mut *target,
                        &mut ctx,
                        &mut state,
                        budget_ms,
                        &clock,
                        &mut present,
                        &mut gpu,
                        Some(&mut presentations),
                        Some(&presentation),
                        pacing.as_ref(),
                        #[cfg(debug_assertions)]
                        trace.as_mut(),
                    );
                    presentations.demand = None;
                    if matches!(attempt, PresentAttempt::Presented(FrameType::Full)) {
                        scratch_deadline = state
                            .may_have_excess_scratch()
                            .then(|| Instant::now() + SCRATCH_IDLE);
                    }
                    if let (Some(gate), PresentAttempt::Presented(_)) = (&warmup, attempt) {
                        gate.mark_presented();
                    }
                    let owed = OwedWork {
                        dirty: drive.dirty,
                        fresh: drive.fresh,
                        retry_at,
                    }
                    .after(attempt);
                    drive.dirty = owed.dirty;
                    drive.fresh = owed.fresh;
                    retry_at = owed.retry_at;
                }
                if export_replies.has_pending() {
                    state.export_step(EXPORT_STEP_BUDGET_MS, &clock);
                    export_replies.publish_ready(&mut state);
                }
            }
        }
    }

    if let Some(gate) = warmup {
        gate.close();
    }
    // Dropping pending senders resolves every outstanding ticket as HostDead.
    drop(export_replies);
    drop(surface_reads);
    drop(state);
    drop(ctx);
    drop(target);
}

/// Answer the read-backs that CANNOT be answered before the host has a
/// background (and therefore a paintable surface) with their documented empty
/// value, and let everything else through to the state handler.
pub(crate) fn reply_empty_to_unready_readback(message: Msg) -> Option<Msg> {
    match message {
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(0);
        }
        Msg::ReadFrameMetrics { reply } => {
            let _ = reply.send(Vec::new());
        }
        Msg::SamplePixels { reply, .. } => {
            let _ = reply.send(Vec::new());
        }
        Msg::ScreenStill { reply, .. } => {
            let _ = reply.send(None);
        }
        other => return Some(other),
    }
    None
}

/// Drain owed tiles to a Full frame, capped; whether Full was reached.
#[cfg(test)]
pub(crate) fn render_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    budget_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
) -> bool {
    let control = RenderHostControl {
        state: std::sync::Mutex::new(super::host::RenderHostControlState {
            cancel_requested: false,
            active_work: 0,
            thread_alive: true,
        }),
        work_finished: std::sync::Condvar::new(),
    };
    matches!(
        drain_until_full(
            target,
            ctx,
            state,
            budget_ms,
            240,
            1_000.0,
            clock,
            recorder,
            gpu,
            None,
            None,
            None,
            &control,
            #[cfg(debug_assertions)]
            None,
        ),
        Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            ..
        })
    )
}

#[allow(clippy::too_many_arguments)]
fn handle(
    message: Msg,
    state: &mut RenderState,
    resize: &mut ResizeFn,
    export_replies: &mut ExportReplies,
    registration_ack: Option<&(dyn Fn() + Send + Sync)>,
    clock: &InstantClock,
    present: &PresentRecorder,
    gpu: &mut GpuRecorder,
    presentations: &mut PendingPresentations,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> bool {
    match message {
        Msg::ReadPresentationState { .. }
        | Msg::SetResourceActive { .. }
        | Msg::CancelSceneRetirement => {
            unreachable!("loop-owned lifecycle observation")
        }
        Msg::ClaimResourceBudget { .. }
        | Msg::SetResourceBudget { .. }
        | Msg::ReadResourceBudget { .. }
        | Msg::DiscardDerivedResources { .. } => unreachable!("loop-owned resource lifecycle"),
        Msg::SetWindowSeen { .. } => unreachable!("loop-owned window visibility"),
        Msg::FrameCommit {
            buf,
            #[cfg(debug_assertions)]
            context,
            reply,
        } => {
            let applied = frame_commit::apply_validated_frame(state, &buf);
            let status = applied.status;
            #[cfg(debug_assertions)]
            if status > frame_commit::FRAME_ERR_MAGIC {
                if let Some(trace) = trace {
                    trace.observe_commit(context);
                }
            }
            let _ = reply.send(status);
            applied.visual_changed
        }
        #[cfg(feature = "blood")]
        Msg::FrameCommitPresented {
            buf,
            context,
            replacement_lease: _,
            camera_scene_replacement,
            ack,
            presented: reply,
        } => {
            let applied = frame_commit::apply_validated_frame(state, &buf);
            blood_queue::resolve_presented_commit(
                state,
                presentations,
                context.as_ref(),
                camera_scene_replacement,
                ack,
                reply,
                applied,
                #[cfg(debug_assertions)]
                trace,
            );
            applied.visual_changed
        }
        #[cfg(not(feature = "blood"))]
        Msg::FrameCommitPresented {
            buf,
            context,
            replacement_lease: _,
            camera_scene_replacement,
            ack,
            presented: reply,
        } => {
            let applied = frame_commit::apply_validated_frame(state, &buf);
            let status = applied.status;
            if let Some((camera, generation)) = camera_scene_replacement {
                camera.finish_scene_replacement(status == 0, generation);
            }
            #[cfg(debug_assertions)]
            if status > frame_commit::FRAME_ERR_MAGIC {
                if let Some(trace) = trace {
                    trace.observe_commit(context.clone());
                }
            }
            // Settle `presented` BEFORE acknowledging: a result `accept` can give
            // immediately is then already buffered when the host reads the ack.
            if status < 0 {
                if applied.visual_changed {
                    presentations.supersede();
                }
                let _ = reply.send(FrameCommitReply::terminal(
                    status,
                    FrameCommitOutcome::StatusOnly,
                ));
            } else {
                presentations.accept(reply, status, context.as_ref(), applied.identity_eligible());
            }
            let _ = ack.send(super::messages::FrameCommitAck {
                status,
                program_pointer_live: state.program_pointer_maybe_live(),
            });
            applied.visual_changed
        }
        #[cfg(all(debug_assertions, feature = "test-seams"))]
        Msg::FrameCommitBurst { frames, reply } => {
            let mut trace = trace;
            let mut statuses = Vec::with_capacity(frames.len());
            let mut dirty = false;
            for (buf, context) in frames {
                let applied = frame_commit::apply_validated_frame(state, &buf);
                let status = applied.status;
                if status > frame_commit::FRAME_ERR_MAGIC {
                    if let Some(trace) = trace.as_deref_mut() {
                        trace.observe_commit(context);
                    }
                }
                statuses.push(status);
                dirty |= applied.visual_changed;
            }
            let _ = reply.send(statuses);
            dirty
        }
        Msg::ApplyDeltas { buf, reply } => {
            if buf.is_empty() {
                let _ = reply.send(0);
                return false;
            }
            let (status, changed) = state.apply_deltas_with_change(&buf);
            let _ = reply.send(status);
            // A rejected delta may have applied an earlier record, so preserve
            // the legacy redraw and retire any identity for the preceding state.
            changed || status < 0
        }
        Msg::RegisterAnimationClip { id, bytes, reply } => {
            let registered = state.register_animation_clip(id, &bytes).is_ok();
            if registered {
                if let Some(ack) = registration_ack {
                    ack();
                }
            }
            let _ = reply.send(());
            registered
        }
        Msg::RegisterAsset { id, bytes, reply } => {
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset(id, bytes);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
            reply,
        } => {
            if rgba.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset_rgba(id, rgba, width, height);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::UnregisterAsset { id } => {
            state.unregister_asset(id);
            true
        }
        Msg::RegisterProgram { bytes, reply } => {
            let status = state.register_program(&bytes);
            let _ = reply.send(status);
            status != crate::render::programs::REGISTER_PROGRAM_MALFORMED
        }
        Msg::UnregisterProgram { id } => {
            state.unregister_program(id);
            true
        }
        Msg::TakeProgramDiagnostics { reply } => {
            let _ = reply.send(state.take_program_diagnostics());
            false
        }
        Msg::RegisterFont {
            family_id,
            face_id,
            bytes,
            weight,
            style,
            flags,
            reply,
        } => {
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_font(family_id, face_id, &bytes, weight, style, flags);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::SetViewport {
            x,
            y,
            scale,
            width,
            height,
            dpr,
        } => state.set_viewport(x, y, scale, width, height, dpr),
        Msg::Redraw => state.has_background(),
        Msg::ResizeSurface {
            width,
            height,
            reply,
        } => {
            let ok = state.resize_screen(width as f32, height as f32, |ctx| {
                resize(ctx, width, height)
            });
            let _ = reply.send(if ok { 0 } else { 3 });
            ok
        }
        Msg::SetFastMode { on } => {
            state.set_fast_mode(on);
            true
        }
        Msg::ClearFastMode => {
            state.clear_fast_mode();
            true
        }
        Msg::SetDebugTiles { on } => {
            state.set_debug_tiles(on);
            true
        }
        Msg::SetProgramsPaused { paused } => {
            state.set_programs_paused(paused);
            true
        }
        Msg::SetPhantomCheck { on } => {
            state.set_phantom_check(on);
            true
        }
        Msg::SetBackground {
            bg_color,
            dot_color,
            pattern,
        } => state.set_background(bg_color, dot_color, pattern as u8),
        Msg::SetChrome { buf } => state.set_chrome(&buf),
        Msg::SetMemoryPressure { under_pressure } => {
            state.set_memory_pressure(under_pressure);
            // A frame sheds what the lower budget no longer holds.
            true
        }
        Msg::SetModifier { id, tx, ty } => state.set_modifier(id, tx, ty),
        Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
            skew,
            flip_horizontal,
        } => state.set_modifier_box(id, x, y, w, h, rotation, skew, flip_horizontal),
        Msg::SetModifierCorner { id, radii } => state.set_modifier_corner(id, radii),
        Msg::CleanModifiers => state.clean_modifiers(),
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(crate::render::paint::save_layer_count());
            false
        }
        Msg::ReadFrameMetrics { reply } => {
            // THE READ IS THE SWITCH. Bracketing a frame's GPU work costs two extra
            // command buffers, so the instrument runs only while somebody is
            // asking for its number, and the only way anybody asks is this
            // message. No new command, setting or transport says it.
            gpu.arm(clock.now_ms());
            let metrics = crate::metrics::frame_metrics();
            let vram = state.vram_report();
            let mut buf = [0u8; crate::render::engine::FRAME_METRICS_BYTES];
            crate::render::engine::pack_frame_metrics(&metrics, &vram, &mut buf);
            // The shared block describes the last frame render-core COMPLETED; the
            // appended ones describe the cycle this thread ran to get it onto the
            // screen and what the GPU spent on it. They ride together because the
            // reader wants them together and the transport already exists: the
            // shared TypeScript decoder is length-tolerant and ignores what follows
            // its own layout.
            //
            // ORDER MATTERS: the present block stays LAST, because its decoder
            // recovers a shared-layout skew by looking at the tail.
            let mut gpu_buf = [0u8; NATIVE_GPU_METRICS_BYTES];
            gpu.snapshot().pack(&mut gpu_buf);
            let mut present_buf = [0u8; NATIVE_PRESENT_METRICS_BYTES];
            present.snapshot().pack(&mut present_buf);
            let (history, display_buf) = present.display_blocks();
            let bands = present.render_band_bytes();
            let mut out = Vec::with_capacity(
                buf.len()
                    + gpu_buf.len()
                    + history.len()
                    + bands.len()
                    + display_buf.len()
                    + present_buf.len(),
            );
            out.extend_from_slice(&buf);
            out.extend_from_slice(&gpu_buf);
            out.extend_from_slice(&history);
            out.extend_from_slice(&bands);
            out.extend_from_slice(&display_buf);
            out.extend_from_slice(&present_buf);
            let _ = reply.send(out);
            false
        }
        Msg::CaretRectFor { id, pm_pos, reply } => {
            let _ = reply.send(state.caret_rect_for(id, pm_pos));
            false
        }
        Msg::SelectionRectsFor {
            id,
            from,
            to,
            reply,
        } => {
            let _ = reply.send(state.selection_rects_for(id, from, to));
            false
        }
        Msg::PmPosAtPoint { id, x, y, reply } => {
            let _ = reply.send(state.pm_pos_at_point(id, x, y));
            false
        }
        Msg::TextLayoutSnapshot { id, reply } => {
            let _ = reply.send(state.text_layout_snapshot(id));
            false
        }
        Msg::SamplePixels { x, y, w, h, reply } => {
            let _ = reply.send(state.sample_pixels(x, y, w, h));
            false
        }
        Msg::ScreenStill { max_side, reply } => {
            let _ = reply.send(state.screen_still(max_side));
            false
        }
        Msg::MeasureLabel {
            text,
            font_size,
            reply,
        } => {
            let _ = reply.send(state.measure_label(&text, font_size));
            false
        }
        Msg::NodeExportGeometry {
            id,
            scale,
            contents_only,
            reply,
        } => {
            let _ = reply.send(
                state
                    .node_export_geometry(id, scale, contents_only)
                    .map(|(left, top, width, height)| [left, top, width, height]),
            );
            false
        }
        Msg::ExportNode {
            request,
            accepted,
            outcome,
        } => {
            let id = state.begin_node_export(request);
            export_replies.insert(id, outcome);
            let _ = accepted.send(id);
            false
        }
        Msg::ExportSelection {
            request,
            accepted,
            outcome,
        } => {
            let id = state.begin_selection_export(request);
            export_replies.insert(id, outcome);
            let _ = accepted.send(id);
            false
        }
        Msg::ExportRegion {
            request,
            format,
            accepted,
            outcome,
        } => {
            let id = state.begin_region_export_with_format(request, format);
            export_replies.insert(id, outcome);
            let _ = accepted.send(id);
            false
        }
        Msg::ExportCancel { id, reply } => {
            let _ = reply.send(state.cancel_export(id));
            false
        }
        Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
        } => {
            let request = state.begin_node_pdf_export(id, contents_only);
            export_replies.insert_pdf(request, reply);
            false
        }
        Msg::WaitUntilFull { .. } | Msg::Shutdown | Msg::AnimationDisplayAvailable => false,
    }
}

struct RenderWorkGuard {
    control: Arc<RenderHostControl>,
}

impl RenderWorkGuard {
    fn try_start(control: &Arc<RenderHostControl>) -> Option<Self> {
        let mut state = control_state(control);
        if state.cancel_requested || !state.thread_alive {
            return None;
        }
        state.active_work += 1;
        Some(Self {
            control: Arc::clone(control),
        })
    }
}

impl Drop for RenderWorkGuard {
    fn drop(&mut self) {
        let mut state = control_state(&self.control);
        state.active_work = state.active_work.saturating_sub(1);
        self.control.work_finished.notify_all();
    }
}

#[allow(clippy::too_many_arguments)]
fn wait_explicit_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    dirty: &mut bool,
    frame_budget_ms: f64,
    max_frames: u32,
    max_wall_time_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    control: &RenderHostControl,
    render_drive: RenderDrivePolicy,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> Result<RenderSettleEvidence, RenderSettleError> {
    if render_drive != RenderDrivePolicy::Explicit {
        return Err(RenderSettleError::WrongDrivePolicy);
    }
    if max_frames == 0
        || max_frames > 240
        || !max_wall_time_ms.is_finite()
        || max_wall_time_ms <= 0.0
        || max_wall_time_ms > 30_000.0
    {
        return Err(RenderSettleError::InvalidBudget);
    }
    if control_state(control).cancel_requested {
        return Err(RenderSettleError::Cancelled);
    }
    if !state.has_background() {
        return Err(RenderSettleError::BackgroundUnready);
    }
    if !*dirty {
        return Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            frames: 0,
            elapsed_ms: 0.0,
        });
    }

    let result = drain_until_full(
        target,
        ctx,
        state,
        frame_budget_ms,
        max_frames,
        max_wall_time_ms,
        clock,
        recorder,
        gpu,
        presentations,
        presentation,
        None,
        control,
        #[cfg(debug_assertions)]
        trace,
    );
    if matches!(
        result,
        Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            ..
        })
    ) {
        *dirty = false;
    }
    result
}

/// Present frames until one is Full, cancelled, or `max_frames` /
/// `max_wall_time_ms` run out. Messages wait while it runs, so every caller
/// bounds it.
#[allow(clippy::too_many_arguments)]
#[cfg(not(feature = "blood"))]
fn drain_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    frame_budget_ms: f64,
    max_frames: u32,
    max_wall_time_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    mut presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    pacing: Option<&Arc<AnimationPacing>>,
    control: &RenderHostControl,
    #[cfg(debug_assertions)] mut trace: Option<&mut RenderTraceState>,
) -> Result<RenderSettleEvidence, RenderSettleError> {
    let started = clock.now_ms();
    let mut frames = 0;
    loop {
        if control_state(control).cancel_requested {
            return Err(RenderSettleError::Cancelled);
        }
        let elapsed_ms = (clock.now_ms() - started).max(0.0);
        if frames >= max_frames || elapsed_ms >= max_wall_time_ms {
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        }
        let PresentAttempt::Presented(frame_type) = present_one_frame(
            target,
            ctx,
            state,
            frame_budget_ms.min(max_wall_time_ms - elapsed_ms),
            clock,
            recorder,
            gpu,
            presentations.as_deref_mut(),
            presentation,
            pacing,
            #[cfg(debug_assertions)]
            trace.as_deref_mut(),
        ) else {
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        };
        frames += 1;
        if frame_type == FrameType::Full {
            // A quiet-clock host rests by time: a Full frame inside its settle
            // window still shows fast-mode or stretched pixels.
            if let Some(due_ms) = state.settle_due_ms() {
                let left_ms = max_wall_time_ms - (clock.now_ms() - started).max(0.0);
                let wait_ms = (due_ms - clock.now_ms()).min(left_ms);
                if wait_ms > 0.0 {
                    std::thread::sleep(Duration::from_secs_f64(wait_ms / 1000.0));
                }
                continue;
            }
            let elapsed_ms = (clock.now_ms() - started).max(0.0);
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Full,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        }
        // A detached worker can spend all 240 attempts before Metal retires
        // a single batch. Wait only for demonstrated GPU backpressure, under
        // the same cancellation signal and wall deadline as this drain.
        if frames < max_frames && state.waiting_for_effect_retirement() {
            let left_ms = max_wall_time_ms - (clock.now_ms() - started).max(0.0);
            if left_ms > 0.0 {
                control
                    .wait_for_effect_retirement(Duration::from_secs_f64(left_ms / 1000.0), || {
                        state.waiting_for_effect_retirement()
                    });
            }
        }
        // A frame presented before the pool answers finds its images still pending.
        while frames < max_frames && !control_state(control).cancel_requested {
            let left_ms = max_wall_time_ms - (clock.now_ms() - started).max(0.0);
            let slice = Duration::from_secs_f64(left_ms.clamp(0.0, 50.0) / 1000.0);
            if slice.is_zero() || state.wait_for_image_preparation(slice) {
                break;
            }
        }
    }
}

#[cfg(test)]
mod owed_work_tests {
    use super::*;
    use std::sync::mpsc;

    const IDLE: OwedWork = OwedWork {
        dirty: false,
        fresh: false,
        retry_at: None,
    };

    #[test]
    fn idle_trim_serves_input_before_the_next_step_and_stops_without_progress() {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut deadline = Some(std::time::Instant::now());
        tx.send(1).unwrap();
        assert_eq!(
            super::receive_between_idle_steps(&rx, &mut deadline, || panic!("queued demand")),
            Some(1)
        );
        let mut count = 0;
        let next = super::receive_between_idle_steps(&rx, &mut deadline, || {
            count += 1;
            assert_eq!(count, 1, "input arrived during the previous step");
            tx.send(2).unwrap();
            true
        });
        assert_eq!(next, Some(2));
        assert!(deadline.is_some());
        assert_eq!(
            super::receive_between_idle_steps(&rx, &mut deadline, || {
                tx.send(3).unwrap();
                false
            }),
            Some(3)
        );
        assert!(deadline.is_none());
        drop(tx);
        let mut due = Some(std::time::Instant::now());
        assert_eq!(
            super::receive_between_idle_steps(&rx, &mut due, || panic!("disconnected")),
            None
        );
    }

    #[test]
    fn covered_opening_spends_one_display_credit_for_seventy_slices_and_full() {
        struct Target {
            result: FrameType,
            acquired: usize,
            scratch_only: bool,
            displayed: Option<super::super::PresentedFrameCallback>,
        }
        impl FrameCycle for Target {
            fn begin_frame(&mut self) -> bool {
                true
            }
            fn render(&mut self, _: f64, _: &InstantClock) -> FrameType {
                self.result
            }
            fn finish_private_raster(&mut self) -> bool {
                true
            }
            fn private_raster(&self) -> bool {
                self.scratch_only
            }
            fn acquire_presentation(&mut self) -> bool {
                self.acquired += 1;
                true
            }
            fn end_frame(&mut self) -> FramePresentOutcome {
                FramePresentOutcome::Presented
            }
            fn end_frame_observed(
                &mut self,
                done: super::super::PresentedFrameCallback,
            ) -> FramePresentOutcome {
                self.displayed = Some(done);
                self.end_frame()
            }
        }
        let mut target = Target {
            result: FrameType::Partial,
            acquired: 0,
            scratch_only: false,
            displayed: None,
        };
        let mut tracker = PresentationTracker::new();
        tracker.advance();
        let mut pending = PendingPresentations {
            covered_generation: Some(1),
            covered_until: Some(Instant::now() + Duration::from_secs(5)),
            ..Default::default()
        };
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let clock = InstantClock::new();
        let mut drive = |target: &mut Target,
                         pending: &mut PendingPresentations,
                         tracker: &PresentationTracker,
                         demand| {
            pending.demand = Some(demand);
            drive_frame_cycle(
                target,
                6.,
                &clock,
                &mut recorder,
                &mut gpu,
                Some(pending),
                Some(tracker),
                #[cfg(debug_assertions)]
                None,
            )
        };
        for _ in 0..70 {
            let owing = IDLE.after(drive(
                &mut target,
                &mut pending,
                &tracker,
                FrameDemand::Continuation,
            ));
            assert!(owing.dirty && !owing.fresh && owing.retry_at.is_none());
            assert_eq!(tracker.snapshot().presented_scene_generation, None);
        }
        assert_eq!(target.acquired, 0, "hidden partials spent display credits");
        assert_eq!(pending.next_frame_id, 1);
        target.result = FrameType::Full;
        assert_eq!(
            IDLE.after(drive(
                &mut target,
                &mut pending,
                &tracker,
                FrameDemand::Continuation
            )),
            IDLE
        );
        assert_eq!(target.acquired, 1);
        assert_eq!(tracker.snapshot().presented_scene_generation, None);
        target.displayed.take().unwrap()(2.);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(1));
        target.result = FrameType::Partial;
        drive(
            &mut target,
            &mut pending,
            &tracker,
            FrameDemand::Continuation,
        );
        assert_eq!(target.acquired, 2, "displayed output must progress");
        tracker.advance();
        drive(
            &mut target,
            &mut pending,
            &tracker,
            FrameDemand::Continuation,
        );
        assert_eq!(target.acquired, 3, "a new scene invalidates the cover");
        pending.covered_generation = Some(2);
        // A scene replaced before any display showed it stays under its cover.
        tracker.advance();
        for (demand, acquired) in [
            (FrameDemand::Continuation, 3),
            (FrameDemand::Fresh, 3),
            (FrameDemand::Clock, 4),
        ] {
            drive(&mut target, &mut pending, &tracker, demand);
            assert_eq!(target.acquired, acquired, "{demand:?} under the cover");
        }
        // A covered slice publishes tiles, then the cover ends partway
        // through a different group. Show the prior progress immediately.
        drive(
            &mut target,
            &mut pending,
            &tracker,
            FrameDemand::Continuation,
        );
        assert_eq!(target.acquired, 4);
        target.scratch_only = true;
        pending.covered_until = Some(Instant::now());
        drive(
            &mut target,
            &mut pending,
            &tracker,
            FrameDemand::Continuation,
        );
        assert_eq!(target.acquired, 5, "expired cover must present");
        // The same preparation rule applies after a quiet pan or zoom. A
        // camera mutation between scratch portions gets its own visible pass.
        pending.covered_generation = None;
        target.scratch_only = true;
        for demand in [
            FrameDemand::Continuation,
            FrameDemand::Fresh,
            FrameDemand::Continuation,
        ] {
            if demand == FrameDemand::Fresh {
                tracker.advance();
            }
            let attempt = drive(&mut target, &mut pending, &tracker, demand);
            assert_eq!(
                attempt == PresentAttempt::PrivateRaster,
                demand != FrameDemand::Fresh
            );
        }
        assert_eq!(target.acquired, 6);
        target.result = FrameType::Full;
        drive(
            &mut target,
            &mut pending,
            &tracker,
            FrameDemand::Continuation,
        );
        assert_eq!(target.acquired, 7);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(1));
        target.displayed.take().unwrap()(3.);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(4));
    }

    #[test]
    fn the_pipeline_warmup_never_runs_while_the_screen_is_owed_a_frame() {
        for demand in [
            FrameDemand::Fresh,
            FrameDemand::Clock,
            FrameDemand::Continuation,
        ] {
            assert!(
                !warmup_may_run(Some(demand), false, false, true),
                "{demand:?}"
            );
        }
        assert!(
            !warmup_may_run(None, true, false, true),
            "an export is stepping"
        );
        assert!(!warmup_may_run(None, false, true, true), "a read is parked");
        assert!(
            !warmup_may_run(None, false, false, false),
            "the canvas is hidden"
        );
        assert!(warmup_may_run(None, false, false, true));
    }

    #[test]
    fn a_deadline_crossed_before_receive_wakes_without_a_message() {
        // At 99 ms neither the frame nor the parked read was due. By the time
        // the loop arms its receive, each can be the last source of work.
        for (settle, read) in [(Some(100.), None), (None, Some(100.))] {
            let wake = next_wake_in(settle, read, None, 99., 101.);
            assert_eq!(
                receive_strategy(false, false, true, None, wake),
                ReceiveStrategy::Wait(Duration::ZERO)
            );
        }
    }

    #[test]
    fn a_settle_already_checked_for_credit_does_not_spin_or_hide_a_parked_read() {
        assert_eq!(next_wake_in(Some(100.), None, None, 100., 101.), None);
        assert_eq!(
            next_wake_in(Some(100.), Some(110.), None, 100., 101.),
            Some(Duration::from_millis(9))
        );
    }

    /// The release presentation record says why its frame rendered and the
    /// newest input it contains, including commits that needed no ticket.
    #[test]
    fn a_presented_record_carries_its_frame_demand_and_contained_input() {
        let context = |input_seq| CompactFrameContextV2 {
            commit_ref: crate::trace::generated_schema_v2::TraceRefV2 {
                producer_id: 1,
                producer_seq: input_seq,
            },
            cause_ref: None,
            scene_revision: Some(1),
            viewport_revision: Some(2),
            input_seq: Some(input_seq),
            gesture_seq: None,
            scenario_step_seq: None,
        };
        let mut presentations = PendingPresentations::default();
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        presentations.accept(reply_tx, 0, Some(&context(7)), true);
        let (noop_tx, _noop_rx) = mpsc::sync_channel(1);
        presentations.accept(noop_tx, 0, Some(&context(9)), false);
        presentations.demand = Some(FrameDemand::Fresh);
        presentations
            .observe_display(None)
            .expect("ticket observer")(0.5);
        let presented = reply_rx.recv().unwrap().presented.expect("presented");
        assert_eq!(presented.input_seq, 7);
        assert_eq!(presented.contained_input_seq, 9);
        assert_eq!(presented.demand, Some(FrameDemand::Fresh));
        assert_eq!(presentations.demand, None, "demand belongs to one frame");
    }

    /// A settle-timer frame starts with `dirty` false; its Partial result is
    /// still owed work, or the loop sleeps with tiles waiting.
    #[test]
    fn a_partial_frame_keeps_work_owed_whatever_started_it() {
        let owed = IDLE.after(PresentAttempt::Presented(FrameType::Partial));
        assert!(owed.dirty);
        assert!(!owed.fresh);
    }

    #[test]
    fn a_full_frame_settles_owed_work() {
        let owed = OwedWork {
            dirty: true,
            fresh: true,
            ..IDLE
        }
        .after(PresentAttempt::Presented(FrameType::Full));
        assert_eq!(owed, IDLE);
    }

    /// The frame rendered before acquisition failed; what it consumed (a settle,
    /// a tile slice) must still reach the display.
    #[test]
    fn an_unshown_frame_is_owed_again() {
        for attempt in [
            PresentAttempt::MissingDrawable,
            PresentAttempt::SubmitFailed,
        ] {
            let owed = IDLE.after(attempt);
            assert!(owed.dirty && owed.retry_at.is_some(), "{attempt:?}");
        }
    }
}

#[cfg(all(test, debug_assertions))]
mod trace_tests {
    use super::*;
    use crate::trace::generated_schema_v2::{
        TraceRefV2, TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW, TRACE_RECORD_KIND_RECORDS_DROPPED,
    };
    use crate::trace::{DrainTraceSink, TraceRecorderConfig};

    fn context(producer_seq: u64, viewport_revision: u64) -> CompactFrameContextV2 {
        CompactFrameContextV2 {
            commit_ref: TraceRefV2 {
                producer_id: 1,
                producer_seq,
            },
            cause_ref: None,
            scene_revision: Some(7),
            viewport_revision: Some(viewport_revision),
            input_seq: None,
            gesture_seq: None,
            scenario_step_seq: None,
        }
    }

    fn state() -> (RenderTraceState, Arc<DrainTraceSink>) {
        let sink = Arc::new(DrainTraceSink::new(64, 256 * 1024));
        let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
        (RenderTraceState::new(runtime), sink)
    }

    fn drain(sink: &DrainTraceSink) -> Vec<TraceRecord> {
        sink.drain(TraceBatch::MAX_BATCH_BYTES)
            .into_iter()
            .flat_map(|batch| batch.decode().expect("valid trace batch"))
            .collect()
    }

    struct FakeFrameCycle {
        drawable: bool,
        submit: FramePresentOutcome,
        frame_type: FrameType,
        display: Option<super::super::PresentedFrameCallback>,
    }

    impl FrameCycle for FakeFrameCycle {
        fn begin_frame(&mut self) -> bool {
            self.drawable
        }

        fn render(&mut self, _budget_ms: f64, _clock: &InstantClock) -> FrameType {
            self.frame_type
        }

        fn end_frame(&mut self) -> FramePresentOutcome {
            self.submit
        }

        fn end_frame_observed(
            &mut self,
            callback: super::super::PresentedFrameCallback,
        ) -> FramePresentOutcome {
            if self.submit == FramePresentOutcome::Presented {
                self.display = Some(callback);
            }
            self.submit
        }
    }

    #[test]
    fn active_recording_captures_details_for_frames_without_new_commits() {
        let clock = InstantClock::new();
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let mut presentations = PendingPresentations::default();
        let (mut trace, sink) = state();
        trace.runtime.control().start_watchdog(1, 1000).unwrap();
        let mut target = FakeFrameCycle {
            drawable: true,
            submit: FramePresentOutcome::Presented,
            frame_type: FrameType::Full,
            display: None,
        };
        for _ in 0..2 {
            drive_frame_cycle(
                &mut target,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
                Some(&mut presentations),
                None,
                Some(&mut trace),
            );
        }
        let records = drain(&sink);
        for frame_id in 1..=2 {
            let details: Vec<_> = records
                .iter()
                .filter(|r| r.site_id == 19 && r.native_frame_id == frame_id)
                .collect();
            assert_eq!(
                details.len(),
                super::super::frame_diagnostics::METRIC_COUNT.div_ceil(16),
                "every presented frame needs all detail shards, even without a commit"
            );
            let samples: Vec<_> = details
                .iter()
                .flat_map(|r| &r.samples[..r.sample_count as usize])
                .collect();
            assert_eq!(samples.len(), super::super::frame_diagnostics::METRIC_COUNT);
            let schema: serde_json::Value =
                serde_json::from_str(include_str!("../../schema/profiler-trace-v2.json")).unwrap();
            let catalog = schema["diagnosticMetrics"]["rust.render.diagnostics"]
                .as_array()
                .unwrap();
            for (value, metric) in samples.iter().zip(catalog) {
                assert_eq!(Some(value.subject_id), metric["id"].as_u64());
            }
            for (i, record) in details.iter().enumerate() {
                assert_eq!(record.count, (i + 1) as u32);
                assert_eq!(record.sample_total as usize, samples.len());
            }
        }
    }

    #[test]
    fn frame_details_are_absent_without_recording() {
        let clock = InstantClock::new();
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let mut presentations = PendingPresentations::default();
        let (mut trace, sink) = state();
        let mut target = FakeFrameCycle {
            drawable: true,
            submit: FramePresentOutcome::Presented,
            frame_type: FrameType::Full,
            display: None,
        };
        drive_frame_cycle(
            &mut target,
            16.0,
            &clock,
            &mut recorder,
            &mut gpu,
            Some(&mut presentations),
            None,
            Some(&mut trace),
        );
        assert!(!drain(&sink).iter().any(|r| r.site_id == 19));
    }

    #[test]
    fn pure_fake_target_success_uses_one_frame_id_for_reply_and_trace() {
        let clock = InstantClock::new();
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let mut presentations = PendingPresentations::default();
        let (mut trace, sink) = state();
        let mut visual_context = context(11, 12);
        visual_context.input_seq = Some(7);
        trace.observe_commit(Some(visual_context.clone()));
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        presentations.accept(reply_tx, 0, Some(&visual_context), true);
        let mut target = FakeFrameCycle {
            drawable: true,
            submit: FramePresentOutcome::Presented,
            frame_type: FrameType::Full,
            display: None,
        };

        assert_eq!(
            drive_frame_cycle(
                &mut target,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
                Some(&mut presentations),
                None,
                Some(&mut trace),
            ),
            PresentAttempt::Presented(FrameType::Full),
        );

        assert!(
            matches!(reply_rx.try_recv(), Err(mpsc::TryRecvError::Empty)),
            "submission alone cannot confirm display"
        );
        target.display.take().expect("drawable observer")(12.5);
        let displayed = reply_rx
            .recv()
            .expect("present reply")
            .presented
            .expect("presented identity");
        assert_eq!(displayed.presented_at_ms, 12_500.);
        let reply_frame_id = displayed.frame_id;
        let trace_frame_id = drain(&sink)
            .into_iter()
            .find(|record| record.site_id == TRACE_SITE_RENDER_PRESENT)
            .expect("trace present")
            .native_frame_id;
        assert_eq!(reply_frame_id, trace_frame_id);
        assert_eq!(recorder.snapshot().presented_frames, 1);
    }

    #[test]
    fn pure_fake_target_missing_drawable_preserves_pending_identity() {
        let clock = InstantClock::new();
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let mut presentations = PendingPresentations::default();
        let mut visual_context = context(11, 12);
        visual_context.input_seq = Some(7);
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        presentations.accept(reply_tx, 0, Some(&visual_context), true);
        let mut target = FakeFrameCycle {
            drawable: false,
            submit: FramePresentOutcome::Presented,
            frame_type: FrameType::Full,
            display: None,
        };

        assert_eq!(
            drive_frame_cycle(
                &mut target,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
                Some(&mut presentations),
                None,
                None,
            ),
            PresentAttempt::MissingDrawable,
        );
        assert_eq!(reply_rx.try_recv(), Err(mpsc::TryRecvError::Empty));
        assert_eq!(recorder.snapshot().presented_frames, 0);
        assert_eq!(recorder.snapshot().missed_drawables, 1);
    }

    #[test]
    fn pure_fake_target_submit_failure_is_not_present_evidence() {
        let clock = InstantClock::new();
        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();
        let mut presentations = PendingPresentations::default();
        let (mut trace, sink) = state();
        let mut visual_context = context(11, 12);
        visual_context.input_seq = Some(7);
        trace.observe_commit(Some(visual_context.clone()));
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        presentations.accept(reply_tx, 0, Some(&visual_context), true);
        let mut target = FakeFrameCycle {
            drawable: true,
            submit: FramePresentOutcome::Failed,
            frame_type: FrameType::Full,
            display: None,
        };

        assert_eq!(
            drive_frame_cycle(
                &mut target,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
                Some(&mut presentations),
                None,
                Some(&mut trace),
            ),
            PresentAttempt::SubmitFailed,
        );
        assert_eq!(
            reply_rx.recv().expect("failure reply").outcome,
            FrameCommitOutcome::Unsupported,
        );
        assert_eq!(recorder.snapshot().presented_frames, 0);
        assert!(!drain(&sink)
            .iter()
            .any(|record| record.site_id == TRACE_SITE_RENDER_PRESENT));
    }

    #[test]
    fn presented_reply_uses_the_actual_successful_present_sequence() {
        let mut presentations = PendingPresentations::default();
        assert_eq!(presentations.next_successful_frame_id(), 1);

        let mut visual_context = context(1, 12);
        visual_context.input_seq = Some(7);
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        presentations.accept(reply_tx, 3, Some(&visual_context), true);
        presentations
            .observe_display(None)
            .expect("ticket observer")(0.020);

        let reply = reply_rx.recv().expect("present reply");
        assert_eq!(reply.outcome, FrameCommitOutcome::Presented);
        assert_eq!(reply.presented.expect("visual identity").frame_id, 2);
    }

    #[test]
    fn a_drawable_retains_its_own_ticket_across_later_commits() {
        let mut pending = PendingPresentations::default();
        let mut visual = context(1, 1);
        let mut submit = |seq| {
            visual.input_seq = Some(seq);
            let (tx, rx) = mpsc::sync_channel(1);
            pending.accept(tx, 0, Some(&visual), true);
            let callback = pending.observe_display(None).unwrap();
            pending.next_successful_frame_id();
            (rx, callback)
        };
        let (a, display_a) = submit(11);
        let (b, display_b) = submit(12);
        display_b(2.);
        assert_eq!(b.recv().unwrap().presented.unwrap().input_seq, 12);
        assert!(matches!(a.try_recv(), Err(mpsc::TryRecvError::Empty)));
        display_a(1.);
        let first = a.recv().unwrap().presented.unwrap();
        assert_eq!(
            (first.input_seq, first.frame_id, first.presented_at_ms),
            (11, 1, 1000.)
        );
    }

    #[test]
    fn untracked_visual_work_replaces_a_ticket_but_a_noop_keeps_it() {
        let mut pending = PendingPresentations::default();
        let mut visual = context(1, 1);
        visual.input_seq = Some(1);
        let (tx, original) = mpsc::sync_channel(1);
        pending.accept(tx, 0, Some(&visual), true);
        let (tx, noop) = mpsc::sync_channel(1);
        pending.accept(tx, 0, None, false);
        assert_eq!(noop.recv().unwrap().outcome, FrameCommitOutcome::Unpainted);
        assert!(matches!(
            original.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
        let (tx, untracked) = mpsc::sync_channel(1);
        pending.accept(tx, 0, None, true);
        assert_eq!(
            original.recv().unwrap().outcome,
            FrameCommitOutcome::Superseded
        );
        assert_eq!(
            untracked.recv().unwrap().outcome,
            FrameCommitOutcome::Unsupported
        );
    }

    #[test]
    fn failed_backend_present_is_terminal_without_consuming_a_successful_frame_id() {
        let mut presentations = PendingPresentations::default();
        let mut visual_context = context(1, 12);
        visual_context.input_seq = Some(7);
        let (failed_tx, failed_rx) = mpsc::sync_channel(1);
        presentations.accept(failed_tx, 0, Some(&visual_context), true);

        drop(presentations.observe_display(None));

        let failed = failed_rx.recv().expect("failed present reply");
        assert_eq!(failed.outcome, FrameCommitOutcome::Unsupported);
        assert!(failed.presented.is_none());

        let (success_tx, success_rx) = mpsc::sync_channel(1);
        presentations.accept(success_tx, 0, Some(&visual_context), true);
        presentations
            .observe_display(None)
            .expect("ticket observer")(0.020);
        assert_eq!(
            success_rx
                .recv()
                .expect("successful present reply")
                .presented
                .expect("presented identity")
                .frame_id,
            1,
            "a failed backend submit is not part of the successful-present sequence",
        );
    }

    #[test]
    fn every_commit_contributes_and_the_latest_context_supplies_scalars() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(101, 404)));
        state.observe_commit(Some(context(102, 405)));

        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let presented: Vec<_> = records
            .iter()
            .filter(|record| {
                record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY
                    || record.site_id == TRACE_SITE_RENDER_PRESENT
            })
            .collect();
        assert_eq!(presented.len(), 2);
        for record in presented {
            assert_eq!(record.cause_count, 2);
            assert_eq!(record.cause_refs[0].producer_seq, 101);
            assert_eq!(record.cause_refs[1].producer_seq, 102);
            assert_eq!(record.sample_total, 2);
            assert_eq!(record.sample_digest, 7_297_973_362_663_496);
            assert_eq!(record.viewport_revision, 405);
        }
    }

    #[test]
    fn v2_then_v1_preserves_known_refs_but_marks_the_present_lineage_incomplete() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(101, 404)));
        state.observe_commit(None);

        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let lineage = records
            .iter()
            .find(|record| {
                record.site_id == TRACE_SITE_NATIVE_FRAME_COMMIT
                    && record.reason_id == TRACE_REASON_BROKEN_CAUSAL_LINEAGE
            })
            .expect("immediate v1 lineage evidence");
        assert_eq!(lineage.record_kind_id, TRACE_RECORD_KIND_PROFILER_HEALTH);
        assert_eq!(lineage.priority_id, TRACE_PRIORITY_HEALTH);
        assert_eq!(lineage.count, 1);
        assert_eq!(lineage.sample_count, 1);
        assert_eq!(
            lineage.samples[0].subject_id,
            u64::from(TRACE_SUBJECT_COMMIT)
        );
        assert_eq!(lineage.samples[0].score, 1);

        let summary = records
            .iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .expect("mixed-lineage frame summary");
        assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
        assert_eq!(summary.cause_count, 1);
        assert_eq!(summary.cause_refs[0].producer_seq, 101);
        assert_eq!(summary.sample_total, 2);
        assert_eq!(summary.context_flags, 0, "v1 clears stale v2 revisions");

        let present = records
            .iter()
            .find(|record| record.site_id == TRACE_SITE_RENDER_PRESENT)
            .expect("mixed-lineage present evidence");
        assert_eq!(present.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
        assert_eq!(present.cause_count, 1);
        assert_eq!(present.cause_refs[0].producer_seq, 101);
        assert_eq!(present.sample_total, 2);
        assert_eq!(present.context_flags, 0);
    }

    #[test]
    fn v1_then_v2_uses_latest_scalars_without_claiming_complete_lineage() {
        let (mut state, sink) = state();
        state.observe_commit(None);
        state.observe_commit(Some(context(102, 405)));

        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let summary = records
            .iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .expect("mixed-lineage frame summary");
        assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
        assert_eq!(summary.cause_count, 1);
        assert_eq!(summary.cause_refs[0].producer_seq, 102);
        assert_eq!(summary.sample_total, 2);
        assert_eq!(summary.sample_digest, 684_444_340_703_366);
        assert_eq!(summary.viewport_revision, 405);
    }

    #[test]
    fn v1_only_presents_unknown_work_until_a_full_frame_resets_it() {
        let (mut state, sink) = state();
        state.observe_commit(None);

        state.presented(1, 100, FrameType::Partial);
        state.presented(2, 200, FrameType::Full);
        state.presented(3, 300, FrameType::Full);

        let records = drain(&sink);
        let summaries: Vec<_> = records
            .iter()
            .filter(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .collect();
        assert_eq!(summaries.len(), 2);
        for summary in summaries {
            assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
            assert_eq!(summary.cause_count, 0);
            assert_eq!(summary.sample_total, 1);
            assert_eq!(summary.sample_digest, 5_216_116_262_268_909);
            assert_eq!(summary.context_flags, 0);
        }
    }

    #[test]
    fn contributor_overflow_is_explicit_and_exact() {
        let (mut state, sink) = state();
        for producer_seq in 1..=10 {
            state.observe_commit(Some(context(producer_seq, producer_seq)));
        }

        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let loss = records
            .iter()
            .find(|record| record.site_id == TRACE_SITE_CAUSAL_OVERFLOW)
            .expect("bounded contributor overflow evidence");
        assert_eq!(loss.record_kind_id, TRACE_RECORD_KIND_RECORDS_DROPPED);
        assert_eq!(loss.count, 2);
        assert_eq!(loss.cause_count, 8);
        assert_eq!(loss.sample_total, 10);
        assert_eq!(loss.sample_digest, 1_468_589_114_675_360);
        assert_eq!(loss.cause_refs[0].producer_seq, 1);
        assert_eq!(loss.cause_refs[7].producer_seq, 8);
    }

    #[test]
    fn health_samples_preserve_exact_u64_counts_when_wire_counters_clamp() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(1, 11)));
        state.observe_commit(None);
        let total = 8_589_934_601;
        let unknown = 4_294_967_298;
        let known_omitted = 4_294_967_302;
        state
            .contributors
            .seed_aggregate_for_test(total, unknown, 123_456);

        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let overflow = records
            .iter()
            .find(|record| {
                record.site_id == TRACE_SITE_CAUSAL_OVERFLOW && record.native_frame_id != 0
            })
            .expect("known contributor overflow evidence");
        assert_eq!(overflow.count, u32::MAX);
        assert_eq!(overflow.sample_count, 1);
        assert_eq!(overflow.samples[0].score, known_omitted);

        let lineage = records
            .iter()
            .find(|record| {
                record.site_id == TRACE_SITE_NATIVE_FRAME_COMMIT
                    && record.native_frame_id != 0
                    && record.reason_id == TRACE_REASON_BROKEN_CAUSAL_LINEAGE
            })
            .expect("unknown contributor evidence at present");
        assert_eq!(lineage.count, u32::MAX);
        assert_eq!(lineage.sample_count, 1);
        assert_eq!(lineage.samples[0].score, unknown as i64);

        let summary = records
            .iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .expect("frame summary");
        assert_eq!(summary.sample_total, u32::MAX);
        assert_eq!(summary.sample_digest, 123_456);
        assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
        assert_eq!(
            state.runtime.losses_for_stop(),
            vec![(
                TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW,
                known_omitted as u64,
                known_omitted as u64,
            )],
        );
    }

    #[test]
    fn json_safe_total_exhaustion_emits_loss_without_changing_total_or_digest() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(1, 11)));
        state
            .contributors
            .seed_aggregate_for_test(TRACE_V2_MAX_JSON_SAFE_INTEGER, 0, 777);

        state.observe_commit(Some(context(2, 12)));
        state.presented(1, 500, FrameType::Full);

        let records = drain(&sink);
        let loss = records
            .iter()
            .find(|record| {
                record.site_id == TRACE_SITE_CAUSAL_OVERFLOW
                    && record.native_frame_id == 0
                    && record.reason_id == TRACE_REASON_RECORDS_DROPPED
            })
            .expect("safe-total exhaustion evidence");
        assert_eq!(loss.count, 1);
        assert_eq!(loss.samples[0].score, 1);

        let summary = records
            .iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .expect("degraded frame summary");
        assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
        assert_eq!(summary.sample_total, u32::MAX);
        assert_eq!(summary.sample_digest, 777);
        assert_eq!(summary.cause_count, 1);
        assert_eq!(summary.cause_refs[0].producer_seq, 1);
        assert_eq!(summary.viewport_revision, 12);
    }

    #[test]
    fn partial_frames_retain_contributors_and_full_frames_reset_them() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(1, 11)));
        state.presented(1, 100, FrameType::Partial);
        state.observe_commit(Some(context(2, 12)));
        state.presented(2, 200, FrameType::Full);
        state.presented(3, 300, FrameType::Full);

        let records = drain(&sink);
        let summaries: Vec<_> = records
            .iter()
            .filter(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
            .collect();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].cause_count, 1);
        assert_eq!(summaries[1].cause_count, 2);
        assert_eq!(summaries[1].cause_refs[0].producer_seq, 1);
        assert_eq!(summaries[1].cause_refs[1].producer_seq, 2);
    }

    #[test]
    fn exhausted_frame_ids_emit_exact_loss_evidence_for_every_present() {
        let (mut state, sink) = state();
        state.observe_commit(Some(context(1, 11)));
        let exhausted = TRACE_V2_MAX_JSON_SAFE_INTEGER + 1;
        state.presented(exhausted, 100, FrameType::Partial);
        state.presented(exhausted, 200, FrameType::Full);

        let records = drain(&sink);
        let losses: Vec<_> = records
            .iter()
            .filter(|record| record.site_id == TRACE_SITE_FRAME_ID_EXHAUSTED)
            .collect();
        assert_eq!(losses.len(), 2);
        assert!(losses.iter().all(|record| {
            record.record_kind_id == TRACE_RECORD_KIND_RECORDS_DROPPED
                && record.count == 2
                && record.native_frame_id == 0
        }));
        assert!(!records.iter().any(|record| {
            record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY
                || record.site_id == TRACE_SITE_RENDER_PRESENT
        }));
    }
}

fn host_resource_budget(
    result: Result<
        crate::resource_budget::ResourceBudgetSnapshot,
        crate::resource_budget::ResourceBudgetError,
    >,
    host_instance: u64,
    target: &dyn FrameTarget,
) -> Result<
    crate::resource_budget::ResourceBudgetSnapshot,
    crate::resource_budget::ResourceBudgetError,
> {
    result.map(|mut snapshot| {
        snapshot.host_instance = Some(host_instance);
        snapshot.context_budgeted_bytes += target.overlay_bytes();
        snapshot
    })
}
