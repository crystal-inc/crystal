//! A single render-thread call on the same Mach clock used by Instruments.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct NativeInterval {
    pub(crate) start_mach_ticks: u64,
    pub(crate) elapsed_mach_ticks: u64,
    pub(crate) thread_cpu_us: Option<u64>,
}

#[cfg(target_os = "macos")]
pub(crate) fn measure<T>(
    work: impl FnOnce() -> T,
    record: impl FnOnce(&mut super::TextDiagnosticsSnapshot, NativeInterval),
) -> T {
    if !super::ENABLED.get() {
        return work();
    }

    let cpu_start = thread_cpu_ns();
    let start_mach_ticks = mach_ticks();
    let result = work();
    let elapsed_mach_ticks = mach_ticks().saturating_sub(start_mach_ticks);
    let thread_cpu_us = cpu_start
        .zip(thread_cpu_ns())
        .and_then(|(start, end)| end.checked_sub(start))
        .map(|ns| ns / 1_000);
    super::SAMPLE.with(|sample| {
        record(
            &mut sample.borrow_mut(),
            NativeInterval {
                start_mach_ticks,
                elapsed_mach_ticks,
                thread_cpu_us,
            },
        )
    });
    result
}

#[cfg(target_os = "macos")]
fn mach_ticks() -> u64 {
    extern "C" {
        fn mach_absolute_time() -> u64;
    }
    // SAFETY: this Darwin clock takes no arguments and reads the system timer.
    unsafe { mach_absolute_time() }
}

#[cfg(target_os = "macos")]
fn thread_cpu_ns() -> Option<u64> {
    // Darwin time.h defines CLOCK_THREAD_CPUTIME_ID as 16.
    const CLOCK_THREAD_CPUTIME_ID: std::ffi::c_int = 16;
    extern "C" {
        fn clock_gettime_nsec_np(clock_id: std::ffi::c_int) -> u64;
    }
    // SAFETY: this clock ID is valid on macOS and reads the calling thread only.
    match unsafe { clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) } {
        0 => None,
        ns => Some(ns),
    }
}
