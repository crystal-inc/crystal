pub mod generated_schema_v2;
mod record;
mod recorder;
mod sink;

pub use record::{
    decode_frame_commit_reply, FrameCommitOutcome, FrameCommitReply, NumericSample,
    PresentedVisualIdentity, TraceRecord, TraceRef, FRAME_COMMIT_REPLY_BYTES,
    FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE, FRAME_COMMIT_REPLY_MAGIC,
};
pub use recorder::{
    InstantTraceClock, NativeLossJournalAllocationSeam, NativeTraceRecorder,
    RecorderAllocationSeam, TraceClock, TraceMode, TraceRecorderConfig, TraceRecorderSnapshot,
    DEFAULT_INCIDENT_MAX_BYTES, DEFAULT_LIGHT_MAX_AGE_MS, DEFAULT_LIGHT_MAX_BYTES,
    DEFAULT_MAX_INCIDENT_DURATION_MS, DEFAULT_POST_TRIGGER_MS,
};
pub use sink::{
    DrainTraceSink, NativeTraceControl, NativeTraceRuntime, NativeTraceWatchdog, SinkLosses,
    TraceBatch, TraceBatchError, TraceSink, TraceSinkStatus, WatchdogError, WatchdogHeartbeat,
    WatchdogTickOutcome,
};
