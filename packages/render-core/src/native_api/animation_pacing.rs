//! The one decision of when the autonomous loop may start a frame. Fresh state
//! (input, modifiers, a commit) and clock-driven pixels may pipeline behind one
//! unresolved drawable; owed continuations (unfinished tiles, settles) wait until
//! none is queued. No frame starts behind two, or three while the display
//! shows a frame three refreshes after its submission: the render thread keeps
//! receiving (and coalescing) every mutation while it waits, so the frame it
//! then renders shows the newest state.
//!
//! When a frame may start and when the render thread may wait for a drawable
//! are separate decisions. A frame rendered ahead of a free drawable is handed
//! to the presentation worker, which waits for one instead.
use super::{messages::Msg, present_clock::PresentClock, PresentedFrameCallback};
use super::{CameraFrameAdmission, CameraPresentation};
pub(crate) use crate::trace::FrameDemand;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::OnceLock;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    mpsc::Sender,
    Arc, Mutex,
};
use std::time::{Duration, Instant};

impl FrameDemand {
    /// Unresolved drawables a frame of this kind may start behind.
    fn window(self) -> usize {
        match self {
            // Unbounded, input queued up to the swapchain depth (3 drawables)
            // and reached the display 2–3 vsyncs late. One drawable may wait for
            // presentation while its successor renders.
            Self::Fresh | Self::Clock => 2,
            // Nothing queued: an input arriving now is never behind owed work.
            Self::Continuation => 1,
        }
    }
}

/// The highest-priority demand, or `None` when the loop may sleep.
pub(crate) fn frame_demand(
    fresh: bool,
    animating: impl FnOnce() -> bool,
    owed: bool,
) -> Option<FrameDemand> {
    if fresh {
        Some(FrameDemand::Fresh)
    } else if animating() {
        Some(FrameDemand::Clock)
    } else if owed {
        Some(FrameDemand::Continuation)
    } else {
        None
    }
}

/// Consecutive discarded static frames replaced before the loop stops trying
/// (an occluded window drops every drawable; its scene redraws on return).
const MAX_STATIC_DISCARD_REDRAWS: u32 = 2;

pub(crate) struct AnimationPacing {
    /// When this loop's frames reach the screen; times are ms since `origin`.
    present: Mutex<PresentClock>,
    origin: Instant,
    latest_submission: AtomicU64,
    latest_scene_submission: AtomicU64,
    /// The newest camera frame the display showed.
    latest_shown_camera: AtomicU64,
    camera: OnceLock<Arc<CameraPresentation>>,
    credits: Mutex<Credits>,
    discarded: AtomicBool,
    static_discards: AtomicU32,
    wake: Sender<Msg>,
}

/// How long an unresolved drawable holds back any frame. Core Animation can keep
/// a drawable's callback past a resize or visibility change; without expiry the
/// loop would wait on it forever (~6 vsyncs at 60 Hz).
const STALE_DRAWABLE: Duration = Duration::from_millis(100);
/// Unresolved submissions tracked at once; older ones are taken as resolved.
const MAX_TRACKED_SUBMISSIONS: usize = 16;

#[derive(Clone, Copy, PartialEq, Eq)]
enum OutputQueue {
    Scene,
    Camera,
}

struct DisplayCredit {
    since: Instant,
    queue: OutputQueue,
}

/// Which submissions still occupy the shared drawable pool. A display can
/// retire older submissions from its own ordered GPU queue. Other queues
/// keep their slots until their own outcomes arrive.
#[derive(Default)]
struct Credits {
    /// Unresolved submissions by ordinal, with when each was submitted.
    unresolved: BTreeMap<u64, DisplayCredit>,
    /// A refused demand waiting for a wake.
    waiting: Option<FrameDemand>,
    /// Drawable leases not yet replaced by their frame's credit
    /// (`lease_scene_drawable`, `AnimationPacing::observe`).
    leases: BTreeSet<u64>,
    next_lease: u64,
    /// Recent submission-to-display latencies, in ms, that the display itself
    /// took (see `displayed_after`).
    latencies: VecDeque<f64>,
    /// When the display last showed any submission.
    last_shown: Option<Instant>,
    /// Frames queued at once to show a frame on every refresh.
    display_depth: usize,
}

/// Display latency samples the depth is taken from.
const LATENCY_SAMPLES: usize = 3;

/// Drawables a `CAMetalLayer` hands out (`maximumDrawableCount`, default 3).
/// Core Animation keeps the drawable on screen until a newer one replaces it,
/// so a frame finds a drawable without waiting in `nextDrawable` only behind
/// fewer than `FREE_DRAWABLE_QUEUE` queued submissions.
const MAX_DISPLAY_DEPTH: usize = 3;
const FREE_DRAWABLE_QUEUE: usize = MAX_DISPLAY_DEPTH - 1;

impl Credits {
    fn submit(&mut self, ordinal: u64, at: Instant, queue: OutputQueue) {
        self.unresolved
            .insert(ordinal, DisplayCredit { since: at, queue });
        while self.unresolved.len() > MAX_TRACKED_SUBMISSIONS {
            self.unresolved.pop_first();
        }
    }

    fn resolve(&mut self, ordinal: u64, queue: OutputQueue, displayed: bool) {
        if displayed {
            self.unresolved
                .retain(|id, entry| *id > ordinal || entry.queue != queue);
        } else {
            self.unresolved.remove(&ordinal);
        }
    }

