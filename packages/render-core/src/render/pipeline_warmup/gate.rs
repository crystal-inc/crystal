//! When the idle pipeline warm-up may take its next step.
//!
//! The render loop owns the answer and publishes it here; the warm-up thread
//! only asks. A step runs only after the canvas presented its first frame and
//! while the loop is idle (no frame due, nothing to poll). Work arriving makes
//! the loop busy again, and no further step starts until it idles. A step
//! already in flight finishes on its own thread and never holds the loop.

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard};

#[derive(Debug, Default)]
struct GateState {
    presented: bool,
    idle: bool,
    closed: bool,
}

/// Shared between the render loop (writer) and the warm-up thread (reader).
#[derive(Debug, Default)]
pub struct WarmupGate {
    state: Mutex<GateState>,
    changed: Condvar,
}

impl WarmupGate {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, GateState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The loop is about to sleep with nothing due (`true`), or has work (`false`).
    pub fn set_idle(&self, idle: bool) {
        let mut state = self.lock();
        if state.idle != idle {
            state.idle = idle;
            if idle {
                self.changed.notify_all();
            }
        }
    }

    /// The canvas has shown its first frame; warm-up may start after it.
    pub fn mark_presented(&self) {
        let mut state = self.lock();
        if !state.presented {
            state.presented = true;
            self.changed.notify_all();
        }
    }

    /// The loop is gone: the warm-up stops before its next step.
    pub fn close(&self) {
        let mut state = self.lock();
        state.closed = true;
        self.changed.notify_all();
    }

    pub fn is_closed(&self) -> bool {
        self.lock().closed
    }

    /// Block until a step may run. `false` once the gate closed.
    pub fn wait_for_turn(&self) -> bool {
        let mut state = self.lock();
        loop {
            if state.closed {
                return false;
            }
            if state.presented && state.idle {
                return true;
            }
            state = self
                .changed
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }
}

/// How a warm-up ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WarmupOutcome {
    Completed,
    Cancelled,
}

/// One frame of a warm-up step: does the step need another frame?
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepFrame {
    More,
    Done,
}

/// Run `steps` steps of at most `max_frames` frames each, asking the gate
/// before EVERY frame. `frame(step)` performs one bounded unit of work.
pub fn drive_steps(
    gate: &WarmupGate,
    steps: usize,
    max_frames: usize,
    mut frame: impl FnMut(usize) -> StepFrame,
) -> WarmupOutcome {
    for step in 0..steps {
        for _ in 0..max_frames {
            if !gate.wait_for_turn() {
                return WarmupOutcome::Cancelled;
            }
            if frame(step) == StepFrame::Done {
                break;
            }
        }
    }
    WarmupOutcome::Completed
}

const UNCLAIMED: u8 = 0;
const RUNNING: u8 = 1;
const COMPLETED: u8 = 2;

/// Once per process: the compiled pipelines it warms are cached process-wide
/// by Metal, so a second host gains nothing from a second pass. A cancelled
/// pass is released so a later host can finish it.
#[derive(Debug, Default)]
pub struct WarmupOnce(AtomicU8);

impl WarmupOnce {
    pub const fn new() -> Self {
        Self(AtomicU8::new(UNCLAIMED))
    }

