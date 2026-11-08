function defaultSetTimer(callback: () => void, delay: number): () => void {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
}

export type ReconnectBackoff = Readonly<{
  /** `minDelayMs` (e.g. Retry-After) is added to the jittered delay, never replacing it. */
  schedule: (reconnect: () => void, minDelayMs?: number) => () => void;
  /** Call after a completed handshake, never merely on socket open. */
  reset: () => void;
}>;

/** Exponential reconnect delay with full jitter, so outages do not herd clients. */
export function createReconnectBackoff(
  input: Readonly<{
    baseDelayMs?: number;
    maxDelayMs?: number;
    maxServerDelayMs?: number;
    random?: () => number;
    setTimer?: (callback: () => void, delay: number) => () => void;
  }> = {},
): ReconnectBackoff {
  const random = input.random ?? Math.random;
  const setTimer = input.setTimer ?? defaultSetTimer;
  let attempt = 0;
  return {
    schedule(reconnect: () => void, minDelayMs = 0) {
      const ceiling = Math.min(
        input.maxDelayMs ?? 30_000,
        (input.baseDelayMs ?? 250) * 2 ** Math.min(attempt, 16),
      );
      attempt += 1;
      // Additive rather than max(): a shared Retry-After must not re-herd clients.
      const floor = Math.min(
        Math.max(0, minDelayMs),
        input.maxServerDelayMs ?? 60_000,
      );
      return setTimer(reconnect, floor + Math.floor(random() * ceiling));
    },
    reset() {
      attempt = 0;
    },
  };
}