    /// A frame shown `latency_ms` after submission: a queue shallower than
    /// that many refreshes skips refreshes. `queued` says the frame was shown
    /// on the refresh after a frame that was still queued when it was
    /// submitted: then part of its latency may be the wait behind that frame,
    /// which the depth itself causes, so the sample only bounds the display's
    /// own latency from above and can only lower the depth. Otherwise it is
    /// the display's latency. The depth follows the lowest of the last
    /// `LATENCY_SAMPLES`, so one late frame does not raise it, and a depth a
    /// sustained slowdown raised falls back with the next unqueued frame.
    fn displayed_after(&mut self, latency_ms: f64, interval_ms: f64, queued: bool) {
        if !(latency_ms.is_finite() && interval_ms > 0.) {
            return;
        }
        let lowest = self.latencies.iter().copied().fold(f64::INFINITY, f64::min);
        if queued && latency_ms >= lowest {
            return;
        }
        self.latencies.push_back(latency_ms);
        while self.latencies.len() > LATENCY_SAMPLES {
            self.latencies.pop_front();
        }
        let lowest = self.latencies.iter().copied().fold(f64::INFINITY, f64::min);
        // Submissions land a few ms after a refresh, displays exactly on one.
        let refreshes = (lowest / interval_ms - 0.25).ceil().max(0.) as usize;
        self.display_depth = refreshes.min(MAX_DISPLAY_DEPTH);
    }

    /// One submission shown at `shown`: its latency sample, if it was a scene
    /// frame, and the display's last shown time.
    fn shown(&mut self, ordinal: u64, scene: bool, shown: Instant, interval_ms: Option<f64>) {
        let previous = self.last_shown;
        self.last_shown = Some(previous.map_or(shown, |previous| previous.max(shown)));
        let (Some(interval_ms), Some(submitted), true) = (
            interval_ms,
            self.unresolved.get(&ordinal).map(|entry| entry.since),
            scene,
        ) else {
            return;
        };
        let queued = previous.is_some_and(|previous| {
            previous > submitted
                && shown.saturating_duration_since(previous).as_secs_f64() * 1000.
                    < interval_ms * 1.5
        });
        let latency = shown.saturating_duration_since(submitted).as_secs_f64() * 1000.;
        self.displayed_after(latency, interval_ms, queued);
    }

    /// Submissions a frame of this kind may start behind.
    fn window(&self, demand: FrameDemand) -> usize {
        match demand {
            FrameDemand::Continuation => demand.window(),
            _ => demand.window().max(self.display_depth),
        }
    }

    /// A scene frame waits for its own window of scene frames, and for the
    /// pool: camera frames do not count against the window, but they hold
    /// drawables. Up to `FREE_DRAWABLE_QUEUE` unresolved submissions a frame
    /// still finds a drawable beside the one on screen; a display that shows
    /// frames three refreshes late keeps one more frame rendering ahead. That
    /// frame has no free drawable when it finishes, so it gets no lease
    /// (`drawable_free`) and the presentation worker waits for its drawable,
    /// never the render thread.
    fn admission(
        &self,
        demand: FrameDemand,
        now: Instant,
        stale_after: Duration,
    ) -> FrameAdmission {
        let scene = self
            .unresolved
            .values()
            .filter(|entry| entry.queue == OutputQueue::Scene);
        let window = self.window(demand);
        let own = Self::pool_deadline(scene, window, stale_after);
        let drawables = Self::pool_deadline(
            self.unresolved.values(),
            window.max(FREE_DRAWABLE_QUEUE),
            stale_after,
        );
        own.into_iter()
            .chain(drawables)
            .filter(|deadline| now < *deadline)
            .max()
            .map_or(FrameAdmission::Ready(demand), FrameAdmission::WaitUntil)
    }

    fn pool_deadline<'a>(
        entries: impl DoubleEndedIterator<Item = &'a DisplayCredit>,
        limit: usize,
        stale_after: Duration,
    ) -> Option<Instant> {
        entries
            .rev()
            .nth(limit - 1)
            .map(|entry| entry.since + stale_after)
    }

    fn camera_deadline(&self, now: Instant) -> Option<Instant> {
        // A camera frame takes a drawable only while one is free. While a scene
        // frame holds a lease it counts every unresolved submission, however
        // old, exactly as the lease did: an expired credit (a late callback)
        // must not let the camera take the drawable the lease promised. The
        // lease ends, and wakes the camera, with that frame's present.
        if !self.leases.is_empty() {
            return (self.unresolved.len() + self.leases.len() >= FREE_DRAWABLE_QUEUE)
                .then_some(now + STALE_DRAWABLE);
        }
        Self::pool_deadline(self.unresolved.values(), FREE_DRAWABLE_QUEUE, STALE_DRAWABLE)
            .filter(|deadline| *deadline > now)
    }

    /// Whether a drawable is certainly free: every unresolved submission
    /// counts, however old. Only then may the render thread wait in
    /// `nextDrawable`, which returns at once.
    fn drawable_free(&self) -> bool {
        self.unresolved.len() + self.leases.len() < FREE_DRAWABLE_QUEUE
    }
}

/// A scene frame's claim on a free drawable, from before it asks Core
/// Animation for one until its present is submitted. Dropping it wakes the
/// camera worker, which leaves a leased drawable alone.
pub(crate) struct SceneDrawableLease {
    pacing: Arc<AnimationPacing>,
    id: u64,
}

