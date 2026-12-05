//! Pixel read-backs that must sample SETTLED pixels, answered without blocking
//! the render thread. A read arriving while work is owed (tiles, a settle
//! window) is parked here and answered once the loop's own frames reach rest —
//! or at its deadline with whatever the screen holds — while input keeps flowing.
use std::collections::VecDeque;

use super::messages::Msg;

/// The longest a read waits for rest before it samples the current screen.
pub(crate) const SURFACE_READ_MAX_WAIT_MS: f64 = 1_000.0;

#[derive(Default)]
pub(crate) struct SurfaceReads {
    parked: VecDeque<(Msg, f64)>,
}

impl SurfaceReads {
    pub(crate) fn park(&mut self, read: Msg, now_ms: f64) {
        self.parked
            .push_back((read, now_ms + SURFACE_READ_MAX_WAIT_MS));
    }

    pub(crate) fn has_parked(&self) -> bool {
        !self.parked.is_empty()
    }

    /// When the oldest parked read stops waiting for rest.
    pub(crate) fn next_deadline_ms(&self) -> Option<f64> {
        self.parked.front().map(|(_, deadline)| *deadline)
    }

    /// The reads to answer now, oldest first: every one at rest, else the
    /// expired prefix (deadlines are in arrival order).
    pub(crate) fn take_due(&mut self, at_rest: bool, now_ms: f64) -> Vec<Msg> {
        let due = if at_rest {
            self.parked.len()
        } else {
            self.parked
                .iter()
                .take_while(|(_, deadline)| *deadline <= now_ms)
                .count()
        };
        self.parked.drain(..due).map(|(read, _)| read).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn read() -> Msg {
        let (reply, _) = mpsc::sync_channel(1);
        Msg::SamplePixels {
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            reply,
        }
    }

    #[test]
    fn reads_wait_for_rest_and_never_past_their_deadline() {
        let mut reads = SurfaceReads::default();
        reads.park(read(), 0.0);
        reads.park(read(), 10.0);
        assert!(reads.take_due(false, 5.0).is_empty());
        assert_eq!(reads.next_deadline_ms(), Some(SURFACE_READ_MAX_WAIT_MS));
        assert_eq!(reads.take_due(false, SURFACE_READ_MAX_WAIT_MS).len(), 1);
        assert_eq!(reads.take_due(true, SURFACE_READ_MAX_WAIT_MS).len(), 1);
        assert!(!reads.has_parked());
    }
}
