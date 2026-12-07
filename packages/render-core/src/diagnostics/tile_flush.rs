//! Correlates the slowest tile flush in a frame with Instruments on macOS.
//! Mach absolute ticks use the same timeline as Instruments `time-info`.

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LongestTileFlush {
    pub start_mach_ticks: u64,
    pub elapsed_mach_ticks: u64,
    pub thread_cpu_us: Option<u64>,
    pub batch_ordinal: u32,
    pub tiles: u32,
    pub continuation: bool,
}

#[cfg(target_os = "macos")]
pub(crate) fn measure<T>(tiles: usize, continuation: bool, flush: impl FnOnce() -> T) -> T {
    super::native_interval::measure(flush, |sample, interval| {
        sample.tile_flush_count = sample.tile_flush_count.saturating_add(1);
        if interval.elapsed_mach_ticks > sample.longest_tile_flush.elapsed_mach_ticks {
            sample.longest_tile_flush = LongestTileFlush {
                start_mach_ticks: interval.start_mach_ticks,
                elapsed_mach_ticks: interval.elapsed_mach_ticks,
                thread_cpu_us: interval.thread_cpu_us,
                batch_ordinal: sample.tile_flush_count,
                tiles: tiles as u32,
                continuation,
            };
        }
    })
}
