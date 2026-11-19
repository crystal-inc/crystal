//! A decoder ACK is never a visible-frame receipt. Only a platform's actual
//! on-screen presentation callback may complete a Full frame's generation.
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

static NEXT_HOST_INSTANCE: AtomicU64 = AtomicU64::new(1);
/// Positive platform monotonic time in seconds at which the drawable reached the display.
pub type PresentedFrameCallback = Box<dyn FnOnce(f64) + Send>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PresentationSnapshot {
    pub host_instance: u64,
    pub scene_generation: u64,
    pub presented_scene_generation: Option<u64>,
}

pub(crate) struct PresentationTracker {
    host_instance: u64,
    generation: u64,
    presented: Arc<AtomicU64>,
}

impl PresentationTracker {
    pub(crate) fn new() -> Self {
        Self {
            host_instance: NEXT_HOST_INSTANCE.fetch_add(1, Ordering::Relaxed),
            generation: 0,
            presented: Arc::new(AtomicU64::new(0)),
        }
    }

    pub(crate) fn advance(&mut self) {
        self.generation = self
            .generation
            .checked_add(1)
            .expect("scene generation overflow");
    }

    pub(crate) fn snapshot(&self) -> PresentationSnapshot {
        let presented = self.presented.load(Ordering::Acquire);
        PresentationSnapshot {
            host_instance: self.host_instance,
            scene_generation: self.generation,
            presented_scene_generation: (presented != 0).then_some(presented),
        }
    }

    pub(crate) fn completion(&self) -> PresentedFrameCallback {
        let generation = self.generation;
        let presented = Arc::downgrade(&self.presented);
        Box::new(move |_| {
            if let Some(presented) = presented.upgrade() {
                presented.fetch_max(generation, Ordering::Release);
            }
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applying_a_generation_is_not_presentation() {
        let mut tracker = PresentationTracker::new();
        tracker.advance();
        assert_eq!(tracker.snapshot().scene_generation, 1);
        assert_eq!(tracker.snapshot().presented_scene_generation, None);
        let completion = tracker.completion();
        assert_eq!(tracker.snapshot().presented_scene_generation, None);
        completion(1.0);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(1));
    }

    #[test]
    fn a_skipped_frame_and_an_old_callback_cannot_advance_the_current_generation() {
        let mut tracker = PresentationTracker::new();
        tracker.advance();
        let old = tracker.completion();
        tracker.advance();
        drop(tracker.completion());
        old(1.0);
        assert_eq!(tracker.snapshot().scene_generation, 2);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(1));
        tracker.completion()(2.0);
        assert_eq!(tracker.snapshot().presented_scene_generation, Some(2));
    }

    #[test]
    fn callbacks_do_not_regress_or_cross_a_host_replacement() {
        let mut previous = PresentationTracker::new();
        previous.advance();
        let old = previous.completion();
        previous.advance();
        previous.completion()(2.0);
        old(1.0);
        assert_eq!(previous.snapshot().presented_scene_generation, Some(2));
        let late = previous.completion();
        let next = PresentationTracker::new();
        assert_ne!(
            previous.snapshot().host_instance,
            next.snapshot().host_instance
        );
        drop(previous);
        late(1.0);
        assert_eq!(next.snapshot().presented_scene_generation, None);
    }
}
