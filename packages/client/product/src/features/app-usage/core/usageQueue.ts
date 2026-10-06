import type {
  AppUsageAcknowledgement,
  AppUsageEvent,
} from '@repo/api-contracts';

interface QueueDependencies<Timer> {
  send(events: AppUsageEvent[]): Promise<AppUsageAcknowledgement>;
  schedule(callback: () => void, delayMs: number): Timer;
  cancel(timer: Timer): void;
}
function terminal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const status = 'status' in error ? error.status : undefined;
  const code = 'code' in error ? error.code : undefined;
  return (
    status === 401 ||
    status === 403 ||
    status === 400 ||
    status === 409 ||
    code === 'UNAUTHORIZED' ||
    code === 'FORBIDDEN' ||
    code === 'APP_USAGE_UNAUTHENTICATED' ||
    code === 'APP_USAGE_CONFLICT' ||
    code === 'BAD_REQUEST'
  );
}

/** One account/window's volatile queue; immutable IDs survive uncertain replies. */
export function createUsageQueue<Timer>(deps: QueueDependencies<Timer>) {
  const queue: AppUsageEvent[] = [];
  let inFlight = false;
  let disabled = false;
  let disposed = false;
  let retry: Timer | undefined;
  let attempts = 0;
  async function flush(): Promise<void> {
    if (
      disposed ||
      inFlight ||
      disabled ||
      retry !== undefined ||
      queue.length === 0
    )
      return;
    const batch = queue.slice(0, 20);
    inFlight = true;
    try {
      const result = await deps.send(batch);
      if (result.accepted !== batch.length)
        throw new Error('uncertain usage acknowledgement');
      queue.splice(0, batch.length);
      attempts = 0;
    } catch (error) {
      if (terminal(error)) {
        disabled = true;
        queue.length = 0;
      } else if (!disposed) {
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5));
        retry = deps.schedule(() => {
          retry = undefined;
          void flush();
        }, delay);
      } else {
        disabled = true;
        queue.length = 0;
      }
    } finally {
      inFlight = false;
    }
    if (!disposed && !disabled && retry === undefined && queue.length > 0)
      void flush();
  }
  return {
    push(event: AppUsageEvent): boolean {
      if (disabled || disposed || queue.length >= 100) return false;
      queue.push({ ...event });
      void flush();
      return true;
    },
    dispose(): void {
      disposed = true;
      if (retry !== undefined) {
        deps.cancel(retry);
        retry = undefined;
      }
      queue.length = 0;
    },
  };
}
