//! The one decision of when the autonomous loop may start a frame. Fresh state
//! (input, modifiers, a commit) and clock-driven pixels may pipeline behind one
//! unresolved drawable; owed continuations (unfinished tiles, settles) wait until
//! none is queued. No frame starts behind two: with the drawable on screen
//! they hold every drawable a `CAMetalLayer` has, however late the display
//! shows frames. The render thread keeps receiving (and coalescing) every
//! mutation while it waits, so the frame it then renders shows the newest
//! state.
use super::{messages::Msg, present_clock::PresentClock, PresentedFrameCallback};
use super::{CameraFrameAdmission, CameraPresentation};
pub(crate) use crate::trace::FrameDemand;
use std::collections::BTreeMap;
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
            // presentation while its successor renders. With the one on screen
            // that is every drawable, so no display latency deepens it.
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
    /// Scene frames holding a drawable lease (`lease_scene_drawable`).
    leased: usize,
}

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

    /// A scene frame waits for its own window of scene frames, and for a
    /// drawable. Camera frames do not count against the window, but they hold
    /// drawables: the layer's drawables are the unresolved submissions plus
    /// the one shown, so no frame starts behind `FREE_DRAWABLE_QUEUE`
    /// submissions of any queue, at any display latency (`camera_deadline`
    /// keeps the same). A display that shows frames late cannot be fed a
    /// deeper queue: the extra frame would only wait in `nextDrawable`.
    ///
    /// Expiry lets a frame start past a callback Core Animation never
    /// delivers; whether its presentation may then wait for a drawable is
    /// `drawable_free`'s strict answer, not this one.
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
        let own = Self::pool_deadline(scene, demand.window(), stale_after);
        let drawables =
            Self::pool_deadline(self.unresolved.values(), FREE_DRAWABLE_QUEUE, stale_after);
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
        // A camera frame takes a drawable only while one is free, and never
        // the one a scene frame leased: an exact frame outranks a projection
        // of an older one. The lease ends, and wakes the camera, with that
        // frame's present.
        let free = FREE_DRAWABLE_QUEUE.saturating_sub(self.leased);
        if free == 0 {
            return Some(now + STALE_DRAWABLE);
        }
        Self::pool_deadline(self.unresolved.values(), free, STALE_DRAWABLE)
            .filter(|deadline| *deadline > now)
    }

    /// Whether a drawable is certainly free: every unresolved submission
    /// counts, however old. Only then may the render thread wait in
    /// `nextDrawable`, which returns at once.
    fn drawable_free(&self) -> bool {
        self.unresolved.len() + self.leased < FREE_DRAWABLE_QUEUE
    }
}

/// A scene frame's claim on a free drawable, from before it asks Core
/// Animation for one until its present is submitted. Dropping it wakes the
/// camera worker, which leaves a leased drawable alone.
pub(crate) struct SceneDrawableLease {
    pacing: Arc<AnimationPacing>,
}

impl Drop for SceneDrawableLease {
    fn drop(&mut self) {
        let mut credits = self.pacing.credits();
        credits.leased = credits.leased.saturating_sub(1);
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
        credits.leased += 1;
        Some(SceneDrawableLease {
            pacing: Arc::clone(self),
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
        self.credits().submit(ordinal, now, OutputQueue::Scene);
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

        let mut credits = pacing.credits();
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

    /// The layer has `MAX_DISPLAY_DEPTH` drawables and keeps the one on
    /// screen, so a frame starts only behind fewer than `FREE_DRAWABLE_QUEUE`
    /// submissions of any queue, whatever the mix of scene and camera frames.
    /// No display latency deepens that: a queue three deep (once allowed for
    /// a display three refreshes behind) left the render thread blocked in
    /// `nextDrawable`. Expired credits admit a frame; only fresh ones wait.
    #[test]
    fn a_frame_starts_only_while_a_drawable_stays_free_at_every_queue_depth() {
        let start = Instant::now();
        let stale = Duration::from_millis(100);
        for scene in 0..=MAX_DISPLAY_DEPTH {
            for camera in 0..=MAX_DISPLAY_DEPTH {
                let mut credits = Credits::default();
                let mut ordinal = 0;
                for queue in std::iter::repeat_n(OutputQueue::Scene, scene)
                    .chain(std::iter::repeat_n(OutputQueue::Camera, camera))
                {
                    ordinal += 1;
                    credits.submit(ordinal, start, queue);
                }
                for demand in [FrameDemand::Fresh, FrameDemand::Clock, FrameDemand::Continuation] {
                    let free = scene < demand.window() && scene + camera < FREE_DRAWABLE_QUEUE;
                    assert_eq!(
                        credits.admission(demand, start, stale).ready().is_some(),
                        free,
                        "{demand:?} behind {scene} scene + {camera} camera frames"
                    );
                    assert_eq!(
                        credits.admission(demand, start + stale, stale),
                        FrameAdmission::Ready(demand),
                        "expired credits never hold a frame back"
                    );
                }
                // Whether the render thread may wait for a drawable ignores
                // expiry: without one the frame goes to the worker instead.
                assert_eq!(credits.drawable_free(), scene + camera < FREE_DRAWABLE_QUEUE);
            }
        }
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
