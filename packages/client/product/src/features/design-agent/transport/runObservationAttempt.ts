import { devTrace } from '@repo/shared';
export class RunObservationTimeoutError extends Error {
  readonly code = 'RUN_OBSERVATION_TIMEOUT';
  constructor() {
    super('Run observation timed out');
    this.name = 'RunObservationTimeoutError';
  }
}

/** Limits one observation. Callers must check its signal before publishing effects. */
export async function runObservationAttempt<T>(
  input: Readonly<{
    parent: AbortSignal;
    phase?:
      | 'ACK'
      | 'SNAPSHOT'
      | 'RESOURCE_FETCH'
      | 'PROJECTION'
      | 'PRESENTATION';
    timeoutMs: number;
    operation(signal: AbortSignal): Promise<T>;
  }>,
): Promise<T> {
  input.parent.throwIfAborted();
  if (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0)
    throw new Error('INVALID_OBSERVATION_TIMEOUT');
  const startedAt = performance.now();
  let outcome = 'REJECTED';
  const trace = (status: string) => {
    try {
      devTrace('design-agent.observation', {
        phase: input.phase ?? 'PROJECTION',
        status,
        durationMs:
          status === 'STARTED'
            ? null
            : Math.max(0, performance.now() - startedAt),
      });
    } catch {
      /* telemetry does not control delivery */
    }
  };
  trace('STARTED');
  const child = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => {
      child.abort(input.parent.reason);
      reject(input.parent.reason);
    };
    input.parent.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => {
      const error = new RunObservationTimeoutError();
      child.abort(error);
      reject(error);
    }, input.timeoutMs);
  });
  try {
    const result = await Promise.race([
      input.operation(child.signal),
      interrupted,
    ]);
    outcome = 'SUCCESS';
    return result;
  } finally {
    trace(outcome);
    clearTimeout(timer);
    input.parent.removeEventListener('abort', abort);
  }
}
