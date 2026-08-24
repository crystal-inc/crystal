pub mod generated_schema_v2;
mod record;
mod recorder;
mod sink;

pub use record::{NumericSample, TraceRecord, TraceRef};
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
