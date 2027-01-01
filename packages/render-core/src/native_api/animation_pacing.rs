//! The one decision of when the autonomous loop may start a frame. Fresh state
//! (input, modifiers, a commit) and clock-driven pixels may start behind one scene
//! on its way to the display, or behind two while the display shows a scene three
//! refreshes after its submission. Pictures the camera moved do not count, but an
//! animation paints only one scene for each of them. Owed continuations (unfinished
//! tiles, settles) wait until nothing is on its way, moved pictures included. The
//! render thread keeps receiving (and coalescing) every mutation while it waits, so
//! the frame it then renders shows the newest state.
#[cfg(feature = "blood")]
use super::present_clock::ClockTime;
use super::CameraPresentation;
use super::{messages::Msg, present_clock::PresentClock, PresentedFrameCallback};
pub(crate) use crate::trace::FrameDemand;
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
    mpsc::Sender,
    Arc, Mutex,
};
use std::time::{Duration, Instant};

#[cfg(any(test, not(feature = "blood")))]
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

#[cfg(feature = "blood")]
#[derive(Clone, Copy, Default)]
#[repr(C)]
struct AdmissionCredit {
    ordinal: u64,
    remaining_ns: u64,
    scene: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_frame_demand(fresh: bool, animating: bool, owed: bool) -> u8;
    fn crystal_metal_private_admission(demand: u8, covered: bool, held: usize) -> u8;
    fn crystal_metal_display_admission(
        credits: *const AdmissionCredit,
        len: usize,
        demand: u8,
        newest_scene: u64,
        scene_depth: usize,
    ) -> usize;
    fn crystal_metal_scene_latency(
        latency: f64,
        interval: f64,
        depth: usize,
        smoothed: *mut ClockTime,
    ) -> usize;
    fn crystal_metal_presented_age(age: f64, seconds: *mut f64) -> bool;
}

#[cfg(feature = "blood")]
impl FrameDemand {
    fn from_blood(code: u8) -> Option<Self> {
        match code {
            0 => None,
            1 => Some(Self::Fresh),
            2 => Some(Self::Clock),
            3 => Some(Self::Continuation),
            _ => unreachable!("invalid frame demand {code}"),
        }
    }
}

/// The highest-priority demand, or `None` when the loop may sleep.
#[cfg(not(feature = "blood"))]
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

#[cfg(feature = "blood")]
pub(crate) fn frame_demand(
    fresh: bool,
    animating: impl FnOnce() -> bool,
    owed: bool,
) -> Option<FrameDemand> {
    let animating = !fresh && animating();
    FrameDemand::from_blood(crate::blood::checked(|| unsafe {
        crystal_metal_frame_demand(fresh, animating, owed)
    }))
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
    camera: OnceLock<Arc<CameraPresentation>>,
    credits: Mutex<Credits>,
    /// Private slices submitted to the GPU and not finished there.
    private_rasters: AtomicUsize,
    discarded: AtomicBool,
    static_discards: AtomicU32,
    wake: Sender<Msg>,
}

/// How long an unresolved drawable holds back any frame. Core Animation can keep
/// a drawable's callback past a resize or visibility change; without expiry the
/// loop would wait on it forever (~6 vsyncs at 60 Hz).
pub(crate) const STALE_DRAWABLE: Duration = Duration::from_millis(100);
/// Private slices the GPU may hold when owed work starts another. In view, one:
/// an input arriving now waits behind a single slice. Under an opening's cover
/// no frame is due, so the next slice is prepared while the GPU paints the last
/// and the two never wait for each other.
#[cfg(not(feature = "blood"))]
const VISIBLE_RASTERS: usize = 1;
const COVERED_RASTERS: usize = 2;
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
    /// The scene submitted last. It stays known after its credit is gone.
    newest_scene: Option<u64>,
    /// A refused demand waiting for a wake.
    waiting: Option<FrameDemand>,
    /// The presenter measures its moved pictures itself: they are not painted on
    /// the way.
    scenes: DisplayAnswer,
}

