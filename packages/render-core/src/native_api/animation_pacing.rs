//! The one decision of when the autonomous loop may start a frame. Fresh state
//! (input, modifiers, a commit) and clock-driven pixels may pipeline behind one
//! unresolved drawable; owed continuations (unfinished tiles, settles) wait until
//! none is queued. No frame ever starts behind two: the render thread keeps
//! receiving (and coalescing) every mutation while it waits, so the frame it
//! then renders shows the newest state.
use super::{messages::Msg, present_clock::PresentClock, PresentedFrameCallback};
pub(crate) use crate::trace::FrameDemand;
use std::collections::BTreeMap;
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

/// Which submissions still occupy the display queue. A positive display on the
/// ordered Metal queue retires every older submission; a drawable released
/// unshown (or never submitted) retires ITSELF only, so an older frame still
/// waiting for the display keeps its slot.
#[derive(Default)]
struct Credits {
    /// Unresolved submissions by ordinal, with when each was submitted.
    unresolved: BTreeMap<u64, Instant>,
    /// A refused demand waiting for a wake.
    waiting: Option<FrameDemand>,
}

impl Credits {
    fn submit(&mut self, ordinal: u64, at: Instant) {
        self.unresolved.insert(ordinal, at);
        while self.unresolved.len() > MAX_TRACKED_SUBMISSIONS {
            self.unresolved.pop_first();
        }
    }

    fn resolve(&mut self, ordinal: u64, displayed: bool) {
        if displayed {
            self.unresolved = self.unresolved.split_off(&(ordinal + 1));
        } else {
            self.unresolved.remove(&ordinal);
        }
    }

    fn admission(
        &self,
        demand: FrameDemand,
        now: Instant,
        stale_after: Duration,
    ) -> FrameAdmission {
        // The render thread submits in ordinal order. A frame can start once
        // the oldest of the newest `window` submissions expires or resolves.
        let Some(at) = self.unresolved.values().rev().nth(demand.window() - 1) else {
            return FrameAdmission::Ready(demand);
        };
        let deadline = *at + stale_after;
        if now < deadline {
            FrameAdmission::WaitUntil(deadline)
        } else {
            FrameAdmission::Ready(demand)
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
        self.credits().submit(ordinal, now);
        self.present_clock().submitted(ordinal, self.local_ms(now));
        let mut submission = Submission {
            pacing: Arc::clone(self),
            shown_at: None,
            ordinal,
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
    animated: bool,
    displayed: bool,
}

impl Drop for Submission {
    fn drop(&mut self) {
        let pacing = &self.pacing;
        let latest = pacing.latest_submission.load(Ordering::SeqCst);
        match self.shown_at.filter(|_| self.displayed) {
            Some(at) => {
                let at = pacing.local_ms(at);
                pacing.present_clock().shown(self.ordinal, at);
            }
            None => pacing.present_clock().dropped(self.ordinal),
        }
        if self.displayed {
            pacing.static_discards.store(0, Ordering::SeqCst);
        } else if self.ordinal == latest {
            // Only the latest discarded pose needs a replacement.
            let replace = self.animated
                || pacing.static_discards.fetch_add(1, Ordering::SeqCst)
                    < MAX_STATIC_DISCARD_REDRAWS;
            if replace && !pacing.discarded.swap(true, Ordering::AcqRel) {
                let _ = pacing.wake.send(Msg::AnimationDisplayAvailable);
            }
        }

        let mut credits = pacing.credits();
        credits.resolve(self.ordinal, self.displayed);
        let wake = credits.waiting.is_some_and(|demand| {
            credits
                .admission(demand, Instant::now(), STALE_DRAWABLE)
                .ready()
                .is_some()
        });
        if wake {
            credits.waiting = None;
            drop(credits);
            let _ = pacing.wake.send(Msg::AnimationDisplayAvailable);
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
        credits.submit(1, start);
        credits.submit(2, start + stale);
        credits.submit(3, start + stale);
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

    #[test]
    fn admitting_input_disarms_a_previous_wait() {
        let (send, _receive) = channel();
        let pacing = AnimationPacing::new(send);
        let mut credits = pacing.credits();
        let expired = Instant::now() - STALE_DRAWABLE;
        credits.submit(1, expired);
        credits.submit(2, expired);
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
