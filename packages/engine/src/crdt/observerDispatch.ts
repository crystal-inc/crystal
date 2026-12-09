/**
 * Observer-pipeline dispatch helpers — isolated from generic utils so their
 * semantics (never rethrow; always log with label) aren't accidentally reused
 * for other swallow-and-continue patterns.
 *
 * Both helpers exist so one failing hook/subscriber doesn't abort the rest of
 * the observer fan-out — a single buggy downstream consumer shouldn't break
 * unrelated subscribers.
 */

/** Run a side-effecting function; log and swallow any error so one failed
 *  hook/subscriber doesn't abort the rest of the observer fan-out. */
export function safeCall(label: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error(label, err);
  }
}

/** Snapshot-and-dispatch: copy the listener set (so unsubscribes during
 *  iteration don't skip callbacks) and invoke each with safeCall semantics. */
export function safeEmit<T>(
  listeners: Iterable<(arg: T) => void>,
  arg: T,
  label: string,
): void {
  for (const cb of [...listeners]) {
    try {
      cb(arg);
    } catch (err) {
      console.error(label, err);
    }
  }
}
