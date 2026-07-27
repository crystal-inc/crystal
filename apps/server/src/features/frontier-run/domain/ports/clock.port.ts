/** Injected time so event `at` stamps are deterministic under test. */
export interface ClockPort {
  nowIso(): string
}