impl Drop for SceneDrawableLease {
    fn drop(&mut self) {
        let mut credits = self.pacing.credits();
        // Already replaced by its frame's credit when the frame was observed.
        credits.leases.remove(&self.id);
        drop(credits);
        if let Some(camera) = self.pacing.camera.get() {
            camera.wake();
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FrameAdmission {
    Ready(FrameDemand),
    WaitUntil(Instant),
    Wait,
}

impl FrameAdmission {
    pub(crate) fn ready(self) -> Option<FrameDemand> {
        match self {
            Self::Ready(demand) => Some(demand),
            _ => None,
        }
    }
}

impl AnimationPacing {
    pub(crate) fn new(wake: Sender<Msg>) -> Arc<Self> {
        Arc::new(Self {
            present: Mutex::new(PresentClock::default()),
            origin: Instant::now(),
            latest_submission: AtomicU64::new(0),
            latest_scene_submission: AtomicU64::new(0),
            latest_shown_camera: AtomicU64::new(0),
            camera: OnceLock::new(),
            credits: Mutex::new(Credits::default()),
            discarded: AtomicBool::new(false),
            static_discards: AtomicU32::new(0),
            wake,
        })
    }

    fn credits(&self) -> std::sync::MutexGuard<'_, Credits> {
        self.credits.lock().unwrap_or_else(|err| err.into_inner())
    }

    #[cfg(test)]
    fn in_flight(&self) -> u64 {
        self.credits().unresolved.len() as u64
    }

    /// A lease on a drawable the render thread can take without waiting, or
    /// `None` when every drawable may be queued or shown. Then the frame is
    /// not presented from the render thread: it is retried from a copy by the
    /// presentation worker, or on the next attempt.
    pub(crate) fn lease_scene_drawable(self: &Arc<Self>) -> Option<SceneDrawableLease> {
        let mut credits = self.credits();
        if !credits.drawable_free() {
            return None;
        }
        credits.next_lease += 1;
        let id = credits.next_lease;
        credits.leases.insert(id);
        Some(SceneDrawableLease {
            pacing: Arc::clone(self),
            id,
        })
    }

    /// Decide admission and its possible deadline under the same display-credit lock.
    pub(crate) fn admission(&self, demand: FrameDemand) -> FrameAdmission {
        let mut credits = self.credits();
        let decision = credits.admission(demand, Instant::now(), STALE_DRAWABLE);
        credits.waiting = decision.ready().is_none().then_some(demand);
        decision
    }

    fn present_clock(&self) -> std::sync::MutexGuard<'_, PresentClock> {
        self.present.lock().unwrap_or_else(|err| err.into_inner())
    }

    fn local_ms(&self, at: Instant) -> f64 {
        at.saturating_duration_since(self.origin).as_secs_f64() * 1000.
    }

    /// How long after now a frame started now is expected on screen, or
    /// `None` when the display's timing is not known well enough to say.
    pub(crate) fn present_lead_ms(&self) -> Option<f64> {
        let now = self.local_ms(Instant::now());
        self.present_clock()
            .predict(now)
            .map(|target| (target - now).max(0.))
    }

    pub(crate) fn take_discard(&self) -> bool {
        self.discarded.swap(false, Ordering::AcqRel)
    }

    /// Track one submission. `animated` frames are always replaced when their
    /// drawable is dropped unshown (a terminal pose has no later frame of its
    /// own); static frames only a bounded number of times in a row.
    pub(crate) fn observe(
        self: &Arc<Self>,
        observer: Option<PresentedFrameCallback>,
        animated: bool,
    ) -> PresentedFrameCallback {
        let ordinal = self.latest_submission.fetch_add(1, Ordering::SeqCst) + 1;
        let now = Instant::now();
        self.latest_scene_submission
            .store(ordinal, Ordering::SeqCst);
        let mut credits = self.credits();
        // The frame's credit replaces its drawable lease, so the one
        // drawable is never counted twice.
        credits.leases.pop_first();
        credits.submit(ordinal, now, OutputQueue::Scene);
        drop(credits);
        self.present_clock().submitted(ordinal, self.local_ms(now));
        self.submission(ordinal, OutputQueue::Scene, observer, animated)
    }

    pub(crate) fn attach_camera(&self, camera: Arc<CameraPresentation>) {
        let _ = self.camera.set(camera);
    }

    pub(crate) fn observe_camera(
        self: &Arc<Self>,
        observer: Option<PresentedFrameCallback>,
    ) -> CameraFrameAdmission {
        let mut credits = self.credits();
        let now = Instant::now();
        if let Some(deadline) = credits.camera_deadline(now) {
            return CameraFrameAdmission::WaitUntil(deadline);
        }
        let ordinal = self.latest_submission.fetch_add(1, Ordering::SeqCst) + 1;
        credits.submit(ordinal, now, OutputQueue::Camera);
        drop(credits);
        CameraFrameAdmission::Ready(self.submission(ordinal, OutputQueue::Camera, observer, false))
    }

    fn submission(
        self: &Arc<Self>,
        ordinal: u64,
        queue: OutputQueue,
        observer: Option<PresentedFrameCallback>,
        animated: bool,
    ) -> PresentedFrameCallback {
        let mut submission = Submission {
            pacing: Arc::clone(self),
            shown_at: None,
            ordinal,
            queue,
            animated,
            displayed: false,
        };
        Box::new(move |time| {
            submission.displayed = time.is_finite() && time > 0.;
            if submission.displayed {
                submission.shown_at = presented_instant(time);
                if let Some(observer) = observer {
                    observer(time);
                }
            }
            drop(submission);
        })
    }
}

struct Submission {
    pacing: Arc<AnimationPacing>,
    /// When the display reports showing it, on this process's monotonic clock.
    shown_at: Option<Instant>,
    ordinal: u64,
    queue: OutputQueue,
    animated: bool,
    displayed: bool,
}

impl Drop for Submission {
    fn drop(&mut self) {
        let pacing = &self.pacing;
        let scene = self.queue == OutputQueue::Scene;
        let latest = pacing.latest_scene_submission.load(Ordering::SeqCst);
        match (self.queue, self.shown_at) {
            (OutputQueue::Scene, Some(at)) => {
                pacing.present_clock().shown(self.ordinal, pacing.local_ms(at));
            }
            (OutputQueue::Scene, None) => pacing.present_clock().dropped(self.ordinal),
            (OutputQueue::Camera, Some(at)) => {
                pacing.present_clock().observe_display(pacing.local_ms(at));
            }
            (OutputQueue::Camera, None) => {}
        }
        if !scene && self.displayed {
            pacing
                .latest_shown_camera
                .fetch_max(self.ordinal, Ordering::SeqCst);
        }
        // A camera frame submitted after this one was shown with a newer
        // camera: this frame was superseded, not lost, and needs no redraw.
        let superseded = pacing.latest_shown_camera.load(Ordering::SeqCst) > self.ordinal;
        if scene && self.displayed {
            pacing.static_discards.store(0, Ordering::SeqCst);
        } else if scene && self.ordinal == latest && !superseded {
            // Only the latest discarded pose needs a replacement.
            let replace = self.animated
                || pacing.static_discards.fetch_add(1, Ordering::SeqCst)
                    < MAX_STATIC_DISCARD_REDRAWS;
            if replace && !pacing.discarded.swap(true, Ordering::AcqRel) {
                let _ = pacing.wake.send(Msg::AnimationDisplayAvailable);
            }
        }

        let interval = pacing.present_clock().interval();
        let mut credits = pacing.credits();
        if let Some(shown) = self.shown_at {
            credits.shown(self.ordinal, scene, shown, interval);
        }
        credits.resolve(self.ordinal, self.queue, self.displayed);
        let wake = credits.waiting.is_some_and(|demand| {
            credits
                .admission(demand, Instant::now(), STALE_DRAWABLE)
                .ready()
                .is_some()
        });
        if wake {
            credits.waiting = None;
        }
        drop(credits);
        if wake {
            let _ = pacing.wake.send(Msg::AnimationDisplayAvailable);
        }
        if let Some(camera) = pacing.camera.get() {
            camera.wake();
        }
    }
}

/// A drawable's `presentedTime` (seconds on the `CACurrentMediaTime` clock)
/// as an `Instant`. `None` off Apple's display stack, or for a timestamp that
/// is not a recent past moment (a late handler is fine; a bogus value is not).
fn presented_instant(presented_s: f64) -> Option<Instant> {
    #[cfg(all(feature = "metal", any(target_os = "macos", target_os = "ios")))]
    {
        let now = Instant::now();
        let ago = objc2_quartz_core::CACurrentMediaTime() - presented_s;
        if !(-0.001..1.0).contains(&ago) {
            return None;
        }
        now.checked_sub(std::time::Duration::from_secs_f64(ago.max(0.)))
    }
    #[cfg(not(all(feature = "metal", any(target_os = "macos", target_os = "ios"))))]
    {
        let _ = presented_s;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver, TryRecvError};

    impl AnimationPacing {
        fn admits(&self, demand: FrameDemand) -> bool {
            self.admission(demand).ready().is_some()
        }
    }

    fn woke(receive: &Receiver<Msg>) -> bool {
        matches!(receive.try_recv(), Ok(Msg::AnimationDisplayAvailable))
    }

    #[test]
    fn fresh_state_outranks_clock_and_owed_work() {
        assert_eq!(frame_demand(true, || true, true), Some(FrameDemand::Fresh));
        assert_eq!(frame_demand(false, || true, true), Some(FrameDemand::Clock));
        assert_eq!(
            frame_demand(false, || false, true),
            Some(FrameDemand::Continuation)
        );
        assert_eq!(frame_demand(false, || false, false), None);
    }

    #[test]
    fn owed_work_never_queues_behind_an_unresolved_drawable_and_input_pipelines_one() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        assert!(pacing.admits(FrameDemand::Continuation));
        let first = pacing.observe(None, false);
        // A Partial continuation waits for the drawable; a clock frame may
        // pipeline one, and so may fresh input.
        assert!(!pacing.admits(FrameDemand::Continuation));
        assert!(pacing.admits(FrameDemand::Clock));
        assert!(pacing.admits(FrameDemand::Fresh));
        let second = pacing.observe(None, false);
        // Two queued drawables: fresh input waits too, and the wait coalesces.
        assert!(!pacing.admits(FrameDemand::Clock));
        assert!(!pacing.admits(FrameDemand::Fresh));
        first(1.);
        assert!(woke(&receive));
        assert!(pacing.admits(FrameDemand::Fresh));
        assert!(pacing.admits(FrameDemand::Clock));
        assert!(!pacing.admits(FrameDemand::Continuation));
        second(2.);
        assert!(woke(&receive));
        assert!(pacing.admits(FrameDemand::Continuation));
    }