/// How long scenes take from their submission to the display, painting included.
#[derive(Default)]
struct DisplayAnswer {
    /// Smoothed, in ms.
    latency_ms: Option<f64>,
    /// Scenes on their way at once that show one on every refresh.
    depth: usize,
}

/// Drawables a `CAMetalLayer` hands out: the deepest queue there can be.
#[cfg(any(test, not(feature = "blood")))]
pub(crate) const MAX_DISPLAY_DEPTH: usize = 3;

impl DisplayAnswer {
    /// A scene shown `latency_ms` after submission: a queue shallower than that many refreshes skips refreshes.
    #[cfg(not(feature = "blood"))]
    fn shown_after(&mut self, latency_ms: f64, interval_ms: f64) {
        if !(latency_ms.is_finite() && interval_ms > 0.) {
            return;
        }
        let smoothed = self
            .latency_ms
            .map_or(latency_ms, |previous| previous * 0.75 + latency_ms * 0.25);
        self.latency_ms = Some(smoothed);
        // Submissions land a few ms after a refresh, displays exactly on one.
        let refreshes = (smoothed / interval_ms - 0.25).ceil().max(0.) as usize;
        self.depth = refreshes.min(MAX_DISPLAY_DEPTH);
    }

    #[cfg(feature = "blood")]
    fn shown_after(&mut self, latency_ms: f64, interval_ms: f64) {
        let mut smoothed = self.latency_ms.into();
        self.depth = crate::blood::checked(|| unsafe {
            crystal_metal_scene_latency(latency_ms, interval_ms, self.depth, &mut smoothed)
        });
        self.latency_ms = smoothed.option();
    }
}

impl Credits {
    fn submit(&mut self, ordinal: u64, at: Instant, queue: OutputQueue) {
        if queue == OutputQueue::Scene {
            self.newest_scene = Some(ordinal);
        }
        self.unresolved
            .insert(ordinal, DisplayCredit { since: at, queue });
        while self.unresolved.len() > MAX_TRACKED_SUBMISSIONS {
            self.unresolved.pop_first();
        }
    }

    /// A scene shown moved to a newer camera gets no drawable of its own, nor
    /// does any scene before it: they stand in nobody's way.
    fn release_scenes(&mut self, through: Instant) {
        self.unresolved
            .retain(|_, entry| entry.queue != OutputQueue::Scene || entry.since > through);
    }

    fn resolve(&mut self, ordinal: u64, queue: OutputQueue, displayed: bool) {
        if displayed {
            self.unresolved
                .retain(|id, entry| *id > ordinal || entry.queue != queue);
        } else {
            self.unresolved.remove(&ordinal);
        }
    }

    /// Submissions a frame of this kind may start behind.
    #[cfg(any(test, not(feature = "blood")))]
    fn window(&self, demand: FrameDemand) -> usize {
        match demand {
            FrameDemand::Continuation => demand.window(),
            _ => demand.window().max(self.scenes.depth),
        }
    }

    /// Until when an animation waits for the next moved picture. Each takes the
    /// newest finished scene, so a second one painted before it is seen by nobody.
    #[cfg(not(feature = "blood"))]
    fn next_moved_picture(&self, stale_after: Duration) -> Option<Instant> {
        let scene = self.newest_scene?;
        let mut queued = self.unresolved.iter().rev();
        let (picture, entry) = queued.find(|(_, entry)| entry.queue == OutputQueue::Camera)?;
        (*picture < scene).then(|| entry.since + stale_after)
    }

    #[cfg(not(feature = "blood"))]
    fn admission(
        &self,
        demand: FrameDemand,
        now: Instant,
        stale_after: Duration,
    ) -> FrameAdmission {
        // The next refresh shows whatever scene is finished by then, so painting
        // one never waits for a moved picture. Owed work still does.
        let queued = self
            .unresolved
            .values()
            .rev()
            .filter(|entry| {
                entry.queue == OutputQueue::Scene || demand == FrameDemand::Continuation
            })
            .nth(self.window(demand) - 1)
            .map(|entry| entry.since + stale_after);
        let moved = (demand == FrameDemand::Clock)
            .then(|| self.next_moved_picture(stale_after))
            .flatten();
        queued
            .max(moved)
            .filter(|deadline| now < *deadline)
            .map_or(FrameAdmission::Ready(demand), FrameAdmission::WaitUntil)
    }

