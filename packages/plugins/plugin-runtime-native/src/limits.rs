use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExecutionLimits {
    pub source_bytes: usize,
    pub result_bytes: usize,
    pub rpc_frame_bytes: usize,
    pub rpc_calls: usize,
    pub pending_jobs: usize,
    pub heap_bytes: usize,
    pub stack_bytes: usize,
    pub deadline: Duration,
}

impl Default for ExecutionLimits {
    fn default() -> Self {
        Self {
            source_bytes: 4 * 1024 * 1024,
            result_bytes: 4 * 1024 * 1024,
            rpc_frame_bytes: 256 * 1024,
            rpc_calls: 1_024,
            pending_jobs: 4_096,
            heap_bytes: 64 * 1024 * 1024,
            stack_bytes: 512 * 1024,
            deadline: Duration::from_secs(2),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct CancellationToken {
    cancelled: Arc<AtomicBool>,
}

impl CancellationToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
}