    /// A frame abandoned before it was shown (e.g. no command buffer) resolves
    /// itself only; an older frame still queued keeps its credit occupied.
    #[test]
    fn abandoning_a_newer_frame_does_not_resolve_an_older_one() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let older = pacing.observe(None, false);
        drop(pacing.observe(None, false));
        while receive.try_recv().is_ok() {}
        assert_eq!(pacing.in_flight(), 1);
        assert!(!pacing.admits(FrameDemand::Continuation));
        older(1.);
        assert!(woke(&receive));
        assert!(pacing.admits(FrameDemand::Continuation));
    }

    /// A drawable whose callback never arrives (held past a resize) stops
    /// holding back any frame once stale: owed tiles and animations resume too.
    #[test]
    fn every_demand_waits_for_held_drawables_only_until_they_go_stale() {
        let start = Instant::now();
        let mut credits = Credits::default();
        let stale = Duration::from_millis(100);
        credits.submit(1, start, OutputQueue::Scene);
        credits.submit(2, start + stale, OutputQueue::Scene);
        credits.submit(3, start + stale, OutputQueue::Scene);
        let deadline = start + stale + stale;
        assert_eq!(
            credits.admission(FrameDemand::Fresh, start + stale, stale),
            FrameAdmission::WaitUntil(deadline)
        );
        assert_eq!(
            credits.admission(FrameDemand::Fresh, deadline, stale),
            FrameAdmission::Ready(FrameDemand::Fresh)
        );
        for demand in [FrameDemand::Clock, FrameDemand::Continuation] {
            assert!(matches!(
                credits.admission(demand, start + stale, stale),
                FrameAdmission::WaitUntil(_)
            ));
            assert_eq!(
                credits.admission(demand, start + stale + stale + stale, stale),
                FrameAdmission::Ready(demand)
            );
        }
    }

    /// A display one refresh slower than the queue gets one more frame
    /// rendering ahead; owed work never pipelines. The extra frame is never
    /// leased a drawable: it is presented by the worker.
    #[test]
    fn the_queue_follows_how_long_the_display_takes() {
        const HZ60: f64 = 1000. / 60.;
        let start = Instant::now();
        let stale = Duration::from_millis(100);
        let mut credits = Credits::default();
        credits.submit(1, start, OutputQueue::Scene);
        credits.submit(2, start, OutputQueue::Scene);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Frames that wait for nothing ahead of them are shown three refreshes
        // after submission (composited): queue three.
        for _ in 0..LATENCY_SAMPLES {
            credits.displayed_after(47.5, HZ60, false);
        }
        for demand in [FrameDemand::Clock, FrameDemand::Fresh] {
            assert_eq!(
                credits.admission(demand, start, stale),
                FrameAdmission::Ready(demand)
            );
        }
        assert!(!credits.drawable_free(), "the frame ahead waits on the worker");
        assert!(matches!(
            credits.admission(FrameDemand::Continuation, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        credits.submit(3, start, OutputQueue::Scene);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Three queued frames shown back to back three refreshes after their
        // submission keep the depth; they say nothing about the display.
        for _ in 0..12 {
            credits.displayed_after(3. * HZ60, HZ60, true);
        }
        assert_eq!(credits.display_depth, 3);
        // An unqueued frame shown two refreshes after submission (the
        // animation paused, the display caught up): back to two.
        credits.displayed_after(30.5, HZ60, false);
        credits.resolve(3, OutputQueue::Scene, false);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Never deeper than the layer's drawables.
        for _ in 0..LATENCY_SAMPLES {
            credits.displayed_after(400., HZ60, false);
        }
        assert!(credits.window(FrameDemand::Clock) <= MAX_DISPLAY_DEPTH);
    }

    /// The depth is measured from what the display reports, without the
    /// wait the depth itself adds: a frame shown on the refresh after one
    /// still queued when it was submitted is only an upper bound. So one late
    /// frame does not deepen the queue. Frames shown back to back behind a
    /// full queue look the same on a recovered display as on a slow one, so a
    /// three-deep queue returns to two with the next frame that waited for
    /// nothing (a_display_that_slows_down_mid_animation… shows why it cannot
    /// sooner).
    #[test]
    fn a_hitch_does_not_deepen_the_queue_and_a_pause_restores_it() {
        const HZ60: f64 = 1000. / 60.;
        let ms = |at: f64| Duration::from_secs_f64(at / 1000.);
        let start = Instant::now();
        let mut credits = Credits::default();
        let mut ordinal = 0;
        // A composited display that shows a frame two refreshes after its
        // submission, fed one frame per refresh: frames pipeline two deep.
        let mut frame = |credits: &mut Credits, submitted: f64, shown: f64| {
            ordinal += 1;
            credits.submit(ordinal, start + ms(submitted), OutputQueue::Scene);
            credits.shown(ordinal, true, start + ms(shown), Some(HZ60));
            credits.resolve(ordinal, OutputQueue::Scene, true);
        };
        frame(&mut credits, 0., 30.5);
        for n in 1..10 {
            let at = n as f64 * HZ60;
            frame(&mut credits, at, at + 30.5);
        }
        assert_eq!(credits.display_depth, 2);
        // One hitch: a frame shown after 60 ms, a gap behind the previous one.
        let hitch = 10. * HZ60;
        frame(&mut credits, hitch, hitch + 60.);
        assert_eq!(credits.display_depth, 2, "one late frame keeps the depth");

        // A real slowdown (three refreshes, unqueued) deepens it.
        let mut at = 20. * HZ60;
        for _ in 0..LATENCY_SAMPLES {
            frame(&mut credits, at, at + 47.5);
            at += 4. * HZ60;
        }
        assert_eq!(credits.display_depth, 3);
        // The display recovers while three frames stay queued: each is shown
        // a refresh after the previous one, three refreshes after it was
        // submitted. That latency is the queue's, and it does not hold the
        // depth once the next frame that waits for nothing is shown on time.
        let mut shown = at + 47.5;
        for _ in 0..12 {
            frame(&mut credits, shown - 3. * HZ60, shown);
            shown += HZ60;
        }
        assert_eq!(credits.display_depth, 3, "queued frames carry no measurement");
        let resumed = shown + 10. * HZ60;
        frame(&mut credits, resumed, resumed + 30.5);
        assert_eq!(credits.display_depth, 2);
    }

    /// Continuous animation on a display that shows a frame `latency(n)`
    /// refreshes after submission (on the first refresh at least
    /// `latency - 1` refreshes after it), never two frames on one refresh. The
    /// render thread starts the next frame as soon as the window admits it and
    /// submits it `render_ms` later. Returns the depth after each frame.
    fn continuous_animation(
        credits: &mut Credits,
        frames: usize,
        latency: impl Fn(usize) -> u32,
        render_ms: f64,
    ) -> Vec<usize> {
        const HZ60: f64 = 1000. / 60.;
        let start = Instant::now();
        let at = |ms: f64| start + Duration::from_secs_f64(ms / 1000.);
        // (ordinal, shown) of submitted frames not yet shown, in order.
        let mut queued: VecDeque<(u64, f64)> = VecDeque::new();
        let mut depths = Vec::with_capacity(frames);
        let (mut free_at, mut last_shown) = (0., 0_f64);
        let show_until = |credits: &mut Credits, queued: &mut VecDeque<(u64, f64)>, t: f64| {
            while queued.front().is_some_and(|(_, shown)| *shown <= t) {
                let (ordinal, shown) = queued.pop_front().unwrap();
                credits.shown(ordinal, true, at(shown), Some(HZ60));
                credits.resolve(ordinal, OutputQueue::Scene, true);
            }
        };
        for n in 0..frames {
            let mut t = free_at;
            loop {
                show_until(credits, &mut queued, t);
                if queued.len() < credits.window(FrameDemand::Clock) {
                    break;
                }
                t = queued.front().unwrap().1;
            }
            let submitted = t + render_ms;
            show_until(credits, &mut queued, submitted);
            let ordinal = n as u64 + 1;
            credits.submit(ordinal, at(submitted), OutputQueue::Scene);
            let earliest = submitted + f64::from(latency(n).max(1) - 1) * HZ60;
            let refresh = (earliest / HZ60 - 1e-9).ceil() * HZ60;
            let shown = refresh.max(last_shown + HZ60);
            last_shown = shown;
            queued.push_back((ordinal, shown));
            free_at = submitted;
            depths.push(credits.display_depth);
        }
        depths
    }

    /// A display that slows to three refreshes in the middle of a continuous
    /// animation gets its third frame and keeps it, although every frame it
    /// shows is queued behind another: the unqueued frames between them say
    /// how late the display is. Measuring a queued frame from when it could
    /// first be shown (the previous frame's present plus one refresh) instead
    /// would read about zero for every back-to-back frame and keep this
    /// display two deep, skipping a refresh every other frame.
    #[test]
    fn a_display_that_slows_down_mid_animation_gets_and_keeps_its_third_frame() {
        let depths =
            continuous_animation(&mut Credits::default(), 240, |n| if n < 60 { 2 } else { 3 }, 4.);
        assert!(depths[59] <= 2, "{depths:?}");
        assert!(depths[120..].iter().all(|depth| *depth == 3), "{depths:?}");
    }

    /// A frame's credit replaces its drawable lease when the frame is
    /// observed: the drawable is counted once.
    #[test]
    fn an_observed_frame_turns_its_lease_into_its_credit() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let lease = pacing.lease_scene_drawable().expect("an empty pool has a drawable");
        let frame = pacing.observe(None, false);
        let credits = pacing.credits();
        assert_eq!(credits.unresolved.len() + credits.leases.len(), 1);
        assert!(credits.drawable_free());
        drop(credits);
        drop(lease);
        assert!(pacing.credits().leases.is_empty());
        drop(frame);
    }

    /// At every display depth and mix of queued scene and camera frames, a
    /// frame starts only within its window, and the render thread may wait for
    /// a drawable (`drawable_free`) only when one stays free beside the one on
    /// screen, whatever the depth. Expired credits admit a frame; only fresh
    /// ones wait.
    #[test]
    fn admission_follows_the_depth_but_a_lease_only_a_free_drawable() {
        let start = Instant::now();
        let stale = Duration::from_millis(100);
        for depth in 0..=MAX_DISPLAY_DEPTH {
            for scene in 0..=MAX_DISPLAY_DEPTH {
                for camera in 0..=MAX_DISPLAY_DEPTH {
                    let mut credits = Credits {
                        display_depth: depth,
                        ..Credits::default()
                    };
                    let mut ordinal = 0;
                    for queue in std::iter::repeat_n(OutputQueue::Scene, scene)
                        .chain(std::iter::repeat_n(OutputQueue::Camera, camera))
                    {
                        ordinal += 1;
                        credits.submit(ordinal, start, queue);
                    }
                    for demand in [FrameDemand::Fresh, FrameDemand::Clock, FrameDemand::Continuation] {
                        let window = match demand {
                            FrameDemand::Continuation => 1,
                            _ => depth.max(2),
                        };
                        let starts =
                            scene < window && scene + camera < window.max(FREE_DRAWABLE_QUEUE);
                        assert_eq!(
                            credits.admission(demand, start, stale).ready().is_some(),
                            starts,
                            "{demand:?} at depth {depth} behind {scene} scene + {camera} camera"
                        );
                        assert_eq!(
                            credits.admission(demand, start + stale, stale),
                            FrameAdmission::Ready(demand),
                            "expired credits never hold a frame back"
                        );
                    }
                    assert_eq!(credits.drawable_free(), scene + camera < FREE_DRAWABLE_QUEUE);
                    // The camera never queues past the free drawable either.
                    assert_eq!(
                        credits.camera_deadline(start).is_none(),
                        scene + camera < FREE_DRAWABLE_QUEUE
                    );
                }
            }
        }
    }

    /// A late callback's expired credit lets the camera queue a frame, but
    /// never into the drawable a scene frame leased.
    #[test]
    fn a_leased_drawable_stays_with_the_scene_past_an_expired_credit() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let late = pacing.observe(None, false);
        let mut credits = pacing.credits();
        for credit in credits.unresolved.values_mut() {
            credit.since -= STALE_DRAWABLE + Duration::from_millis(20);
        }
        drop(credits);
        // Without a lease the expired credit no longer holds the camera back.
        assert!(pacing.credits().camera_deadline(Instant::now()).is_none());
        let lease = pacing.lease_scene_drawable().expect("one drawable is free");
        assert!(matches!(
            pacing.observe_camera(None),
            CameraFrameAdmission::WaitUntil(_)
        ));
        drop(lease);
        assert!(matches!(
            pacing.observe_camera(None),
            CameraFrameAdmission::Ready(_)
        ));
        drop(late);
    }

    /// A scene frame's lease keeps its drawable from the camera worker, and
    /// is refused while every drawable may be queued, however old the
    /// unresolved submissions are.
    #[test]
    fn a_scene_lease_reserves_a_free_drawable_against_the_camera() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        // One queued frame and the one on screen leave one drawable free.
        let scene = pacing.observe(None, false);
        let lease = pacing.lease_scene_drawable().expect("one drawable is free");
        assert!(pacing.lease_scene_drawable().is_none(), "the free drawable is leased");
        assert!(matches!(
            pacing.observe_camera(None),
            CameraFrameAdmission::WaitUntil(_)
        ));
        drop(lease);
        let CameraFrameAdmission::Ready(camera) = pacing.observe_camera(None) else {
            panic!("a released lease frees the drawable for the camera");
        };
        // Two queued submissions and the one on screen: no lease, even once
        // their callbacks are overdue and admission lets a frame start.
        let mut credits = pacing.credits();
        for credit in credits.unresolved.values_mut() {
            credit.since -= STALE_DRAWABLE * 2;
        }
        drop(credits);
        assert!(pacing.admits(FrameDemand::Fresh));
        assert!(pacing.lease_scene_drawable().is_none());
        camera(1.);
        assert!(pacing.lease_scene_drawable().is_some());
        drop(scene);
    }

    #[test]
    fn admitting_input_disarms_a_previous_wait() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let mut credits = pacing.credits();
        let expired = Instant::now() - STALE_DRAWABLE;
        credits.submit(1, expired, OutputQueue::Scene);
        credits.submit(2, expired, OutputQueue::Scene);
        credits.waiting = Some(FrameDemand::Fresh);
        drop(credits);
        assert_eq!(
            pacing.admission(FrameDemand::Fresh),
            FrameAdmission::Ready(FrameDemand::Fresh)
        );
        assert_eq!(pacing.credits().waiting, None);
    }

    /// A positive display retires every older submission on the ordered queue.
    #[test]
    fn a_displayed_frame_retires_older_unresolved_ones() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let older = pacing.observe(None, false);
        pacing.observe(None, false)(2.);
        assert_eq!(pacing.in_flight(), 0);
        drop(older);
        assert_eq!(pacing.in_flight(), 0);
        // An occluded window releases every drawable unshown: nothing accrues.
        for _ in 0..100 {
            drop(pacing.observe(None, true));
        }
        assert_eq!(pacing.in_flight(), 0);
    }

    #[test]
    fn steady_owed_work_alternates_render_and_display_without_backlog() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        // A 40-frame tile drain: each continuation starts only after the
        // previous drawable resolved, so at most one is ever queued.
        for frame in 0..40 {
            assert!(pacing.admits(FrameDemand::Continuation), "frame {frame}");
            let drawable = pacing.observe(None, false);
            assert!(!pacing.admits(FrameDemand::Continuation));
            assert_eq!(pacing.in_flight(), 1);
            drawable(frame as f64 + 1.);
            assert!(woke(&receive));
        }
        assert!(matches!(receive.try_recv(), Err(TryRecvError::Empty)));
    }

    #[test]
    fn a_discarded_drawable_releases_credit_and_animation_is_redrawn() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let first = pacing.observe(None, true);
        let (proof, proof_rx) = channel();
        let second = pacing.observe(None, true);
        let newest = pacing.observe(Some(Box::new(move |time| proof.send(time).unwrap())), true);
        assert!(!pacing.admits(FrameDemand::Clock));
        first(1.);
        assert!(matches!(receive.try_recv(), Err(TryRecvError::Empty)));
        second(2.);
        assert!(woke(&receive));
        drop(newest);
        assert!(woke(&receive));
        assert!(matches!(
            proof_rx.try_recv(),
            Err(TryRecvError::Disconnected)
        ));
        assert!(pacing.take_discard());
        assert!(!pacing.take_discard());
        assert!(pacing.admits(FrameDemand::Continuation));
    }

    #[test]
    fn an_occluded_static_scene_stops_redrawing_after_a_bounded_number_of_discards() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let mut redraws = 0;
        for _ in 0..10 {
            pacing.observe(None, false)(0.);
            if pacing.take_discard() {
                redraws += 1;
            }
        }
        assert_eq!(redraws, MAX_STATIC_DISCARD_REDRAWS);
        // A displayed frame restarts the allowance; animation is never capped.
        pacing.observe(None, false)(1.);
        pacing.observe(None, false)(0.);
        assert!(pacing.take_discard());
        for _ in 0..10 {
            pacing.observe(None, true)(0.);
            assert!(pacing.take_discard());
        }
    }

    #[test]
    fn a_newer_display_retires_an_unresolved_drawable_after_resize() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let stale = pacing.observe(None, true);
        assert!(pacing.admits(FrameDemand::Clock));
        let replacement = pacing.observe(None, true);
        assert!(!pacing.admits(FrameDemand::Clock));
        replacement(3.);
        assert!(woke(&receive));
        assert!(pacing.admits(FrameDemand::Clock));

        let current = pacing.observe(None, true);
        let pending = pacing.observe(None, true);
        drop(stale);
        assert!(!pacing.take_discard());
        assert!(!pacing.admits(FrameDemand::Clock));
        assert!(matches!(receive.try_recv(), Err(TryRecvError::Empty)));
        current(4.);
        assert!(pacing.admits(FrameDemand::Clock));
        pending(5.);
    }

    #[test]
    fn camera_leaves_one_slot_for_the_scene_and_never_fills_its_window() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let CameraFrameAdmission::Ready(camera) = pacing.observe_camera(None) else {
            panic!("empty pool has space for a camera frame");
        };
        assert!(pacing.admits(FrameDemand::Fresh));
        let CameraFrameAdmission::Ready(next_camera) = pacing.observe_camera(None) else {
            panic!("camera can pipeline one frame behind another");
        };
        assert!(matches!(
            pacing.observe_camera(None),
            CameraFrameAdmission::WaitUntil(_)
        ));
        // Camera frames do not fill the scene's window, but a scene frame
        // never starts with every drawable queued.
        let scene = pacing.observe(None, false);
        assert!(!pacing.admits(FrameDemand::Fresh));

        drop(next_camera);
        assert!(!pacing.admits(FrameDemand::Fresh), "no drawable left beside the shown one");
        assert!(!pacing.admits(FrameDemand::Continuation));
        scene(2.);
        assert_eq!(pacing.in_flight(), 1, "other GPU queue retains its credit");
        assert!(pacing.admits(FrameDemand::Continuation));
        drop(camera);
        assert_eq!(pacing.in_flight(), 0);
        assert!(!pacing.take_discard(), "camera is not a discarded scene");
        assert!(matches!(
            pacing.observe_camera(None),
            CameraFrameAdmission::Ready(_)
        ));
    }

    #[test]
    fn a_scene_frame_never_starts_with_every_drawable_queued() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let scene = pacing.observe(None, true);
        let CameraFrameAdmission::Ready(first) = pacing.observe_camera(None) else {
            panic!("a camera frame fits beside one scene frame");
        };
        // A scene frame, a camera frame and the frame on screen hold all
        // three drawables: the next scene frame would block in
        // `nextDrawable`, so it waits instead, as long as they are fresh.
        assert!(!pacing.admits(FrameDemand::Fresh));
        assert!(!pacing.admits(FrameDemand::Clock));
        first(1.);
        assert!(pacing.admits(FrameDemand::Fresh));
        drop(scene);
    }

    #[test]
    fn a_frame_superseded_by_a_newer_camera_frame_is_not_redrawn() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let exact = pacing.observe(None, true);
        let CameraFrameAdmission::Ready(camera) = pacing.observe_camera(None) else {
            panic!("an empty pool admits a camera frame");
        };
        camera(1.);
        drop(exact);
        assert!(!pacing.take_discard(), "a newer camera frame was shown instead");
        assert!(matches!(receive.try_recv(), Err(TryRecvError::Empty)));
        // A frame no shown camera frame followed is still replaced, also when
        // a later camera frame was dropped unshown.
        let exact = pacing.observe(None, true);
        let CameraFrameAdmission::Ready(camera) = pacing.observe_camera(None) else {
            panic!("an empty pool admits a camera frame");
        };
        drop(camera);
        drop(exact);
        assert!(pacing.take_discard());
    }

    #[test]
    fn healthy_uncontended_present_creates_no_wake_and_late_teardown_is_safe() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        pacing.observe(None, false)(1.);
        assert!(!pacing.take_discard());
        assert!(matches!(receive.try_recv(), Err(TryRecvError::Empty)));
        let pending = pacing.observe(None, true);
        let newer = pacing.observe(None, true);
        assert!(!pacing.admits(FrameDemand::Clock));
        drop(receive);
        drop(pacing);
        drop(pending);
        drop(newer);
    }
}