    #[cfg(feature = "blood")]
    fn admission(
        &self,
        demand: FrameDemand,
        now: Instant,
        stale_after: Duration,
    ) -> FrameAdmission {
        let mut candidates = [AdmissionCredit::default(); MAX_TRACKED_SUBMISSIONS];
        let mut deadlines = [now; MAX_TRACKED_SUBMISSIONS];
        for (index, (&ordinal, entry)) in self.unresolved.iter().rev().enumerate() {
            let deadline = entry.since + stale_after;
            deadlines[index] = deadline;
            candidates[index] = AdmissionCredit {
                ordinal,
                remaining_ns: deadline
                    .saturating_duration_since(now)
                    .as_nanos()
                    .min(u128::from(u64::MAX)) as u64,
                scene: entry.queue == OutputQueue::Scene,
            };
        }
        let selected = crate::blood::checked(|| unsafe {
            crystal_metal_display_admission(
                candidates.as_ptr(),
                self.unresolved.len(),
                demand as u8,
                self.newest_scene.unwrap_or(0),
                self.scenes.depth,
            )
        });
        if selected == 0 {
            FrameAdmission::Ready(demand)
        } else {
            FrameAdmission::WaitUntil(deadlines[selected - 1])
        }
    }

    /// Whether the refused demand may start now. It is no longer waiting then.
    fn wakes_waiting(&mut self) -> bool {
        let wake = self.waiting.is_some_and(|demand| {
            self.admission(demand, Instant::now(), STALE_DRAWABLE)
                .ready()
                .is_some()
        });
        if wake {
            self.waiting = None;
        }
        wake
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
            camera: OnceLock::new(),
            credits: Mutex::new(Credits::default()),
            private_rasters: AtomicUsize::new(0),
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

    /// One GPU-only credit. Its owner is dropped even if the target
    /// rejects the slice. It never advances the display clock.
    pub(crate) fn raster_credit(self: &Arc<Self>) -> Box<dyn FnOnce() + Send> {
        struct Credit(Arc<AnimationPacing>);
        impl Drop for Credit {
            fn drop(&mut self) {
                self.0.private_rasters.fetch_sub(1, Ordering::AcqRel);
                let _ = self.0.wake.send(Msg::AnimationDisplayAvailable);
            }
        }
        let held = self.private_rasters.fetch_add(1, Ordering::AcqRel);
        debug_assert!(held < COVERED_RASTERS);
        let credit = Credit(Arc::clone(self));
        Box::new(move || drop(credit))
    }

    /// Decide admission and its possible deadline under the same display-credit lock.
    /// `covered`: the picture being painted is still hidden by an opening's cover, so
    /// new and owed work alike are bounded by the GPU and wait for no display.
    pub(crate) fn admission(&self, demand: FrameDemand, covered: bool) -> FrameAdmission {
        let mut credits = self.credits();
        #[cfg(not(feature = "blood"))]
        let window = {
            let (private, rasters, window) = match demand {
                FrameDemand::Fresh | FrameDemand::Continuation if covered => {
                    (true, COVERED_RASTERS, FrameDemand::Fresh)
                }
                _ => (demand == FrameDemand::Continuation, VISIBLE_RASTERS, demand),
            };
            if private && self.private_rasters.load(Ordering::Acquire) >= rasters {
                return FrameAdmission::Wait;
            }
            window
        };
        #[cfg(feature = "blood")]
        let window = {
            let held = self.private_rasters.load(Ordering::Acquire);
            let code = crate::blood::checked(|| unsafe {
                crystal_metal_private_admission(demand as u8, covered, held)
            });
            let Some(window) = FrameDemand::from_blood(code) else {
                return FrameAdmission::Wait;
            };
            window
        };
        let decision = match credits.admission(window, Instant::now(), STALE_DRAWABLE) {
            FrameAdmission::Ready(_) => FrameAdmission::Ready(demand),
            waiting => waiting,
        };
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

    /// Have the loop paint the scene again.
    fn redraw(&self) {
        if !self.discarded.swap(true, Ordering::AcqRel) {
            let _ = self.wake.send(Msg::AnimationDisplayAvailable);
        }
    }

    pub(crate) fn attach_camera(self: &Arc<Self>, camera: Arc<CameraPresentation>) {
        #[cfg(all(feature = "metal", target_os = "macos"))]
        {
            let pacing = Arc::downgrade(self);
            camera.on_scene_request(move || {
                if let Some(pacing) = pacing.upgrade() {
                    pacing.redraw();
                }
            });
        }
        let _ = self.camera.set(camera);
    }

    /// Track one picture the camera moved. `moved` is when its scene was
    /// submitted, unless the scene's own pixels are still on their way.
    pub(crate) fn observe_camera(
        self: &Arc<Self>,
        moved: Option<Instant>,
        observer: Option<PresentedFrameCallback>,
    ) -> PresentedFrameCallback {
        let mut credits = self.credits();
        if let Some(scene) = moved {
            credits.release_scenes(scene);
        }
        let ordinal = self.latest_submission.fetch_add(1, Ordering::SeqCst) + 1;
        credits.submit(ordinal, Instant::now(), OutputQueue::Camera);
        let wake = credits.wakes_waiting();
        drop(credits);
        if wake {
            let _ = self.wake.send(Msg::AnimationDisplayAvailable);
        }
        self.submission(ordinal, OutputQueue::Camera, observer, false)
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
                pacing
                    .present_clock()
                    .shown(self.ordinal, pacing.local_ms(at));
            }
            (OutputQueue::Scene, None) => pacing.present_clock().dropped(self.ordinal),
            (OutputQueue::Camera, Some(at)) => {
                pacing.present_clock().observe_display(pacing.local_ms(at));
            }
            (OutputQueue::Camera, None) => {}
        }
        if scene && self.displayed {
            pacing.static_discards.store(0, Ordering::SeqCst);
        } else if scene && self.ordinal == latest {
            // Only the latest discarded pose needs a replacement.
            let replace = self.animated
                || pacing.static_discards.fetch_add(1, Ordering::SeqCst)
                    < MAX_STATIC_DISCARD_REDRAWS;
            if replace {
                pacing.redraw();
            }
        }

        let interval = pacing.present_clock().interval();
        let mut credits = pacing.credits();
        if let (Some(shown), Some(submitted), Some(interval)) = (
            self.shown_at.filter(|_| scene),
            credits
                .unresolved
                .get(&self.ordinal)
                .map(|entry| entry.since),
            interval,
        ) {
            let latency = shown.saturating_duration_since(submitted).as_secs_f64() * 1000.;
            credits.scenes.shown_after(latency, interval);
        }
        credits.resolve(self.ordinal, self.queue, self.displayed);
        let wake = credits.wakes_waiting();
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
        #[cfg(feature = "blood")]
        {
            let mut seconds = 0.;
            let valid =
                crate::blood::checked(|| unsafe { crystal_metal_presented_age(ago, &mut seconds) });
            valid
                .then(|| now.checked_sub(Duration::from_secs_f64(seconds)))
                .flatten()
        }
        #[cfg(not(feature = "blood"))]
        {
            if !(-0.001..1.0).contains(&ago) {
                return None;
            }
            now.checked_sub(std::time::Duration::from_secs_f64(ago.max(0.)))
        }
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
            self.admission(demand, false).ready().is_some()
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

    /// A display one refresh slower than the queue gets one more drawable queued; owed work never pipelines.
    #[test]
    fn the_queue_follows_how_long_the_display_takes() {
        let start = Instant::now();
        let stale = Duration::from_millis(100);
        let mut credits = Credits::default();
        credits.submit(1, start, OutputQueue::Scene);
        credits.submit(2, start, OutputQueue::Scene);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Shown three refreshes after submission (composited): queue three.
        for _ in 0..8 {
            credits.scenes.shown_after(47.5, 16.67);
        }
        for demand in [FrameDemand::Clock, FrameDemand::Fresh] {
            assert_eq!(
                credits.admission(demand, start, stale),
                FrameAdmission::Ready(demand)
            );
        }
        assert!(matches!(
            credits.admission(FrameDemand::Continuation, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        credits.submit(3, start, OutputQueue::Scene);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Shown two refreshes after submission again: back to two.
        for _ in 0..12 {
            credits.scenes.shown_after(30.5, 16.67);
        }
        credits.resolve(3, OutputQueue::Scene, false);
        assert!(matches!(
            credits.admission(FrameDemand::Clock, start, stale),
            FrameAdmission::WaitUntil(_)
        ));
        // Never deeper than the layer's drawables.
        credits.scenes.shown_after(400., 16.67);
        assert!(credits.window(FrameDemand::Clock) <= MAX_DISPLAY_DEPTH);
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
            pacing.admission(FrameDemand::Fresh, false),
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
    fn a_moved_scene_gives_its_place_to_the_next_one() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let on_display = pacing.observe(None, false);
        let late = pacing.observe(None, false);
        let submitted = Instant::now();
        while Instant::now() == submitted {}
        let painting = pacing.observe(None, false);
        assert!(!pacing.admits(FrameDemand::Fresh));

        // The pixels of an earlier scene are still on their way: nothing is freed.
        let camera = pacing.observe_camera(None, None);
        assert_eq!(pacing.in_flight(), 4);
        camera(1.);
        assert!(!pacing.admits(FrameDemand::Fresh));
        assert!(!woke(&receive));

        // The late scene is only the source of a moved picture now.
        let camera = pacing.observe_camera(Some(submitted), None);
        assert_eq!(pacing.in_flight(), 2, "the scene in work and the moved one");
        assert!(woke(&receive), "the next scene waits for no display");
        assert!(pacing.admits(FrameDemand::Fresh));
        camera(2.);

        // Its own receipt changes nothing any more.
        drop((on_display, late));
        assert_eq!(pacing.in_flight(), 1);
        assert!(!pacing.take_discard(), "a newer scene is in work");
        painting(3.);
        assert_eq!(pacing.in_flight(), 0);
    }

    #[test]
    fn moved_pictures_hold_back_owed_work_only() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let camera = pacing.observe_camera(None, None);
        let next_camera = pacing.observe_camera(None, None);
        for demand in [FrameDemand::Fresh, FrameDemand::Clock] {
            assert!(pacing.admits(demand));
        }
        assert!(!pacing.admits(FrameDemand::Continuation));
        let scenes = [pacing.observe(None, false), pacing.observe(None, false)];
        assert!(!pacing.admits(FrameDemand::Fresh));

        drop(next_camera);
        for scene in scenes {
            scene(2.);
        }
        assert_eq!(pacing.in_flight(), 1, "other GPU queue retains its credit");
        assert!(pacing.admits(FrameDemand::Fresh));
        assert!(!pacing.admits(FrameDemand::Continuation));
        drop(camera);
        assert_eq!(pacing.in_flight(), 0);
        assert!(!pacing.take_discard(), "camera is not a discarded scene");
    }

    #[test]
    fn an_animation_paints_one_scene_for_every_moved_picture() {
        let (send, receive) = channel();
        let pacing = AnimationPacing::new(send);
        let on_display = pacing.observe(None, true);
        let mut ready = pacing.observe(None, true);
        let mut paint_all = || {
            let mut painted = 0;
            while painted < 8 && pacing.admits(FrameDemand::Clock) {
                // The newer scene takes the place of the one nobody has shown.
                ready = pacing.observe(None, true);
                painted += 1;
            }
            painted
        };
        assert_eq!(paint_all(), 0);
        // None of the moved pictures has reached the display yet.
        let mut moved = Vec::new();
        for _ in 0..3 {
            moved.push(pacing.observe_camera(Some(Instant::now()), None));
            assert!(woke(&receive));
            assert!(pacing.admits(FrameDemand::Fresh), "input waits for none");
            assert_eq!(paint_all(), 1);
        }
        drop((on_display, ready, moved));
    }

    /// Core Animation can keep the callback of a moved picture past a resize. An animation
    /// that goes on after it waits for that picture once, not again after every scene.
    #[test]
    fn an_animation_does_not_wait_for_a_moved_picture_that_went_stale() {
        let start = Instant::now();
        let ms = |ms: u64| start + Duration::from_millis(ms);
        let mut credits = Credits::default();
        credits.submit(1, ms(0), OutputQueue::Camera);
        credits.submit(2, ms(90), OutputQueue::Scene);
        credits.resolve(2, OutputQueue::Scene, true);
        let clock = |now| credits.admission(FrameDemand::Clock, now, STALE_DRAWABLE);
        assert_eq!(clock(ms(95)), FrameAdmission::WaitUntil(ms(100)));
        assert_eq!(clock(ms(101)).ready(), Some(FrameDemand::Clock));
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

#[cfg(test)]
#[test]
fn private_raster_never_spends_a_display_credit_or_queues_behind_itself() {
    let (wake, rx) = std::sync::mpsc::channel();
    let pacing = AnimationPacing::new(wake);
    for _ in 0..70 {
        let credit = pacing.raster_credit();
        assert_eq!(pacing.in_flight(), 0);
        assert_eq!(
            pacing.admission(FrameDemand::Continuation, false),
            FrameAdmission::Wait
        );
        for demand in [FrameDemand::Fresh, FrameDemand::Clock] {
            assert_eq!(
                pacing.admission(demand, false),
                FrameAdmission::Ready(demand)
            );
        }
        credit();
        assert!(matches!(rx.try_recv(), Ok(Msg::AnimationDisplayAvailable)));
        assert_eq!(
            pacing.admission(FrameDemand::Continuation, false),
            FrameAdmission::Ready(FrameDemand::Continuation)
        );
    }
    let display = pacing.observe(None, false);
    assert!(matches!(
        pacing.admission(FrameDemand::Continuation, false),
        FrameAdmission::WaitUntil(_)
    ));
    drop(display);
}

#[cfg(test)]
#[test]
fn a_covered_picture_waits_for_no_display() {
    let (wake, _rx) = std::sync::mpsc::channel();
    let pacing = AnimationPacing::new(wake);
    let ready = FrameAdmission::Ready(FrameDemand::Continuation);
    // One pass went to the display before the page said that it hides the canvas.
    let shown = pacing.observe(None, false);
    assert!(pacing.admission(FrameDemand::Continuation, false) != ready);
    assert_eq!(pacing.admission(FrameDemand::Continuation, true), ready);
    // New state under the cover shares the bound of owed work.
    let slices = [pacing.raster_credit(), pacing.raster_credit()];
    assert_eq!(
        pacing.admission(FrameDemand::Fresh, true),
        FrameAdmission::Wait
    );
    assert_eq!(
        pacing.admission(FrameDemand::Fresh, false),
        FrameAdmission::Ready(FrameDemand::Fresh)
    );
    slices.into_iter().for_each(|done| done());
    shown(1.0);
}

#[cfg(test)]
#[test]
fn a_covered_picture_prepares_one_slice_while_the_gpu_paints_another() {
    let (wake, rx) = std::sync::mpsc::channel();
    let pacing = AnimationPacing::new(wake);
    let ready = FrameAdmission::Ready(FrameDemand::Continuation);
    let owed = |covered| pacing.admission(FrameDemand::Continuation, covered);
    let first = pacing.raster_credit();
    assert_eq!(owed(true), ready, "the CPU waited for the GPU");
    assert_eq!(owed(false), FrameAdmission::Wait);
    let second = pacing.raster_credit();
    assert_eq!(owed(true), FrameAdmission::Wait, "slices piled up");
    first();
    assert!(matches!(rx.try_recv(), Ok(Msg::AnimationDisplayAvailable)));
    assert_eq!(owed(true), ready);
    // The cover ended with a slice still on the GPU: back to one at a time.
    assert_eq!(owed(false), FrameAdmission::Wait);
    second();
    assert_eq!(owed(false), ready);
}