    pub fn claim(&self) -> bool {
        self.0
            .compare_exchange(UNCLAIMED, RUNNING, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    }

    pub fn finish(&self, outcome: WarmupOutcome) {
        let next = match outcome {
            WarmupOutcome::Completed => COMPLETED,
            WarmupOutcome::Cancelled => UNCLAIMED,
        };
        self.0.store(next, Ordering::Release);
    }

    pub fn completed(&self) -> bool {
        self.0.load(Ordering::Acquire) == COMPLETED
    }
}

/// The process-wide claim the native host's warm-up takes.
pub static PROCESS_WARMUP: WarmupOnce = WarmupOnce::new();

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc};
    use std::time::Duration;

    fn spawn_drive(
        gate: Arc<WarmupGate>,
        steps: usize,
        frames: Arc<AtomicUsize>,
        progress: mpsc::Sender<usize>,
    ) -> std::thread::JoinHandle<WarmupOutcome> {
        std::thread::spawn(move || {
            drive_steps(&gate, steps, 1, |step| {
                frames.fetch_add(1, Ordering::SeqCst);
                let _ = progress.send(step);
                StepFrame::Done
            })
        })
    }

    #[test]
    fn no_step_runs_before_the_first_presented_frame_or_while_busy() {
        let gate = Arc::new(WarmupGate::new());
        let frames = Arc::new(AtomicUsize::new(0));
        let (tx, rx) = mpsc::channel();
        let handle = spawn_drive(gate.clone(), 3, frames.clone(), tx);
        // Idle but nothing presented yet.
        gate.set_idle(true);
        assert!(rx.recv_timeout(Duration::from_millis(50)).is_err());
        // Presented but busy (frame demand pending).
        gate.set_idle(false);
        gate.mark_presented();
        assert!(rx.recv_timeout(Duration::from_millis(50)).is_err());
        assert_eq!(frames.load(Ordering::SeqCst), 0);
        gate.close();
        assert_eq!(handle.join().unwrap(), WarmupOutcome::Cancelled);
    }

    #[test]
    fn new_work_stops_further_steps_until_the_loop_idles_again() {
        let gate = Arc::new(WarmupGate::new());
        gate.mark_presented();
        let frames = Arc::new(AtomicUsize::new(0));
        let (step_tx, step_rx) = mpsc::channel::<usize>();
        let (resume_tx, resume_rx) = mpsc::channel::<()>();
        let worker_gate = gate.clone();
        let worker_frames = frames.clone();
        let handle = std::thread::spawn(move || {
            drive_steps(&worker_gate, 4, 1, |step| {
                worker_frames.fetch_add(1, Ordering::SeqCst);
                step_tx.send(step).unwrap();
                // Each step waits for the test before returning.
                resume_rx.recv().unwrap();
                StepFrame::Done
            })
        });
        gate.set_idle(true);
        assert_eq!(step_rx.recv().unwrap(), 0);
        // Work arrives while step 0 is in flight.
        gate.set_idle(false);
        resume_tx.send(()).unwrap();
        assert!(step_rx.recv_timeout(Duration::from_millis(80)).is_err());
        assert_eq!(frames.load(Ordering::SeqCst), 1);
        // Idle again: the next step runs.
        gate.set_idle(true);
        assert_eq!(step_rx.recv().unwrap(), 1);
        gate.close();
        resume_tx.send(()).unwrap();
        assert_eq!(handle.join().unwrap(), WarmupOutcome::Cancelled);
        assert_eq!(frames.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn an_idle_loop_completes_every_step() {
        let gate = Arc::new(WarmupGate::new());
        gate.mark_presented();
        gate.set_idle(true);
        let mut seen = Vec::new();
        let outcome = drive_steps(&gate, 3, 4, |step| {
            seen.push(step);
            if seen.iter().filter(|s| **s == step).count() == 2 {
                StepFrame::Done
            } else {
                StepFrame::More
            }
        });
        assert_eq!(outcome, WarmupOutcome::Completed);
        assert_eq!(seen, vec![0, 0, 1, 1, 2, 2]);
    }

    #[test]
    fn a_step_never_exceeds_its_frame_cap() {
        let gate = WarmupGate::new();
        gate.mark_presented();
        gate.set_idle(true);
        let mut frames = 0;
        drive_steps(&gate, 2, 3, |_| {
            frames += 1;
            StepFrame::More
        });
        assert_eq!(frames, 6);
    }

    #[test]
    fn the_process_warmup_runs_once_and_a_cancelled_one_can_resume() {
        let once = WarmupOnce::new();
        assert!(once.claim());
        assert!(!once.claim(), "a running warm-up is not started twice");
        once.finish(WarmupOutcome::Cancelled);
        assert!(once.claim(), "a cancelled warm-up is released");
        once.finish(WarmupOutcome::Completed);
        assert!(once.completed());
        assert!(!once.claim(), "a completed warm-up never runs again");
    }
}
